"""
Lee las posiciones en vivo de Goodnight Ranch desde la memoria de theHunter: CotW.
Solo lectura: no modifica el proceso ni el juego.
"""
import argparse
import ctypes
import ctypes.wintypes as W
import errno
import hashlib
import json
import struct
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

import numpy as np


PROCESS_VM_READ = 0x0010
PROCESS_QUERY_INFORMATION = 0x0400
MEM_COMMIT = 0x1000
PAGE_READWRITE = 0x04
PAGE_EXECUTE_READWRITE = 0x40
MEM_PRIVATE = 0x20000
STRIDE = 0x310
CARCASS_STATE_OFFSET = 0xBC
# Live records use this float32 sentinel; confirmed carcasses carry another value.
NO_CARCASS_STATE_BITS = 0x7F7FFFFF
PLAYER_POSITION_RVAS = {
    "9E8FDDAF4BFDF3A11B3F139142B67539F3BA76F4747DE2CD1F89755FDBAD882F": 0x2683640,
}

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
psapi = ctypes.WinDLL("psapi", use_last_error=True)


class MBI(ctypes.Structure):
    _fields_ = [
        ("BaseAddress", ctypes.c_uint64),
        ("AllocationBase", ctypes.c_uint64),
        ("AllocationProtect", W.DWORD),
        ("PartitionId", W.WORD),
        ("RegionSize", ctypes.c_uint64),
        ("State", W.DWORD),
        ("Protect", W.DWORD),
        ("Type", W.DWORD),
    ]


k32.OpenProcess.restype = W.HANDLE
k32.VirtualQueryEx.argtypes = [W.HANDLE, ctypes.c_uint64, ctypes.POINTER(MBI), ctypes.c_size_t]
k32.ReadProcessMemory.argtypes = [W.HANDLE, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
k32.CloseHandle.argtypes = [W.HANDLE]
psapi.EnumProcessModules.argtypes = [
    W.HANDLE,
    ctypes.POINTER(ctypes.c_void_p),
    W.DWORD,
    ctypes.POINTER(W.DWORD),
]
psapi.EnumProcessModules.restype = W.BOOL
psapi.GetModuleBaseNameW.argtypes = [W.HANDLE, ctypes.c_void_p, W.LPWSTR, W.DWORD]
psapi.GetModuleBaseNameW.restype = W.DWORD
psapi.GetModuleFileNameExW.argtypes = [W.HANDLE, ctypes.c_void_p, W.LPWSTR, W.DWORD]
psapi.GetModuleFileNameExW.restype = W.DWORD


def find_pid(name="theHunterCotW_F.exe"):
    out = subprocess.run(
        ["tasklist", "/FI", f"IMAGENAME eq {name}", "/FO", "CSV", "/NH"],
        capture_output=True,
        text=True,
    ).stdout
    for line in out.splitlines():
        parts = line.split('","')
        if len(parts) > 1:
            try:
                return int(parts[1])
            except ValueError:
                pass
    raise RuntimeError(f"No encontré {name}. Abre el juego y vuelve a ejecutar el programa.")


def open_process(pid):
    handle = k32.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
    if not handle:
        raise OSError(ctypes.get_last_error())
    return handle


def main_module(handle, name="theHunterCotW_F.exe"):
    modules = (ctypes.c_void_p * 1024)()
    needed = W.DWORD()
    if not psapi.EnumProcessModules(handle, modules, ctypes.sizeof(modules), ctypes.byref(needed)):
        raise OSError(ctypes.get_last_error())
    module_count = needed.value // ctypes.sizeof(ctypes.c_void_p)
    if module_count > len(modules):
        modules = (ctypes.c_void_p * module_count)()
        if not psapi.EnumProcessModules(handle, modules, ctypes.sizeof(modules), ctypes.byref(needed)):
            raise OSError(ctypes.get_last_error())
        module_count = needed.value // ctypes.sizeof(ctypes.c_void_p)

    for module in modules[:module_count]:
        if not module:
            continue
        module_name = ctypes.create_unicode_buffer(260)
        if not psapi.GetModuleBaseNameW(handle, module, module_name, len(module_name)):
            continue
        if module_name.value.casefold() != name.casefold():
            continue
        module_path = ctypes.create_unicode_buffer(1024)
        if not psapi.GetModuleFileNameExW(handle, module, module_path, len(module_path)):
            raise OSError(ctypes.get_last_error())
        return int(module), Path(module_path.value)
    raise RuntimeError(f"No encontré el módulo {name} en el proceso.")


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def read_memory(handle, address, size):
    if size <= 0:
        return None
    buffer = ctypes.create_string_buffer(size)
    read = ctypes.c_size_t()
    if not k32.ReadProcessMemory(handle, address, buffer, size, ctypes.byref(read)):
        return None
    return buffer.raw[: read.value]


def regions(handle):
    address = 0
    while address < 0x7FFFFFFFFFFF:
        mbi = MBI()
        if not k32.VirtualQueryEx(handle, address, ctypes.byref(mbi), ctypes.sizeof(mbi)):
            break
        if (mbi.State == MEM_COMMIT and
                mbi.Protect in (PAGE_READWRITE, PAGE_EXECUTE_READWRITE) and
                mbi.Type == MEM_PRIVATE):
            yield mbi.BaseAddress, mbi.RegionSize
        address = mbi.BaseAddress + mbi.RegionSize


class LiveReader:
    def __init__(self, handle, zones, pid=None):
        self.handle = handle
        self.pid = pid if pid is not None else find_pid()
        self.hashes = {int(k): v for k, v in zones["hash"].items()}
        self.table = None
        self.count = 0
        self.table_memory_regions = None
        self.updated = 0
        self.last_snapshot = 0.0
        self.cached_payload = None
        self.snapshot_lock = threading.Lock()
        self.player_address = None
        self.player_error = None
        try:
            module_base, executable = main_module(self.handle)
            executable_hash = sha256_file(executable)
            player_rva = PLAYER_POSITION_RVAS.get(executable_hash)
            if player_rva is None:
                self.player_error = (
                    f"Build no verificado (SHA-256 {executable_hash[:12]}); "
                    "posición del jugador no disponible."
                )
            else:
                self.player_address = module_base + player_rva
        except (OSError, RuntimeError) as exc:
            self.player_error = f"No pude verificar el ejecutable del juego: {exc}"

    def record(self, address):
        species = self.validate(address)
        if species is None:
            return None
        position = read_memory(self.handle, address, 12)
        if not position:
            return None
        x, y, z = struct.unpack("<3f", position)
        if not (-12700 < x < -2300 and -50 < y < 1200 and 4500 < z < 13700):
            return None
        extra = read_memory(self.handle, address + 0x54, CARCASS_STATE_OFFSET - 0x54 + 4)
        if not extra or len(extra) != CARCASS_STATE_OFFSET - 0x54 + 4:
            return None
        weight, score = struct.unpack_from("<2f", extra)
        carcass_state = struct.unpack_from("<I", extra, CARCASS_STATE_OFFSET - 0x54)[0]
        return {
            "species": species,
            "x": round(x, 2),
            "y": round(y, 2),
            "z": round(z, 2),
            "weight": round(weight, 1) if np.isfinite(weight) else 0,
            "score": round(score, 1) if np.isfinite(score) else 0,
            "fallen": carcass_state != NO_CARCASS_STATE_BITS,
        }

    def validate(self, address):
        pointer_bytes = read_memory(self.handle, address - 0x118, 8)
        if not pointer_bytes:
            return None
        pointer = struct.unpack("<Q", pointer_bytes)[0]
        if not (0x10000 < pointer < 0x7FFFFFFFFFFF):
            return None
        species_bytes = read_memory(self.handle, pointer + 0x40, 4)
        if not species_bytes:
            return None
        species_hash = struct.unpack("<I", species_bytes)[0]
        species = self.hashes.get(species_hash)
        if species is None:
            return None
        return species

    def fallen_records_outside_table(self):
        if self.table_memory_regions is None:
            mbi = MBI()
            if not k32.VirtualQueryEx(
                self.handle,
                self.table,
                ctypes.byref(mbi),
                ctypes.sizeof(mbi),
            ):
                raise OSError(ctypes.get_last_error())
            allocation_base = mbi.AllocationBase
            address = allocation_base
            regions = []
            while address < 0x7FFFFFFFFFFF:
                mbi = MBI()
                if not k32.VirtualQueryEx(
                    self.handle,
                    address,
                    ctypes.byref(mbi),
                    ctypes.sizeof(mbi),
                ):
                    break
                if mbi.AllocationBase != allocation_base:
                    break
                if (
                    mbi.State == MEM_COMMIT
                    and mbi.Protect in (PAGE_READWRITE, PAGE_EXECUTE_READWRITE)
                    and mbi.Type == MEM_PRIVATE
                ):
                    regions.append((mbi.BaseAddress, mbi.RegionSize))
                next_address = mbi.BaseAddress + mbi.RegionSize
                if next_address <= address:
                    break
                address = next_address
            if not regions:
                raise RuntimeError("No pude leer la región de memoria de la tabla de animales.")
            self.table_memory_regions = regions

        fallen = []
        seen_addresses = set()
        for base, size in self.table_memory_regions:
            block = read_memory(self.handle, base, size)
            if block is None or len(block) != size:
                raise RuntimeError(f"No pude leer la región de animales en {hex(base)}.")
            first_index = -((self.table - base) // STRIDE)
            last_index = (base + size - STRIDE - self.table) // STRIDE
            if last_index < first_index:
                continue
            offset = self.table + first_index * STRIDE - base
            slot_count = last_index - first_index + 1
            rows = np.ndarray(
                (slot_count, STRIDE // 4),
                dtype=np.float32,
                buffer=block,
                offset=offset,
                strides=(STRIDE, 4),
            )
            positions = rows[:, :3]
            carcass_states = np.ndarray(
                slot_count,
                dtype=np.uint32,
                buffer=block,
                offset=offset + CARCASS_STATE_OFFSET,
                strides=(STRIDE,),
            )
            candidates = np.flatnonzero(
                (positions[:, 0] > -12700)
                & (positions[:, 0] < -2300)
                & (positions[:, 1] > -50)
                & (positions[:, 1] < 1200)
                & (positions[:, 2] > 4500)
                & (positions[:, 2] < 13700)
                & (carcass_states != NO_CARCASS_STATE_BITS)
            )
            for candidate in candidates:
                index = first_index + int(candidate)
                if 0 <= index < self.count:
                    continue
                address = self.table + index * STRIDE
                if address in seen_addresses:
                    continue
                record = self.record(address)
                if record and record["fallen"]:
                    record["id"] = index
                    fallen.append(record)
                    seen_addresses.add(address)
        return fallen

    def player_position(self):
        if self.player_address is None:
            return None
        position = read_memory(self.handle, self.player_address, 12)
        if not position or len(position) != 12:
            self.player_error = "No pude leer la posición del jugador en memoria."
            return None
        x, y, z = struct.unpack("<3f", position)
        if not (-12700 < x < -2300 and -50 < y < 1200 and 4500 < z < 13700):
            self.player_error = "La dirección verificada no contiene coordenadas válidas de Goodnight Ranch."
            return None
        self.player_error = None
        return {
            "x": round(x, 2),
            "y": round(y, 2),
            "z": round(z, 2),
            "updated": int(time.time()),
        }

    def find_table(self):
        cache = {}

        def valid(address):
            if address in cache:
                return cache[address]
            value = self.validate(address)
            cache[address] = value
            return value

        cache_path = Path(__file__).resolve().parent / ".live_animals_table.json"
        seeds = []
        if cache_path.exists():
            try:
                cached = json.loads(cache_path.read_text(encoding="utf-8"))
                if isinstance(cached, int):
                    seeds.append(cached)
            except Exception:
                pass
        for seed in seeds:
            if valid(seed) is not None:
                first = seed
                while first - STRIDE >= 0 and valid(first - STRIDE) is not None:
                    first -= STRIDE
                last = seed
                while valid(last + STRIDE) is not None:
                    last += STRIDE
                count = (last - first) // STRIDE + 1
                if count >= 1000:
                    self.table = first
                    self.count = count
                    try:
                        cache_path.write_text(json.dumps(first), encoding="utf-8")
                    except Exception:
                        pass
                    return first, count

        for base, size in regions(self.handle):
            block_base = base
            while block_base < base + size:
                block_size = min(64 * 1024 * 1024, base + size - block_base)
                block = read_memory(self.handle, block_base, block_size)
                if not block:
                    block_base += block_size
                    continue
                values = np.frombuffer(block, np.float32)
                slots = STRIDE // 4
                for residue in range(slots):
                    x = values[residue:-2:slots]
                    y = values[residue + 1:-1:slots]
                    z = values[residue + 2::slots]
                    length = min(len(x), len(y), len(z))
                    if not length:
                        continue
                    candidates = np.flatnonzero(
                        (x[:length] > -12700) & (x[:length] < -2300) &
                        (y[:length] > -50) & (y[:length] < 1200) &
                        (z[:length] > 4500) & (z[:length] < 13700)
                    )
                    if not len(candidates):
                        continue
                    splits = np.flatnonzero(np.diff(candidates) != 1) + 1
                    for run in np.split(candidates, splits):
                        if len(run) < 20:
                            continue
                        for sample in run[::max(1, len(run) // 20)]:
                            address = block_base + residue * 4 + int(sample) * STRIDE
                            if valid(address) is None:
                                continue
                            first = address
                            while first - STRIDE >= 0 and valid(first - STRIDE) is not None:
                                first -= STRIDE
                            last = address
                            while valid(last + STRIDE) is not None:
                                last += STRIDE
                            count = (last - first) // STRIDE + 1
                            if count >= 1000:
                                self.table = first
                                self.count = count
                                try:
                                    cache_path.write_text(json.dumps(first), encoding="utf-8")
                                except OSError:
                                    pass
                                return first, count
                block_base += block_size
        raise RuntimeError("No encontré la tabla de animales. ¿Está cargada una reserva y sigue abierto el juego?")

    def snapshot(self, force_refresh=False):
        with self.snapshot_lock:
            now = time.monotonic()
            if not force_refresh and self.cached_payload and now - self.last_snapshot < 1:
                return self.cached_payload
            if self.table is None:
                self.table, self.count = self.find_table()
            animals = []
            for index in range(self.count):
                address = self.table + index * STRIDE
                record = self.record(address)
                if record:
                    record["id"] = index
                    animals.append(record)
            animals.extend(self.fallen_records_outside_table())
            self.updated = int(time.time())
            self.cached_payload = {
                "ok": True,
                "process": self.pid,
                "table": hex(self.table),
                "count": len(animals),
                "updated": self.updated,
                "animals": animals,
                "fallStateAuthoritative": True,
                "player": self.player_position(),
                "player_error": self.player_error,
            }
            self.last_snapshot = now
            return self.cached_payload


class Handler(BaseHTTPRequestHandler):
    reader = None
    allowed_origins = set()

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        query = parse_qs(self.path.partition("?")[2])
        static_files = {
            "/": Path(__file__).with_name("live_panel.html"),
            "/live_panel.js": Path(__file__).with_name("live_panel.js"),
            "/live_movement.js": Path(__file__).resolve().parent.parent / "src" / "live_movement.js",
            "/src/live_movement.js": Path(__file__).resolve().parent.parent / "src" / "live_movement.js",
            "/src/trophy_scores.js": Path(__file__).resolve().parent.parent / "src" / "trophy_scores.js",
            "/data/zones.json": Path(__file__).resolve().parent.parent / "public" / "data" / "zones.json",
            "/assets/relief.jpg": Path(__file__).resolve().parent.parent / "public" / "relief.jpg",
            "/relief.jpg": Path(__file__).resolve().parent.parent / "public" / "relief.jpg",
        }
        static_types = {
            "/": "text/html; charset=utf-8",
            "/live_panel.js": "text/javascript; charset=utf-8",
            "/live_movement.js": "text/javascript; charset=utf-8",
            "/src/live_movement.js": "text/javascript; charset=utf-8",
            "/src/trophy_scores.js": "text/javascript; charset=utf-8",
            "/data/zones.json": "application/json; charset=utf-8",
            "/assets/relief.jpg": "image/jpeg",
            "/relief.jpg": "image/jpeg",
        }
        if path in static_files:
            try:
                body = static_files[path].read_bytes()
            except OSError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", static_types[path])
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if path != "/api/live":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if origin and origin not in self.allowed_origins:
            self.send_error(403, "Origin not allowed; pass --origin to allow this app")
            return
        try:
            payload = self.reader.snapshot(force_refresh=query.get("refresh") == ["1"])
        except Exception as exc:
            payload = {"ok": False, "error": str(exc)}
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        if self.path.split("?", 1)[0] != "/api/live":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not origin or origin not in self.allowed_origins:
            self.send_error(403, "Origin not allowed; pass --origin to allow this app")
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Vary", "Origin")
        self.end_headers()


class SingleInstanceHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--zones", default=None)
    parser.add_argument(
        "--origin",
        action="append",
        default=[],
        help="Permite el origen web de la app (se puede repetir)",
    )
    args = parser.parse_args()

    tools_dir = Path(__file__).resolve().parent
    zones_path = Path(args.zones) if args.zones else tools_dir.parent / "public" / "data" / "zones.json"
    zones = json.loads(zones_path.read_text(encoding="utf-8"))

    pid = find_pid()
    handle = open_process(pid)
    reader = LiveReader(handle, zones, pid)

    Handler.reader = reader
    Handler.allowed_origins = {
        "https://cotw-tracker.vercel.app",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        f"http://localhost:{args.port}",
        f"http://127.0.0.1:{args.port}",
        *args.origin,
    }
    try:
        server = SingleInstanceHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE or getattr(exc, "winerror", None) == 10048:
            raise SystemExit(
                f"El puerto {args.port} ya está ocupado. Cierra la otra ventana del lector "
                "y ejecuta solo uno por PC."
            ) from None
        raise

    print("Buscando la tabla de animales...", flush=True)
    try:
        table, count = reader.find_table()
        print(f"Encontrada: {hex(table)}, {count} registros.")
    except Exception as exc:
        print(str(exc))
        table = None

    print(f"Panel interactivo: http://127.0.0.1:{args.port}/")
    print("Mantén esta ventana abierta mientras juegas. Ctrl+C para salir.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCerrado.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
