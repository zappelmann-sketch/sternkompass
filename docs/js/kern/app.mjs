import { setupLandscape } from './querformat.mjs';
import { createMapScales } from '../grafik/skalen.mjs';
import { BOCHUM, jupiterAt } from '../himmel/jupiter.mjs';
import { anglesFromVector, cameraDistance, cameraFromAngles, interpolateCamera, meanCamera, northOffset, project, smoothCamera, vectorFromAngles } from '../himmel/lage.mjs';
import { markAlignment, markDirection } from '../himmel/gradnetz.mjs';
import { createCaptureMonitor, createReferenceGate } from '../himmel/aufnahme.mjs';
import { createGyroTest } from '../himmel/kreiseltest.mjs';
import { createOrientationSensor } from '../sensoren/ausrichtung.mjs';
import { createCameraFeed } from '../sensoren/kamera.mjs';
import { cameraCrop, cameraFocalLength, DEFAULT_CAMERA_FIELD, projectCamera } from '../himmel/kamera.mjs';
import { angleBetween, recognitionDrift, recognitionMotion, transferAlignment } from '../himmel/ausrichten.mjs';
import { createPointing, referencesLostOnPause } from './peilung.mjs';
import { starsAt } from '../himmel/sterne.mjs';
import { nextJupiterRise, planetsAt } from '../himmel/planeten.mjs';
import { paint } from '../grafik/himmel.mjs';
import { paintStarChart } from '../grafik/sternkarte.mjs';
import { createGlobeRenderer } from '../grafik/globus.mjs';
import { setupUpdates, setupWakeLock } from './plattform.mjs';

import { cameraLines, createJournal, fileNames, viewLabel } from './testbericht.mjs';
import { openPhotoArchive } from './fotoarchiv.mjs';
import { checksum, storedZip } from './zip.mjs';

const element = (id) => document.getElementById(id);
const map = element('map');
const journal = createJournal();
const preferences = 'sternkompass.preferences';
let prefs = {};
try { prefs = JSON.parse(localStorage.getItem(preferences)) || {}; } catch {}
function remember(values) {
  Object.assign(prefs, values);
  try { localStorage.setItem(preferences, JSON.stringify(prefs)); } catch {}
}
function logEvent(message) {
  journal.event(message);
}
logEvent((performance.getEntriesByType('navigation')[0]?.type === 'reload' ? 'Neu geladen' : 'Seitenstart') + ' · Version ' + element('app-version').textContent);
let guideMargin = 8;
const updateScales = createMapScales(element, scheduleRender);
const canvas = element('sky-image');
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
let waitingAltitude;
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
let frozenSky;
let cameraZoom = 1;
const monitor = createCaptureMonitor(journal.ratePair);
const referenceGate = createReferenceGate({ motionFresh: monitor.motionFresh });
let recognition;
let automaticAlignment;
let temporaryAlignment;
let followSource;
// Keep the last successful exposure for the report, independent of calibration resets.
let previousExposure;
let recognitionMessage = '';
let recognitionMessageTimer;
const NO_RECOGNITION = 'Keine Sterne sicher erkannt. Freien Himmel suchen und Handy ruhig halten.';
let cameraField = DEFAULT_CAMERA_FIELD;
try {
  const saved = Number(localStorage.getItem('sternkompass.cameraField'));
  if (saved >= 50 && saved <= 90) cameraField = saved;
} catch {
  // The field of view can still be adjusted for this visit.
}
const cameraButton = element('camera');
const cameraMix = element('camera-mix');
let cameraLogged = false;
const cameraFeed = createCameraFeed({
  surface: element('camera-image'), fallback: element('camera-fallback'),
  onInventory(inputs, limits, settings) {
    journal.setCameras(cameraLines(inputs, limits, settings));
  },
  onChange() {
    if (!cameraFeed.active && !cameraFeed.pending && cameraFeed.message) logEvent('Kamera: ' + cameraFeed.message);
    if (cameraFeed.active !== cameraLogged) {
      cameraLogged = cameraFeed.active;
      logEvent(cameraLogged ? 'Kamera an' : 'Kamera aus');
    }
    if (!cameraFeed.frozen) frozenSky = undefined;
    if (!cameraFeed.active && recognition) finishRecognition();
    render();
  },
  onPhoto() {
    const crop = cameraZoom === 1 ? { x: 0, y: 0, width: cameraFeed.width, height: cameraFeed.height }
      : cameraCrop(cameraFeed.width, cameraFeed.height, canvas.clientWidth, canvas.clientHeight, cameraZoom);
    frozenSky = { camera, frame: skyFrame, mirrored: state.mirrored, field: cameraField,
      zoom: cameraZoom, crop, videoWidth: cameraFeed.width, videoHeight: cameraFeed.height, date: new Date() };
    pointing.cancelExposure();
    render();
    landscape.showPhoto();
  },
});

function finishRecognition(message = '', result = {}) {
  if (recognition?.waiting) {
    recognition.cancel?.();
    logEvent('Erkennen: Warten abgebrochen');
  } else if (recognition) {
    // A cancelled or moving exposure may end before solveCapture has a mean pose.
    result.capture = recognition.diagnostics ?? monitor.end(performance.now());
    const refresh = pointing.recordRecognition(result, camera, !!result.count || state.headingKnown, recognition.capturedAt);
    monitor.onRecorded(refresh);
    logEvent('Erkennen: ' + (result.count ? result.count + ' Sterne erkannt' : result.motion ? 'zu viel Bewegung' : message ? 'keine sicher erkannt' : 'abgebrochen'));
  }
  clearTimeout(recognitionMessageTimer);
  recognitionMessageTimer = undefined;
  recognition?.worker?.terminate();
  recognition = undefined;
  cameraFeed.cancelLightCapture();
  recognitionMessage = message;
}

function correctedCamera(raw) {
  const alignment = temporaryAlignment ?? automaticAlignment;
  if (!alignment) return pointing.corrected(raw);
  return transferAlignment(raw, alignment.reference, alignment.solved);
}

function forgetGyroReference() {
  // A new sensor subscription may start with a different heading origin.
  if (previousExposure) previousExposure = { solved: previousExposure.solved };
}

function resetRecognition(message = '') {
  clearMark();
  if (automaticAlignment) logEvent('Sternerkennung zurückgesetzt');
  automaticAlignment = undefined;
  remember({ aligned: false });
  finishRecognition(message);
  sensor.useCompass();
  if (rawSensorCamera) sensorCamera = correctedCamera(rawSensorCamera);
  render();
  scheduleFollow();
}

function captureSample(kind, next, screenAngle) {
  if (!recognition || recognition.waiting || recognition.worker) return;
  const samples = recognition[kind];
  if (screenAngle !== recognition.screenAngle ||
      (samples.length && cameraDistance(samples[0].camera, next) > .4)) {
    finishRecognition('Zu viel Bewegung. Handy auflegen oder Stativ nehmen.', { motion: true });
    render();
    return;
  }
  samples.push({ camera: next, time: performance.now() });
}

function meanReading(samples, end) {
  if (!samples.length) return undefined;
  return meanCamera(samples.map(({ camera, time }, index) => ({
    camera, weight: Math.max(.001, (samples[index + 1]?.time ?? end) - time),
  })));
}

function solveCapture(job, image) {
  if (recognition !== job) return;
  const end = performance.now();
  job.capturedAt = new Date();
  const absolute = meanReading(job.absolute, end);
  const relative = meanReading(job.relative, end);
  job.diagnostics = monitor.end(end, relative);
  if (!image || !(absolute || relative)) {
    finishRecognition(NO_RECOGNITION);
    render();
    return;
  }
  try {
    const worker = new Worker(new URL('../himmel/erkennung-worker.mjs', import.meta.url), { type: 'module' });
    job.worker = worker;
    worker.onmessage = ({ data: result }) => {
      if (recognition !== job) return;
      if (!result || sensor.screenAngle !== job.screenAngle || state.site !== job.site) {
        finishRecognition(NO_RECOGNITION);
        render();
        return;
      }
      const useGyro = !!relative && !!sensor.reading('relative');
      const reference = useGyro ? relative : absolute;
      if (!reference) {
        finishRecognition(NO_RECOGNITION);
        render();
        return;
      }
      clearMark();
      const drift = recognitionDrift(automaticAlignment, relative, result.camera, end);
      const exposure = { solved: result.camera, relative };
      const rotation = recognitionMotion(previousExposure, exposure);
      previousExposure = exposure;
      pointing.resetAlignment();
      pointing.invalidateReadings();
      automaticAlignment = {
        reference, solved: result.camera, gyroscope: useGyro, capturedAt: end,
        matches: result.matches.map(({ object }) => ({ catalogIndex: object.catalogIndex, id: object.id })),
      };
      remember({ aligned: 'recognition' });
      logEvent('Lagequelle: Sternerkennung mit ' + (useGyro ? 'Kreisel' : 'Kompass'));
      if (useGyro) sensor.useGyroscope();
      else sensor.useCompass();
      const latest = sensor.reading(useGyro ? 'relative' : 'absolute') ?? reference;
      rawSensorCamera = latest;
      camera = sensorCamera = correctedCamera(latest);
      cameraField = result.field;
      saveCameraField();
      let summary = result.matches.length + ' Sterne erkannt. Karte ausgerichtet';
      if (drift) {
        summary += ', lag ' + drift.angle.toLocaleString('de', {
          minimumFractionDigits: 1, maximumFractionDigits: 1,
        }) + '° daneben.';
      } else {
        const offset = absolute && Math.round(Math.abs(northOffset(result.camera, absolute)));
        summary += (absolute ? ', Kompass lag ' + offset + '° daneben.' : '.') +
          (useGyro ? ' Lage danach: Kreisel.' : ' Kein Kreisel verfügbar. Lage danach: Kompass.');
      }
      finishRecognition(summary, { count: result.matches.length, rms: result.rms, gyroscope: useGyro, drift, rotation });
      recognitionMessageTimer = setTimeout(() => {
        recognitionMessageTimer = undefined;
        recognitionMessage = '';
        render();
      }, 8000);
      render();
    };
    worker.onerror = () => {
      if (recognition !== job) return;
      finishRecognition(NO_RECOGNITION);
      render();
    };
    worker.postMessage({ image, context: { camera: relative ?? absolute, field: job.field, objects: job.objects } },
      [image.sum.buffer]);
  } catch {
    finishRecognition(NO_RECOGNITION);
    render();
  }
}

element('recognize').addEventListener('click', () => {
  if (recognition) {
    finishRecognition();
    render();
    return;
  }
  if (!cameraFeed.active || followPhase !== 'active' || frozenSky || cameraFeed.exposing) return;
  finishRecognition();
  requestRecognition();
});

function requestRecognition() {
  const request = { waiting: true };
  recognition = request;
  if (!sensor.reading('relative')) return beginRecognition();
  const before = monitor.motionSummary();
  request.cancel = referenceGate.request(wait => beginRecognition(wait, wait == null ? undefined : before), message => {
    recognitionMessage = message;
    render();
  });
}

function beginRecognition(wait, beforeWait) {
  const job = {
    screenAngle: sensor.screenAngle, site: state.site, field: cameraField,
    absolute: [], relative: [],
    objects: [
      ...skyFrame.stars.map((object, catalogIndex) => ({ ...object, key: 'star-' + catalogIndex, catalogIndex })),
      ...skyFrame.planets.map(object => ({ ...object, key: object.id, kind: 'planet', magnitude: -1 })),
    ].filter(object => object.altitude > 0),
  };
  // Preparing the catalogue can use up the last milliseconds of freshness.
  const start = performance.now();
  if (sensor.relativeAlpha !== undefined && !referenceGate.isFresh(start)) return requestRecognition();
  if (!cameraFeed.captureLight(image => solveCapture(job, image), monitor.frame)) {
    finishRecognition(NO_RECOGNITION);
    render();
    return;
  }
  recognition = job;
  logEvent('Erkennen gestartet');
  for (const kind of ['absolute', 'relative']) {
    const reading = sensor.reading(kind);
    if (reading) captureSample(kind, reading, job.screenAngle);
  }
  monitor.begin(start, {
    relative: job.relative[0]?.camera,
    absolute: job.absolute[0]?.camera,
  }, wait, beforeWait);
  recognitionMessage = 'Sterne werden gesucht. Handy ruhig halten.';
  render();
}
element('recognition-reset').addEventListener('click', () => resetRecognition());
function dismissRecognitionNotice(event) {
  if (event.target.closest('#menu-toggle, #menu-rail')) return;
  if (event.target.closest('#snapshot')) return;
  if (recognition || recognitionMessageTimer || !recognitionMessage ||
      !event.target.closest('button, input, summary')) return;
  recognitionMessage = '';
  scheduleRender();
}
document.querySelector('main').addEventListener('click', dismissRecognitionNotice, true);
document.querySelector('main').addEventListener('input', dismissRecognitionNotice);

function saveCameraField() {
  try { localStorage.setItem('sternkompass.cameraField', String(cameraField)); } catch {}
}

function renderCamera(sky) {
  const active = sky && cameraFeed.active;
  if (!active && !cameraFeed.pending && cameraZoom !== 1) {
    cameraZoom = 1;
    touchPoints.clear();
    pinch = undefined;
  }
  const photo = active && cameraFeed.frozen;
  const mix = photo ? 50 : cameraMix.valueAsNumber;
  cameraButton.hidden = !sky || followPhase === 'off';
  text(cameraButton, cameraFeed.pending ? 'Kamera abbrechen' : active ? 'Kamera aus' : 'Kamera');
  cameraButton.setAttribute('aria-pressed', String(active || cameraFeed.pending));
  const controls = element('camera-controls');
  if (controls.hidden === active) controls.hidden = !active;
  const shutter = element('camera-photo');
  const busy = cameraFeed.exposing || !!recognition;
  if (shutter.hidden !== photo) shutter.hidden = photo;
  if (shutter.disabled !== busy) shutter.disabled = busy;
  const recognize = element('recognize');
  const canRecognize = active && followPhase === 'active' && !photo;
  const disabled = cameraFeed.exposing || !pointing.readingAvailable;
  if (recognize.hidden === canRecognize) recognize.hidden = !canRecognize;
  if (recognize.disabled !== disabled) recognize.disabled = disabled;
  const pressed = String(!!recognition);
  if (recognize.getAttribute('aria-pressed') !== pressed) recognize.setAttribute('aria-pressed', pressed);
  element('recognition-reset').hidden = !automaticAlignment || !sky;
  element('photo-save').hidden = element('photo-close').hidden = !photo;
  cameraMix.disabled = photo;
  element('camera-wider').disabled = photo || cameraField >= 90;
  element('camera-narrower').disabled = photo || cameraField <= 50;
  if (active) {
    text(element('camera-angle'), cameraField.toLocaleString('de', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '°');
    text(element('camera-zoom-factor'), cameraZoom.toLocaleString('de', { maximumFractionDigits: 1 }) + '×');
    element('camera-zoom-out').disabled = photo || !!recognition || cameraZoom <= 1;
    element('camera-zoom-reset').disabled = photo || !!recognition || cameraZoom <= 1;
    element('camera-zoom-in').disabled = photo || !!recognition || cameraZoom >= 8;
    cameraFeed.setView(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1, cameraZoom);
  } else if (cameraFeed.pending) {
    cameraFeed.setView(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1, 1);
  }
  const status = cameraFeed.exposing ? 'Foto wird aufgenommen …' : cameraFeed.message || recognitionMessage;
  element('camera-status').hidden = !sky || !status;
  text(element('camera-status'), status);
  cameraFeed.setPalette(state.night, state.light);
  if (active) {
    map.style.setProperty('--camera-opacity', String(Math.min(1, mix / 50)));
    map.style.setProperty('--camera-mirror', (frozenSky?.mirrored ?? state.mirrored) ? '-1' : '1');
  }
  const testing = !photo && (state.grid || state.mark);
  canvas.style.opacity = active && !testing ? String(Math.min(1, (100 - mix) / 50)) : '';
  return active;
}

cameraButton.addEventListener('click', () => {
  if (cameraFeed.pending || cameraFeed.active) {
    remember({ camera: false });
    cameraFeed.stop();
  } else if (followPhase !== 'off' && state.view === 'sky' && !moving) {
    remember({ camera: true });
    cameraZoom = prefs.zoom ?? 1;
    cameraFeed.setPalette(state.night, state.light);
    void cameraFeed.start();
  }
});
cameraMix.addEventListener('input', () => {
  remember({ mix: cameraMix.valueAsNumber });
  render();
});
function setCameraZoom(value) {
  const zoom = Math.max(1, Math.min(8, value));
  if (!cameraFeed.active || frozenSky || recognition || zoom === cameraZoom) return;
  cameraZoom = zoom;
  remember({ zoom });
  scheduleRender();
}
element('camera-zoom-out').addEventListener('click', () => setCameraZoom(cameraZoom / 2));
element('camera-zoom-in').addEventListener('click', () => setCameraZoom(cameraZoom * 2));
element('camera-zoom-reset').addEventListener('click', () => setCameraZoom(1));
for (const [id, step] of [['camera-narrower', -.5], ['camera-wider', .5]]) {
  element(id).addEventListener('click', () => {
    cameraField = Math.max(50, Math.min(90, Math.round((cameraField + step) * 10) / 10));
    saveCameraField();
    render();
  });
}
element('camera-photo').addEventListener('click', cameraFeed.takePhoto);
element('photo-close').addEventListener('click', cameraFeed.closePhoto);
element('photo-save').addEventListener('click', () => {
  if (!frozenSky) return;
  const snapshot = frozenSky;
  const image = document.createElement('canvas');
  image.width = Math.round(snapshot.crop.width);
  image.height = Math.round(snapshot.crop.height);
  cameraFeed.paintPhoto(image, snapshot.crop);
  const ctx = image.getContext('2d');
  if (snapshot.mirrored) {
    ctx.save();
    ctx.translate(image.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(image, 0, 0);
    ctx.restore();
  }
  const scale = Math.max(1, Math.max(image.width, image.height) / 900);
  const width = image.width / scale, height = image.height / scale;
  const cameraFocal = cameraFocalLength(snapshot.videoWidth, snapshot.videoHeight,
    width, height, snapshot.field, snapshot.zoom);
  const ink = state.night ? 'hsl(0 80% ' + Math.min(state.light, 67) + '%)' : '#dce6fa';
  ctx.scale(scale, scale);
  paintStarChart(ctx, snapshot.frame, snapshot.camera, width, height, {
    ...state, mirrored: snapshot.mirrored, cameraFocal, photoOverlay: true, hideSkyObjects: false,
  }, ink);
  image.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const date = snapshot.date;
    const localDate = [date.getFullYear(), date.getMonth() + 1, date.getDate(),
      date.getHours(), date.getMinutes(), date.getSeconds()]
      .map((part) => String(part).padStart(2, '0')).join('-');
    link.download = 'sternkompass-' + localDate + '.jpg';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/jpeg', .92);
});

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
  const leftMargin = horizontal < 0 ? 100 : guideMargin;
  const horizontalScale = (width / 2 - halfWidth - leftMargin) / Math.max(1e-9, Math.abs(horizontal));
  const verticalScale = vertical === 0 ? Infinity : verticalRoom / Math.abs(vertical);
  const scale = Math.min(horizontalScale, verticalScale);
  let guideX = width / 2 + horizontal * scale;
  let guideY = centerY + vertical * scale;
  if (pointing.testing && Math.abs(guideX - width / 2) < halfWidth + 19 &&
      Math.abs(guideY - height / 2) < halfHeight + 19) {
    // Keep the bearing arrow but move its box to a free side of the crosshair.
    guideX = width - halfWidth - guideMargin;
  }
  const countdown = element('pointing-countdown');
  if (!countdown.hidden && guideX - halfWidth < countdown.offsetLeft + countdown.offsetWidth + 4 &&
      guideY + halfHeight > height / 2 - countdown.offsetHeight / 2 - 4 &&
      guideY - halfHeight < height / 2 + countdown.offsetHeight / 2 + 4) {
    guideX = width - halfWidth - guideMargin;
  }
  // The confirmation can grow with the photo number, time format and font size.
  if (!snapshotHint.hidden) {
    const left = snapshotHint.offsetLeft, y = snapshotHint.offsetTop;
    const beside = left + snapshotHint.offsetWidth + 5 + halfWidth;
    const below = y + snapshotHint.offsetHeight + 5 + halfHeight;
    if (guideX + halfWidth > left && guideX < beside && guideY + halfHeight > y && guideY < below) {
      if (beside <= width - halfWidth - guideMargin && (below > bottom || beside - guideX < below - guideY)) {
        guideX = beside;
      } else {
        guideY = below;
      }
    }
  }
  guide.style.left = guideX + 'px';
  guide.style.top = guideY + 'px';
  element('guide-arrow').style.transform = 'rotate(' + (Math.atan2(horizontal, -vertical) * 180 / Math.PI) + 'deg)';
  text(element('guide-distance'), Math.round(Math.acos(Math.max(-1, Math.min(1, component(camera.forward)))) * 180 / Math.PI) + '°');
  return {
    left: guideX - halfWidth - 2, right: guideX + halfWidth + 2,
    top: guideY - halfHeight - 2, bottom: guideY + halfHeight + 2,
  };
}

function render() {
  const sky = state.view === 'sky';
  const following = followPhase === 'active';
  state.headingKnown = temporaryAlignment?.headingKnown ??
    (followPhase !== 'waiting' && (!!automaticAlignment || pointing.headingKnown));
  const cameraOn = renderCamera(sky && !moving);
  const basis = frozenSky?.camera ?? camera;
  updateMark(sky && !moving && !frozenSky, basis);
  const other = pointing.target;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const cameraFocal = cameraOn
    ? cameraFocalLength(cameraFeed.width, cameraFeed.height, width, height,
      frozenSky?.field ?? cameraField, cameraZoom) : 0;
  const aiming = cameraOn && !frozenSky && (pointing.aligning ||
    pointing.hideSecondOverlay(!!other && angleBetween(basis.forward, other.vector) < 15));
  const onlyCamera = cameraOn && !frozenSky && cameraMix.valueAsNumber === 100;
  const recognizedObjects = cameraOn && !frozenSky && cameraMix.valueAsNumber > 0
    ? automaticAlignment?.matches.map(({ catalogIndex, id }) =>
      id ? skyFrame.planets.find(object => object.id === id) : skyFrame.stars[catalogIndex]).filter(Boolean)
    : undefined;
  const { azimuth, altitude } = anglesFromVector(basis.forward);
  const showScales = sky && !moving && !frozenSky && followPhase !== 'off';
  const gravityOnly = followPhase === 'waiting' && waitingAltitude !== undefined;
  state.scaleBounds = updateScales(showScales, azimuth, gravityOnly ? waitingAltitude : altitude,
    state.headingKnown, gravityOnly || (following && !!sensorCamera));
  if (state.grid && !showScales) {
    const top = element('map-top');
    state.gridTop = Math.max(50, top.offsetTop + top.offsetHeight);
    state.gridRight = guideMargin;
  }
  const altitudeScale = element('altitude-scale');
  const mark = state.mark && showScales && (cameraOn
    ? projectCamera(state.mark, basis, width, height, state.mirrored, cameraFocal)
    : project(state.mark, basis, width, height, state.mirrored));
  const near = mark?.visible && mark.x >= -14 && mark.x < 112 && Math.abs(mark.y - height / 2) <= 29;
  const side = near ? (mark.y < height / 2 ? 'above' : 'below') : undefined;
  if (altitudeScale.dataset.markNear !== side) {
    if (side) altitudeScale.dataset.markNear = side;
    else delete altitudeScale.dataset.markNear;
  }
  const mirrored = frozenSky?.mirrored ?? state.mirrored;
  pointing.render(sky && !moving, !!frozenSky);
  element('camera-aim').hidden = !aiming;
  element('pointing-slot').hidden = !sky;
  element('center').toggleAttribute('data-following', following);
  followButton.disabled = moving || (!sky && followPhase === 'off');
  followButton.setAttribute('aria-pressed', String(followPhase !== 'off'));
  element('fly').hidden = !sky || state.selected !== 'jupiter';
  element('back').hidden = sky;
  element('jupiter-zoom').hidden = sky || moving;
  zoomOut.disabled = state.zoom === 1;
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
  const heading = state.headingKnown ? 'Azimut ' + (Math.round(azimuth) % 360) + '° · ' : '';
  const pointingLabel = temporaryAlignment ? 'Kreisel' : automaticAlignment ? 'ausgerichtet durch Sternerkennung'
    : pointing.name ? 'ausgerichtet an ' + pointing.name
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
        : riseText || (selected || (following && !element('camera-status').hidden) ? ''
          : (following ? 'Handy ausrichten · Objekt antippen' : 'Wischen zum Ausrichten · Objekt antippen'))]
      .filter(Boolean).join(' · '));
  if (!element('status').textContent) element('status').hidden = true;
  const guideVector = other?.vector ?? vectorFromAngles(system.azimuth, system.altitude);
  const guidePoint = cameraOn
    ? projectCamera(guideVector, basis, width, height, mirrored, cameraFocal)
    : project(guideVector, basis, width, height, state.mirrored);
  const ring = element('second-ring');
  let showRing = false;
  if (other && sky && !moving && !aiming && !onlyCamera && !frozenSky &&
      guidePoint.visible && guidePoint.x >= 0 && guidePoint.x <= width) {
    const top = element('map-top');
    const bottom = element('map-notices');
    const radius = 22;
    showRing = guidePoint.x - radius >= 96 && guidePoint.x + radius <= width - guideMargin &&
      guidePoint.y - radius >= top.offsetTop + top.offsetHeight &&
      guidePoint.y + radius <= bottom.offsetTop;
    if (showRing) {
      ring.style.left = guidePoint.x + 'px';
      ring.style.top = guidePoint.y + 'px';
    }
  }
  ring.hidden = !showRing;
  const guideBounds = renderGuide(following && state.headingKnown && sky && !moving && !aiming && !frozenSky &&
    (!onlyCamera || !!other) && !pointing.aligning &&
    (!pointing.testing || !!other), guidePoint, guideVector,
    !!other && ring.hidden);
  // Lay out the guide before the labels, using the same frame and projection.
  const chartState = cameraOn || guideBounds ? { ...state, cameraFocal, guideBounds,
    hideSkyObjects: aiming || onlyCamera, mirrored, photoOverlay: !!frozenSky, recognizedObjects } : state;
  const point = paint(canvas, chartState, system, basis, progress, globe, frozenSky?.frame ?? skyFrame);
  for (const marker of point.markers) {
    const button = markerButtons.get(marker.id);
    const onScreen = marker.visible && marker.x >= 0 && marker.x <= canvas.clientWidth &&
      marker.y >= 0 && marker.y <= canvas.clientHeight;
    button.hidden = !sky || moving || aiming || onlyCamera || !!frozenSky || !onScreen ||
      (marker.altitude < 0 && marker.id !== 'jupiter');
    if (!button.hidden) {
      button.style.left = marker.x + 'px';
      button.style.top = marker.y + 'px';
      if (marker.id !== 'jupiter') button.style.setProperty('--planet-color', marker.color);
    }
    const selected = String(state.selected === marker.id);
    if (button.getAttribute('aria-pressed') !== selected) button.setAttribute('aria-pressed', selected);
  }
  element('map-era').hidden = sky || moving || !point.textured;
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
  cameraFeed.noteMapFrame(now);
  render();
  followTime = camera === sensorCamera ? 0 : now;
  if (followTime) scheduleFollow();
}

pointing = createPointing({
  element, version: element('app-version').textContent, referenceGate, journal, onChange: render,
  isSky: () => !moving && state.view === 'sky' && !frozenSky,
  cameraActive: () => cameraFeed.active && cameraMix.valueAsNumber > 0,
  onCalibration(aim) {
    remember({ aligned: aim ? 'star' : false });
    if (aim) {
      logEvent('Am Stern ausgerichtet · ' + sensorLabel(followSource));
      if (temporaryAlignment) temporaryAlignment.keepRelative = true;
      clearMark();
      automaticAlignment = undefined;
      finishRecognition();
      sensor.lockSource();
    }
    if (rawSensorCamera) sensorCamera = correctedCamera(rawSensorCamera);
    if (aim && state.view === 'sky' && !moving) camera = correctedCamera(aim);
    render();
    scheduleFollow();
  },
});
pointing.updateSky(skyFrame);

const gridButton = element('grid');
const markButton = element('mark');
const markNotice = element('mark-status');
const markHint = element('mark-hint');
let markSamples;
let cancelMarkWait;
let markTimer;
let markMessage = '';

gridButton.addEventListener('click', () => {
  state.grid = !state.grid;
  remember({ grid: state.grid });
  gridButton.setAttribute('aria-pressed', String(state.grid));
  render();
});

function clearMark(message = '') {
  if (!state.mark && !markSamples && !cancelMarkWait) return;
  cancelMarkWait?.();
  cancelMarkWait = undefined;
  if (state.mark) logEvent('Marke entfernt · ' + viewLabel(snapshotData()));
  remember({ marked: false });
  clearTimeout(markTimer);
  markSamples = state.mark = undefined;
  markMessage = message;
  text(markButton, 'Marke setzen');
  if (temporaryAlignment) {
    const { keepRelative } = temporaryAlignment;
    temporaryAlignment = undefined;
    if (!keepRelative) sensor.useCompass();
    if (rawSensorCamera) sensorCamera = correctedCamera(rawSensorCamera);
    scheduleFollow();
  }
  if (message) markTimer = setTimeout(() => {
    markMessage = '';
    scheduleRender();
  }, 4000);
  scheduleRender();
}

function finishMark() {
  const end = performance.now();
  const { relative, displayed } = markSamples;
  markSamples = undefined;
  markMessage = '';
  if (automaticAlignment?.gyroscope) {
    state.mark = markDirection(displayed, end);
  } else {
    // Separate from the star solution: this is a temporary change of world frame.
    const alignment = markAlignment(relative, displayed, end);
    temporaryAlignment = { ...alignment, headingKnown: state.headingKnown,
      keepRelative: followSource === 'relative' && !!pointing.name };
    state.mark = alignment.solved.forward;
    sensor.useGyroscope();
  }
  remember({ marked: true });
  logEvent('Marke gesetzt · ' + viewLabel(snapshotData()) + ' · Lagequelle: Kreisel');
  render();
}

function startMark(relative, displayed) {
  clearTimeout(markTimer);
  const time = performance.now();
  markSamples = {
    relative: [{ camera: relative, time }],
    displayed: [{ camera: displayed, time }],
    screenAngle: sensor.screenAngle,
  };
  markMessage = 'Marke: 1 s ruhig halten.';
  markTimer = setTimeout(finishMark, 1000);
}

// Record the two streams independently: a quiet sensor need not emit a second event.
function collectMark(kind, next) {
  const readings = markSamples[kind];
  if (sensor.screenAngle !== markSamples.screenAngle || cameraDistance(readings[0].camera, next) > .4) {
    // A change on the compass alone must not restart with an old gyro value.
    requestMark();
    return;
  }
  readings.push({ camera: next, time: performance.now() });
}

function requestMark() {
  clearTimeout(markTimer);
  markSamples = undefined;
  cancelMarkWait = referenceGate.request(wait => {
    cancelMarkWait = undefined;
    startMark(sensor.reading('relative'), wait === undefined ? sensorCamera : correctedCamera(rawSensorCamera));
    scheduleRender();
  }, message => {
    markMessage = message;
    scheduleRender();
  });
}

markButton.addEventListener('click', () => {
  if (state.mark || markSamples || cancelMarkWait) return clearMark();
  const relative = sensor.reading('relative');
  if (!relative || followPhase !== 'active' || !sensorCamera) return;
  text(markButton, 'Marke entfernen');
  requestMark();
  render();
});

function updateMark(live, basis) {
  if (gridButton.disabled === live) gridButton.disabled = !live;
  const ready = followPhase === 'active' && !!sensorCamera && sensor.relativeAlpha !== undefined;
  const disabled = !state.mark && !markSamples && (!live || !ready);
  if (markButton.disabled !== disabled) markButton.disabled = disabled;
  if (markHint.hidden !== ready) markHint.hidden = ready;
  const label = live && state.mark
    ? 'Abstand zur Marke: ' + angleBetween(state.mark, basis.forward).toFixed(1).replace('.', ',') + '° · Kreisel'
    : markMessage;
  if (markNotice.hidden !== !label) markNotice.hidden = !label;
  const liveMode = state.mark ? 'off' : 'polite';
  if (markNotice.getAttribute('aria-live') !== liveMode) markNotice.setAttribute('aria-live', liveMode);
  text(markNotice, label);
}

// The folded camera matrix cannot distinguish all Euler branches at vertical.
// Retain the original beta even if the device stops sending events at rest.
let relativeBeta;
function recordBeta(event) {
  if (event.absolute === true || !Number.isFinite(event.beta)) return;
  relativeBeta = event.beta;
  gyroTest?.noteBeta(relativeBeta);
}

const gyroButton = element('gyro-test');
const gyroStatus = element('gyro-status');
let gyroTest;
let gyroScreen;
let gyroTimer;

function showGyroReady() {
  gyroButton.disabled = followPhase !== 'active' || !sensor.reading('relative');
  text(gyroStatus, followPhase === 'off' ? 'Für den Kreiseltest den Zeigemodus einschalten.'
    : gyroButton.disabled ? 'Noch keine relative Lage vom Kreisel. Handy kurz bewegen.'
    : 'Handy ruhig halten, starten und erst nach der Startmessung drehen.');
}

function stopGyroTest(message) {
  clearTimeout(gyroTimer);
  if (gyroTest) logEvent('Kreiseltest ' + (message.includes('abgebrochen') ? 'abgebrochen' : 'beendet'));
  gyroTest = undefined;
  text(gyroButton, 'Kreiseltest starten');
  showGyroReady();
  text(gyroStatus, message);
}

function showGyroTurn() {
  text(gyroStatus, 'Drehung: ' + gyroTest.turn.toLocaleString('de-DE', {
    minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false,
  }) + '°');
}

function waitForRest() {
  clearTimeout(gyroTimer);
  gyroButton.disabled = true;
  text(gyroStatus, (gyroTest.turn === undefined ? 'Startlage' : 'Endlage') + ': Handy 1 s ruhig halten.');
  gyroTimer = setTimeout(() => {
    if (sensor.screenAngle !== gyroScreen) return cancelGyroTest();
    const result = gyroTest.finishWindow(performance.now());
    if (result) {
      stopGyroTest(pointing.recordGyroTest({ ...result, screenAngle: gyroScreen }));
      return;
    }
    text(gyroButton, 'Kreiseltest beenden');
    gyroButton.disabled = false;
    showGyroTurn();
    gyroTimer = setInterval(showGyroTurn, 150);
  }, 1000);
}

function cancelGyroTest() {
  if (gyroTest) stopGyroTest('Kreiseltest abgebrochen. Zeigemodus und Bildschirmrichtung beibehalten.');
}

gyroButton.addEventListener('click', () => {
  if (gyroTest) {
    if (sensor.screenAngle !== gyroScreen) return cancelGyroTest();
    gyroTest.beginEnd(performance.now());
  } else {
    const camera = sensor.reading('relative');
    if (followPhase !== 'active' || !camera) return showGyroReady();
    gyroScreen = sensor.screenAngle;
    const absolute = sensor.reading('absolute');
    logEvent('Kreiseltest gestartet');
    gyroTest = createGyroTest({ camera, alpha: sensor.relativeAlpha, beta: relativeBeta },
      absolute && { camera: absolute }, performance.now());
  }
  waitForRest();
});

const sensor = createOrientationSensor({
  onMotion(rate, time) {
    const exposureMoved = monitor.motion(rate, time);
    if (markSamples && monitor.motionFresh(time) === false) requestMark();
    if (exposureMoved && recognition && !recognition.waiting && !recognition.worker) {
      finishRecognition('Zu viel Bewegung. Handy auflegen oder Stativ nehmen.', { motion: true });
      render();
    }
  },
  onSample(kind, next, screenAngle, alpha) {
    const time = performance.now();
    monitor.sample(kind, next, time, screenAngle);
    if (kind === 'relative') referenceGate.sample(next, time);
    if (gyroTest) {
      if (screenAngle !== gyroScreen) cancelGyroTest();
      else if (gyroTest.sample(kind, { camera: next, alpha }, performance.now())) waitForRest();
    } else if (kind === 'relative' && gyroButton.disabled && followPhase === 'active') {
      showGyroReady();
    }
    if (kind === 'relative' && markSamples) collectMark('relative', next);
    if (kind === 'relative' && markHint.hidden === false && followPhase === 'active') scheduleRender();
    captureSample(kind, next, screenAngle);
    if (kind !== 'relative' || followPhase !== 'waiting') return;
    // Gravity is independent of heading. The map stays under manual control
    // until the sensor has selected a source.
    const altitude = anglesFromVector(next.forward).altitude;
    if (waitingAltitude === altitude) return;
    waitingAltitude = altitude;
    if (state.view === 'sky' && !moving && !frozenSky) {
      state.scaleBounds = updateScales(true, 0, altitude, false, true);
    }
  },
  onState(phase, message, source) {
    const wasActive = followPhase === 'active';
    if (phase !== 'waiting') waitingAltitude = undefined;
    if (phase !== followPhase) logEvent('Zeigemodus ' + ({ requesting: 'angefragt', waiting: 'wartet', active: 'aktiv', off: 'aus' })[phase]);
    if (source !== followSource) logEvent('Lagequelle: ' + sensorLabel(source));
    followPhase = phase;
    followSource = source;
    if (phase === 'waiting' && prefs.camera) queueMicrotask(resumeTools);
    if (phase === 'waiting') window.addEventListener('deviceorientation', recordBeta);
    if (phase === 'off') {
      window.removeEventListener('deviceorientation', recordBeta);
      relativeBeta = undefined;
      clearMark('Marke entfernt: Zeigemodus aus.');
      remember({ aligned: false });
      referenceGate.invalidate();
      monitor.invalidate();
      cancelGyroTest();
    }
    if (!gyroTest) showGyroReady();
    window.clearTimeout(sensorNoticeTimeout);
    const notice = element('sensor-status');
    notice.hidden = !message;
    text(notice, message);
    if (phase === 'off' && message) sensorNoticeTimeout = window.setTimeout(hideSensorNotice, 10000);
    if (phase === 'off') {
      forgetGyroReference();
      automaticAlignment = undefined;
      finishRecognition();
      if (cameraLogged) logEvent('Kamera aus');
      cameraLogged = false;
      cameraFeed.stop('', false);
      frozenSky = undefined;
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
    if (!pointing.readingAvailable) scheduleRender();
    pointing.record(next, screenAngle);
    sensorCamera = correctedCamera(next);
    if (markSamples) collectMark('displayed', sensorCamera);
    scheduleFollow();
  },
  onFreshness(fresh) {
    if (!fresh) {
      discardReference();
      referenceGate.invalidate();
      monitor.invalidate();
      relativeBeta = undefined;
      cancelGyroTest();
    }
    showGyroReady();
    const notice = element('sensor-status');
    if (!fresh) {
      forgetGyroReference();
      pointing.invalidateReadings();
      stopFollowingFrames();
      sensorCamera = rawSensorCamera = undefined;
    }
    text(notice, fresh ? '' : 'Noch kein neuer Lagewert. Handy kurz bewegen.');
    notice.hidden = fresh;
    render();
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
  remember({ follow: followPhase === 'off', camera: false });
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
    if (cancelMarkWait || markSamples) clearMark();
    finishRecognition();
    if (cameraLogged) logEvent('Kamera aus');
    cameraLogged = false;
    cameraFeed.stop('', false);
    frozenSky = undefined;
    earthCamera = start;
    state.zoom = 1;
  }
  const end = toJupiter ? cameraFromAngles(system.azimuth, system.altitude) : earthCamera;
  const duration = reducedMotion.matches ? 0 : 780;
  if (toJupiter) remember({ camera: false });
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
  if (event.target.closest('#snapshot')) return;
  if (followPhase === 'off') hideSensorNotice();
  if (cameraFeed.active && !frozenSky && event.pointerType === 'touch' &&
      !event.target.closest('#align-panel, .pointing-buttons')) {
    touchPoints.set(event.pointerId, [event.clientX, event.clientY]);
    if (touchPoints.size === 2) {
      for (const id of touchPoints.keys()) map.setPointerCapture(id);
      const distance = pinchDistance();
      pinch = distance > 0 ? { distance, zoom: cameraZoom } : undefined;
      gesture = undefined;
    }
  }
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
    if (pinch && touchPoints.size === 2) {
      const zoom = pinch.zoom * pinchDistance() / pinch.distance;
      if (cameraFeed.active) setCameraZoom(zoom);
      else setZoom(zoom);
      return;
    }
    if (!cameraFeed.active) return;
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
      pinch = distance > 0 ? { distance, zoom: cameraFeed.active ? cameraZoom : state.zoom } : undefined;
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


// Export the two displayed layers, with their current projection and opacity.
function sensorLabel(source) {
  if (source === 'relative') return 'Kreisel';
  return source === 'absolute' ? 'Kompass' : 'aus';
}

function snapshotData() {
  const basis = frozenSky?.camera ?? camera;
  const { azimuth, altitude } = anglesFromVector(basis.forward);
  const roll = Math.atan2(basis.right.z, basis.up.z) * 180 / Math.PI;
  let source = followPhase === 'active' ? sensorLabel(followSource) : 'manuell';
  if (automaticAlignment) source = 'Sternerkennung';
  if (state.mark) source = 'Marke';
  return { azimuth: state.headingKnown && followPhase !== 'waiting' ? azimuth : undefined, altitude, roll, source,
    field: cameraFeed.active ? frozenSky?.field ?? cameraField : state.view === 'sky' ? 72 : undefined,
    zoom: cameraFeed.active ? cameraZoom : state.zoom,
    mix: !cameraFeed.active ? 0 : frozenSky ? 50 : cameraMix.valueAsNumber,
    screen: sensor.screenAngle, distance: state.mark && angleBetween(state.mark, basis.forward),
    ...monitor.ages(performance.now()) };
}

function composeSnapshot(date, shot) {
  const image = document.createElement('canvas');
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const scale = canvas.width / width;
  const comparison = state.night && cameraFeed.active && shot.mix > 0;
  const labels = ['Sternkompass ' + element('app-version').textContent + ' · ' + date.toLocaleString('de-DE'),
    viewLabel(shot) + ' · ' + shot.source,
    ...(comparison ? ['Kamera: Lichtpunkte · Karte: Kreise'] : []),
    ...['compass-value', 'altitude-value', 'direction', 'mark-status', 'camera-status', 'sensor-status',
      'pointing-status', 'status'].map(element).filter(node => node?.getClientRects().length)
      .map(node => node.textContent.trim()).filter(Boolean)];
  image.width = canvas.width;
  const ctx = image.getContext('2d', { alpha: false });
  const lines = [];
  ctx.font = '14px system-ui';
  let line = '';
  for (const word of labels.join(' · ').split(/\s+/)) {
    if (line && ctx.measureText(line + ' ' + word).width > width - 18) {
      lines.push(line);
      line = '';
    }
    line += (line ? ' ' : '') + word;
  }
  lines.push(line);
  image.height = canvas.height + Math.ceil((lines.length * 19 + 10) * scale);
  ctx.fillStyle = state.night ? '#100000' : '#090d18';
  ctx.fillRect(0, 0, image.width, image.height);
  if (cameraFeed.active && shot.mix) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, shot.mix / 50);
    if (frozenSky?.mirrored ?? state.mirrored) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    if (comparison) shot.frames = cameraFeed.copyNightFrame(ctx, canvas.width, canvas.height);
    else cameraFeed.copyPreview(ctx, canvas.width, canvas.height);
    ctx.restore();
  }
  ctx.globalAlpha = Number(canvas.style.opacity || 1);
  if (comparison) {
    const cameraFocal = cameraFocalLength(cameraFeed.width, cameraFeed.height, width, height, shot.field, shot.zoom);
    const recognizedObjects = automaticAlignment?.matches.map(({ catalogIndex, id }) =>
      id ? skyFrame.planets.find(object => object.id === id) : skyFrame.stars[catalogIndex]).filter(Boolean);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    paintStarChart(ctx, frozenSky?.frame ?? skyFrame, frozenSky?.camera ?? camera, width, height, {
      ...state, comparison, cameraFocal, recognizedObjects, photoOverlay: !!frozenSky,
      mirrored: frozenSky?.mirrored ?? state.mirrored,
      hideSkyObjects: !element('camera-aim').hidden || shot.mix === 100,
    }, '#ea0000');
    ctx.restore();
  } else ctx.drawImage(canvas, 0, 0);
  ctx.globalAlpha = 1;
  ctx.scale(scale, scale);
  ctx.strokeStyle = ctx.fillStyle = getComputedStyle(shutter).color;
  ctx.lineWidth = 1.5;
  const box = canvas.getBoundingClientRect();
  for (const node of [...markerButtons.values(), element('second-ring'), element('crosshair')]) {
    if (!node || node.hidden) continue;
    const rect = node.getBoundingClientRect();
    const x = rect.left - box.left + rect.width / 2, y = rect.top - box.top + rect.height / 2;
    ctx.beginPath();
    if (node.id === 'crosshair') {
      ctx.moveTo(x - 14, y); ctx.lineTo(x + 14, y);
      ctx.moveTo(x, y - 14); ctx.lineTo(x, y + 14);
    } else if (node.id === 'second-ring' || node.getAttribute('aria-pressed') === 'true') {
      ctx.arc(x, y, rect.width / 2, 0, 2 * Math.PI);
    }
    ctx.stroke();
    if (node.matches('button')) {
      ctx.font = getComputedStyle(node).font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = getComputedStyle(node).color;
      ctx.fillText(node.textContent.trim(), x, y);
    }
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = getComputedStyle(shutter).color;
  ctx.font = '14px system-ui';
  lines.forEach((content, index) => ctx.fillText(content, 9, height + 18 + index * 19, width - 18));
  return image;
}

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

const shutter = element('snapshot');
const shutterSetting = element('show-snapshot');
const snapshotHint = element('snapshot-hint');
const countBadge = element('snapshot-count');
const archiveSummary = element('archive-summary');
const saveData = element('save-report');
const clearQuestion = element('clear-question');
let album;
let noticeTimer;
function cameraNotice(message, duration = 4000) {
  clearTimeout(noticeTimer);
  snapshotHint.textContent = message;
  snapshotHint.hidden = false;
  if (!guide.hidden) render();
  noticeTimer = setTimeout(() => {
    snapshotHint.hidden = true;
    if (!guide.hidden) render();
  }, duration);
}

function showShutter(enabled) {
  shutterSetting.setAttribute('aria-pressed', String(enabled));
  shutter.hidden = !enabled;
}

function busyArchive(busy) {
  for (const button of [shutter, saveData, element('clear-report'), element('clear-yes')]) {
    button.disabled = busy;
  }
}

function showPhotos(entries) {
  journal.setPhotos(entries.map(entry => entry.line));
  const size = entries.reduce((sum, entry) => sum + entry.size, 0);
  const count = entries.length;
  const label = count === 1 ? '1 Foto' : count + ' Fotos';
  const mb = (size / 1e6).toLocaleString('de-DE', { maximumFractionDigits: size >= 1e6 ? 1 : 2 });
  text(countBadge, String(count));
  shutter.setAttribute('aria-label', 'Kartenfoto in einer Sekunde speichern · ' + label);
  text(archiveSummary, label + ', etwa ' + mb + ' MB');
}

async function restorePhotos() {
  busyArchive(true);
  try {
    album = await openPhotoArchive();
    showPhotos(await album.list());
    busyArchive(false);
  } catch {
    text(archiveSummary, 'Fotospeicher nicht verfügbar. Bitte Seite neu laden.');
    if (prefs.shutter) cameraNotice('Foto nicht gespeichert: Fotospeicher nicht verfügbar.', 8000);
  }
}

shutterSetting.addEventListener('click', () => {
  showShutter(shutter.hidden);
  remember({ shutter: !shutter.hidden });
});
for (const type of ['pointerdown', 'pointerup', 'dblclick']) {
  shutter.addEventListener(type, event => event.stopPropagation());
}
shutter.addEventListener('click', event => {
  event.stopPropagation();
  if (shutter.disabled || document.hidden) return;
  busyArchive(true);
  cameraNotice('Foto in 1 s …', 1000);
  if (state.night && cameraFeed.active && !frozenSky && cameraMix.valueAsNumber) cameraFeed.beginSnapshot();
  setTimeout(async () => {
    try {
      if (document.hidden) return;
      const date = new Date();
      const shot = snapshotData();
      const image = composeSnapshot(date, shot);
      const jpeg = quality => new Promise(resolve => image.toBlob(resolve, 'image/jpeg', quality));
      let blob = await jpeg(.9);
      if (blob?.size > 1350000) blob = await jpeg(.75);
      if (!blob) throw Error();
      const entries = await album.add(date, shot, blob);
      showPhotos(entries);
      journal.event('Foto ' + entries.length + ' gespeichert', date);
      cameraNotice('Foto ' + entries.length + ' gespeichert · ' + date.toTimeString().slice(0, 8), 3000);
    } catch (error) {
      const reason = error?.name === 'QuotaExceededError' ? 'Speicher voll.' : 'Bitte Speicher prüfen und erneut versuchen.';
      cameraNotice('Foto nicht gespeichert. ' + reason, 8000);
    } finally {
      cameraFeed.endSnapshot();
      busyArchive(false);
    }
  }, 1000);
});

saveData.addEventListener('click', async () => {
  busyArchive(true);
  try {
    const files = await album.files();
    showPhotos(files);
    const names = fileNames(new Date());
    const blob = new Blob([pointing.currentReport()], { type: 'text/plain;charset=utf-8' });
    const report = { name: names.report, blob, crc: await checksum(blob) };
    download(storedZip([report, ...files]), names.archive);
  } catch (error) {
    text(archiveSummary, error instanceof RangeError ? 'ZIP zu groß. Grenze: 4 GB.' :
      'Export fehlgeschlagen. Die Daten bleiben gespeichert.');
  } finally {
    busyArchive(false);
  }
});

element('clear-report').addEventListener('click', () => {
  clearQuestion.hidden = false;
  element('clear-no').focus();
});
element('clear-no').addEventListener('click', () => {
  clearQuestion.hidden = true;
  element('clear-report').focus({ preventScroll: true });
});
element('clear-yes').addEventListener('click', async () => {
  busyArchive(true);
  try {
    await album.clear();
    pointing.clearReport();
    showPhotos([]);
    clearQuestion.hidden = true;
    cameraNotice('Bericht und Fotos geleert.');
  } catch {
    text(archiveSummary, 'Leeren fehlgeschlagen. Bitte erneut versuchen.');
  } finally {
    busyArchive(false);
    element('clear-report').focus({ preventScroll: true });
  }
});
void restorePhotos();

// Persist intentions separately from hardware state. Stopping tracks on pagehide
// is mandatory, but does not mean the user switched off the camera.
const testMode = element('test-mode');
testMode.open = !!prefs.test;
testMode.addEventListener('toggle', () => remember({ test: testMode.open }));
showShutter(!!prefs.shutter);
if (prefs.grid) {
  state.grid = true;
  gridButton.setAttribute('aria-pressed', 'true');
}
cameraMix.value = prefs.mix ?? 50;
let suspended = false;
function discardReference() {
  const lost = referencesLostOnPause(state.mark, automaticAlignment, pointing.alignmentSource);
  if (lost.mark || markSamples || cancelMarkWait) clearMark();
  if (lost.recognition) resetRecognition();
  if (lost.star) {
    pointing.resetAlignment();
    sensor.useCompass();
  }
  referenceNotice(lost.mark, lost.recognition ? 'recognition' : lost.star ? 'star' : false);
}

function referenceNotice(marked, aligned) {
  const advice = aligned === 'recognition' ? 'Bitte neu erkennen.' : 'Bitte neu ausrichten.';
  const message = [aligned && advice, marked && 'Bitte Marke neu setzen.'].filter(Boolean).join(' ');
  if (!message) return;
  logEvent('Lagebezug verworfen. ' + message);
  if (document.hidden || suspended) {
    resumeMessage = message;
    remember({ notice: message });
  } else cameraNotice(message, 6000);
}

function resumeTools() {
  if (document.hidden) return;
  if (suspended) logEvent('Zurück im Vordergrund');
  suspended = false;
  if (resumeMessage) {
    cameraNotice(resumeMessage, 6000);
    resumeMessage = '';
    remember({ notice: '' });
  }
  if (!prefs.follow) return;
  if (followPhase === 'off') void sensor.start();
  if (followPhase === 'off' || followPhase === 'requesting' || !prefs.camera ||
      cameraFeed.active || cameraFeed.pending || moving || state.view !== 'sky') return;
  cameraFeed.setPalette(state.night, state.light);
  cameraZoom = prefs.zoom ?? 1;
  void cameraFeed.start();
}

function suspendTools() {
  if (suspended) return;
  suspended = true;
  logEvent('Im Hintergrund');
  discardReference();
  if (cameraFeed.active || cameraFeed.pending) cameraFeed.stop();
}

let resumeMessage = prefs.notice || '';
// On a full reload even an absolute correction is gone. Only the reminder survives.
if (prefs.marked || prefs.aligned) {
  referenceNotice(prefs.marked, prefs.aligned);
  remember({ marked: false, aligned: false });
}
let lastAngle = sensor.screenAngle;
function logRotation() {
  const next = sensor.screenAngle;
  if (next === lastAngle) return;
  lastAngle = next;
  logEvent('Bildschirm gedreht · ' + next + '°');
}
if (screen.orientation?.addEventListener) screen.orientation.addEventListener('change', logRotation);
else window.addEventListener('orientationchange', logRotation);

window.setInterval(tick, 250);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    suspendTools();
    if (followPhase === 'waiting') waitingAltitude = undefined;
    heldPointers.clear();
    holdUntil = 0;
    window.clearTimeout(holdTimeout);
    stopFollowingFrames();
  } else {
    resumeTools();
    tick();
    scheduleFollow();
  }
});
window.addEventListener('pagehide', suspendTools);
window.addEventListener('pageshow', event => { if (event.persisted) resumeTools(); });
applyNight();
const landscape = setupLandscape(element, margin => {
  if (guideMargin === margin) return;
  guideMargin = margin;
  scheduleRender();
});
new ResizeObserver(render).observe(map);
render();
setupWakeLock(element('wake'), !!prefs.wake, wake => remember({ wake }));
resumeTools();
const updateButton = element('apply-update');
void setupUpdates(element('update-notice'), updateButton, () => {
  reloadReady = true;
  if (!moving) location.reload();
}, (pending) => {
  applyingUpdate = pending;
  render();
});
