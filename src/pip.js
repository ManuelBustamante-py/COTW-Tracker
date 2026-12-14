// Overlay "siempre encima" con Document Picture-in-Picture (Chrome y Edge 116+).
const $ = (id) => document.getElementById(id);
let pipWin = null;
const moved = [];

function moveTo(el, parent) { moved.push([el, el.parentNode, el.nextSibling]); parent.append(el); }
function restore() {
  while (moved.length) { const [el, p, next] = moved.pop(); p.insertBefore(el, next); }
  document.body.classList.remove('ovm');
  setTimeout(() => $('zfit') && $('zfit').click(), 100);
}

export function initPip() {
  const btn = $('pipBtn');
  if (!btn) return;
  if (!('documentPictureInPicture' in window)) {
    btn.disabled = true;
    btn.title = 'Tu navegador no tiene ventanas flotantes: usa Chrome o Edge';
    return;
  }
  btn.onclick = async () => {
    if (pipWin) { pipWin.close(); return; }
    try {
      pipWin = await window.documentPictureInPicture.requestWindow({ width: 560, height: 620 });
    } catch (e) { return; }
    window.GNR_PIP = pipWin;
    const d = pipWin.document;
    // copiar estilos
    for (const node of document.querySelectorAll('style, link[rel="stylesheet"]')) d.head.append(node.cloneNode(true));
    d.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') || '');
    d.body.classList.add('ovm');
    d.body.style.margin = '0';
    const bar = $('ovBar');
    moveTo(bar, d.body);
    moveTo($('sp'), bar);
    moveTo($('clock'), bar);
    moveTo($('vp'), d.body);
    moveTo($('detail'), $('vp'));
    btn.textContent = 'Cerrar overlay';
    setTimeout(() => d.getElementById('zfit') && d.getElementById('zfit').click(), 150);
    pipWin.addEventListener('pagehide', () => { window.GNR_PIP = null; restore(); pipWin = null; btn.textContent = '🗗 Overlay siempre encima'; });
  };
}
