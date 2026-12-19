import { cameraFromDevice, northOffset } from '../himmel/lage.mjs';

const NO_ABSOLUTE = 'Keine absolute Kompassausrichtung verfügbar. Die Karte lässt sich weiter wischen.';

function angles(event) {
  const values = [event.alpha, event.beta, event.gamma];
  return values.every(Number.isFinite) ? values : null;
}

export function createOrientationSensor({ onState, onCamera, onCompassHint }) {
  let phase = 'off';
  let generation = 0;
  let attached = false;
  let rawAbsolute;
  let absoluteCamera;
  let relativeCamera;
  let remaining = 3000;
  let deadline = 0;
  let timeout = 0;
  let checkFrame = 0;
  let hintTimer = 0;
  const samples = [];
  const screenOrientation = window.screen.orientation;
  const screenAngle = () => screenOrientation?.angle ?? window.orientation ?? 0;

  function setPhase(next, message = '') {
    phase = next;
    onState(next, message);
  }

  function cancelTimeout() {
    window.clearTimeout(timeout);
    timeout = 0;
  }

  function clearHint() {
    window.clearTimeout(hintTimer);
    hintTimer = 0;
    onCompassHint(false);
  }

  function checkOffset(now) {
    checkFrame = 0;
    if (!absoluteCamera || !relativeCamera) return;
    const offset = northOffset(absoluteCamera, relativeCamera);
    while (samples.length && samples[0].time < now - 2000) samples.shift();
    const jump = samples.some(({ value }) => Math.abs(((offset - value + 540) % 360) - 180) > 10);
    if (jump) {
      samples.length = 0;
      onCompassHint(true);
      window.clearTimeout(hintTimer);
      hintTimer = window.setTimeout(clearHint, 10000);
    }
    samples.push({ value: offset, time: now });
  }

  function scheduleOffset() {
    if (absoluteCamera && relativeCamera && !checkFrame) checkFrame = requestAnimationFrame(checkOffset);
  }

  function emitCamera() {
    if (rawAbsolute) onCamera(cameraFromDevice(...rawAbsolute, screenAngle()));
  }

  function onAbsolute(event) {
    if (event.absolute !== true) return;
    const value = angles(event);
    if (!value) return;
    rawAbsolute = value;
    absoluteCamera = cameraFromDevice(...value);
    if (phase === 'waiting') {
      cancelTimeout();
      setPhase('active');
    }
    emitCamera();
    scheduleOffset();
  }

  function onRelative(event) {
    if (event.absolute === true) return;
    const value = angles(event);
    if (!value || (!relativeCamera && value.every((angle) => angle === 0))) return;
    relativeCamera = cameraFromDevice(...value);
    scheduleOffset();
  }

  function attach() {
    if (attached || document.hidden || (phase !== 'waiting' && phase !== 'active')) return;
    attached = true;
    window.addEventListener('deviceorientationabsolute', onAbsolute);
    window.addEventListener('deviceorientation', onRelative);
    if (screenOrientation) screenOrientation.addEventListener('change', emitCamera);
    else window.addEventListener('orientationchange', emitCamera);
    if (phase === 'waiting') {
      deadline = performance.now() + remaining;
      timeout = window.setTimeout(() => stop(NO_ABSOLUTE), remaining);
    }
  }

  function detach() {
    if (!attached) return;
    attached = false;
    window.removeEventListener('deviceorientationabsolute', onAbsolute);
    window.removeEventListener('deviceorientation', onRelative);
    if (screenOrientation) screenOrientation.removeEventListener('change', emitCamera);
    else window.removeEventListener('orientationchange', emitCamera);
    if (timeout) remaining = Math.max(0, deadline - performance.now());
    cancelTimeout();
    if (checkFrame) cancelAnimationFrame(checkFrame);
    checkFrame = 0;
    samples.length = 0;
    relativeCamera = undefined;
  }

  function stop(message = '') {
    generation++;
    detach();
    clearHint();
    rawAbsolute = undefined;
    absoluteCamera = undefined;
    setPhase('off', message);
  }

  async function start() {
    const attempt = ++generation;
    remaining = 3000;
    setPhase('requesting', 'Kompassfreigabe wird geprüft …');
    const api = window.DeviceOrientationEvent;
    if (typeof api?.requestPermission === 'function') {
      try {
        // This call must be made before yielding the user gesture.
        const permission = await api.requestPermission(true);
        if (attempt !== generation) return;
        if (permission !== 'granted') return stop(NO_ABSOLUTE);
      } catch {
        if (attempt === generation) stop(NO_ABSOLUTE);
        return;
      }
    }
    setPhase('waiting', 'Warte auf absolute Kompassausrichtung …');
    attach();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) detach();
    else {
      attach();
      if (phase === 'active') emitCamera();
    }
  });

  return { start, stop };
}
