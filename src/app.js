import './main.js';
import { initFolder } from './folder.js';
import { initPip } from './pip.js';
import { initSession } from './session.js';

document.addEventListener('gnr-ready', () => {
  initFolder();
  initPip();
  initSession();
}, { once: true });

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
