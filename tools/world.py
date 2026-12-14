"""
Cartografía de Goodnight Ranch a partir de los archivos del juego:
  - caminos: worlds/world7/locations/hp_texas/roads_texas.blo (CRoadObject: matriz + puntos de la curva)
  - lagos:   worlds/world7/global/global_lakes.blo (CWaterBox: posición y tamaño de cada cuerpo de agua),
             recortados con el agua azul de public/map.jpg (captura del mapa del juego)
  - relieve: mapa de alturas del juego (ver find_heightmap en cotw_extract.py)
"""
import struct
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw, ImageFilter

LAKES = 'worlds/world7/global/global_lakes.blo'
ROADS = 'worlds/world7/locations/hp_texas/roads_texas.blo'
H_CLASS, H_NAME, H_MAT, H_PTS = 0x1473b179, 0xd31ab684, 0x6ca6d4b9, 0x4070ccc1


def rtpc(b):
    """Lector mínimo de RTPC v1 (contenedor de propiedades del Apex Engine)."""
    assert b[:4] == b'RTPC', 'no es RTPC'

    def val(t, v, raw):
        if t == 1: return v
        if t == 2: return struct.unpack_from('<f', b, raw)[0]
        if t == 3: return b[v:b.index(b'\0', v)].decode('latin1')
        if t in (4, 5, 6): return struct.unpack_from(f'<{t - 2}f', b, v)
        if t == 7: return struct.unpack_from('<9f', b, v)
        if t == 8: return struct.unpack_from('<16f', b, v)
        if t in (9, 10):
            n, = struct.unpack_from('<I', b, v)
            return list(struct.unpack_from(f'<{n}{"I" if t == 9 else "f"}', b, v + 4))
        if t == 11: n, = struct.unpack_from('<I', b, v); return b[v + 4:v + 4 + n]
        if t == 13: return struct.unpack_from('<Q', b, v)[0]
        if t == 14: n, = struct.unpack_from('<I', b, v); return list(struct.unpack_from(f'<{2 * n}I', b, v + 4))
        return None

    def node(p):
        nh, off, npr, nch = struct.unpack_from('<IIHH', b, p)
        props, q = {}, off
        for _ in range(npr):
            h, v, t = struct.unpack_from('<IIB', b, q); q += 9
            props[h] = val(t, v, q - 5)
        q = (q + 3) & ~3
        return {'h': nh, 'p': props, 'c': [node(q + 12 * i) for i in range(nch)]}

    return node(8)


def road_class(name):
    n = name.lower()
    return 'm' if n.startswith('mainroad') else 't' if 'trail' in n else 'r' if 'ranch' in n else 'd'


def world_objects(ar):
    """Cajas de agua [(x, z, tamx, tamz, nivel)] y caminos [(clase, [(x, z), ...])] en coordenadas del mundo."""
    got = ar.find_in_aaf([LAKES, ROADS])
    boxes, roads = [], []
    if LAKES in got:
        for n in rtpc(got[LAKES])['c']:
            m = n['p'].get(H_MAT)
            if m and n['p'].get(H_CLASS) == 'CWaterBox': boxes.append((m[12], m[14], abs(m[0]), abs(m[10]), m[13]))
    if ROADS in got:
        for n in rtpc(got[ROADS])['c']:
            p = n['p']; m = p.get(H_MAT); pts = p.get(H_PTS) or []
            if not m or len(pts) < 8: continue
            P = np.array(pts, float).reshape(-1, 4)
            roads.append((road_class(p.get(H_NAME, '')), [(m[12] + x, m[14] + z) for x, _, z, _ in P]))
    return boxes, roads


def lake_mask(map_jpg, boxes, to_img):
    """Agua azul de la captura del mapa del juego, solo donde el juego tiene un cuerpo de agua; huecos rellenos."""
    im = np.asarray(Image.open(map_jpg).convert('RGB')).astype(float)
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    blue = (b > r + 6) & (b > g - 4) & (b > 30)
    blue = ndimage.binary_opening(blue) | (ndimage.binary_closing(blue) & blue)
    allow = Image.new('L', (im.shape[1], im.shape[0]), 0); d = ImageDraw.Draw(allow)
    for x, z, sx, sz, _ in boxes:   # margen generoso: la caja puede venir como tamaño completo o medio
        (u0, v0), (u1, v1) = to_img(x - sx - 40, z - sz - 40), to_img(x + sx + 40, z + sz + 40)
        d.rectangle([min(u0, u1), min(v0, v1), max(u0, u1), max(v0, v1)], fill=255)
    lab, n = ndimage.label(blue)
    if not n: return blue
    sizes = ndimage.sum(blue, lab, range(1, n + 1))
    inside = ndimage.maximum(np.asarray(allow) > 0, lab, range(1, n + 1))
    keep = np.isin(lab, np.where((sizes >= 6) & inside)[0] + 1)
    keep = ndimage.binary_closing(keep, iterations=2)
    return ndimage.binary_fill_holes(keep)


def render_map(hm, lakes, border, cal, path, S=3, pad=0, rng=None, quality=84):
    """Mapa base: relieve en tonos cálidos con sombreado, curvas de nivel, lagos y borde de la reserva.
    pad: margen extra (px del mapa) alrededor del encuadre 1058x939, para el fondo que llena la pantalla.
    rng: rango de alturas (lo, hi) para que el fondo y el mapa principal usen los mismos colores. Devuelve el rango."""
    W0, H0 = cal['W'], cal['H']
    W, H = round((W0 + 2 * pad) * S), round((H0 + 2 * pad) * S)
    hm = ndimage.gaussian_filter(hm.astype(np.float32), 1.6)
    u = (np.arange(W) + .5) / S - pad; v = (np.arange(H) + .5) / S - pad
    x = cal['x0'] + (u - cal['ox']) / cal['sx']; z = cal['z0'] + (v - cal['oz']) / cal['sz']
    X, Z = np.meshgrid((x + 16384) / 16, (z + 16384) / 16)
    h = ndimage.map_coordinates(hm, [Z - .5, X - .5], order=3, mode='nearest')
    gy, gx = np.gradient(h * 13.0, 1 / cal['sx'] / S)
    az, alt = np.radians(315), np.radians(42)
    slope = np.arctan(np.hypot(gx, gy)); aspect = np.arctan2(-gx, gy)
    hs = np.clip(np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect), 0, 1)
    lo, hi = rng or (np.percentile(h, 2), np.percentile(h, 99.7)); t = np.clip((h - lo) / (hi - lo), 0, 1)
    # llanos claros (durazno) → lomas anaranjadas → cerros rojizos
    stops = np.array([[0, .90, .70, .52], [.25, .88, .62, .42], [.5, .84, .52, .33], [.75, .72, .40, .26], [1, .62, .34, .24]])
    col = np.stack([np.interp(t, stops[:, 0], stops[:, k]) for k in (1, 2, 3)], -1)
    img = np.clip(col * (0.62 + 0.5 * hs[..., None]), 0, 1)
    lev = np.floor(t * 30)
    edge = (np.abs(np.diff(lev, axis=0, prepend=lev[:1])) > 0) | (np.abs(np.diff(lev, axis=1, prepend=lev[:, :1])) > 0)
    img[edge] *= 0.88
    # lagos: máscara de la captura (≈10 m/px) suavizada y escalada, solo dentro del encuadre
    lk = np.zeros((H, W)); p = round(pad * S)
    lk[p:p + round(H0 * S), p:p + round(W0 * S)] = np.asarray(Image.fromarray(lakes.astype(np.uint8) * 255).resize((round(W0 * S), round(H0 * S)), Image.BILINEAR), float)
    L = ndimage.gaussian_filter(lk, S * .8) > 127
    shore = L & ~ndimage.binary_erosion(L, iterations=2)
    img[L] = [.25, .45, .60]; img[shore] = [.17, .32, .45]
    im = Image.fromarray((img * 255).astype('uint8'))
    # fuera de la reserva: el terreno sigue, oscurecido, con un halo cálido junto al borde
    poly = [((a + pad) * S, (b + pad) * S) for a, b in border]
    mask = Image.new('L', (W, H), 0); ImageDraw.Draw(mask).polygon(poly, fill=255)
    M = np.asarray(mask) > 0
    d = ndimage.distance_transform_edt(~M) / S                      # distancia al borde, en px del mapa
    f = 0.42 + 0.16 * np.exp(-d / 25)
    if pad:  # el fondo se desvanece solo en sus extremos, lejos de la reserva
        yy, xx = np.mgrid[0:H, 0:W]
        f = f * np.clip(np.minimum.reduce([xx, W - 1 - xx, yy, H - 1 - yy]) / S / 90, 0, 1) ** 0.8
    grey = img.mean(-1, keepdims=True)
    outside = (img * 0.75 + grey * 0.25) * f[..., None]
    glow = np.exp(-d / 7)[..., None] * 0.18 * np.array([.47, .27, .14])
    dark = np.array([12, 9, 7]) / 255
    outside = np.clip(dark + outside + glow, 0, 1)
    halo = Image.fromarray((outside * 255).astype('uint8'))
    out = Image.composite(im, halo, mask.filter(ImageFilter.GaussianBlur(2)))
    ImageDraw.Draw(out).line(poly + [poly[0]], fill=(255, 232, 205), width=max(2, round(4 * S / 3)), joint='curve')
    out.save(path, quality=quality, optimize=True)
    return lo, hi
