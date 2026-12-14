// Lectura automática de la carpeta de partidas (File System Access API: Chrome y Edge).
const $ = (id) => document.getElementById(id);
const K = 'gnr-folder-v1';
let cfg = { poll: 5 };
try { Object.assign(cfg, JSON.parse(localStorage.getItem(K) || '{}')); } catch (e) {}
const saveCfg = () => { try { localStorage.setItem(K, JSON.stringify(cfg)); } catch (e) {} };

const dbp = new Promise((res) => {
  try {
    const r = indexedDB.open('gnr-fs', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
  } catch (e) { res(null); }
});
async function idb(mode, fn) {
  const d = await dbp; if (!d) return null;
  return new Promise((res) => {
    try { const q = fn(d.transaction('h', mode).objectStore('h')); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }
    catch (e) { res(null); }
  });
}

const tm = (ms) => (ms ? new Date(ms).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`; };

const S = { root: null, dir: null, ap: 0, pi: 0, last: 0, timer: null, tick: null };

async function hasFile(dir, name) { try { await dir.getFileHandle(name); return true; } catch (e) { return false; } }

// Acepta la carpeta "Saves" o directamente la del Steam ID.
async function resolveDir(root) {
  if (await hasFile(root, 'animal_population_22')) return root;
  let best = null;
  for await (const [name, h] of root.entries()) {
    if (h.kind !== 'directory') continue;
    try {
      const f = await (await h.getFileHandle('animal_population_22')).getFile();
      if (!best || f.lastModified > best.m) best = { h, m: f.lastModified };
    } catch (e) {}
  }
  return best && best.h;
}

async function readIfChanged(force) {
  const files = [];
  for (const [k, name] of [['ap', 'animal_population_22'], ['pi', 'playerinformation_adf'], ['nz', 'found_need_zones_adf']]) {
    try {
      const f = await (await S.dir.getFileHandle(name)).getFile();
      if (force || f.lastModified !== S[k]) files.push([k, f]);
    } catch (e) {}
  }
  S.last = Date.now();
  if (!files.length) return;
  const buf = await Promise.all(files.map(async ([k, f]) => [k, new File([await f.arrayBuffer()], f.name, { lastModified: f.lastModified })]));
  const ok = await window.GNR.loadFiles(buf.map((x) => x[1]), { noStore: true, keepSel: true, silent: true }).catch(() => 0);
  if (ok) {
    for (const [k, f] of buf) S[k] = f.lastModified;
    document.dispatchEvent(new Event('gnr-files'));
  }
}

function status() {
  const el = $('fStat'); if (!el) return;
  el.innerHTML = S.dir
    ? `Leyendo <b>${escapeHtml(S.dir.name)}</b><br>Manadas guardadas a las <b>${tm(S.ap)}</b> · posición a las <b>${tm(S.pi)}</b><br><span class="mute">Última revisión ${S.last ? ago(S.last) : '—'}</span>`
    : '<span class="mute">Conecta tu carpeta de partidas una vez y la app la leerá sola cada pocos segundos.</span>';
}
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const msg = (t) => { const m = $('fMsg'); if (m) m.textContent = t; };

function schedule() {
  clearInterval(S.timer); clearInterval(S.tick);
  if (!S.dir) return;
  S.timer = setInterval(() => readIfChanged().catch(() => {}), cfg.poll * 1000);
  S.tick = setInterval(status, 1000);
}

async function start(root) {
  S.root = root;
  S.dir = await resolveDir(root);
  if (!S.dir) { msg('En esa carpeta no está animal_population_22. Elige la carpeta Saves o la de tu Steam ID.'); status(); return; }
  msg('');
  $('fGo').textContent = 'Cambiar carpeta';
  const sc = $('saveCard'); if (sc) sc.open = false; // con lectura automática no hace falta cargar a mano
  await readIfChanged(true);
  status(); schedule();
}

export async function initFolder() {
  const card = $('appCard');
  card.hidden = false;
  if (!('showDirectoryPicker' in window)) {
    if (navigator.brave) {
      const flag = 'brave://flags/#file-system-access-api';
      card.innerHTML = `<h3>Lectura automática</h3><p class="mute" style="font-size:14px;margin:0 0 8px">Brave trae desactivada la lectura de carpetas. Para que la app lea tu partida sola cada pocos segundos:</p>
        <ol style="font-size:14px;margin:0 0 8px;padding-left:20px"><li>Copia esta dirección y ábrela en una pestaña nueva.</li><li>Cambia <b>File System Access API</b> a <b>Enabled</b> y pulsa <b>Relaunch</b>.</li></ol>
        <div class="row"><input type="text" readonly value="${flag}" id="fFlag" style="flex:1;font-size:13px"><button type="button" id="fCopy">Copiar</button></div>
        <p class="msg" id="fMsg">Mientras tanto, los archivos cargados a mano no se actualizan solos: vuelve a cargarlos.</p>`;
      $('fCopy').onclick = async () => { try { await navigator.clipboard.writeText(flag); msg('Copiado. Pégalo en una pestaña nueva.'); } catch (e) { $('fFlag').select(); } };
      return;
    }
    card.innerHTML = '<h3>Lectura automática</h3><p class="mute" style="font-size:14px;margin:0">Tu navegador no permite leer carpetas. Abre la app en <b>Chrome</b> o <b>Edge</b> para que lea tu partida sola; mientras tanto, carga los archivos a mano.</p>';
    return;
  }
  card.innerHTML = `<h3>Lectura automática</h3>
    <div id="fStat" style="font-size:14px"></div>
    <div class="row" style="margin-top:8px"><button type="button" id="fGo" style="background:var(--acc);color:#fff;border-color:var(--acc)">Conectar carpeta de partidas</button>
    <label class="row" style="font-size:14px;gap:6px">Leer cada <select id="fPoll" style="width:auto;min-height:36px;padding:4px 8px"><option value="3">3 s</option><option value="5">5 s</option><option value="10">10 s</option><option value="30">30 s</option></select></label></div>
    <details style="margin-top:8px;font-size:14px"><summary>¿Qué carpeta elijo?</summary><span class="mute">La carpeta <b>Saves</b> (o la de tu Steam ID dentro de ella): Documentos\\Avalanche Studios\\COTW\\Saves. Si tus Documentos están en OneDrive, está en OneDrive\\Documentos.</span></details>
    <p class="msg" id="fMsg"></p>`;
  $('fPoll').value = String(cfg.poll);
  $('fPoll').onchange = (e) => { cfg.poll = +e.target.value; saveCfg(); schedule(); };
  $('fGo').onclick = async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'cotw-saves', mode: 'read' });
      await idb('readwrite', (s) => s.put(h, 'root'));
      await start(h);
    } catch (e) { if (e && e.name !== 'AbortError') msg('No pude abrir la carpeta: ' + (e.message || e)); }
  };
  status();
  const saved = await idb('readonly', (s) => s.get('root'));
  if (saved) {
    let p = 'prompt';
    try { p = await saved.queryPermission({ mode: 'read' }); } catch (e) {}
    if (p === 'granted') await start(saved).catch(() => {});
    else {
      $('fGo').textContent = 'Reanudar lectura de ' + saved.name;
      $('fGo').onclick = async () => {
        try { if ((await saved.requestPermission({ mode: 'read' })) === 'granted') await start(saved); }
        catch (e) { msg('No se pudo reanudar: ' + (e.message || e)); }
        $('fGo').onclick = null; initFolder();
      };
    }
  }
}
