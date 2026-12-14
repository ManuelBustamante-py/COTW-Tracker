// Sesiones compartidas en tiempo real con Supabase Realtime (broadcast + presence).
// No necesita tablas: solo la URL y la clave pública (anon) del proyecto en el .env.
import { createClient } from '@supabase/supabase-js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#e8662a', '#2a8bd6', '#d6336c', '#2e9e4f', '#9b6fd6', '#e0a100', '#14b8a6', '#f43f5e'];
const CHUNK = 30000;

const K = 'gnr-session-v1';
let me = { id: Math.random().toString(36).slice(2, 10), name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] };
try { Object.assign(me, JSON.parse(localStorage.getItem(K) || '{}')); } catch (e) {}
const saveMe = () => { try { localStorage.setItem(K, JSON.stringify(me)); } catch (e) {} };

const S = { sb: null, ch: null, ready: false, code: null, host: false, peers: {}, marks: [], incoming: {}, sentPop: 0, myPos: null, lastClock: '' };

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const send = (event, payload) => S.ch && S.ready && S.ch.send({ type: 'broadcast', event, payload });
const msg = (t) => { const m = $('sMsg'); if (m) m.textContent = t; };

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
  const pos = S.myPos || (pl ? { x: pl.x, z: pl.z } : null);
  return { id: me.id, name: me.name || 'Cazador', color: me.color, host: S.host, x: pos ? Math.round(pos.x) : null, z: pos ? Math.round(pos.z) : null };
}
const track = () => S.ch && S.ready && S.ch.track(myPresence());

function render() {
  const box = $('sessCard'); if (!box) return;
  if (!URL || !KEY) {
    box.innerHTML = '<h3>Sesión compartida</h3><p class="mute" style="font-size:14px;margin:0">Para jugar con amigos en el mismo mapa en vivo, configura Supabase (ver README) y vuelve a publicar la app.</p>';
    return;
  }
  if (!S.code) {
    box.innerHTML = `<h3>Sesión compartida</h3>
      <p class="mute" style="font-size:13px;margin:0 0 8px">El anfitrión de la partida crea la sesión y comparte el link. Los demás ven sus manadas, la hora y dónde está cada uno, en vivo.</p>
      <input type="text" id="sName" placeholder="Tu nombre en el mapa" maxlength="20" value="${esc(me.name)}">
      <div class="row" style="margin-top:8px"><button type="button" id="sHost" style="background:var(--acc);color:#fff;border-color:var(--acc)">Crear sesión (soy anfitrión)</button></div>
      <div class="row" style="margin-top:8px"><input type="text" id="sCode" placeholder="Código" maxlength="8" style="flex:1;text-transform:uppercase"><button type="button" id="sJoin">Unirme</button></div>
      <p class="msg" id="sMsg"></p>`;
    $('sName').oninput = (e) => { me.name = e.target.value.trim().slice(0, 20); saveMe(); };
    $('sHost').onclick = () => join(Math.random().toString(36).slice(2, 8).toUpperCase(), true);
    $('sJoin').onclick = () => { const c = $('sCode').value.trim().toUpperCase(); if (/^[A-Z0-9]{4,8}$/.test(c)) join(c, false); else msg('Escribe el código de 6 letras que te pasó el anfitrión.'); };
    const q = new URLSearchParams(location.search).get('s');
    if (q) $('sCode').value = q.toUpperCase();
    return;
  }
  const link = `${location.origin}${location.pathname}?s=${S.code}`;
  const list = Object.values(S.peers).map((p) => `<li><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${esc(p.color)}"></span> ${esc(p.name)}${p.host ? ' <small>(anfitrión)</small>' : ''}${p.id === me.id ? ' <small>(tú)</small>' : ''}${p.x == null ? ' <small class="mute">sin posición</small>' : ''}</li>`).join('');
  box.innerHTML = `<h3>Sesión ${esc(S.code)}${S.host ? ' · eres anfitrión' : ''}</h3>
    <div class="row"><input type="text" readonly value="${esc(link)}" id="sLink" style="flex:1;font-size:13px"><button type="button" id="sCopy">Copiar link</button></div>
    <ul style="margin:8px 0;padding-left:4px;list-style:none;font-size:14px">${list || '<li class="mute">Conectando…</li>'}</ul>
    <div class="row"><button type="button" id="sHere">📍 Estoy aquí</button>${S.host ? '<button type="button" id="sResend">Reenviar manadas</button>' : ''}<button type="button" id="sLeave">Salir</button></div>
    <p class="msg" id="sMsg"></p>`;
  $('sCopy').onclick = async () => { try { await navigator.clipboard.writeText(link); msg('Link copiado.'); } catch (e) { $('sLink').select(); } };
  $('sHere').onclick = () => { msg('Haz clic en el mapa donde estás.'); window.GNR.pick(([x, z]) => { S.myPos = { x, z }; track(); msg(''); }); };
  $('sLeave').onclick = leave;
  if ($('sResend')) $('sResend').onclick = () => { sendPop(); sendClock(true); send('marks', { list: S.marks }); msg('Manadas reenviadas.'); };
}

async function join(code, host) {
  if (!S.sb) S.sb = createClient(URL, KEY, { realtime: { params: { eventsPerSecond: 20 } } });
  S.code = code; S.host = host; S.peers = {}; S.marks = []; S.incoming = {}; S.sentPop = 0; S.lastClock = ''; S.ready = false;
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
  ch.on('broadcast', { event: 'hello' }, () => { if (S.host) { sendPop(); sendClock(true); send('marks', { list: S.marks }); } });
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
      else { sendPop(); sendClock(true); }
      history.replaceState(null, '', `?s=${code}`);
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { S.ready = false; msg('No se pudo conectar a la sesión. Reintentando…'); }
  });
  render();
}

async function leave() {
  const ch = S.ch;
  S.ch = null; S.ready = false; S.code = null; S.host = false; S.peers = {}; S.marks = []; S.incoming = {};
  if (ch) await S.sb.removeChannel(ch);
  history.replaceState(null, '', location.pathname);
  render(); window.GNR.draw();
}

export function initSession() {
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
      s += `<circle cx="${x}" cy="${y}" r="${q * 0.8}" fill="${esc(p.color)}" stroke="#fff" stroke-width="${(2 / Math.sqrt(k)).toFixed(2)}"/><text x="${x + q}" y="${y - q * 0.4}" style="font-size:${fs}px">${esc(p.name)}</text>`;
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
  const q = new URLSearchParams(location.search).get('s');
  if (q && URL && KEY) msg('Te invitaron a la sesión ' + q.toUpperCase() + ': escribe tu nombre y pulsa «Unirme».');
}
