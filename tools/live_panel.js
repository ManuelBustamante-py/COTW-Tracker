import { isDiamondPotential } from '../src/trophy_scores.js';
import { trackAnimalMovement } from '../src/live_movement.js';

const SPECIES_NAMES = {
  ankole_watusi: 'Ankole-watusi',
  axis_deer: 'Venado axis',
  barasingha: 'Barasingha',
  blackbuck: 'Antílope negro',
  desert_bighorn_sheep: 'Borrego cimarrón',
  fallow_deer: 'Gamo',
  nilgai: 'Nilgó',
  pere_davids_deer: 'Venado del Padre David',
  plains_bison: 'Bisonte de las llanuras',
  prong_horn: 'Berrendo',
  rio_grande_turkey: 'Pavo de Río Grande',
  rockymountain_elk: 'Uapití de las Rocosas',
  sambar: 'Venado sambar',
  scimitar_horned_oryx: 'Órix de cimitarra',
  whitetail_deer: 'Venado de cola blanca',
  wild_hog: 'Jabalí salvaje',
};

const EMBEDDED = window.parent !== window;
const MAP_WIDTH = 1058;
const MAP_HEIGHT = 939;
const FETCH_INTERVAL = 1500;
const LIST_LIMIT = 100;
const FALLEN_FILTER = '__fallen__';
const canvas = document.querySelector('#map');
const ctx = canvas.getContext('2d');
const image = new Image();
const state = {
  cal: null,
  animals: [],
  player: null,
  playerError: '',
  estimatedTarget: null,
  selectedId: null,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  dpr: 1,
  groups: [],
  movementById: new Map(),
  lastMovementSampleAt: null,
  drag: null,
  pointerMoved: false,
};
let pollTimer = null;
let pollInFlight = false;
let pollRequested = false;
let pollForceRefresh = false;
let refreshButtonTimeout = null;
let followRequestId = 0;
let followStatusRequestId = 0;
let autoFollowActive = false;
let followStateInitialized = false;
let latestFollowRequest = null;
let followStatusTimer = null;
let directFollowQueue = Promise.resolve();

const $ = selector => document.querySelector(selector);
const readableName = key => SPECIES_NAMES[key] || key.replaceAll('_', ' ');
const coordinates = animal => `X ${animal.x.toFixed(2)}, Z ${animal.z.toFixed(2)}`;
const gameTime = hour => {
  const minutes = Math.round(hour * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

function hasActiveFilters() {
  return Boolean($('#species').value || $('#trophyFilter').value || $('#search').value.trim());
}

function setListOpen(open) {
  $('#listCard').classList.toggle('open', open);
  $('#animalList').hidden = !open;
  $('#toggleList').setAttribute('aria-expanded', String(open));
}

function status(text, kind = '') {
  const el = $('#connection');
  el.textContent = text;
  el.className = kind;
}

function resetRefreshButton() {
  const button = $('#refreshLive');
  button.disabled = false;
  button.textContent = '↻ Actualizar';
  if (refreshButtonTimeout) {
    clearTimeout(refreshButtonTimeout);
    refreshButtonTimeout = null;
  }
}

function requestManualRefresh() {
  const button = $('#refreshLive');
  button.disabled = true;
  button.textContent = 'Actualizando…';
  if (refreshButtonTimeout) clearTimeout(refreshButtonTimeout);
  refreshButtonTimeout = setTimeout(resetRefreshButton, 5000);

  if (EMBEDDED) {
    window.parent.postMessage({ type: 'cotw-live-refresh-request' }, window.location.origin);
    return;
  }
  pollForceRefresh = true;
  if (pollTimer) clearTimeout(pollTimer);
  if (pollInFlight) pollRequested = true;
  else poll();
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  state.dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * state.dpr));
  canvas.height = Math.max(1, Math.round(rect.height * state.dpr));
  if (state.cal) fitMap(false);
  draw();
}

function fitMap(redraw = true) {
  const rect = canvas.getBoundingClientRect();
  const padding = 22;
  state.scale = Math.min((rect.width - padding * 2) / MAP_WIDTH, (rect.height - padding * 2) / MAP_HEIGHT);
  state.offsetX = (rect.width - MAP_WIDTH * state.scale) / 2;
  state.offsetY = (rect.height - MAP_HEIGHT * state.scale) / 2;
  if (redraw) draw();
}

function toImage(x, z) {
  const c = state.cal;
  return [c.ox + (x - c.x0) * c.sx, c.oz + (z - c.z0) * c.sz];
}

function toScreen(x, y) {
  return [state.offsetX + x * state.scale, state.offsetY + y * state.scale];
}

function toWorld(screenX, screenY) {
  const imageX = (screenX - state.offsetX) / state.scale;
  const imageY = (screenY - state.offsetY) / state.scale;
  const c = state.cal;
  return [c.x0 + (imageX - c.ox) / c.sx, c.z0 + (imageY - c.oz) / c.sz];
}

function filteredAnimals() {
  const species = $('#species').value;
  const trophy = $('#trophyFilter').value;
  const search = $('#search').value.trim().toLocaleLowerCase();
  return state.animals.filter(animal => {
    if (species === FALLEN_FILTER) {
      if (animal.fallen !== true) return false;
    } else if (species && animal.species !== species) return false;
    if (trophy === 'scored' && !(animal.score > 0)) return false;
    if (trophy === 'diamond' && !isDiamondPotential(animal)) return false;
    if (!search) return true;
    const text = `${readableName(animal.species)} ${animal.species} ${animal.id} ${animal.x} ${animal.z} ${animal.weight} ${animal.score} ${animal.fallen ? 'abatida' : ''} ${isDiamondPotential(animal) ? 'diamante trofeo' : ''}`.toLocaleLowerCase();
    return text.includes(search);
  });
}

function refreshSpeciesOptions() {
  const select = $('#species');
  const selected = select.value;
  const species = [...new Set(state.animals.map(a => a.species))].sort((a, b) => readableName(a).localeCompare(readableName(b), 'es'));
  const fallenCount = state.animals.filter(animal => animal.fallen === true).length;
  select.replaceChildren(
    new Option('Todas las especies', ''),
    new Option(`Criaturas abatidas (${fallenCount})`, FALLEN_FILTER),
  );
  for (const key of species) {
    const count = state.animals.filter(a => a.species === key).length;
    select.add(new Option(`${readableName(key)} (${count})`, key));
  }
  if (selected === FALLEN_FILTER || species.includes(selected)) select.value = selected;
}

function herdEstimateResolution() {
  const target = state.estimatedTarget;
  if (!target) return null;
  const matches = Number.isFinite(target.bestWeight) && Number.isFinite(target.bestScore)
    ? state.animals.filter(animal => (
      animal.species === target.species
      && Number.isFinite(animal.weight)
      && Number.isFinite(animal.score)
      && Math.round(animal.weight) === target.bestWeight
      && Math.round(animal.score * 10) === Math.round(target.bestScore * 10)
    ))
    : [];
  return {
    target,
    animal: matches.length === 1 ? matches[0] : null,
    matchCount: matches.length,
  };
}

function renderList(animals) {
  const list = $('#animalList');
  const scrollTop = list.scrollTop;
  const shown = animals.slice(0, LIST_LIMIT);
  const fragment = document.createDocumentFragment();
  for (const animal of shown) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `animal-row${animal.id === state.selectedId ? ' selected' : ''}`;
    row.dataset.id = String(animal.id);
    const heading = document.createElement('span');
    heading.className = 'animal-heading';
    const name = document.createElement('span');
    name.className = 'animal-name';
    name.textContent = `ID ${animal.id} · ${readableName(animal.species)}`;
    heading.appendChild(name);
    if (isDiamondPotential(animal)) {
      const badge = document.createElement('span');
      badge.className = 'trophy-badge';
      badge.textContent = '◆ Diamante';
      heading.appendChild(badge);
    }

    const coord = document.createElement('span');
    coord.className = 'animal-coords';
    coord.textContent = `X ${animal.x.toFixed(0)} · Z ${animal.z.toFixed(0)}`;
    const meta = document.createElement('span');
    meta.className = 'animal-meta';
    const weight = document.createElement('span');
    weight.className = 'animal-weight';
    weight.textContent = Number.isFinite(animal.weight) && animal.weight > 0
      ? `${animal.weight.toFixed(1)} kg`
      : 'Peso —';
    const score = document.createElement('span');
    score.className = 'animal-score';
    score.textContent = Number.isFinite(animal.score) && animal.score > 0
      ? `Puntuación ${animal.score.toFixed(1)}`
      : 'Sin puntuación';
    meta.append(weight, score);
    row.append(heading, coord, meta);
    fragment.appendChild(row);
  }
  list.replaceChildren(fragment);
  list.scrollTop = scrollTop;
  $('#listMeta').textContent = animals.length > LIST_LIMIT
    ? `${LIST_LIMIT} / ${animals.length} · refina la búsqueda`
    : `${animals.length} resultados`;
  $('#count').textContent = animals.length.toLocaleString('es-CL');
}

function drawEstimatedTarget(rect) {
  const resolved = herdEstimateResolution();
  if (!resolved || !state.cal) return;
  const { target, animal } = resolved;
  const position = animal || target;
  const [imageX, imageY] = toImage(position.x, position.z);
  const [x, y] = toScreen(imageX, imageY);
  if (x < -40 || y < -40 || x > rect.width + 40 || y > rect.height + 40) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - 12);
  ctx.lineTo(x + 12, y);
  ctx.lineTo(x, y + 12);
  ctx.lineTo(x - 12, y);
  ctx.closePath();
  ctx.fillStyle = animal ? 'rgba(75, 220, 255, 0.2)' : 'rgba(197, 138, 255, 0.18)';
  ctx.fill();
  ctx.setLineDash([5, 3]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = animal ? '#4bdcff' : '#c58aff';
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#ead4ff';
  ctx.font = '700 12px Segoe UI, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(animal ? `Manada #${target.herdNumber} · detectada` : `Est. manada #${target.herdNumber}`, x + 17, y - 14);
  ctx.restore();
}

function draw(updateSidebar = true) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  ctx.fillStyle = '#171c16';
  ctx.fillRect(0, 0, rect.width, rect.height);

  if (image.complete && image.naturalWidth) {
    ctx.drawImage(image, state.offsetX, state.offsetY, MAP_WIDTH * state.scale, MAP_HEIGHT * state.scale);
  }

  const animals = filteredAnimals();
  const grouped = new Map();
  for (const animal of animals) {
    if (!Number.isFinite(animal.x) || !Number.isFinite(animal.z)) continue;
    const [imageX, imageY] = toImage(animal.x, animal.z);
    const [x, y] = toScreen(imageX, imageY);
    if (x < -30 || y < -30 || x > rect.width + 30 || y > rect.height + 30) continue;
    const cell = 18;
    const fallen = Boolean(animal.fallen);
    const key = `${Math.floor(x / cell)}:${Math.floor(y / cell)}:${fallen}`;
    if (!grouped.has(key)) grouped.set(key, { x: 0, y: 0, fallen, items: [] });
    const group = grouped.get(key);
    group.x += x;
    group.y += y;
    group.items.push(animal);
  }

  state.groups = [...grouped.values()].map(group => ({
    ...group,
    x: group.x / group.items.length,
    y: group.y / group.items.length,
  })).sort((a, b) => Number(a.fallen) - Number(b.fallen));
  for (const group of state.groups) {
    const selected = group.items.some(a => a.id === state.selectedId);
    const radius = group.items.length > 1 ? Math.min(15, 7 + Math.log2(group.items.length)) : 4;
    ctx.beginPath();
    ctx.arc(group.x, group.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = group.fallen ? '#e34444' : selected ? '#f3bd55' : group.items.length > 1 ? '#2e9b79' : '#80e0c3';
    ctx.fill();
    ctx.lineWidth = selected || group.fallen ? 2 : 1;
    ctx.strokeStyle = '#101510';
    ctx.stroke();
    if (group.items.length > 1) {
      ctx.fillStyle = '#fff';
      ctx.font = '700 10px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(group.items.length), group.x, group.y);
    }
  }
  drawEstimatedTarget(rect);
  if (state.player && state.cal) {
    const [imageX, imageY] = toImage(state.player.x, state.player.z);
    const [x, y] = toScreen(imageX, imageY);
    if (x >= -30 && y >= -30 && x <= rect.width + 30 && y <= rect.height + 30) {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ff7059';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 12px Segoe UI, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Tú', x + 13, y - 11);
    }
  }
  if (updateSidebar) {
    renderList(animals);
    renderPlayer();
    renderSelection();
  }
}

function renderPlayer() {
  $('#playerCoords').textContent = state.player ? coordinates(state.player) : 'No disponible';
  $('#playerMeta').textContent = state.player
    ? `Lectura en vivo · ${new Date(state.player.updated * 1000).toLocaleTimeString('es-CL')}`
    : state.playerError || 'El lector no está entregando la posición del jugador.';
  $('#focusPlayer').disabled = !state.player;
}

function renderHerdEstimate() {
  const resolved = herdEstimateResolution();
  const card = $('#herdEstimate');
  card.hidden = !resolved;
  if (!resolved) return;
  const { target, animal: matchedAnimal, matchCount } = resolved;
  const position = matchedAnimal || target;

  $('#herdEstimateTitle').textContent = matchedAnimal
    ? `◇ Ejemplar detectado · Manada #${target.herdNumber} · ${readableName(target.species)}`
    : `◇ Posición estimada · Manada #${target.herdNumber} · ${readableName(target.species)}`;
  $('#herdEstimateCoords').textContent = coordinates(position);
  const group = target.animalCount === 1 ? '1 animal' : `${target.animalCount} animales`;
  const groupBestLabel = target.animalCount === 1 ? 'Ejemplar único' : 'Mejor macho del grupo';
  const weight = target.bestWeight === null ? '' : `${target.bestWeight.toLocaleString('es-CL')} kg`;
  const score = target.bestScore === null
    ? ''
    : `puntuación ${target.bestScore.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
  const trophy = [groupBestLabel, weight, score].filter(Boolean).join(' · ');
  const locationStatus = matchedAnimal
    ? `Posición leída en memoria · ID ${matchedAnimal.id}${matchedAnimal.fallen ? ' · abatido' : ''}`
    : matchCount > 1
      ? `${matchCount} coincidencias de peso y puntuación; se mantiene la estimación`
      : `Estimación de ruta · ${target.moving ? 'en movimiento' : `${target.activity || 'en zona'} · ${gameTime(target.hour)}`}${target.clockFollowing ? '' : ' · reloj pausado'}`;
  const savedSummary = Number.isInteger(target.populationCount) && Number.isInteger(target.herdCount)
    ? `Partida: ${target.populationCount} ejemplares en ${target.herdCount} manadas`
    : '';
  const speciesAnimals = state.animals.filter(entry => entry.species === target.species);
  const fallenCount = speciesAnimals.filter(entry => entry.fallen === true).length;
  const memorySummary = `Memoria: ${speciesAnimals.length} registros (${speciesAnimals.length - fallenCount} no abatidos, ${fallenCount} abatidos)`;
  $('#herdEstimateMeta').textContent = [group, trophy, locationStatus, savedSummary, memorySummary].filter(Boolean).join(' · ');
  $('#focusEstimate').textContent = matchedAnimal ? 'Centrar ejemplar' : 'Centrar estimación';
  $('#copyEstimate').textContent = matchedAnimal ? 'Copiar ubicación' : 'Copiar estimación';
}

function renderSelection() {
  const animal = state.animals.find(a => a.id === state.selectedId);
  if (!animal && ($('#autoCopy').checked || autoFollowActive)) {
    stopAutoCopy('El animal seleccionado ya no está disponible; seguimiento detenido.');
  }
  $('#selectedName').textContent = animal
    ? `#${animal.id} · ${readableName(animal.species)}`
    : 'Selecciona un animal';
  $('#selectedCoords').textContent = animal ? coordinates(animal) : 'X —, Z —';
  $('#selectedMeta').hidden = !animal;
  $('#selectedMeta').textContent = animal
    ? `${animal.weight.toFixed(1)} kg · puntuación ${animal.score.toFixed(1)}${isDiamondPotential(animal) ? ' · ◆ Diamante potencial' : ''} · ID de memoria, no número oficial de manada`
    : '';
  $('#selectedDistance').textContent = animal && state.player
    ? `Distancia horizontal desde ti: ${Math.hypot(animal.x - state.player.x, animal.z - state.player.z).toFixed(1)} m`
    : animal
      ? 'Distancia desde tu posición no disponible.'
      : 'La distancia desde ti aparecerá aquí.';
  $('#copy').disabled = !animal;
  $('#autoCopy').disabled = !animal;
}

function centerOn(x, z) {
  const [imageX, imageY] = toImage(x, z);
  const rect = canvas.getBoundingClientRect();
  state.scale = Math.min(4, Math.max(state.scale, 1));
  state.offsetX = rect.width / 2 - imageX * state.scale;
  state.offsetY = rect.height / 2 - imageY * state.scale;
}

function selectAnimal(animal, recenter = false) {
  state.selectedId = animal.id;
  if (recenter) centerOn(animal.x, animal.z);
  draw();
  if ($('#autoCopy').checked || autoFollowActive) {
    requestAutoFollow(true, 'Actualizando el animal seguido en el lector local…');
  }
}

function zoomAt(factor, x, y) {
  const next = Math.max(0.12, Math.min(8, state.scale * factor));
  const ratio = next / state.scale;
  state.offsetX = x - (x - state.offsetX) * ratio;
  state.offsetY = y - (y - state.offsetY) * ratio;
  state.scale = next;
  draw();
}

async function copyCoordinates() {
  const animal = state.animals.find(a => a.id === state.selectedId);
  if (!animal) return;
  await copyText(coordinates(animal), 'copiado · abre el mapa del juego y pulsa F8');
}

function stopAutoCopy(message) {
  if (latestFollowRequest?.enabled === false) return;
  const shouldNotify = autoFollowActive || $('#autoCopy').checked || latestFollowRequest?.enabled === true;
  const wasActive = autoFollowActive || latestFollowRequest?.enabled === true;
  $('#autoCopy').checked = false;
  if (shouldNotify) {
    requestAutoFollow(false, message, true, wasActive);
    autoFollowActive = false;
  }
  else $('#autoCopyStatus').textContent = message;
}

function requestAutoFollow(enabled, statusMessage = '', autoStop = false, wasActiveOverride = null) {
  const animal = state.animals.find(entry => entry.id === state.selectedId);
  if (enabled && !animal) {
    $('#autoCopy').checked = false;
    $('#autoCopyStatus').textContent = 'Selecciona un animal para activar el seguimiento.';
    return;
  }
  const request = {
    requestId: ++followRequestId,
    enabled,
    id: enabled ? animal.id : null,
    identity: enabled
      ? { species: animal.species, weight: animal.weight, score: animal.score }
      : null,
    wasActive: wasActiveOverride === null
      ? autoFollowActive || latestFollowRequest?.enabled === true
      : wasActiveOverride,
    autoStop,
    message: statusMessage,
  };
  latestFollowRequest = request;
  $('#autoCopyStatus').textContent = statusMessage || (enabled
    ? 'Conectando con el lector local…'
    : 'Deteniendo seguimiento…');

  if (EMBEDDED) {
    window.parent.postMessage({ type: 'cotw-live-follow-request', payload: request }, window.location.origin);
    setTimeout(() => {
      if (latestFollowRequest?.requestId === request.requestId) {
        receiveFollowStatus({
          requestId: request.requestId,
          enabled,
          ok: false,
          error: 'El lector local no respondió a tiempo.',
        });
      }
    }, 12000);
    return;
  }

  directFollowQueue = directFollowQueue.then(async () => {
    let responsePayload = { requestId: request.requestId, enabled, ok: false };
    try {
      const response = await fetch('/api/follow', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, id: request.id, identity: request.identity }),
      });
      const payload = await response.json();
      responsePayload = { ...responsePayload, tracking: payload.tracking };
      if (!response.ok || payload.ok !== true) throw new Error(payload.error || `HTTP ${response.status}`);
      responsePayload.ok = true;
    } catch (error) {
      responsePayload.error = error.message || 'No se pudo contactar al lector local.';
    }
    receiveFollowStatus(responsePayload);
  });
}

function receiveFollowStatus(payload) {
  if (!payload || payload.requestId !== latestFollowRequest?.requestId) return;
  const request = latestFollowRequest;
  latestFollowRequest = null;
  if (payload.ok && payload.tracking === request.enabled) {
    autoFollowActive = payload.tracking;
    $('#autoCopy').checked = autoFollowActive;
    $('#autoCopyStatus').textContent = autoFollowActive
      ? 'Seguimiento activo · el lector local actualiza el portapapeles cada 3 s.'
      : request.message || 'Seguimiento detenido.';
    if (autoFollowActive) startFollowStatusPolling();
    else stopFollowStatusPolling();
    return;
  }

  if (payload.tracking === false) {
    autoFollowActive = false;
    $('#autoCopy').checked = false;
    const action = request.enabled ? 'iniciar el seguimiento' : 'confirmar la detención del seguimiento';
    const fallback = request.enabled ? 'el animal no está disponible localmente' : 'el lector no confirmó la detención';
    $('#autoCopyStatus').textContent = `No se pudo ${action}: ${payload.error || fallback}.`;
    stopFollowStatusPolling();
    return;
  }

  if (request.autoStop) {
    autoFollowActive = false;
    $('#autoCopy').checked = false;
    $('#autoCopyStatus').textContent = `No se pudo detener el seguimiento: ${payload.error || 'respuesta inválida'}. El lector podría seguir copiando las últimas coordenadas.`;
    stopFollowStatusPolling();
    return;
  }

  if (request.wasActive) {
    autoFollowActive = true;
    $('#autoCopy').checked = true;
    $('#autoCopyStatus').textContent = `No se pudo ${request.enabled ? 'cambiar el animal seguido' : 'detener el seguimiento'}: ${payload.error || 'respuesta inválida'}. El seguimiento anterior podría continuar.`;
    startFollowStatusPolling();
  } else {
    autoFollowActive = false;
    $('#autoCopy').checked = false;
    $('#autoCopyStatus').textContent = `No se pudo iniciar el seguimiento: ${payload.error || 'respuesta inválida'}.`;
    stopFollowStatusPolling();
  }
}

function stopFollowStatusPolling() {
  if (followStatusTimer !== null) clearInterval(followStatusTimer);
  followStatusTimer = null;
}

function requestFollowState() {
  const requestId = ++followStatusRequestId;
  if (EMBEDDED) {
    window.parent.postMessage(
      { type: 'cotw-live-follow-status-request', payload: { requestId } },
      window.location.origin,
    );
    return;
  }
  fetch('/api/follow', { cache: 'no-store' })
    .then(async response => {
      const payload = await response.json();
      if (!response.ok || payload.ok !== true) throw new Error(payload.error || `HTTP ${response.status}`);
      receiveFollowState({ ...payload, requestId, ok: true });
    })
    .catch(error => receiveFollowState({ requestId, ok: false, error: error.message }));
}

function initializeFollowState() {
  if (followStateInitialized) return;
  followStateInitialized = true;
  requestFollowState();
}

function startFollowStatusPolling() {
  stopFollowStatusPolling();
  requestFollowState();
  followStatusTimer = setInterval(requestFollowState, 3000);
}

function receiveFollowState(payload) {
  if (!payload || payload.requestId !== followStatusRequestId || latestFollowRequest) return;
  if (!payload.ok) {
    if (autoFollowActive) {
      $('#autoCopyStatus').textContent = `No se pudo verificar el portapapeles local: ${payload.error || 'lector no disponible'}.`;
    }
    return;
  }
  if (!payload.tracking) {
    if (!autoFollowActive) {
      if (payload.error) $('#autoCopyStatus').textContent = `Seguimiento detenido: ${payload.error}`;
      return;
    }
    autoFollowActive = false;
    $('#autoCopy').checked = false;
    $('#autoCopyStatus').textContent = payload.error
      ? `Seguimiento detenido: ${payload.error}`
      : 'Seguimiento detenido.';
    stopFollowStatusPolling();
    return;
  }
  if (!autoFollowActive) {
    const animal = state.animals.find(entry => entry.id === payload.id);
    if (!animal) {
      autoFollowActive = true;
      $('#autoCopy').checked = true;
      stopAutoCopy('El animal seguido ya no coincide con la lectura actual; deteniendo seguimiento.');
      return;
    }
    state.selectedId = animal.id;
    autoFollowActive = true;
    $('#autoCopy').checked = true;
    draw();
    startFollowStatusPolling();
  }
  $('#autoCopyStatus').textContent = payload.error
    ? `Seguimiento activo, pero no se pudo actualizar el portapapeles: ${payload.error}`
    : 'Seguimiento activo · el lector local actualiza el portapapeles cada 3 s.';
}

async function copyEstimatedCoordinates() {
  const resolved = herdEstimateResolution();
  if (!resolved) return;
  const position = resolved.animal || resolved.target;
  await copyText(
    coordinates(position),
    resolved.animal ? 'ubicación leída en memoria copiada' : 'estimación copiada · no es una posición en vivo',
  );
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const input = document.createElement('textarea');
    input.value = text;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    const copied = document.execCommand('copy');
    input.remove();
    if (!copied) {
      status('No pude copiar al portapapeles; selecciona y copia las coordenadas manualmente.', 'error');
      return;
    }
  }
  const toast = $('#toast');
  toast.textContent = `${text} ${message}`;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2200);
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function selectAt(x, y) {
  let closest = null;
  let distance = 24;
  for (const group of state.groups) {
    const d = Math.hypot(group.x - x, group.y - y);
    if (d > distance) continue;
    distance = d;
    closest = group;
  }
  if (!closest) return;
  const world = toWorld(x, y);
  const animal = closest.items.reduce((best, item) => {
    const pos = toImage(item.x, item.z);
    const d = Math.hypot(pos[0] * state.scale + state.offsetX - x, pos[1] * state.scale + state.offsetY - y);
    return !best || d < best.distance ? { item, distance: d } : best;
  }, null)?.item || closest.items[0];
  if (animal) selectAnimal(animal);
  $('#cursorCoords').textContent = `X ${world[0].toFixed(0)}, Z ${world[1].toFixed(0)}`;
}

async function poll() {
  if (pollInFlight) {
    pollRequested = true;
    return;
  }
  pollTimer = null;
  pollInFlight = true;
  try {
    const url = pollForceRefresh ? '/api/live?refresh=1' : '/api/live';
    pollForceRefresh = false;
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || 'El lector no está listo');
    state.animals = Array.isArray(data.animals)
      ? data.animals.map((animal, index) => ({ ...animal, id: Number.isInteger(animal.id) ? animal.id : index }))
      : [];
    if (data.fallStateAuthoritative !== true) trackAnimalMovement(state.animals, state);
    renderHerdEstimate();
    state.player = data.player
      && Number.isFinite(data.player.x)
      && Number.isFinite(data.player.y)
      && Number.isFinite(data.player.z)
      ? data.player
      : null;
    state.playerError = typeof data.player_error === 'string'
      ? data.player_error
      : 'El servidor no entregó una posición válida del jugador.';
    if (state.selectedId !== null && !state.animals.some(a => a.id === state.selectedId)) state.selectedId = null;
    refreshSpeciesOptions();
    status(`EN VIVO · ${state.animals.length.toLocaleString('es-CL')} animales · ${new Date(data.updated * 1000).toLocaleTimeString('es-CL')}`, 'online');
    draw();
    initializeFollowState();
  } catch (error) {
    status(`Sin conexión · ${error.message || 'inicia live_animals.bat'}`, 'error');
    if ($('#autoCopy').checked) stopAutoCopy('Sin conexión con el lector; seguimiento detenido para evitar copiar coordenadas antiguas.');
  } finally {
    pollInFlight = false;
    const refreshImmediately = pollRequested;
    pollRequested = false;
    pollTimer = setTimeout(poll, refreshImmediately ? 0 : FETCH_INTERVAL);
    if (!refreshImmediately) resetRefreshButton();
  }
}

function receiveParentSnapshot(event) {
  if (!EMBEDDED || event.source !== window.parent || event.origin !== window.location.origin) return;
  if (event.data?.type === 'cotw-live-follow-status') {
    receiveFollowStatus(event.data.payload);
    return;
  }
  if (event.data?.type === 'cotw-live-follow-state') {
    receiveFollowState(event.data.payload);
    return;
  }
  if (event.data?.type === 'cotw-herd-estimate') {
    const value = event.data.payload;
    if (value === null) {
      state.estimatedTarget = null;
    } else {
      if (
        !value
        || typeof value.species !== 'string'
        || !Number.isInteger(value.herdNumber)
        || !Number.isFinite(value.x)
        || !Number.isFinite(value.z)
        || !Number.isInteger(value.animalCount)
      ) return;
      state.estimatedTarget = {
        species: value.species,
        herdNumber: value.herdNumber,
        animalCount: value.animalCount,
        bestWeight: Number.isFinite(value.bestWeight) ? value.bestWeight : null,
        bestScore: Number.isFinite(value.bestScore) ? value.bestScore : null,
        herdCount: Number.isInteger(value.herdCount) ? value.herdCount : null,
        populationCount: Number.isInteger(value.populationCount) ? value.populationCount : null,
        x: value.x,
        z: value.z,
        moving: value.moving === true,
        hour: Number.isFinite(value.hour) ? value.hour : 0,
        activity: typeof value.activity === 'string' ? value.activity : '',
        clockFollowing: value.clockFollowing === true,
      };
    }
    renderHerdEstimate();
    draw();
    return;
  }
  if (event.data?.type !== 'cotw-live-snapshot') return;

  const payload = event.data.payload;
  if (!payload || !Array.isArray(payload.animals)) return;
  state.animals = payload.animals.filter(animal => (
    animal
    && Number.isInteger(animal.id)
    && typeof animal.species === 'string'
    && Number.isFinite(animal.x)
    && Number.isFinite(animal.y)
    && Number.isFinite(animal.z)
  ));
  if (payload.fallStateAuthoritative !== true) trackAnimalMovement(state.animals, state);
  renderHerdEstimate();
  state.player = payload.player
    && Number.isFinite(payload.player.x)
    && Number.isFinite(payload.player.y)
    && Number.isFinite(payload.player.z)
    ? payload.player
    : null;
  state.playerError = typeof payload.player_error === 'string'
    ? payload.player_error
    : 'Esperando la posición del anfitrión.';
  if (state.selectedId !== null && !state.animals.some(animal => animal.id === state.selectedId)) {
    state.selectedId = null;
  }
  refreshSpeciesOptions();
  if (payload.ok === false) status(payload.error || 'El lector del anfitrión no está disponible.', 'error');
  else status(`EN VIVO · ${state.animals.length.toLocaleString('es-CL')} animales`, 'online');
  draw();
  if (payload.ok !== false) initializeFollowState();
  resetRefreshButton();
}

$('#species').addEventListener('change', () => {
  setListOpen(hasActiveFilters());
  draw();
});
$('#search').addEventListener('input', () => {
  setListOpen(hasActiveFilters());
  draw();
});
$('#trophyFilter').addEventListener('change', () => {
  setListOpen(hasActiveFilters());
  draw();
});
$('#refreshLive').addEventListener('click', requestManualRefresh);
$('#toggleList').addEventListener('click', () => {
  setListOpen(!$('#listCard').classList.contains('open'));
});
$('#copy').addEventListener('click', copyCoordinates);
$('#autoCopy').addEventListener('change', () => {
  requestAutoFollow($('#autoCopy').checked);
});
$('#focusEstimate').addEventListener('click', () => {
  const resolved = herdEstimateResolution();
  if (!resolved) return;
  const position = resolved.animal || resolved.target;
  centerOn(position.x, position.z);
  draw();
});
$('#copyEstimate').addEventListener('click', copyEstimatedCoordinates);
$('#animalList').addEventListener('click', event => {
  const row = event.target.closest('[data-id]');
  if (!row) return;
  const animal = state.animals.find(a => a.id === Number(row.dataset.id));
  if (animal) selectAnimal(animal, true);
});
$('#zoomIn').addEventListener('click', () => zoomAt(1.25, canvas.clientWidth / 2, canvas.clientHeight / 2));
$('#zoomOut').addEventListener('click', () => zoomAt(0.8, canvas.clientWidth / 2, canvas.clientHeight / 2));
$('#fit').addEventListener('click', () => fitMap());
$('#focus').addEventListener('click', () => {
  const animal = state.animals.find(a => a.id === state.selectedId);
  if (animal) selectAnimal(animal, true);
});
$('#focusPlayer').addEventListener('click', () => {
  if (!state.player) return;
  centerOn(state.player.x, state.player.z);
  draw();
});
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  const [x, y] = canvasPoint(event);
  zoomAt(event.deltaY < 0 ? 1.15 : 0.87, x, y);
}, { passive: false });
canvas.addEventListener('pointerdown', event => {
  canvas.setPointerCapture(event.pointerId);
  state.drag = { x: event.clientX, y: event.clientY, offsetX: state.offsetX, offsetY: state.offsetY };
  state.pointerMoved = false;
});
canvas.addEventListener('pointermove', event => {
  const [x, y] = canvasPoint(event);
  const world = state.cal ? toWorld(x, y) : null;
  $('#cursorCoords').textContent = world ? `X ${world[0].toFixed(0)}, Z ${world[1].toFixed(0)}` : 'X —, Z —';
  if (!state.drag) return;
  const dx = event.clientX - state.drag.x;
  const dy = event.clientY - state.drag.y;
  if (Math.hypot(dx, dy) > 3) state.pointerMoved = true;
  state.offsetX = state.drag.offsetX + dx;
  state.offsetY = state.drag.offsetY + dy;
  canvas.classList.add('dragging');
  draw(false);
});
canvas.addEventListener('pointerup', event => {
  if (!state.pointerMoved) {
    const [x, y] = canvasPoint(event);
    selectAt(x, y);
  }
  state.drag = null;
  canvas.classList.remove('dragging');
});
canvas.addEventListener('pointercancel', () => {
  state.drag = null;
  canvas.classList.remove('dragging');
});
window.addEventListener('resize', resizeCanvas);

Promise.all([
  fetch('/data/zones.json').then(response => {
    if (!response.ok) throw new Error(`No pude cargar el mapa (${response.status})`);
    return response.json();
  }),
  new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('No pude cargar el relieve del mapa'));
    image.src = '/relief.jpg';
  }),
]).then(([zones]) => {
  state.cal = zones.cal;
  resizeCanvas();
  if (EMBEDDED) {
    window.addEventListener('message', receiveParentSnapshot);
    status('Esperando datos del anfitrión…');
    window.parent.postMessage({ type: 'cotw-live-ready' }, window.location.origin);
  } else {
    poll();
  }
}).catch(error => status(error.message, 'error'));
