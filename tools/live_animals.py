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
import math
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
CLIPBOARD_FORMAT_UNICODETEXT = 13
GLOBAL_MOVEABLE = 0x0002
FOLLOW_IDLE_TIMEOUT = 600

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
psapi = ctypes.WinDLL("psapi", use_last_error=True)
clipboard_user32 = ctypes.WinDLL("user32", use_last_error=True)

k32.GlobalAlloc.argtypes = [W.UINT, ctypes.c_size_t]
k32.GlobalAlloc.restype = ctypes.c_void_p
k32.GlobalLock.argtypes = [ctypes.c_void_p]
k32.GlobalLock.restype = ctypes.c_void_p
k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
k32.GlobalUnlock.restype = W.BOOL
k32.GlobalFree.argtypes = [ctypes.c_void_p]
k32.GlobalFree.restype = ctypes.c_void_p
clipboard_user32.OpenClipboard.argtypes = [W.HWND]
clipboard_user32.OpenClipboard.restype = W.BOOL
clipboard_user32.EmptyClipboard.argtypes = []
clipboard_user32.EmptyClipboard.restype = W.BOOL
clipboard_user32.SetClipboardData.argtypes = [W.UINT, ctypes.c_void_p]
clipboard_user32.SetClipboardData.restype = ctypes.c_void_p
clipboard_user32.CloseClipboard.argtypes = []
clipboard_user32.CloseClipboard.restype = W.BOOL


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


def write_clipboard_text(text):
    buffer = ctypes.create_unicode_buffer(text)
    size = ctypes.sizeof(buffer)
    memory = k32.GlobalAlloc(GLOBAL_MOVEABLE, size)
    if not memory:
        raise ctypes.WinError(ctypes.get_last_error())

    pointer = k32.GlobalLock(memory)
    if not pointer:
        error = ctypes.get_last_error()
        k32.GlobalFree(memory)
        raise ctypes.WinError(error)
    ctypes.memmove(pointer, ctypes.addressof(buffer), size)
    k32.GlobalUnlock(memory)

    for attempt in range(5):
        if clipboard_user32.OpenClipboard(None):
            break
        if attempt < 4:
            time.sleep(0.05)
    else:
        error = ctypes.get_last_error()
        k32.GlobalFree(memory)
        raise ctypes.WinError(error)

    try:
        if not clipboard_user32.EmptyClipboard():
            raise ctypes.WinError(ctypes.get_last_error())
        if not clipboard_user32.SetClipboardData(CLIPBOARD_FORMAT_UNICODETEXT, memory):
            raise ctypes.WinError(ctypes.get_last_error())
        memory = None
    finally:
        clipboard_user32.CloseClipboard()
        if memory:
            k32.GlobalFree(memory)


def finite_number(value):
    try:
        return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)
    except OverflowError:
        return False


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

    def records_outside_table(self):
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

        records = []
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
            candidates = np.flatnonzero(
                (positions[:, 0] > -12700)
                & (positions[:, 0] < -2300)
                & (positions[:, 1] > -50)
                & (positions[:, 1] < 1200)
                & (positions[:, 2] > 4500)
                & (positions[:, 2] < 13700)
            )
            for candidate in candidates:
                index = first_index + int(candidate)
                if 0 <= index < self.count:
                    continue
                address = self.table + index * STRIDE
                if address in seen_addresses:
                    continue
                record = self.record(address)
                if record:
                    record["id"] = index
                    records.append(record)
                    seen_addresses.add(address)
        return records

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
            animals.extend(self.records_outside_table())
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


class ClipboardFollower:
    def __init__(self, reader):
        self.reader = reader
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.animal_id = None
        self.identity = None
        self.last_error = None
        self.last_updated = None
        self.last_request = None
        self.thread = threading.Thread(target=self._run, name="clipboard-follower", daemon=True)
        self.thread.start()

    def status(self, touch=False):
        with self.lock:
            if touch and self.animal_id is not None:
                self.last_request = time.monotonic()
            return {
                "ok": True,
                "tracking": self.animal_id is not None,
                "id": self.animal_id,
                "updated": self.last_updated,
                "error": self.last_error,
            }

    def stop(self):
        with self.lock:
            self.animal_id = None
            self.identity = None
            self.last_error = None
            self.last_updated = None
            self.last_request = None
        return self.status()

    def follow(self, animal_id, expected_identity):
        snapshot = self.reader.snapshot(force_refresh=True)
        animal = next(
            (entry for entry in snapshot.get("animals", []) if entry.get("id") == animal_id),
            None,
        )
        identity = (
            animal.get("species"),
            animal.get("weight"),
            animal.get("score"),
        ) if animal else None
        if animal is None or identity != expected_identity:
            message = "El animal seleccionado no coincide con los datos de la lectura local."
            with self.lock:
                self.animal_id = None
                self.identity = None
                self.last_error = message
                self.last_updated = None
                self.last_request = None
            raise ValueError(message)
        text = f"X {animal['x']:.2f}, Z {animal['z']:.2f}"
        with self.lock:
            try:
                write_clipboard_text(text)
            except OSError as exc:
                self.animal_id = None
                self.identity = None
                self.last_error = str(exc)
                self.last_updated = None
                self.last_request = None
                raise
            self.animal_id = animal_id
            self.identity = identity
            self.last_error = None
            self.last_updated = int(time.time())
            self.last_request = time.monotonic()
        return self.status()

    def _run(self):
        while not self.stop_event.wait(3):
            with self.lock:
                animal_id = self.animal_id
                identity = self.identity
                expired = (
                    animal_id is not None
                    and self.last_request is not None
                    and time.monotonic() - self.last_request > FOLLOW_IDLE_TIMEOUT
                )
                if expired:
                    self.animal_id = None
                    self.identity = None
                    self.last_error = "Seguimiento detenido por inactividad de la interfaz."
                    self.last_updated = None
                    self.last_request = None
                    animal_id = None
            if animal_id is None:
                if expired:
                    print("Seguimiento del portapapeles detenido por inactividad de la interfaz.", flush=True)
                continue
            try:
                snapshot = self.reader.snapshot()
                animal = next(
                    (
                        entry
                        for entry in snapshot.get("animals", [])
                        if entry.get("id") == animal_id
                        and (entry.get("species"), entry.get("weight"), entry.get("score")) == identity
                    ),
                    None,
                )
                if animal is None:
                    stopped = False
                    with self.lock:
                        if self.animal_id == animal_id and self.identity == identity:
                            self.animal_id = None
                            self.identity = None
                            self.last_error = "El animal seleccionado ya no está en la lectura local."
                            self.last_updated = None
                            self.last_request = None
                            stopped = True
                    if stopped:
                        print("Seguimiento del portapapeles detenido: el animal ya no está disponible.", flush=True)
                    continue
                text = f"X {animal['x']:.2f}, Z {animal['z']:.2f}"
                with self.lock:
                    if self.animal_id != animal_id or self.identity != identity:
                        continue
                    write_clipboard_text(text)
                    self.last_error = None
                    self.last_updated = int(time.time())
            except Exception as exc:
                with self.lock:
                    if self.animal_id == animal_id and self.identity == identity:
                        self.last_error = str(exc)
                print(f"No se pudo actualizar el portapapeles del animal {animal_id}: {exc}", flush=True)

    def close(self):
        self.stop_event.set()
        self.thread.join(timeout=1)


class Handler(BaseHTTPRequestHandler):
    reader = None
    follower = None
    allowed_origins = set()

    def log_message(self, fmt, *args):
        pass

    def _origin_allowed(self):
        origin = self.headers.get("Origin")
        if origin and origin not in self.allowed_origins:
            self.send_error(403, "Origin not allowed; pass --origin to allow this app")
            return False
        return True

    def _send_json(self, payload, status=200, origin=None):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(data)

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
        if path not in ("/api/live", "/api/follow"):
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not self._origin_allowed():
            return
        if path == "/api/follow":
            self._send_json(self.follower.status(touch=True), origin=origin)
            return
        try:
            payload = self.reader.snapshot(force_refresh=query.get("refresh") == ["1"])
        except Exception as exc:
            payload = {"ok": False, "error": str(exc)}
        self._send_json(payload, origin=origin)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path != "/api/follow":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not self._origin_allowed():
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 1024:
                raise ValueError("La solicitud de seguimiento no es válida.")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict) or not isinstance(payload.get("enabled"), bool):
                raise ValueError("Indica si el seguimiento debe activarse o detenerse.")
            if not payload["enabled"]:
                result = self.follower.stop()
            else:
                animal_id = payload.get("id")
                if isinstance(animal_id, bool) or not isinstance(animal_id, int):
                    raise ValueError("El ID del animal seleccionado no es válido.")
                identity = payload.get("identity")
                if (
                    not isinstance(identity, dict)
                    or not isinstance(identity.get("species"), str)
                    or not finite_number(identity.get("weight"))
                    or not finite_number(identity.get("score"))
                ):
                    raise ValueError("Los datos del animal seleccionado no son válidos.")
                expected_identity = (
                    identity["species"],
                    identity["weight"],
                    identity["score"],
                )
                result = self.follower.follow(animal_id, expected_identity)
        except ValueError as exc:
            result = self.follower.status()
            result.update(ok=False, error=str(exc))
            self._send_json(result, status=400, origin=origin)
            return
        except OSError as exc:
            result = self.follower.status()
            result.update(ok=False, error=f"No pude completar el seguimiento local: {exc}")
            self._send_json(result, status=503, origin=origin)
            return
        except RuntimeError as exc:
            result = self.follower.status()
            result.update(ok=False, error=f"No pude leer la posición local del animal: {exc}")
            self._send_json(result, status=503, origin=origin)
            return
        self._send_json(result, origin=origin)

    def do_OPTIONS(self):
        if self.path.split("?", 1)[0] not in ("/api/live", "/api/follow"):
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not origin or origin not in self.allowed_origins:
            self.send_error(403, "Origin not allowed; pass --origin to allow this app")
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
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

    follower = ClipboardFollower(reader)
    Handler.follower = follower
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
        follower.close()
        server.server_close()


if __name__ == "__main__":
    main()
