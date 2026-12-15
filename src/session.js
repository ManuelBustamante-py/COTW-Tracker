// Sesiones compartidas en tiempo real con Supabase Realtime (broadcast + presence).
// No necesita tablas: solo la URL y la clave pública (anon) del proyecto en el .env.
import { createClient } from '@supabase/supabase-js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#e8662a', '#2a8bd6', '#d6336c', '#2e9e4f', '#9b6fd6', '#e0a100', '#14b8a6', '#f43f5e'];
const CHUNK = 30000;
const LIVE_CHUNK = 24000;
const LIVE_MAX_CHUNKS = 64;
const LIVE_MAX_BYTES = LIVE_CHUNK * LIVE_MAX_CHUNKS;

const K = 'gnr-session-v1';
const ACTIVE_SESSION_KEY = 'gnr-active-session-v1';
let me = { id: Math.random().toString(36).slice(2, 10), name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] };
try { Object.assign(me, JSON.parse(localStorage.getItem(K) || '{}')); } catch (e) {}
const saveMe = () => { try { localStorage.setItem(K, JSON.stringify(me)); } catch (e) {} };

function loadActiveSession() {
  let saved;
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    saved = JSON.parse(raw);
  } catch (error) {
    console.error('No se pudo leer la sesión guardada:', error);
    return null;
  }
  if (!saved || typeof saved.code !== 'string' || !/^[A-Z0-9]{4,8}$/i.test(saved.code) || typeof saved.host !== 'boolean') {
    try { localStorage.removeItem(ACTIVE_SESSION_KEY); } catch (error) { console.error('No se pudo borrar la sesión guardada inválida:', error); }
    return null;
  }
  return { code: saved.code.toUpperCase(), host: saved.host };
}

function saveActiveSession(code, host) {
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify({ code, host }));
    return true;
  } catch (error) {
    console.error('No se pudo guardar la sesión para restaurarla al recargar:', error);
    return false;
  }
}

function clearActiveSession() {
  try {
    localStorage.removeItem(ACTIVE_SESSION_KEY);
    return true;
  } catch (error) {
    console.error('No se pudo borrar la sesión guardada al salir:', error);
    return false;
  }
}

const S = { sb: null, ch: null, ready: false, code: null, host: false, peers: {}, marks: [], incoming: {}, incomingLive: new Map(), sentPop: 0, myPos: null, lastClock: '', lastLiveSnapshot: null, lastLiveReceivedAt: 0, sendingLive: false, pendingLiveSnapshot: null };
let lastBroadcastErrorAt = 0;

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const send = (event, payload) => {
  const channel = S.ch;
  if (!channel || !S.ready) return null;
  const isConnected = S.sb?.realtime.isConnected() && channel.state === 'joined';
  const delivery = isConnected
    ? channel.send({ type: 'broadcast', event, payload })
    : channel.httpSend(event, payload).then((result) => {
      if (!result.success) throw new Error(`HTTP ${result.status}: ${result.error}`);
      return 'ok';
    });
  return Promise.resolve(delivery).catch((error) => {
    if (Date.now() - lastBroadcastErrorAt > 5000) {
      lastBroadcastErrorAt = Date.now();
      console.error(`No se pudo enviar "${event}" en la sesión:`, error);
    }
    if (S.ch === channel) msg('No se pudo enviar una actualización de la sesión.');
    return 'error';
  });
};
const msg = (t) => { const m = $('sMsg'); if (m) m.textContent = t; };

function cleanLiveSnapshot(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.animals) || value.animals.length > 5000) return null;
  const animals = value.animals.filter((animal) => (
    animal
    && Number.isInteger(animal.id)
    && typeof animal.species === 'string'
    && animal.species.length <= 80
    && Number.isFinite(animal.x)
    && Number.isFinite(animal.y)
    && Number.isFinite(animal.z)
  )).map((animal) => ({
    id: animal.id,
    species: animal.species,
    x: animal.x,
    y: animal.y,
    z: animal.z,
    weight: Number.isFinite(animal.weight) ? animal.weight : 0,
    score: Number.isFinite(animal.score) ? animal.score : 0,
    fallen: animal.fallen === true,
  }));
  const p = value.player;
  const player = p
    && Number.isFinite(p.x)
    && Number.isFinite(p.y)
    && Number.isFinite(p.z)
    ? {
      x: p.x,
      y: p.y,
      z: p.z,
      updated: Number.isFinite(p.updated)
        ? p.updated
        : Number.isFinite(value.updated) ? value.updated : Math.floor(Date.now() / 1000),
    }
    : null;
  return {
    ok: value.ok !== false,
    count: animals.length,
    updated: Number.isFinite(value.updated) ? value.updated : Math.floor(Date.now() / 1000),
    animals,
    player,
    fallStateAuthoritative: value.fallStateAuthoritative === true,
    player_error: typeof value.player_error === 'string' ? value.player_error.slice(0, 200) : '',
    error: typeof value.error === 'string' ? value.error.slice(0, 200) : '',
  };
}

async function encodeLiveSnapshot(snapshot) {
  const raw = new TextEncoder().encode(JSON.stringify(snapshot));
  if (typeof CompressionStream === 'function') {
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    if (compressed.length < raw.length) return { encoding: 'gzip', data: b64(compressed) };
  }
  return { encoding: 'identity', data: b64(raw) };
}

async function broadcastLiveSnapshot(snapshot) {
  const channel = S.ch;
  const encoded = await encodeLiveSnapshot(snapshot);
  const total = Math.ceil(encoded.data.length / LIVE_CHUNK);
  if (total > LIVE_MAX_CHUNKS) {
    msg('La lectura en vivo es demasiado grande para compartirla.');
    return;
  }
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const sentAt = Date.now();
  for (let index = 0; index < total; index++) {
    if (channel !== S.ch || !S.ready) return;
    const result = await send('live-snapshot', {
      id,
      index,
      total,
      encoding: encoded.encoding,
      sentAt,
      data: encoded.data.slice(index * LIVE_CHUNK, (index + 1) * LIVE_CHUNK),
    });
    if (result !== 'ok') return;
    if (index + 1 < total) await new Promise((resolve) => setTimeout(resolve, 70));
  }
}

async function sendLiveSnapshot(snapshot) {
  if (!S.code || !S.host || !S.ready || !S.ch) return;
  if (S.sendingLive) {
    S.pendingLiveSnapshot = snapshot;
    return;
  }
  S.sendingLive = true;
  let next = snapshot;
  try {
    while (next && S.code && S.host && S.ready) {
      await broadcastLiveSnapshot(next);
      next = S.pendingLiveSnapshot;
      S.pendingLiveSnapshot = null;
    }
  } catch (error) {
    S.pendingLiveSnapshot = null;
    throw error;
  } finally {
    S.sendingLive = false;
  }
}

function receiveLiveChunk(payload) {
  if (
    !payload
    || typeof payload.id !== 'string'
    || !Number.isInteger(payload.index)
    || !Number.isInteger(payload.total)
    || payload.total < 1
    || payload.total > LIVE_MAX_CHUNKS
    || payload.index < 0
    || payload.index >= payload.total
    || !Number.isFinite(payload.sentAt)
    || !['gzip', 'identity'].includes(payload.encoding)
    || typeof payload.data !== 'string'
    || payload.data.length > LIVE_CHUNK
  ) return;

  const now = Date.now();
  for (const [id, box] of S.incomingLive) {
    if (now - box.startedAt > 10000) S.incomingLive.delete(id);
  }
  let box = S.incomingLive.get(payload.id);
  if (!box) {
    while (S.incomingLive.size >= 4) S.incomingLive.delete(S.incomingLive.keys().next().value);
    box = {
      parts: new Array(payload.total),
      total: payload.total,
      encoding: payload.encoding,
      sentAt: payload.sentAt,
      got: 0,
      bytes: 0,
      startedAt: now,
    };
    S.incomingLive.set(payload.id, box);
  }
  if (box.total !== payload.total || box.encoding !== payload.encoding || box.sentAt !== payload.sentAt) {
    S.incomingLive.delete(payload.id);
    return;
  }
  if (box.parts[payload.index] === undefined) {
    box.parts[payload.index] = payload.data;
    box.got++;
    box.bytes += payload.data.length;
  }
  if (box.bytes > LIVE_MAX_BYTES) {
    S.incomingLive.delete(payload.id);
    return;
  }
  if (box.got !== box.total) return;

  S.incomingLive.delete(payload.id);
  void decodeLiveSnapshot(box);
}

async function decodeLiveSnapshot(box) {
  try {
    const bytes = unb64(box.parts.join(''));
    let stream = new Blob([bytes]).stream();
    if (box.encoding === 'gzip') {
      if (typeof DecompressionStream !== 'function') throw new Error('El navegador no admite datos comprimidos.');
      stream = stream.pipeThrough(new DecompressionStream('gzip'));
    }
    const text = await new Response(stream).text();
    if (text.length > 2000000) throw new Error('La lectura en vivo recibida supera el tamaño permitido.');
    const value = JSON.parse(text);
    const snapshot = cleanLiveSnapshot(value);
    if (!snapshot) throw new Error('La lectura recibida tiene un formato inválido.');
    if (box.sentAt <= S.lastLiveReceivedAt) return;
    S.lastLiveReceivedAt = box.sentAt;
    if (!S.host && window.GNR.receiveLiveSnapshot) window.GNR.receiveLiveSnapshot(snapshot);
  } catch (error) {
    console.error('No se pudo procesar la lectura en vivo compartida:', error);
    msg(error.message || 'No se pudo procesar la lectura en vivo compartida.');
  }
}

function sendPop() {
  const p = window.GNR.getPopBuf && window.GNR.getPopBuf();
  if (!p) return;
  const s = b64(new Uint8Array(p.buf));
  const id = Math.random().toString(36).slice(2, 8);
  const n = Math.ceil(s.length / CHUNK);
  for (let i = 0; i < n; i++) send('pop', { id, i, n, name: p.name, when: p.when, data: s.slice(i * CHUNK, (i + 1) * CHUNK) });
  S.sentPop = p.when;
}
function clockState() {
  const l = window.GNR.getLive && window.GNR.getLive();
  return l ? { live: true, h0: l.h0, t0: l.t0 } : { live: false, h: window.GNR.ui.h };
}
function sendClock(force) {
  const st = clockState(); const key = JSON.stringify(st);
  if (force || key !== S.lastClock) { S.lastClock = key; send('clock', st); }
}

function myPresence() {
  const pl = window.GNR.getPlayer && window.GNR.getPlayer();
  const live = pl?.live === true;
  const pos = live ? { x: pl.x, z: pl.z } : S.myPos || (pl ? { x: pl.x, z: pl.z } : null);
  return {
    id: me.id,
    name: me.name || 'Cazador',
    color: me.color,
    host: S.host,
    live,
    x: pos ? Math.round(pos.x) : null,
    z: pos ? Math.round(pos.z) : null,
  };
}
const track = () => S.ch && S.ready && S.ch.track(myPresence());
const readerDownload = '<a class="btn" href="/live_animals_guest.bat" download="cotw-live-reader.bat">Descargar lector (.bat)</a>';

function render() {
  const box = $('sessCard'); if (!box) return;
  if (!URL || !KEY) {
    box.innerHTML = '<h3>Sesión compartida</h3><p class="mute" style="font-size:14px;margin:0">Para jugar con amigos en el mismo mapa en vivo, configura Supabase (ver README) y vuelve a publicar la app.</p>';
    return;
  }
  if (!S.code) {
    box.innerHTML = `<h3>Sesión compartida</h3>
      <p class="mute" style="font-size:13px;margin:0 0 8px">El anfitrión crea la sesión y comparte el link. Usa tu nombre de cazador para que los demás te reconozcan en el mapa.</p>
      <label class="field" for="sName">Nombre de cazador (idealmente igual que en el juego)
        <input type="text" id="sName" placeholder="Nombre de cazador" maxlength="32" value="${esc(me.name)}">
      </label>
      <div class="row" style="margin-top:8px"><button type="button" id="sHost" style="background:var(--acc);color:#fff;border-color:var(--acc)">Crear sesión (soy anfitrión)</button></div>
      <div class="row" style="margin-top:8px"><input type="text" id="sCode" placeholder="Código" maxlength="8" style="flex:1;text-transform:uppercase"><button type="button" id="sJoin">Unirme</button></div>
      <p class="hint">Después de unirte, los invitados podrán descargar el lector para compartir su posición. El anfitrión debe usar un solo lector local para publicar animales y su posición. El nombre se muestra como etiqueta; no se verifica contra el juego.</p>
      <p class="msg" id="sMsg"></p>`;
    const setHunterName = () => {
      me.name = $('sName').value.trim().slice(0, 32);
      if (!me.name) { msg('Escribe tu nombre de cazador para que aparezca en el mapa.'); return false; }
      saveMe();
      return true;
    };
    $('sHost').onclick = () => { if (setHunterName()) join(Math.random().toString(36).slice(2, 8).toUpperCase(), true); };
    $('sJoin').onclick = () => {
      if (!setHunterName()) return;
      const c = $('sCode').value.trim().toUpperCase();
      if (/^[A-Z0-9]{4,8}$/.test(c)) join(c, false);
      else msg('Escribe el código de 6 letras que te pasó el anfitrión.');
    };
    const q = new URLSearchParams(location.search).get('s');
    if (q) $('sCode').value = q.toUpperCase();
    return;
  }
  const link = `${location.origin}${location.pathname}?s=${S.code}`;
  const list = Object.values(S.peers).map((p) => `<li><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${esc(p.color)}"></span> ${esc(p.name)}${p.host ? ' <small>(anfitrión)</small>' : ''}${p.id === me.id ? ' <small>(tú)</small>' : ''}${p.x == null ? ' <small class="mute">sin posición</small>' : p.live ? ' <small>· en vivo</small>' : ''}</li>`).join('');
  box.innerHTML = `<h3>Sesión ${esc(S.code)}${S.host ? ' · eres anfitrión' : ''}</h3>
    <div class="row"><input type="text" readonly value="${esc(link)}" id="sLink" style="flex:1;font-size:13px"><button type="button" id="sCopy">Copiar link</button></div>
    <ul style="margin:8px 0;padding-left:4px;list-style:none;font-size:14px">${list || '<li class="mute">Conectando…</li>'}</ul>
    <div class="row"><button type="button" id="sHere">📍 Estoy aquí</button>${S.host ? '<button type="button" id="sResend">Reenviar manadas</button>' : ''}<button type="button" id="sLeave">Salir</button>${S.host ? '' : readerDownload}</div>
    <p class="hint">${S.host
      ? 'Como anfitrión, mantén abierto un único lector local: publica tanto los animales como tu posición. No ejecutes también el lector descargable en este PC.'
      : 'Con el lector descargable ejecutándose en el PC donde juegas, tu posición aparece en vivo para los demás. Ejecuta un solo lector por PC.'} Si el navegador pide permiso de red local, permítelo.</p>
    <p class="mute" style="font-size:13px">Conectado como <b>${esc(me.name || 'Cazador')}</b>.</p>
    <p class="msg" id="sMsg"></p>`;
  $('sCopy').onclick = async () => { try { await navigator.clipboard.writeText(link); msg('Link copiado.'); } catch (e) { $('sLink').select(); } };
  $('sHere').onclick = () => { msg('Haz clic en el mapa donde estás.'); window.GNR.pick(([x, z]) => { S.myPos = { x, z }; window.GNR.setManualPlayerPosition(S.myPos); track(); msg(''); }); };
  $('sLeave').onclick = leave;
  if ($('sResend')) $('sResend').onclick = () => { sendPop(); sendClock(true); send('marks', { list: S.marks }); msg('Manadas reenviadas.'); };
}

async function join(code, host, persist = true) {
  if (!S.sb) S.sb = createClient(URL, KEY, { realtime: { params: { eventsPerSecond: 20 } } });
  S.code = code; S.host = host; S.peers = {}; S.marks = []; S.myPos = null; S.incoming = {}; S.incomingLive.clear(); S.sentPop = 0; S.lastClock = ''; S.lastLiveSnapshot = null; S.lastLiveReceivedAt = 0; S.pendingLiveSnapshot = null; S.ready = false;
  const persistenceFailed = persist && !saveActiveSession(code, host);
  const ch = S.sb.channel('cotw-' + code, { config: { broadcast: { self: false }, presence: { key: me.id } } });
  S.ch = ch;
  ch.on('broadcast', { event: 'pop' }, ({ payload: p }) => {
    if (S.host) return;
    const box = (S.incoming[p.id] ||= { parts: [], got: 0 });
    if (!box.parts[p.i]) { box.parts[p.i] = p.data; box.got++; }
    if (box.got === p.n) {
      delete S.incoming[p.id];
      const f = new File([unb64(box.parts.join(''))], p.name || 'animal_population_22', { lastModified: p.when });
      window.GNR.loadFiles([f], { noStore: true, keepSel: true, silent: true }).then(() => msg('Manadas del anfitrión recibidas.'));
    }
  });
  ch.on('broadcast', { event: 'clock' }, ({ payload }) => { if (!S.host) window.GNR.setClock(payload); });
  ch.on('broadcast', { event: 'mark' }, ({ payload }) => { if (!S.marks.find((m) => m.id === payload.id)) { S.marks.push(payload); window.GNR.draw(); } });
  ch.on('broadcast', { event: 'marks' }, ({ payload }) => { if (!S.host) { S.marks = payload.list || []; window.GNR.draw(); } });
  ch.on('broadcast', { event: 'live-snapshot' }, ({ payload }) => { if (!S.host) receiveLiveChunk(payload); });
  ch.on('broadcast', { event: 'hello' }, () => {
    if (!S.host) return;
    sendPop(); sendClock(true); send('marks', { list: S.marks });
    if (S.lastLiveSnapshot) {
      void sendLiveSnapshot(S.lastLiveSnapshot).catch((error) => {
        console.error('No se pudo reenviar la lectura en vivo:', error);
        msg('No se pudo reenviar la lectura en vivo al invitado.');
      });
    }
  });
  ch.on('presence', { event: 'sync' }, () => {
    const st = ch.presenceState(); S.peers = {};
    for (const k in st) { const p = st[k][st[k].length - 1]; if (p && p.id) S.peers[p.id] = p; }
    render(); window.GNR.draw();
  });
  ch.subscribe(async (status) => {
    if (S.ch !== ch) return;
    if (status === 'SUBSCRIBED') {
      S.ready = true; msg('');
      await track();
      if (!host) send('hello', {});
      else {
        sendPop(); sendClock(true); send('marks', { list: S.marks });
        if (S.lastLiveSnapshot) {
          void sendLiveSnapshot(S.lastLiveSnapshot).catch((error) => {
            console.error('No se pudo compartir la lectura en vivo:', error);
            msg('No se pudo compartir la lectura en vivo con la sesión.');
          });
        }
      }
      history.replaceState(null, '', `?s=${code}`);
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      S.ready = false;
      msg('Se perdió la conexión de la sesión. Reconectando…');
    } else if (status === 'CLOSED') {
      msg('Conexión Realtime interrumpida; usando envío alternativo.');
    }
  });
  render();
  if (persistenceFailed) msg('Sesión activa, pero el navegador no pudo guardar su rol para el próximo recargo.');
}

async function leave() {
  const ch = S.ch;
  const sessionCleared = clearActiveSession();
  S.ch = null; S.ready = false; S.code = null; S.host = false; S.peers = {}; S.marks = []; S.myPos = null; S.incoming = {}; S.incomingLive.clear(); S.lastLiveSnapshot = null; S.lastLiveReceivedAt = 0; S.pendingLiveSnapshot = null;
  if (ch) await S.sb.removeChannel(ch);
  history.replaceState(null, '', location.pathname);
  render(); window.GNR.draw();
  if (!sessionCleared) msg('Saliste, pero no se pudo borrar la restauración automática de esta sesión.');
}

export function initSession() {
  window.GNR.getSessionInfo = () => ({ code: S.code, host: S.host, ready: S.ready });
  window.GNR.publishLiveSnapshot = async (value) => {
    const snapshot = cleanLiveSnapshot(value);
    if (!snapshot) throw new Error('La lectura local de animales tiene un formato inválido.');
    if (!S.code || !S.host) return;
    S.lastLiveSnapshot = snapshot;
    await sendLiveSnapshot(snapshot);
  };
  window.GNR.trackSessionPosition = track;
  render();
  // dibujar a los demás jugadores y las marcas compartidas sobre el mapa
  window.GNR.extraSvg = ({ toImg, k }) => {
    if (!S.code) return '';
    const q = 11 / Math.sqrt(k), fs = (12 / Math.sqrt(k)).toFixed(1);
    let s = '';
    for (const m of S.marks) {
      const x = m.x / 100 * 1058, y = m.y / 100 * 939;
      s += `<rect x="${x - q * 0.7}" y="${y - q * 0.7}" width="${q * 1.4}" height="${q * 1.4}" transform="rotate(45 ${x} ${y})" fill="${esc(m.color || '#fff')}" stroke="#fff" stroke-width="${(1.5 / Math.sqrt(k)).toFixed(2)}"/><text x="${x + q}" y="${y - q * 0.4}" style="font-size:${fs}px">${esc(m.k || '')}${m.by ? ' · ' + esc(m.by) : ''}</text>`;
    }
    for (const p of Object.values(S.peers)) {
      if (p.x == null || p.id === me.id) continue;
      const [x, y] = toImg(p.x, p.z);
      const label = `${p.name}${p.live ? ' · en vivo' : ''}`;
      s += `<circle cx="${x}" cy="${y}" r="${q * 0.8}" fill="${esc(p.color)}" stroke="#fff" stroke-width="${(2 / Math.sqrt(k)).toFixed(2)}"/><text x="${x + q}" y="${y - q * 0.4}" style="font-size:${fs}px">${esc(label)}</text>`;
    }
    return s;
  };
  // compartir las marcas nuevas, la hora (anfitrión) y la partida cuando cambie
  document.addEventListener('gnr-mark', (e) => {
    if (!S.code) return;
    const m = { ...e.detail, color: me.color, by: me.name || 'Cazador' };
    S.marks.push(m); send('mark', m); window.GNR.draw();
  });
  document.addEventListener('gnr-files', () => { if (S.code) { track(); const p = window.GNR.getPopBuf(); if (S.host && p && p.when !== S.sentPop) sendPop(); } });
  setInterval(() => { if (S.code && S.host) sendClock(false); }, 2000);
  const q = new URLSearchParams(location.search).get('s')?.trim().toUpperCase();
  const saved = loadActiveSession();
  if (saved && (!q || q === saved.code) && URL && KEY) {
    join(saved.code, saved.host, false);
    msg(`Restaurando tu sesión ${saved.code} como ${saved.host ? 'anfitrión' : 'invitado'}…`);
  } else if (q && URL && KEY) {
    msg('Te invitaron a la sesión ' + q + ': escribe tu nombre y pulsa «Unirme».');
  }
}
