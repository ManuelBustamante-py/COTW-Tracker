"""
Marcador: pone un punto del COTW Tracker en el mapa del juego.

Cómo se usa:
  1. En la app copia un punto (botón de copiar en la ficha de la manada, o clic derecho > Copiar coordenadas).
     También sirve escribir y copiar "-6942 8999".
  2. En el juego abre el mapa (M).
  3. Pulsa F8. El script mueve el cursor a dos puntos y lee las coordenadas de la esquina inferior derecha
     del mapa (OCR de Windows) para calibrarse, arrastra el mapa si el destino no se ve, deja el cursor
     sobre el punto y hace clic para poner el marcador.
  Ctrl+C en esta ventana para salir.

Opciones:
  --tecla F8           tecla para marcar (F1..F12)
  --boton izquierdo    botón con el que el juego pone el marcador (izquierdo o derecho)
  --solo-mover         no hace clic: solo deja el cursor sobre el punto (para probar)
  --probar CAPTURA.png lee las coordenadas de una captura y termina (para comprobar el OCR)

Solo lee la pantalla y mueve el ratón mientras trabaja tras pulsar la tecla; no lee ni modifica el juego.
"""
import argparse, asyncio, ctypes, re, sys, time, winsound
from ctypes import wintypes
from PIL import Image, ImageGrab
from winrt.windows.media.ocr import OcrEngine
from winrt.windows.graphics.imaging import SoftwareBitmap, BitmapPixelFormat, BitmapAlphaMode
from winrt.windows.storage.streams import DataWriter
from winrt.windows.globalization import Language

for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(errors='replace')        # consolas sin UTF-8: no fallar por un acento
    except Exception: pass
user32 = ctypes.windll.user32
try: ctypes.windll.shcore.SetProcessDpiAwareness(2)      # coordenadas en píxeles reales de la pantalla
except Exception: user32.SetProcessDPIAware()

# ---------------- pantalla, ratón y portapapeles ----------------
SW, SH = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
# zona del texto de coordenadas (abajo a la derecha) y zona segura del mapa (sin menús ni paneles),
# como fracción de la pantalla; medidas en 1920x1080
COORD_BOX = (0.833, 0.847, 0.995, 0.935)
SAFE = (0.16, 0.10, 0.80, 0.88)
MOUSEEVENTF_MOVE, LDOWN, LUP, RDOWN, RUP = 0x0001, 0x0002, 0x0004, 0x0008, 0x0010


def move(x, y):
    user32.SetCursorPos(int(round(x)), int(round(y)))
    user32.mouse_event(MOUSEEVENTF_MOVE, 1, 0, 0, 0); user32.mouse_event(MOUSEEVENTF_MOVE, -1, 0, 0, 0)   # que el juego note el movimiento


def click(button):
    d, u = (LDOWN, LUP) if button == 'izquierdo' else (RDOWN, RUP)
    user32.mouse_event(d, 0, 0, 0, 0); time.sleep(0.06); user32.mouse_event(u, 0, 0, 0, 0)


def drag(x0, y0, x1, y1, steps=24):
    move(x0, y0); time.sleep(0.08); user32.mouse_event(LDOWN, 0, 0, 0, 0); time.sleep(0.08)
    for i in range(1, steps + 1):
        move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); time.sleep(0.012)
    time.sleep(0.08); user32.mouse_event(LUP, 0, 0, 0, 0); time.sleep(0.25)


def clipboard_text():
    CF_UNICODETEXT = 13
    user32.GetClipboardData.restype = ctypes.c_void_p
    k32 = ctypes.windll.kernel32; k32.GlobalLock.restype = ctypes.c_void_p; k32.GlobalLock.argtypes = [ctypes.c_void_p]
    if not user32.OpenClipboard(None): return ''
    try:
        h = user32.GetClipboardData(CF_UNICODETEXT)
        if not h: return ''
        p = k32.GlobalLock(h)
        try: return ctypes.wstring_at(p)
        finally: k32.GlobalUnlock(ctypes.c_void_p(h))
    finally: user32.CloseClipboard()


def parse_target(t):
    """'X -6942, Z 8999' · '-6942 8999' · '-6942.5, 8999.1' → (x, z)"""
    n = re.findall(r'-?\d+(?:[.,]\d+)?', t.replace('−', '-'))
    if len(n) < 2: return None
    return float(n[0].replace(',', '.')), float(n[1].replace(',', '.'))


# ---------------- OCR de las coordenadas del mapa ----------------
ENGINE = OcrEngine.try_create_from_language(Language('en-US')) or OcrEngine.try_create_from_user_profile_languages()


async def _ocr(img):
    img = img.convert('RGBA'); w, h = img.size
    dw = DataWriter(); dw.write_bytes(img.tobytes())
    sb = SoftwareBitmap.create_copy_from_buffer(dw.detach_buffer(), BitmapPixelFormat.RGBA8, w, h, BitmapAlphaMode.PREMULTIPLIED)
    return (await ENGINE.recognize_async(sb)).text


def read_coords(img=None):
    """Coordenadas X, Z del cursor según el texto del mapa del juego (None si no se leen)."""
    if img is None:
        a, b, c, d = COORD_BOX
        img = ImageGrab.grab(bbox=(int(SW * a), int(SH * b), int(SW * c), int(SH * d)), all_screens=False)
    else:
        W, H = img.size; a, b, c, d = COORD_BOX; img = img.crop((int(W * a), int(H * b), int(W * c), int(H * d)))
    img = img.resize((img.width * 2, img.height * 2), Image.LANCZOS)
    t = asyncio.run(_ocr(img))
    # el juego muestra siempre 3 decimales; el OCR a veces mete espacios dentro del número
    num = r'(-? ?\d(?: ?\d)*\. ?\d ?\d ?\d)'
    m = re.search(num + r'\s*,\s*' + num, t)
    return tuple(float(g.replace(' ', '')) for g in m.groups()) if m else None


def read_at(x, y, tries=3):
    for _ in range(tries):
        move(x, y); time.sleep(0.18)
        c = read_coords()
        if c: return c
    return None


# ---------------- calibración y marcado ----------------
def calibrate():
    """Escala y origen del mapa en pantalla: pantalla = p1 + (mundo − w1) · s. Devuelve (p1, w1, sx, sz) o None."""
    p1, p2 = (SW * .42, SH * .40), (SW * .60, SH * .66)
    w1, w2 = read_at(*p1), read_at(*p2)
    if not w1 or not w2 or abs(w2[0] - w1[0]) < 1 or abs(w2[1] - w1[1]) < 1: return None
    sx, sz = (p2[0] - p1[0]) / (w2[0] - w1[0]), (p2[1] - p1[1]) / (w2[1] - w1[1])
    if sx <= 0 or sz <= 0 or abs(sx / sz - 1) > .15: return None   # el mapa es norte arriba y escala uniforme
    return p1, w1, sx, sz


def to_screen(cal, x, z):
    (px, py), (wx, wz), sx, sz = cal
    return px + (x - wx) * sx, py + (z - wz) * sz


def safe(x, y):
    a, b, c, d = SAFE
    return SW * a <= x <= SW * c and SH * b <= y <= SH * d


def place(target, button, only_move):
    x, z = target
    print(f'→ Destino X {x:.0f}, Z {z:.0f}')
    cal = calibrate()
    if not cal: return print('  No pude leer las coordenadas del mapa. ¿Está abierto el mapa del juego y el cursor sobre él?')
    for _ in range(8):                                   # arrastrar el mapa hasta que el destino quede a la vista
        tx, ty = to_screen(cal, x, z)
        if safe(tx, ty): break
        cx, cy = SW * .48, SH * .50
        dx, dy = max(-SW * .3, min(SW * .3, cx - tx)), max(-SH * .3, min(SH * .3, cy - ty))
        drag(cx - dx / 2, cy - dy / 2, cx + dx / 2, cy + dy / 2)
        new = calibrate()
        if not new: return print('  Perdí la lectura de coordenadas al mover el mapa.')
        if abs(to_screen(new, x, z)[0] - tx) < 2 and abs(to_screen(new, x, z)[1] - ty) < 2:
            return print('  El mapa no se mueve al arrastrar. Aléjalo con la rueda del ratón y vuelve a pulsar la tecla.')
        cal = new
    else:
        return print('  El destino queda fuera del mapa visible.')
    tx, ty = to_screen(cal, x, z)
    got = read_at(tx, ty)                                 # comprobar y corregir una vez
    if got:
        (_, _), (_, _), sx, sz = cal
        tx += (x - got[0]) * sx; ty += (z - got[1]) * sz
        move(tx, ty); time.sleep(.15); got = read_coords() or got
    err = ((got[0] - x) ** 2 + (got[1] - z) ** 2) ** .5 if got else None
    if only_move:
        print(f'  Cursor sobre el punto (error {err:.0f} m).' if err is not None else '  Cursor sobre el punto.'); return
    click(button)
    winsound.Beep(1200, 90)
    print(f'  Marcador puesto (error {err:.0f} m).' if err is not None else '  Marcador puesto.')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--tecla', default='F8')
    ap.add_argument('--boton', default='izquierdo', choices=['izquierdo', 'derecho'])
    ap.add_argument('--solo-mover', action='store_true')
    ap.add_argument('--probar', metavar='CAPTURA')
    a = ap.parse_args()
    if a.probar:
        print(read_coords(Image.open(a.probar).convert('RGB'))); return
    m = re.fullmatch(r'[Ff](\d{1,2})', a.tecla)
    if not m or not 1 <= int(m.group(1)) <= 12: sys.exit('Usa una tecla F1..F12')
    vk = 0x6F + int(m.group(1))
    print(f'Marcador listo. Copia un punto en la app, abre el mapa del juego y pulsa {a.tecla.upper()}. Ctrl+C para salir.')
    # Se lee el estado de la tecla en vez de RegisterHotKey: con el juego en primer plano los atajos globales no llegan.
    user32.GetAsyncKeyState.restype = ctypes.c_short
    down = True                                            # no disparar si la tecla ya estaba pulsada al arrancar
    try:
        while True:
            now = bool(user32.GetAsyncKeyState(vk) & 0x8000)
            if now and not down:
                winsound.Beep(1200, 60)
                print(f'{a.tecla.upper()} detectada.')
                t = parse_target(clipboard_text())
                if not t: print('  El portapapeles no tiene coordenadas (copia un punto en la app).'); winsound.Beep(400, 200)
                else:
                    try: place(t, a.boton, a.solo_mover)
                    except Exception as e: print('  Error:', e)
                while user32.GetAsyncKeyState(vk) & 0x8000: time.sleep(0.03)   # esperar a que se suelte
                now = False
            down = now
            time.sleep(0.02)
    except KeyboardInterrupt:
        print('Cerrado.')

if __name__ == '__main__':
    main()
