import { BOCHUM, jupiterAt } from '../himmel/jupiter.mjs';
import { anglesFromVector, cameraDistance, cameraFromAngles, interpolateCamera, project, smoothCamera, vectorFromAngles } from '../himmel/lage.mjs';
import { createOrientationSensor } from '../sensoren/ausrichtung.mjs';
import { createPointing } from './peilung.mjs';
import { starsAt } from '../himmel/sterne.mjs';
import { nextJupiterRise, planetsAt } from '../himmel/planeten.mjs';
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
  utc: nowUtc(),
  timeMode: 'now',
  personalSite: loadSite(),
  site: BOCHUM,
  night: root.hasAttribute('data-night'),
  light: 38 + brightness.valueAsNumber * .4,
  mirrored: false,
  selected: null,
  view: 'sky',
  zoom: 1,
};
const MAX_ZOOM = 16;
const zoomOut = element('zoom-out');
const zoomIn = element('zoom-in');
const zoomReset = element('zoom-reset');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const clockFormat = new Intl.DateTimeFormat('de-DE', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const riseFormat = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
let pointing;
let system;
let skyFrame;
let rise;
let riseCheckedAt = -Infinity;
let resumeAt = 0;
let locationPending = false;
let scheduled = false;
let riseText = '';
refreshSky();
const markerButtons = new Map(skyFrame.planets.map(({ id }) =>
  [id, id === 'jupiter' ? target : element('target-' + id)]));
let camera = initialCamera();
let earthCamera;
let sensorCamera;
let rawSensorCamera;
let followPhase = 'off';
let followFrame = 0;
let followTime = 0;
let holdTimeout = 0;
let holdUntil = 0;
let sensorNoticeTimeout = 0;
const heldPointers = new Set();
const followButton = element('follow');
const guide = element('guide');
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

function nowUtc() {
  return new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
}

function loadSite() {
  try {
    const site = JSON.parse(localStorage.getItem('sternkompass.location'));
    if (Number.isFinite(site?.latitude) && Number.isFinite(site?.longitude) &&
        Math.abs(site.latitude) <= 90 && Math.abs(site.longitude) <= 180) {
      return roundedSite(site.latitude, site.longitude);
    }
  } catch {
    // The reference site also works when storage is disabled.
  }
  return null;
}

function roundedSite(latitude, longitude) {
  return {
    latitude: Math.round(latitude * 100) / 100,
    longitude: Math.round(longitude * 100) / 100,
    height: 0,
  };
}

function refreshSky(resetRise = false) {
  state.site = state.timeMode === 'now' && state.personalSite ? state.personalSite : BOCHUM;
  const date = new Date(state.utc);
  system = jupiterAt(date, state.site);
  const planets = planetsAt(date, state.site);
  const jupiter = planets.find(({ id }) => id === 'jupiter');
  jupiter.azimuth = system.azimuth;
  jupiter.altitude = system.altitude;
  jupiter.vector = vectorFromAngles(system.azimuth, system.altitude);
  skyFrame = { planets, stars: starsAt(date, state.site) };
  pointing?.updateSky(skyFrame);
  if (resetRise || system.altitude >= 0) riseCheckedAt = -Infinity;
  if (system.altitude < 0 && (date - riseCheckedAt >= 86400000 || (rise && date >= rise))) {
    rise = nextJupiterRise(date, state.site);
    riseCheckedAt = date.getTime();
  }
  riseText = system.altitude < 0
    ? 'Jupiter unter dem Horizont. ' + (rise ? 'Aufgang ' + riseFormat.format(rise) + ' Ortszeit.'
      : 'Kein Aufgang in den nächsten drei Tagen.')
    : '';
}

function initialCamera() {
  return cameraFromAngles((system.azimuth + 342) % 360, Math.max(12, system.altitude - 5));
}

function text(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function levelCamera(basis) {
  const { azimuth, altitude } = anglesFromVector(basis.forward);
  return cameraFromAngles(azimuth, altitude);
}

function renderGuide(active, point, vector, covered = false) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const { x, y, visible } = point;
  guide.hidden = !active || !width || !height || (!covered && visible && x >= 0 && x <= width && y >= 0 && y <= height);
  if (guide.hidden) return;
  const component = ({ x, y, z }) => x * vector.x + y * vector.y + z * vector.z;
  const mirror = state.mirrored ? -1 : 1;
  let horizontal = component(camera.right) * mirror;
  const vertical = -component(camera.up);
  if (Math.hypot(horizontal, vertical) < 1e-9) horizontal = mirror;
  const halfWidth = guide.offsetWidth / 2;
  const halfHeight = guide.offsetHeight / 2;
  const topControls = element('map-top');
  const top = topControls.offsetTop + topControls.offsetHeight + halfHeight + 4;
  const bottom = element('map-notices').offsetTop - halfHeight - 4;
  if (top > bottom) {
    guide.hidden = true;
    return;
  }
  const centerY = Math.max(top, Math.min(bottom, height / 2));
  const verticalRoom = vertical < 0 ? centerY - top : bottom - centerY;
  const horizontalScale = (width / 2 - halfWidth - 8) / Math.max(1e-9, Math.abs(horizontal));
  const verticalScale = vertical === 0 ? Infinity : verticalRoom / Math.abs(vertical);
  const scale = Math.min(horizontalScale, verticalScale);
  let guideX = width / 2 + horizontal * scale;
  const guideY = centerY + vertical * scale;
  if (pointing.testing && Math.abs(guideX - width / 2) < halfWidth + 19 &&
      Math.abs(guideY - height / 2) < halfHeight + 19) {
    // Keep the bearing arrow but move its box to a free side of the crosshair.
    guideX = horizontal < 0 ? halfWidth + 8 : width - halfWidth - 8;
  }
  const countdown = element('pointing-countdown');
  if (!countdown.hidden && guideX - halfWidth < countdown.offsetLeft + countdown.offsetWidth + 4 &&
      guideY + halfHeight > height / 2 - countdown.offsetHeight / 2 - 4 &&
      guideY - halfHeight < height / 2 + countdown.offsetHeight / 2 + 4) {
    guideX = width - halfWidth - 8;
  }
  guide.style.left = guideX + 'px';
  guide.style.top = guideY + 'px';
  element('guide-arrow').style.transform = 'rotate(' + (Math.atan2(horizontal, -vertical) * 180 / Math.PI) + 'deg)';
  text(element('guide-distance'), Math.round(Math.acos(Math.max(-1, Math.min(1, component(camera.forward)))) * 180 / Math.PI) + '°');
}

function render() {
  const sky = state.view === 'sky';
  const following = followPhase === 'active';
  state.headingKnown = pointing.headingKnown;
  pointing.render(sky && !moving);
  const point = paint(canvas, state, system, camera, progress, globe, skyFrame);
  for (const marker of point.markers) {
    const button = markerButtons.get(marker.id);
    const onScreen = marker.visible && marker.x >= 0 && marker.x <= canvas.clientWidth &&
      marker.y >= 0 && marker.y <= canvas.clientHeight;
    button.hidden = !sky || moving || !onScreen || (marker.altitude < 0 && marker.id !== 'jupiter');
    if (!button.hidden) {
      button.style.left = marker.x + 'px';
      button.style.top = marker.y + 'px';
      if (marker.id !== 'jupiter') button.style.setProperty('--planet-color', marker.color);
    }
    const selected = String(state.selected === marker.id);
    if (button.getAttribute('aria-pressed') !== selected) button.setAttribute('aria-pressed', selected);
  }
  element('pointing-slot').hidden = !sky;
  element('center').toggleAttribute('data-following', following);
  followButton.disabled = moving || (!sky && followPhase === 'off');
  followButton.setAttribute('aria-pressed', String(followPhase !== 'off'));
  element('fly').hidden = !sky || state.selected !== 'jupiter';
  element('back').hidden = sky;
  element('jupiter-zoom').hidden = sky || moving;
  zoomOut.disabled = state.zoom === 1;
  element('map-era').hidden = sky || moving || !point.textured;
  element('apply-update').disabled = moving || applyingUpdate;
  zoomIn.disabled = state.zoom === MAX_ZOOM;
  zoomReset.disabled = state.zoom === 1;
  for (const button of timeButtons) {
    button.disabled = !sky || moving;
    const pressed = String(state.timeMode === 'test' && button.dataset.utc === state.utc);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
  }
  element('time-now').setAttribute('aria-pressed', String(state.timeMode === 'now'));
  element('my-location').disabled = !sky || moving || locationPending;
  element('forget-location').disabled = !sky || moving;
  element('forget-location').hidden = !state.personalSite;
  for (const id of ['center', 'fly', 'back', 'time-now']) element(id).disabled = moving || (!sky && id === 'time-now');
  const { azimuth, altitude } = anglesFromVector(camera.forward);
  const heading = state.headingKnown ? 'Azimut ' + (Math.round(azimuth) % 360) + '° · ' : '';
  const pointingLabel = pointing.name ? 'ausgerichtet an ' + pointing.name
    : state.headingKnown ? 'Kompass, ungefähr' : 'nicht ausgerichtet';
  const hint = element('compass-hint');
  if (!hint.hidden) text(hint, 'Kompass springt: Handy als Acht bewegen.' + (pointing.name ? ' Bitte neu ausrichten.' : ''));
  text(element('direction'), sky
    ? heading + 'Höhe ' + Math.round(altitude) + '°' + (following && !pointing.aligning ? ' · ' + pointingLabel : followPhase === 'waiting' ? ' · wartet auf Kompass' : '')
    : 'Jupiter · ' + state.zoom.toLocaleString('de', { maximumFractionDigits: 1 }) + '×');
  const selected = skyFrame.planets.find(({ id }) => id === state.selected);
  text(element('status'), moving ? (sky ? 'Rückflug zum Erdhimmel' : 'Flug zu Jupiter')
    : !sky ? (state.zoom > 1 ? 'Monde können außerhalb des Bildausschnitts liegen' : 'Mondübersicht zur gewählten Zeit')
    : [selected?.id === 'jupiter' ? 'Jupiter ausgewählt · Doppeltipp zum Flug'
      : selected ? selected.name + ' ausgewählt' : '',
      !state.headingKnown ? 'Bitte an einem bekannten Objekt ausrichten.'
        : riseText || (selected ? '' : (following ? 'Handy ausrichten · Objekt antippen' : 'Wischen zum Ausrichten · Objekt antippen'))]
      .filter(Boolean).join(' · '));
  const other = pointing.target;
  const guideVector = other?.vector ?? vectorFromAngles(system.azimuth, system.altitude);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const guidePoint = other ? project(guideVector, camera, width, height, state.mirrored) : point;
  const ring = element('second-ring');
  let showRing = false;
  if (other && sky && !moving && guidePoint.visible && guidePoint.x >= 0 && guidePoint.x <= width) {
    const top = element('map-top');
    const bottom = element('map-notices');
    const radius = 22;
    showRing = guidePoint.y - radius >= top.offsetTop + top.offsetHeight &&
      guidePoint.y + radius <= bottom.offsetTop;
    if (showRing) {
      ring.style.left = guidePoint.x + 'px';
      ring.style.top = guidePoint.y + 'px';
    }
  }
  ring.hidden = !showRing;
  renderGuide(following && state.headingKnown && sky && !moving && !pointing.aligning &&
    (!pointing.testing || !!other), guidePoint, guideVector, !!other && ring.hidden);
  const clock = element('clock');
  if (clock.dateTime !== state.utc) {
    clock.dateTime = state.utc;
    text(clock, clockFormat.format(new Date(state.utc)) + ' Ortszeit');
  }
  text(element('site-label'), state.site === BOCHUM
    ? 'Sternwarte Bochum (' + (state.timeMode === 'test' ? 'Testmodus' : 'Referenzort') + ')'
    : 'Mein Standort');
}

function scheduleRender() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    if (!moving) render();
  });
}

function setTime(mode, utc) {
  state.timeMode = mode;
  state.utc = utc;
  state.selected = null;
  lastTap = -Infinity;
  refreshSky(true);
  if (followPhase !== 'active') camera = initialCamera();
  render();
}

function tick() {
  if (moving || state.view !== 'sky' || state.timeMode !== 'now' || performance.now() < resumeAt) return;
  const utc = nowUtc();
  if (utc === state.utc) return;
  state.utc = utc;
  refreshSky();
  scheduleRender();
}

function stopFollowingFrames() {
  if (followFrame) cancelAnimationFrame(followFrame);
  followFrame = 0;
  followTime = 0;
}

function scheduleFollow() {
  if (followFrame || !sensorCamera || moving || state.view !== 'sky' || followPhase !== 'active' ||
      document.hidden || heldPointers.size || performance.now() < holdUntil ||
      cameraDistance(camera, sensorCamera) < 1e-6) return;
  if (!followTime) followTime = performance.now();
  followFrame = requestAnimationFrame(followCamera);
}

function followCamera(now) {
  followFrame = 0;
  if (!sensorCamera || moving || state.view !== 'sky' || followPhase !== 'active' ||
      document.hidden || heldPointers.size || performance.now() < holdUntil) {
    followTime = 0;
    return;
  }
  camera = smoothCamera(camera, sensorCamera, now - followTime);
  render();
  followTime = camera === sensorCamera ? 0 : now;
  if (followTime) scheduleFollow();
}

pointing = createPointing({
  element, version: '0.3.2', onChange: render,
  isSky: () => !moving && state.view === 'sky',
  onCalibration(aim) {
    if (aim) sensor.lockSource();
    if (rawSensorCamera) sensorCamera = pointing.corrected(rawSensorCamera);
    if (aim && state.view === 'sky' && !moving) camera = pointing.corrected(aim);
    render();
    scheduleFollow();
  },
});
pointing.updateSky(skyFrame);

const sensor = createOrientationSensor({
  onState(phase, message, source) {
    const wasActive = followPhase === 'active';
    followPhase = phase;
    window.clearTimeout(sensorNoticeTimeout);
    const notice = element('sensor-status');
    notice.hidden = !message;
    text(notice, message);
    if (phase === 'off' && message) sensorNoticeTimeout = window.setTimeout(hideSensorNotice, 10000);
    if (phase === 'off') {
      if (wasActive && state.view === 'sky') camera = levelCamera(camera);
      else if (wasActive && sensorCamera) earthCamera = levelCamera(sensorCamera);
      sensorCamera = undefined;
      rawSensorCamera = undefined;
      heldPointers.clear();
      holdUntil = 0;
      window.clearTimeout(holdTimeout);
      stopFollowingFrames();
    }
    pointing.setSource(source);
    render();
  },
  onCamera(next, screenAngle) {
    rawSensorCamera = next;
    pointing.record(next, screenAngle);
    sensorCamera = pointing.corrected(next);
    scheduleFollow();
  },
  onCompassHint(visible) {
    pointing.setHint(visible);
    const hint = element('compass-hint');
    if (hint.hidden === visible) {
      hint.hidden = !visible;
      render();
    }
  },
});
followButton.addEventListener('click', () => {
  if (followPhase === 'off') void sensor.start();
  else sensor.stop();
});

function fly(toJupiter) {
  if (moving || applyingUpdate || toJupiter === (state.view === 'jupiter')) return;
  touchPoints.clear();
  pinch = undefined;
  stopFollowingFrames();
  const start = camera;
  if (toJupiter) {
    earthCamera = start;
    state.zoom = 1;
  }
  const end = toJupiter ? cameraFromAngles(system.azimuth, system.altitude) : earthCamera;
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
    const destination = !toJupiter && followPhase === 'active' && sensorCamera ? sensorCamera : end;
    camera = interpolateCamera(start, destination, eased);
    moving = fraction < 1;
    if (!moving && !toJupiter) resumeAt = performance.now() + 1000;
    render();
    if (!moving && reloadReady) location.reload();
    else if (moving) requestAnimationFrame(frame);
    else {
      (toJupiter ? element('back') : !target.hidden ? target : followPhase === 'active' ? followButton : element('center')).focus();
      scheduleFollow();
    }
  }
  requestAnimationFrame(frame);
}

function hideSensorNotice() {
  window.clearTimeout(sensorNoticeTimeout);
  element('sensor-status').hidden = true;
}

map.addEventListener('pointerdown', (event) => {
  if (followPhase === 'off') hideSensorNotice();
  if (!moving && state.view === 'jupiter' && event.pointerType === 'touch') {
    map.setPointerCapture(event.pointerId);
    touchPoints.set(event.pointerId, [event.clientX, event.clientY]);
    if (touchPoints.size === 2) {
      const distance = pinchDistance();
      pinch = distance > 0 ? { distance, zoom: state.zoom } : undefined;
    }
    return;
  }
  if (moving || state.view !== 'sky' || event.button !== 0) return;
  if (followPhase === 'active') {
    heldPointers.add(event.pointerId);
    window.clearTimeout(holdTimeout);
    stopFollowingFrames();
    return;
  }
  if (!event.isPrimary) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, angles: anglesFromVector(camera.forward), dragged: false };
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
  if (followPhase === 'active' || !gesture || gesture.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.dragged && Math.hypot(dx, dy) < 6) return;
  if (!gesture.dragged) map.setPointerCapture(event.pointerId);
  gesture.dragged = true;
  const degrees = 72 / canvas.clientWidth;
  const horizontalScale = Math.max(.2, Math.cos(gesture.angles.altitude * Math.PI / 180));
  const azimuthDelta = dx * degrees / horizontalScale * (state.mirrored ? -1 : 1);
  const azimuth = ((gesture.angles.azimuth - azimuthDelta) % 360 + 360) % 360;
  const altitude = Math.max(-90, Math.min(90, gesture.angles.altitude + dy * degrees));
  camera = cameraFromAngles(azimuth, altitude);
  lastTap = -Infinity;
  scheduleRender();
});
for (const name of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']) {
  map.addEventListener(name, (event) => {
    if (name === 'lostpointercapture' && event.target !== map) return;
    if (touchPoints.delete(event.pointerId)) {
      const distance = touchPoints.size === 2 ? pinchDistance() : 0;
      pinch = distance > 0 ? { distance, zoom: state.zoom } : undefined;
    }
    if (gesture?.id === event.pointerId) gesture = undefined;
  });
}
function resumeFollow() {
  const wait = holdUntil - performance.now();
  if (wait > 0) holdTimeout = window.setTimeout(resumeFollow, Math.ceil(wait));
  else {
    holdTimeout = 0;
    scheduleFollow();
  }
}

for (const name of ['pointerup', 'pointercancel']) {
  window.addEventListener(name, ({ pointerId }) => {
    if (!heldPointers.delete(pointerId) || heldPointers.size) return;
    holdUntil = performance.now() + 420;
    holdTimeout = window.setTimeout(resumeFollow, 420);
  });
}

target.addEventListener('click', (event) => {
  if (moving || state.view !== 'sky') return;
  const now = performance.now();
  if (state.selected === 'jupiter' && event.detail > 0 && now - lastTap < 420) {
    fly(true);
    return;
  }
  lastTap = event.detail > 0 ? now : -Infinity;
  state.selected = 'jupiter';
  render();
});
for (const [id, button] of markerButtons) {
  if (id === 'jupiter') continue;
  button.addEventListener('click', () => {
    if (moving || state.view !== 'sky') return;
    state.selected = id;
    lastTap = -Infinity;
    render();
  });
}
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
  camera = cameraFromAngles(system.azimuth, system.altitude);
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
  button.addEventListener('click', () => setTime('test', button.dataset.utc));
}
element('time-now').addEventListener('click', () => {
  if (state.timeMode === 'test') setTime('now', nowUtc());
});

function locationMessage(message) {
  const notice = element('location-status');
  notice.hidden = !message;
  text(notice, message);
}

let locationRequest = 0;
element('my-location').addEventListener('click', () => {
  if (!navigator.geolocation) {
    locationMessage('Standortfreigabe in diesem Browser nicht verfügbar.');
    return;
  }
  const request = ++locationRequest;
  locationPending = true;
  locationMessage('Standort wird ermittelt …');
  render();
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== locationRequest) return;
    locationPending = false;
    state.personalSite = roundedSite(coords.latitude, coords.longitude);
    try {
      localStorage.setItem('sternkompass.location', JSON.stringify(state.personalSite));
    } catch {
      locationMessage('Standort wird nur für diese Sitzung verwendet.');
    }
    if (state.timeMode === 'now' && state.view === 'sky' && !moving) setTime('now', nowUtc());
    else render();
    if (element('location-status').textContent === 'Standort wird ermittelt …') {
      locationMessage(state.timeMode === 'test' ? 'Standort gespeichert. Der Testmodus verwendet Bochum.' : '');
    }
  }, (error) => {
    if (request !== locationRequest) return;
    locationPending = false;
    locationMessage(error.code === 3 ? 'Standortabfrage dauerte zu lange.' : 'Standort konnte nicht verwendet werden.');
    render();
  }, { enableHighAccuracy: false, timeout: 20000, maximumAge: 60000 });
});

element('forget-location').addEventListener('click', () => {
  locationRequest++;
  locationPending = false;
  state.personalSite = null;
  try {
    localStorage.removeItem('sternkompass.location');
    locationMessage('Standort vergessen.');
  } catch {
    locationMessage('Standort in dieser Sitzung zurückgesetzt. Browserspeicher ist nicht verfügbar.');
  }
  if (state.timeMode === 'now') setTime('now', nowUtc());
  else render();
});

window.setInterval(tick, 250);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    heldPointers.clear();
    holdUntil = 0;
    window.clearTimeout(holdTimeout);
    stopFollowingFrames();
  } else {
    tick();
    scheduleFollow();
  }
});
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
