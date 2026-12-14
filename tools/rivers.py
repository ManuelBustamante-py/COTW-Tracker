"""
Ríos reales de Goodnight Ranch a partir de capturas de pantalla del mapa del juego.

Los archivos del juego no traen los ríos como trazados (sí los caminos y los lagos), y la captura
pequeña public/map.jpg es demasiado oscura y comprimida. Este script usa capturas a pantalla completa
(1920x1080, PNG) del mapa del juego con zoom, tomadas recorriendo la reserva:

  1. alinea cada captura con los caminos reales del juego (zones.json → roads): busca la escala y el
     desplazamiento en que las líneas negras de la captura coinciden con los caminos;
  2. arma un mosaico en coordenadas de la imagen del mapa (4 px por px) y cuenta, por píxel, en cuántas
     capturas se ve azul de río;
  3. saca el eje de cada río (esqueleto), une los cortes cortos siguiendo el azul tenue y lo simplifica.

Escribe en zones.json:
  rivers: [[ancho, [u0, v0, u1, v1, ...]], ...]   (coordenadas de la imagen del mapa 1058x939)
  riv:    los tramos aproximados antiguos, solo donde las capturas no llegan

Uso:
  python tools/rivers.py --captures CARPETA_CON_PNG [--out public]
"""
import argparse, glob, json, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, signal
from skimage.morphology import skeletonize, remove_small_objects, remove_small_holes
from skimage.graph import route_through_array

R = 4                                   # px del mosaico por px de la imagen del mapa
SW, SH = 1920, 1080


def ui_mask():
    """Zona de la pantalla donde se ve el mapa (sin menú, barras ni paneles del juego)."""
    m = np.ones((SH, SW), bool)
    m[:60] = 0; m[1015:] = 0; m[:, :250] = 0; m[:520, 1570:] = 0; m[900:, 1680:] = 0
    return m


VM = ui_mask()


def road_mask(a):
    lum = a.mean(-1)
    return (lum < 45) & (lum < ndimage.gaussian_filter(lum, 4) - 18) & VM


def render_roads(roads, k, f):
    W, H = int(1058 * k / f) + 4, int(939 * k / f) + 4
    im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im)
    for r in roads: d.line([tuple(p) for p in r * k / f], fill=255, width=1)
    return np.asarray(im, float) / 255


def match(F, roads, k, f):
    Rr = render_roads(roads, k, f)
    c = signal.fftconvolve(F, Rr[::-1, ::-1], mode='full')
    i = np.unravel_index(np.argmax(c), c.shape)
    return c[i] / (Rr.sum() ** .5 + 1), (i[1] - (Rr.shape[1] - 1)) * f, (i[0] - (Rr.shape[0] - 1)) * f


def register(fn, roads):
    """Escala k y desplazamiento t tales que pantalla = imagen_del_mapa * k + t. q = calidad 0..1."""
    a = np.asarray(Image.open(fn).convert('RGB')).astype(float)
    if a.shape[:2] != (SH, SW): return None
    M = road_mask(a)
    if M.sum() < 800: return None
    F1 = ndimage.gaussian_filter(M.astype(float), 1.2)
    F4 = ndimage.gaussian_filter(M.astype(float), 1.5)[::4, ::4]
    k = max((match(F4, roads, k, 4) + (k,) for k in np.geomspace(0.5, 8, 36)), key=lambda t: t[0])[3]
    k = max((match(F1[::2, ::2], roads, kk, 2) + (kk,) for kk in k * np.geomspace(.93, 1.07, 15)), key=lambda t: t[0])[3]
    sc, tx, ty, k = max((match(F1, roads, kk, 1) + (kk,) for kk in k * np.geomspace(.985, 1.015, 7)), key=lambda t: t[0])
    D = ndimage.distance_transform_edt(~M)
    pts = np.vstack([np.c_[np.interp(np.linspace(0, len(r) - 1, len(r) * 8), np.arange(len(r)), r[:, 0]),
                           np.interp(np.linspace(0, len(r) - 1, len(r) * 8), np.arange(len(r)), r[:, 1])] for r in roads]) * k + [tx, ty]
    ok = (pts[:, 0] >= 0) & (pts[:, 0] < SW) & (pts[:, 1] >= 0) & (pts[:, 1] < SH)
    pts = pts[ok].astype(int); pts = pts[VM[pts[:, 1], pts[:, 0]]]
    q = float((D[pts[:, 1], pts[:, 0]] <= 3).mean()) if len(pts) > 50 else 0
    return dict(k=float(k), tx=float(tx), ty=float(ty), q=q)


def mosaic(reg):
    W, H = 1058 * R, 939 * R
    obs = np.zeros((H, W), np.float32); blue = np.zeros((H, W), np.float32)
    used = 0
    for fn, r in sorted(reg.items()):
        if not r or r['q'] < 0.55 or r['k'] < 1.9: continue      # sin zoom o mal alineada
        a = np.asarray(Image.open(fn).convert('RGB')).astype(np.float32)
        rr, gg, bb = a[..., 0], a[..., 1], a[..., 2]
        lum = (rr + gg + bb) / 3; sat = a.max(-1) - a.min(-1)
        # azul de río: más azul que rojo (también bajo la niebla, donde todo es oscuro); sin textos blancos
        B = (bb - rr > -3) & (bb > gg - 4) & (lum > 20) & ~((lum > 140) & (sat < 30))
        k, tx, ty = r['k'], r['tx'], r['ty']
        x0, x1 = max(0, int(-tx / k * R)), min(W, int((SW - tx) / k * R) + 1)
        y0, y1 = max(0, int(-ty / k * R)), min(H, int((SH - ty) / k * R) + 1)
        if x1 <= x0 or y1 <= y0: continue
        yy, xx = np.mgrid[y0:y1, x0:x1]
        sx = ((xx + .5) / R * k + tx).astype(int); sy = ((yy + .5) / R * k + ty).astype(int)
        ok = (sx >= 0) & (sx < SW) & (sy >= 0) & (sy < SH)
        sx = np.clip(sx, 0, SW - 1); sy = np.clip(sy, 0, SH - 1); ok &= VM[sy, sx]
        obs[y0:y1, x0:x1] += ok; blue[y0:y1, x0:x1] += ok & B[sy, sx]
        used += 1
    return obs, blue, used


def dp(p, e):
    if len(p) < 3: return p
    a, b = p[0], p[-1]; v = b - a; n = np.hypot(*v) or 1
    d = np.abs(v[0] * (p[:, 1] - a[1]) - v[1] * (p[:, 0] - a[0])) / n; i = d.argmax()
    return np.vstack([dp(p[:i + 1], e)[:-1], dp(p[i:], e)]) if d[i] > e else np.array([a, b])


def smooth(a, k=3):
    if len(a) < 2 * k + 1: return a
    out = a.copy()
    for i in range(k, len(a) - k): out[i] = a[i - k:i + k + 1].mean(0)
    return out


def rivers(obs, blue):
    frac = np.where(obs > 0, blue / np.maximum(obs, 1), 0)
    B = frac > 0.45
    B = ndimage.binary_closing(B, iterations=2)
    B = remove_small_holes(B, max_size=60)
    B = remove_small_objects(B, max_size=150)
    lake = ndimage.binary_dilation(ndimage.binary_opening(B, structure=np.ones((3, 3)), iterations=8), iterations=3)
    dist = ndimage.distance_transform_edt(B)
    sk = skeletonize(B) & ~lake
    # unir cortes: de cada extremo suelto al tramo vecino más cercano, por el camino más azul
    fs = ndimage.gaussian_filter(frac, 1.5); cost = 1 / (fs + 0.03); cost[obs == 0] = 1e3; cost[lake] = 4
    for _ in range(2):
        lab, _n = ndimage.label(sk, structure=np.ones((3, 3)))
        nbc = ndimage.convolve(sk.astype(int), np.ones((3, 3), int), mode='constant') - 1
        for y, x in np.argwhere(sk & (nbc == 1)):
            r = 70; y0, y1, x0, x1 = max(0, y - r), min(sk.shape[0], y + r + 1), max(0, x - r), min(sk.shape[1], x + r + 1)
            win = lab[y0:y1, x0:x1]
            cand = np.argwhere((win > 0) & (win != lab[y, x]))
            if not len(cand): continue
            dd = np.hypot(cand[:, 0] + y0 - y, cand[:, 1] + x0 - x); t = cand[dd.argmin()]
            path, _c = route_through_array(cost[y0:y1, x0:x1], (y - y0, x - x0), tuple(t), fully_connected=True, geometric=True)
            path = np.array(path)
            if len(path) > 1.7 * dd.min() + 6 or fs[path[:, 0] + y0, path[:, 1] + x0].mean() < 0.16: continue
            sk[path[:, 0] + y0, path[:, 1] + x0] = True
    sk = skeletonize(ndimage.binary_dilation(sk)) & ~ndimage.binary_erosion(lake, iterations=2)
    # esqueleto → polilíneas, cortadas en extremos y confluencias
    nbr = ndimage.convolve(sk.astype(int), np.ones((3, 3), int), mode='constant') - 1
    nodes = sk & (nbr != 2); pix = set(zip(*np.nonzero(sk))); seen = set(); polys = []

    def nb(q):
        y, x = q
        return [(y + dy, x + dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if (dy or dx) and (y + dy, x + dx) in pix]

    def walk(a, b):
        path = [a, b]; seen.add(frozenset((a, b)))
        while not nodes[path[-1]]:
            nx = [q for q in nb(path[-1]) if q != path[-2] and frozenset((path[-1], q)) not in seen]
            if not nx: break
            nx.sort(key=lambda q: abs(q[0] - path[-1][0]) + abs(q[1] - path[-1][1]))   # ortogonales primero
            seen.add(frozenset((path[-1], nx[0]))); path.append(nx[0])
        return path

    for s in zip(*np.nonzero(nodes)):
        for q in nb(s):
            if frozenset((s, q)) not in seen: polys.append(walk(s, q))
    for p in list(pix):                         # anillos sin extremos ni confluencias
        for q in nb(p):
            if frozenset((p, q)) not in seen and not nodes[p]: polys.append(walk(p, q))
    out = []
    for p in polys:
        if len(p) < 10: continue
        w = float(np.median(dist[tuple(np.array(p).T)])) * 2 / R
        a = dp(smooth(np.array(p, float)[:, ::-1]), 1.2) / R
        out.append([round(w, 1), [round(float(v), 1) for v in a.ravel()]])
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--captures', required=True, help='Carpeta con capturas PNG del mapa del juego (1920x1080)')
    ap.add_argument('--out', default='public')
    a = ap.parse_args()
    zpath = os.path.join(a.out, 'data', 'zones.json')
    Z = json.load(open(zpath))
    roads = [np.array(r[1]).reshape(-1, 2) for r in Z['roads']]
    cache = os.path.join(a.captures, 'reg.json')
    reg = json.load(open(cache)) if os.path.exists(cache) else {}
    for fn in sorted(glob.glob(os.path.join(a.captures, '*.png'))):
        key = os.path.basename(fn)
        if key not in reg:
            reg[key] = register(fn, roads); print(key, reg[key], flush=True)
    json.dump(reg, open(cache, 'w'), indent=1)
    obs, blue, used = mosaic({os.path.join(a.captures, k): v for k, v in reg.items()})
    print(f'{used} capturas alineadas; cubren el {100 * (obs > 0).mean():.0f}% del encuadre')
    Z['rivers'] = rivers(obs, blue)
    # tramos aproximados antiguos: solo donde no hay capturas
    cov = ndimage.binary_dilation(obs > 0, iterations=4 * R)
    def seen_at(u, v):
        y, x = int(v * R), int(u * R)
        return 0 <= y < cov.shape[0] and 0 <= x < cov.shape[1] and cov[y, x]
    if 'riv' in Z:
        Z['riv'] = [s for s in Z['riv'] if not (seen_at(s[0], s[1]) or seen_at(s[2], s[3]))]
    json.dump(Z, open(zpath, 'w'), separators=(',', ':'))
    print(len(Z['rivers']), 'ríos;', len(Z.get('riv', [])), 'tramos aproximados donde faltan capturas')


if __name__ == '__main__':
    main()
