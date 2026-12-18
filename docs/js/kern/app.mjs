import { angularDifference, jupiterAt } from '../himmel/jupiter.mjs';
import { paint } from '../grafik/himmel.mjs';
import { createGlobeRenderer } from '../grafik/globus.mjs';
import { setupUpdates, setupWakeLock } from './plattform.mjs';

const element = (id) => document.getElementById(id);
const map = element('map');
const canvas = map.querySelector('canvas');
const target = element('target');
const root = document.documentElement;
const timeButtons = [...element('test-times').querySelectorAll('button')];
const brightness = element('brightness');
brightness.value = root.dataset.brightness ?? brightness.value;
const state = {
  utc: timeButtons[0].dataset.utc,
  night: root.hasAttribute('data-night'),
  light: 38 + brightness.valueAsNumber * .4,
  mirrored: false,
  selected: false,
  view: 'sky',
  zoom: 1,
};
const MAX_ZOOM = 16;
const zoomOut = element('zoom-out');
const zoomIn = element('zoom-in');
const zoomReset = element('zoom-reset');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let system = jupiterAt(new Date(state.utc));
let camera = initialCamera();
let earthCamera;
let progress = 0;
let moving = false;
let gesture;
let pinch;
let reloadReady = false;
let applyingUpdate = false;
const touchPoints = new Map();
const globe = createGlobeRenderer(render);
let lastTap = -Infinity;
let hintShown = state.night;

function initialCamera() {
  return { azimuth: (system.azimuth + 342) % 360, altitude: system.altitude - 5 };
}

function render() {
  const point = paint(canvas, state, system, camera, progress, globe);
  const onScreen = point.x >= 0 && point.x <= canvas.clientWidth && point.y >= 0 && point.y <= canvas.clientHeight;
  const sky = state.view === 'sky';
  target.style.left = point.x + 'px';
  target.style.top = point.y + 'px';
  target.hidden = !sky || moving || !onScreen;
  target.setAttribute('aria-pressed', state.selected);
  element('center').hidden = !sky;
  element('fly').hidden = !sky || !state.selected;
  element('back').hidden = sky;
  element('jupiter-zoom').hidden = sky || moving;
  zoomOut.disabled = state.zoom === 1;
  element('map-era').hidden = sky || moving || !point.textured;
  element('apply-update').disabled = moving || applyingUpdate;
  zoomIn.disabled = state.zoom === MAX_ZOOM;
  zoomReset.disabled = state.zoom === 1;
  for (const button of timeButtons) {
    button.disabled = !sky || moving;
    button.setAttribute('aria-pressed', button.dataset.utc === state.utc);
  }
  for (const id of ['center', 'fly', 'back']) element(id).disabled = moving;
  element('direction').textContent = sky
    ? 'Azimut ' + Math.round(camera.azimuth) + '° · Höhe ' + Math.round(camera.altitude) + '°'
    : 'Jupiter · ' + state.zoom.toLocaleString('de', { maximumFractionDigits: 1 }) + '×';
  element('status').textContent = moving ? (sky ? 'Rückflug zum Erdhimmel' : 'Flug zu Jupiter')
    : !sky ? (state.zoom > 1 ? 'Monde können außerhalb des Bildausschnitts liegen' : 'Mondübersicht zur gewählten UTC-Zeit')
    : state.selected ? 'Jupiter ausgewählt · Doppeltipp zum Flug'
    : 'Wischen zum Ausrichten · Jupiter antippen';
  const clock = element('clock');
  clock.dateTime = state.utc;
  clock.textContent = state.utc.slice(0, 16).replace('T', ' ') + ' UTC';
}

function fly(toJupiter) {
  if (moving || applyingUpdate || toJupiter === (state.view === 'jupiter')) return;
  touchPoints.clear();
  pinch = undefined;
  const start = { ...camera };
  if (toJupiter) {
    earthCamera = start;
    state.zoom = 1;
  }
  const end = toJupiter ? { azimuth: system.azimuth, altitude: system.altitude } : earthCamera;
  const azimuthDelta = angularDifference(end.azimuth, start.azimuth);
  const duration = reducedMotion.matches ? 0 : 780;
  state.view = toJupiter ? 'jupiter' : 'sky';
  moving = true;
  lastTap = -Infinity;
  render();
  const started = performance.now();

  function frame(now) {
    const fraction = duration ? Math.min(1, (now - started) / duration) : 1;
    const eased = fraction ** 2 * (3 - 2 * fraction);
    progress = toJupiter ? eased : 1 - eased;
    camera = {
      azimuth: (start.azimuth + azimuthDelta * eased + 360) % 360,
      altitude: start.altitude + (end.altitude - start.altitude) * eased,
    };
    moving = fraction < 1;
    render();
    if (!moving && reloadReady) location.reload();
    else if (moving) requestAnimationFrame(frame);
    else (toJupiter ? element('back') : target.hidden ? element('center') : target).focus();
  }
  requestAnimationFrame(frame);
}

map.addEventListener('pointerdown', (event) => {
  if (!moving && state.view === 'jupiter' && event.pointerType === 'touch') {
    map.setPointerCapture(event.pointerId);
    touchPoints.set(event.pointerId, [event.clientX, event.clientY]);
    if (touchPoints.size === 2) {
      const distance = pinchDistance();
      pinch = distance > 0 ? { distance, zoom: state.zoom } : undefined;
    }
    return;
  }
  if (moving || state.view !== 'sky' || !event.isPrimary || event.button !== 0) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, camera: { ...camera }, dragged: false };
});
function pinchDistance() {
  const [[ax, ay], [bx, by]] = touchPoints.values();
  return Math.hypot(ax - bx, ay - by);
}

map.addEventListener('pointermove', (event) => {
  if (touchPoints.has(event.pointerId)) {
    touchPoints.set(event.pointerId, [event.clientX, event.clientY]);
    if (pinch && touchPoints.size === 2) setZoom(pinch.zoom * pinchDistance() / pinch.distance);
    return;
  }
  if (!gesture || gesture.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.dragged && Math.hypot(dx, dy) < 6) return;
  if (!gesture.dragged) map.setPointerCapture(event.pointerId);
  gesture.dragged = true;
  const degrees = 72 / canvas.clientWidth;
  camera.azimuth = ((gesture.camera.azimuth - dx * degrees * (state.mirrored ? -1 : 1)) % 360 + 360) % 360;
  camera.altitude = Math.max(-15, Math.min(85, gesture.camera.altitude + dy * degrees));
  lastTap = -Infinity;
  render();
});
for (const name of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']) {
  map.addEventListener(name, (event) => {
    if (touchPoints.delete(event.pointerId)) {
      const distance = touchPoints.size === 2 ? pinchDistance() : 0;
      pinch = distance > 0 ? { distance, zoom: state.zoom } : undefined;
    }
    if (gesture?.id === event.pointerId) gesture = undefined;
  });
}
target.addEventListener('click', (event) => {
  if (moving || state.view !== 'sky') return;
  const now = performance.now();
  if (state.selected && event.detail > 0 && now - lastTap < 420) {
    fly(true);
    return;
  }
  lastTap = event.detail > 0 ? now : -Infinity;
  state.selected = true;
  render();
});
element('fly').addEventListener('click', () => fly(true));
element('back').addEventListener('click', () => fly(false));
function setZoom(value) {
  const zoom = Math.max(1, Math.min(MAX_ZOOM, value));
  if (zoom === state.zoom) return;
  state.zoom = zoom;
  render();
}
zoomOut.addEventListener('click', () => setZoom(state.zoom / 2));
zoomIn.addEventListener('click', () => setZoom(state.zoom * 2));
zoomReset.addEventListener('click', () => {
  setZoom(1);
  zoomIn.focus();
});
element('center').addEventListener('click', () => {
  camera = { azimuth: system.azimuth, altitude: system.altitude };
  render();
  target.focus();
});
element('mirror').addEventListener('click', (event) => {
  state.mirrored = !state.mirrored;
  event.currentTarget.setAttribute('aria-pressed', state.mirrored);
  event.currentTarget.textContent = state.mirrored ? 'Teleskop · gespiegelt' : 'Bloßes Auge';
  render();
});
function applyNight() {
  root.toggleAttribute('data-night', state.night);
  root.style.setProperty('--night-light', state.light + '%');
  document.querySelector('meta[name="theme-color"]').content = state.night ? '#110000' : '#090d18';
  element('night').setAttribute('aria-pressed', state.night);
  element('brightness-panel').hidden = !state.night;
}

function saveNight() {
  try {
    localStorage.setItem('sternkompass.night', JSON.stringify({
      night: state.night,
      brightness: brightness.valueAsNumber,
    }));
  } catch {
    // The current view remains usable without storage.
  }
}

element('night').addEventListener('click', () => {
  state.night = !state.night;
  applyNight();
  element('night-hint').hidden = !state.night || hintShown;
  hintShown ||= state.night;
  saveNight();
  render();
});
brightness.addEventListener('input', () => {
  state.light = 38 + brightness.valueAsNumber * .4;
  applyNight();
  saveNight();
  render();
});
const fullscreen = element('fullscreen');
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    element('status').textContent = 'Vollbild ist hier nicht verfügbar.';
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreen.textContent = document.fullscreenElement ? 'Vollbild beenden' : 'Vollbild';
});
for (const button of timeButtons) {
  button.addEventListener('click', () => {
    if (state.utc === button.dataset.utc) return;
    state.utc = button.dataset.utc;
    state.selected = false;
    lastTap = -Infinity;
    system = jupiterAt(new Date(state.utc));
    camera = initialCamera();
    render();
  });
}
applyNight();
new ResizeObserver(render).observe(map);
render();
setupWakeLock(element('wake'));
const updateButton = element('apply-update');
void setupUpdates(element('update-notice'), updateButton, () => {
  reloadReady = true;
  if (!moving) location.reload();
}, (pending) => {
  applyingUpdate = pending;
  render();
});
