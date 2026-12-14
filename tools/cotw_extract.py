"""
Regenera los datos del mapa (public/data/zones.json y public/relief.jpg) desde los archivos del juego.
El mapa base usa también public/map.jpg (captura del mapa del juego) para la forma de los lagos.
Probado con theHunter: Call of the Wild, parche 9.4 (Goodnight Ranch = reserve_22).

Uso:
  python tools/cotw_extract.py --game "C:/Program Files (x86)/Steam/steamapps/common/theHunterCotW" --out public

Requiere: Python 3.10+, numpy, scipy, pillow.
"""
import argparse, json, os, re, struct, sys, zlib
import numpy as np
from scipy import ndimage
from scipy.sparse.csgraph import minimum_spanning_tree
from scipy.spatial.distance import cdist
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
from adf import ADF  # noqa: E402
from bc4 import bc4  # noqa: E402
import world  # noqa: E402

RESERVE = 22
SPECIES = ['ankole_watusi', 'axis_deer', 'barasingha', 'blackbuck', 'desert_bighorn_sheep', 'fallow_deer', 'nilgai',
           'pere_davids_deer', 'plains_bison', 'prong_horn', 'rio_grande_turkey', 'rockymountain_elk', 'sambar',
           'scimitar_horned_oryx', 'whitetail_deer', 'wild_hog']
# NameHashId de cada especie en animal_population_22
HASHES = {0x8d561a7: 'fallow_deer', 0x16272898: 'rio_grande_turkey', 0x2d30b3ce: 'prong_horn', 0x4788fa31: 'pere_davids_deer',
          0x515d01c1: 'wild_hog', 0x671d4603: 'blackbuck', 0x6afee60d: 'nilgai', 0x8ff3825f: 'sambar', 0xa422c7f7: 'barasingha',
          0xb1edae05: 'ankole_watusi', 0xb99fe58f: 'rockymountain_elk', 0xbb3667f2: 'scimitar_horned_oryx',
          0xbe4b71cc: 'desert_bighorn_sheep', 0xcb0da701: 'axis_deer', 0xd9ca14ca: 'plains_bison', 0xfc491917: 'whitetail_deer'}
# Horario por especie (comida F y bebida D; el resto es descanso R). Las zonas de cada manada siguen este orden desde las 00:00.
SCHEDULE = {
    'ankole_watusi': {'F': [(3, 6), (12, 18)], 'D': [(6, 9)]}, 'axis_deer': {'F': [(6, 12), (21, 24)], 'D': [(3, 6)]},
    'barasingha': {'F': [(3, 9), (15, 18)], 'D': [(12, 15)]}, 'blackbuck': {'F': [(6, 12), (18, 21)], 'D': [(15, 18)]},
    'desert_bighorn_sheep': {'F': [(4, 8), (15, 21)], 'D': [(12, 15)]}, 'fallow_deer': {'F': [(6, 10), (17, 21)], 'D': [(10, 13)]},
    'nilgai': {'F': [(4, 8), (16, 20)], 'D': [(8, 12)]}, 'pere_davids_deer': {'F': [(3, 6), (9, 12), (16, 20)], 'D': [(6, 9)]},
    'plains_bison': {'F': [(4, 8), (16, 20)], 'D': [(8, 12)]}, 'prong_horn': {'F': [(6, 12), (15, 18)], 'D': [(18, 21)]},
    'rio_grande_turkey': {'F': [(4, 11), (14, 21)], 'D': []}, 'rockymountain_elk': {'F': [(8, 12), (16, 20)], 'D': [(4, 8)]},
    'sambar': {'F': [(6, 9), (20, 24), (0, 3)], 'D': [(17, 20)]}, 'scimitar_horned_oryx': {'F': [(0, 6), (18, 21)], 'D': [(21, 24)]},
    'whitetail_deer': {'F': [(4, 8), (14, 21)], 'D': [(8, 11)]}, 'wild_hog': {'F': [(6, 10), (14, 20)], 'D': [(3, 6)]},
}
# Secuencia de zonas por manada observada en las partidas (verificada con found_need_zones_adf)
SEQUENCE = {'fallow_deer': 'RRFDRFR', 'rio_grande_turkey': 'RFFRFFR', 'prong_horn': 'RRFFRFDR', 'pere_davids_deer': 'RFDFRFR',
            'wild_hog': 'RDFRFFR', 'blackbuck': 'RRFFRDFR', 'nilgai': 'RFDRFR', 'sambar': 'FRFRRDF', 'barasingha': 'RFFRDFRR',
            'ankole_watusi': 'RFDRFFRR', 'rockymountain_elk': 'RDFRFR', 'scimitar_horned_oryx': 'FFRRRRFD',
            'desert_bighorn_sheep': 'RFRDFFR', 'axis_deer': 'RDFFRRRF', 'plains_bison': 'RFDRFR', 'whitetail_deer': 'RFDRFFR'}
# Calibración mundo -> imagen del mapa (1058x939), ajustada con los lagos y ríos del mapa del juego
CAL = {'x0': -11650, 'z0': 5044, 'sx': 0.10325, 'sz': 0.10275, 'ox': 102.0, 'oz': 50.5, 'W': 1058, 'H': 939}
# Margen del fondo alrededor del encuadre (px del mapa); el mapa de alturas llega a ~387 px a la izquierda y ~276 abajo
PAD = 270
# Borde de la reserva en coordenadas de la imagen, ajustado a la línea del borde de la captura del mapa del juego
BORDER = [(200.1, 21.6), (203.9, 21.6), (336.9, 59.2), (351, 63.6), (354.9, 66.4), (407.6, 167.3), (440, 262.6),
          (442.9, 257.2), (477.3, 120), (480, 113.7), (603.6, 42.9), (612.1, 42.9), (744.6, 91.8), (749.4, 96.4),
          (796.2, 165.9), (809.1, 48), (811.1, 44.7), (814.9, 43.1), (822, 43), (918, 47), (925.1, 49.1),
          (928.1, 54.8), (941.7, 115.9), (941, 202), (940, 211.1), (940, 350), (939, 359), (939, 583.9),
          (927.2, 678.2), (937.2, 825.3), (941, 884), (939.8, 888.4), (936.9, 890), (846, 887), (106, 887),
          (102.1, 885.3), (101, 882), (101, 866), (107.7, 607.4), (111.1, 600.9), (191, 524), (193.2, 519),
          (191.1, 513.9), (151, 450.8), (143.1, 373), (113.3, 357.7), (106.8, 348), (103, 339), (106, 226.9),
          (108.1, 225.1), (113.3, 225.3), (160.9, 240.1), (170.2, 241.6), (173.4, 238.4), (202.3, 192), (203.7, 186.8),
          (203.1, 183.7), (185.2, 137), (179.2, 126.6), (159.9, 99.8), (158.3, 94.7), (167.1, 64.7), (171, 56.8),
          (196.8, 23.4)]


# ---------------- archivos .tab/.arc ----------------
class Archives:
    def __init__(self, game):
        self.dir = os.path.join(game, 'archives_win64')
        self.entries = []
        for tab in sorted(f for f in os.listdir(self.dir) if f.endswith('.tab')):
            d = open(os.path.join(self.dir, tab), 'rb').read()
            for i in range((len(d) - 24) // 12):
                h, off, sz = struct.unpack_from('<3I', d, 24 + i * 12)
                self.entries.append((tab[:-4] + '.arc', h, off, sz))
        self.fh = {}

    def read(self, arc, off, n):
        f = self.fh.get(arc) or self.fh.setdefault(arc, open(os.path.join(self.dir, arc), 'rb'))
        f.seek(off)
        return f.read(n)

    @staticmethod
    def unaaf(b):
        nch, = struct.unpack_from('<I', b, 44); p = 48; out = b''
        for _ in range(nch):
            cs, us, chs, m = struct.unpack_from('<3I4s', b, p)
            out += zlib.decompress(b[p + 16:p + 16 + cs], -15); p += chs
        return out

    @staticmethod
    def sarc(x):
        hs, mag, ver, dsz = struct.unpack_from('<I4sII', x, 0); p = 16; res = {}
        while p < 16 + dsz:
            L, = struct.unpack_from('<I', x, p); p += 4
            if L == 0: break
            name = x[p:p + L].rstrip(b'\0').decode('latin1'); p += L
            o, s = struct.unpack_from('<II', x, p); p += 8
            res[name] = (o, s)
        return res

    def find_in_aaf(self, wanted):
        """Busca archivos por nombre dentro de los paquetes AAF/SARC. Devuelve {nombre: bytes}."""
        wanted = set(wanted); found = {}
        for arc, h, off, sz in self.entries:
            if not wanted - set(found): break
            head = self.read(arc, off, 64)
            if head[:4] != b'AAF\0': continue
            cs, us, chs, m = struct.unpack_from('<3I4s', head, 48)
            first = zlib.decompressobj(-15).decompress(self.read(arc, off + 64, min(cs, 48000)))
            hits = [w for w in wanted if w.encode() in first]
            if not hits: continue
            x = self.unaaf(self.read(arc, off, sz)); d = self.sarc(x)
            for w in hits:
                if w in d: o, s = d[w]; found[w] = x[o:o + s]
        return found


def spawn_maps(ar):
    names = {f'settings/hp_settings/hp_ai_textures/spawn_maps/reserve_{RESERVE}_{s}.bmp_datac': s for s in SPECIES}
    got = ar.find_in_aaf(names)
    out = {}
    for n, b in got.items():
        a = ADF(b[b.find(b' FDA'):]); i = a.inst[0]; r = a.read(i['th'], i['off'], 0)
        out[names[n]] = r
    missing = set(SPECIES) - set(out)
    if missing: print('Faltan mapas de aparición:', missing)
    return out


def slots_for(s):
    day = ['R'] * 24
    for t in 'FD':
        for a, b in SCHEDULE[s][t]:
            for h in range(a, b): day[h] = t
    runs = []
    for h in range(24):
        if runs and runs[-1][0] == day[h]: runs[-1][2] = h + 1
        else: runs.append([day[h], h, h + 1])
    grp = []
    for c in SEQUENCE[s]:
        if grp and grp[-1][0] == c: grp[-1][1] += 1
        else: grp.append([c, 1])
    assert [r[0] for r in runs] == [g[0] for g in grp], s
    out = []
    for (t, a, b), (_, n) in zip(runs, grp):
        d = (b - a) / n
        out += [[t, round(a + k * d, 2), round(a + (k + 1) * d, 2)] for k in range(n)]
    return out


def to_img(x, z):
    return CAL['ox'] + (x - CAL['x0']) * CAL['sx'], CAL['oz'] + (z - CAL['z0']) * CAL['sz']


B36 = '0123456789abcdefghijklmnopqrstuvwxyz'


def area_shape(a, W, grid):
    """Casillas del área (32 m) en formato compacto: columna y fila mínimas + pares base 36 (dc, df).
    Verifica que la grilla calce exactamente con la caja (Aabb) del área."""
    tiles = a['Tiles']
    cols = [t % W for t in tiles]; rows = [t // W for t in tiles]
    c0, r0 = min(cols), min(rows)
    mn, mx = a['AabbMin'], a['AabbMax']
    g = grid.setdefault('g', {'n': W, 's': (mx[0] - mn[0]) / (max(cols) - c0 + 1), 'x0': mn[0] - c0 * (mx[0] - mn[0]) / (max(cols) - c0 + 1)})
    g.setdefault('z0', mn[2] - r0 * g['s'])
    ok = (abs(g['x0'] + c0 * g['s'] - mn[0]) < 0.5 and abs(g['x0'] + (max(cols) + 1) * g['s'] - mx[0]) < 0.5
          and abs(g['z0'] + r0 * g['s'] - mn[2]) < 0.5 and abs(g['z0'] + (max(rows) + 1) * g['s'] - mx[2]) < 0.5)
    assert ok, ('la grilla no calza con el área', a['key'])
    assert max(cols) - c0 < 36 and max(rows) - r0 < 36, ('área demasiado grande', a['key'])
    return [c0, r0, ''.join(B36[c - c0] + B36[r - r0] for c, r in zip(cols, rows))]


def build_zones(maps):
    out = {'cal': CAL, 'hash': {str(k): v for k, v in HASHES.items()}, 'sp': {}}
    grid = {}
    for s, r in maps.items():
        d = {'slots': slots_for(s)}
        for li, (t, layer) in enumerate(zip('SFDR', r['Layers'])):
            arr = []
            for a in layer['Areas']:
                mn, mx = a['AabbMin'], a['AabbMax']
                cx, cz = round((mn[0] + mx[0]) / 2), round((mn[2] + mx[2]) / 2)
                arr.append([a['key'] & 0xffffffff, cx, cz, a['Size']] + area_shape(a, r['Width'], grid) if li else [a['key'], cx, cz, round(mx[0] - mn[0]), round(mx[2] - mn[2])])
            d[t] = arr
        out['sp'][s] = d
    # forma de las zonas: casilla (c, f) → mundo x = x0 + c·s, z = z0 + f·s
    out['grid'] = {k: round(v, 3) for k, v in grid['g'].items()}
    # ríos aproximados: árbol de expansión mínima sobre las zonas de bebida
    P = np.array(sorted({(z[1], z[2]) for v in out['sp'].values() for z in v['D']}), float)
    px = np.array([to_img(x, z) for x, z in P])
    T = minimum_spanning_tree(cdist(px, px)).tocoo()
    out['riv'] = [[round(px[i, 0], 1), round(px[i, 1], 1), round(px[j, 0], 1), round(px[j, 1], 1)] for i, j, dd in zip(T.row, T.col, T.data) if dd < 30]
    return out


def find_heightmap(ar, zones):
    """Busca entre las texturas BC4 de 2048x2048 la que es el mapa de alturas: las zonas de bebida caen en sus partes bajas."""
    D = np.array(sorted({(z[1], z[2]) for v in zones['sp'].values() for z in v['D']}), float)
    best = (0, None)
    for arc, h, off, sz in ar.entries:
        if sz != 2097280: continue
        head = ar.read(arc, off, 32)
        if head[:4] != b'AVTX': continue
        fmt, w, hh = struct.unpack_from('<IHH', head, 8)
        if (fmt, w, hh) != (80, 2048, 2048): continue
        a = bc4(ar.read(arc, off, sz)[128:], 2048, 2048).astype(np.float32)
        px = ((D[:, 0] + 16384) / 16).astype(int); py = ((D[:, 1] + 16384) / 16).astype(int)
        ok = (px >= 0) & (px < 2048) & (py >= 0) & (py < 2048)
        if ok.mean() < 0.95 or (a[py[ok], px[ok]] == 0).mean() > 0.01: continue
        loc = a - ndimage.uniform_filter(a, 25)
        score = -loc[py[ok], px[ok]].mean()
        if score > best[0]: best = (score, a)
    return best[1]


def render_relief(hm, path, S=3):
    hm = ndimage.gaussian_filter(hm, 1.4)
    W, H = CAL['W'] * S, CAL['H'] * S
    u = (np.arange(W) + .5) / S; v = (np.arange(H) + .5) / S
    x = CAL['x0'] + (u - CAL['ox']) / CAL['sx']; z = CAL['z0'] + (v - CAL['oz']) / CAL['sz']
    X, Z = np.meshgrid((x + 16384) / 16, (z + 16384) / 16)
    h = ndimage.map_coordinates(hm, [Z - .5, X - .5], order=3, mode='nearest')
    gy, gx = np.gradient(h * 12.0, 1 / CAL['sx'] / S)
    az, alt = np.radians(315), np.radians(40)
    slope = np.arctan(np.hypot(gx, gy)); aspect = np.arctan2(-gx, gy)
    hs = np.clip(np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect), 0, 1)
    lo, hi = np.percentile(h, 2), np.percentile(h, 99.5); t = np.clip((h - lo) / (hi - lo), 0, 1)
    stops = np.array([[0, .42, .33, .22], [.18, .55, .42, .27], [.45, .70, .55, .36], [.7, .62, .38, .24], [1, .78, .62, .48]])
    col = np.stack([np.interp(t, stops[:, 0], stops[:, k]) for k in (1, 2, 3)], -1)
    img = np.clip(col * (0.45 + 0.75 * hs[..., None]), 0, 1)
    lev = np.floor(t * 28)
    edge = (np.abs(np.diff(lev, axis=0, prepend=lev[:1])) > 0) | (np.abs(np.diff(lev, axis=1, prepend=lev[:, :1])) > 0)
    img[edge] *= 0.82
    im = Image.fromarray((img * 255).astype('uint8'))
    mask = Image.new('L', (W, H), 0); ImageDraw.Draw(mask).polygon([(a * S, b * S) for a, b in BORDER], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(6))
    out = Image.composite(im, Image.fromarray((img * 255 * 0.35).astype('uint8')), mask)
    ImageDraw.Draw(out).line([(a * S, b * S) for a, b in BORDER + [BORDER[0]]], fill=(255, 236, 214), width=5)
    out.save(path, quality=82)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--game', required=True, help='Carpeta de instalación de theHunterCotW')
    ap.add_argument('--out', default='public', help='Carpeta public/ del proyecto')
    ap.add_argument('--skip-relief', action='store_true')
    a = ap.parse_args()
    ar = Archives(a.game)
    print(f'{len(ar.entries)} archivos en los paquetes del juego')
    maps = spawn_maps(ar)
    zones = build_zones(maps)
    boxes, roads = world.world_objects(ar)
    # caminos en coordenadas de la imagen: [clase, [u0, v0, u1, v1, ...]]  (m principal, d tierra, r rancho, t sendero)
    zones['roads'] = [[c, [round(v, 1) for x, z in pts for v in to_img(x, z)]] for c, pts in roads]
    zones['border'] = [v for p in BORDER for v in p]   # borde de la reserva en coordenadas de la imagen
    print(f'{len(roads)} caminos y {len(boxes)} cuerpos de agua')
    os.makedirs(os.path.join(a.out, 'data'), exist_ok=True)
    zp = os.path.join(a.out, 'data', 'zones.json')
    if os.path.exists(zp):   # los ríos reales los genera tools/rivers.py a partir de capturas: conservarlos
        old = json.load(open(zp))
        if 'rivers' in old: zones['rivers'], zones['riv'] = old['rivers'], old.get('riv', zones.get('riv'))
    with open(os.path.join(a.out, 'data', 'zones.json'), 'w') as f: json.dump(zones, f, separators=(',', ':'))
    print('zones.json listo:', len(zones['sp']), 'especies')
    if not a.skip_relief:
        hm = find_heightmap(ar, zones)
        if hm is None: print('No encontré el mapa de alturas; se mantiene el relieve anterior.')
        else:
            lakes = world.lake_mask(os.path.join(a.out, 'map.jpg'), boxes, to_img)
            rng = world.render_map(hm, lakes, BORDER, CAL, os.path.join(a.out, 'relief.jpg')); print('relief.jpg listo')
            # fondo que llena la pantalla alrededor del mapa (margen limitado por la cobertura del mapa de alturas)
            world.render_map(hm, lakes, BORDER, CAL, os.path.join(a.out, 'relief_bg.jpg'), S=1, pad=PAD, rng=rng, quality=74)
            print('relief_bg.jpg listo')


if __name__ == '__main__':
    main()
