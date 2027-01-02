import { cameraDistance, cameraFromDevice, northOffset } from '../himmel/lage.mjs';

const NO_PERMISSION = 'Keine Freigabe für die Lagesensoren. Die Karte lässt sich weiter wischen.';
const WAITING = 'Noch kein Kompasswert. Handy kurz bewegen.';

function angles(event) {
  const values = [event.alpha, event.beta, event.gamma];
  return values.every(Number.isFinite) ? values : null;
}

export function createOrientationSensor({ onState, onCamera, onCompassHint, onFreshness = () => {}, onSample = () => {}, onMotion }) {
  let phase = 'off';
  let generation = 0;
  let attached = false;
  let rawAbsolute;
  let rawRelative;
  let receivedRelative = false;
  let source;
  let sourceLocked = false;
  let initialRelative;
  let relativeMoved = false;
  let absoluteCamera;
  let relativeCamera;
  let remaining = 3000;
  let graceElapsed = false;
  let deadline = 0;
  let timeout = 0;
  let checkFrame = 0;
  let hintTimer = 0;
  let awaitingFresh = false;
  const samples = [];
  const screenOrientation = window.screen.orientation;
  const screenAngle = () => screenOrientation?.angle ?? window.orientation ?? 0;

  function setPhase(next, message = '') {
    phase = next;
    onState(next, message, source);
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
    const raw = source === 'relative' ? rawRelative : source === 'absolute' ? rawAbsolute : null;
    const angle = screenAngle();
    if (!raw) return;
    onCamera(cameraFromDevice(...raw, angle), angle);
    if (awaitingFresh) {
      awaitingFresh = false;
      onFreshness(true);
    }
  }

  function onAbsolute(event) {
    if (event.absolute !== true) return;
    const value = angles(event);
    if (!value) return;
    rawAbsolute = value;
    const angle = screenAngle();
    onSample('absolute', cameraFromDevice(...value, angle), angle);
    if (source === 'relative' && sourceLocked) return;
    absoluteCamera = cameraFromDevice(...value);
    if (phase === 'waiting' || source === 'relative') {
      if (source === 'relative') relativeCamera = undefined;
      cancelTimeout();
      source = 'absolute';
      setPhase('active');
    }
    emitCamera();
    scheduleOffset();
  }

  function startRelative() {
    source = 'relative';
    setPhase('active');
    emitCamera();
  }

  function onRelative(event) {
    if (event.absolute === true) return;
    const value = angles(event);
    if (!value || (!receivedRelative && value.every((angle) => angle === 0))) return;
    receivedRelative = true;
    rawRelative = value;
    const angle = screenAngle();
    onSample('relative', cameraFromDevice(...value, angle), angle, value[0]);
    if (source === 'relative') {
      emitCamera();
      return;
    }
    relativeCamera = cameraFromDevice(...value);
    if (phase === 'waiting') {
      initialRelative ??= relativeCamera;
      relativeMoved ||= cameraDistance(initialRelative, relativeCamera) >= 5 - 1e-8;
      if (graceElapsed && relativeMoved) startRelative();
      return;
    }
    scheduleOffset();
  }

  function motion(event) {
    onMotion?.(event.rotationRate, performance.now());
  }

  function attach() {
    if (attached || document.hidden || (phase !== 'waiting' && phase !== 'active')) return;
    attached = true;
    receivedRelative = false;
    window.addEventListener('deviceorientationabsolute', onAbsolute);
    window.addEventListener('deviceorientation', onRelative);
    window.addEventListener('devicemotion', motion);
    if (screenOrientation) screenOrientation.addEventListener('change', emitCamera);
    else window.addEventListener('orientationchange', emitCamera);
    if (phase === 'waiting' && !graceElapsed) {
      deadline = performance.now() + remaining;
      timeout = window.setTimeout(() => {
        timeout = 0;
        graceElapsed = true;
        if (relativeMoved) startRelative();
        else setPhase('waiting', WAITING);
      }, remaining);
    }
  }

  function detach() {
    if (!attached) return;
    attached = false;
    window.removeEventListener('deviceorientationabsolute', onAbsolute);
    window.removeEventListener('deviceorientation', onRelative);
    window.removeEventListener('devicemotion', motion);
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
    rawRelative = undefined;
    source = undefined;
    sourceLocked = false;
    initialRelative = undefined;
    relativeMoved = false;
    absoluteCamera = undefined;
    awaitingFresh = false;
    setPhase('off', message);
  }

  async function start() {
    const attempt = ++generation;
    remaining = 3000;
    graceElapsed = false;
    setPhase('requesting', 'Kompassfreigabe wird geprüft …');
    const api = window.DeviceOrientationEvent;
    if (typeof api?.requestPermission === 'function') {
      try {
        // This call must be made before yielding the user gesture.
        const permission = await api.requestPermission(true);
        if (attempt !== generation) return;
        if (permission !== 'granted') return stop(NO_PERMISSION);
      } catch {
        if (attempt === generation) stop(NO_PERMISSION);
        return;
      }
    }
    setPhase('waiting', 'Warte auf absolute Kompassausrichtung …');
    attach();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      detach();
      rawAbsolute = rawRelative = absoluteCamera = initialRelative = undefined;
      relativeMoved = false;
      if (phase === 'active') {
        awaitingFresh = true;
        onFreshness(false);
      }
    } else {
      attach();
    }
  });

  return {
    start, stop,
    lockSource() { sourceLocked = true; },
    get screenAngle() { return screenAngle(); },
    get relativeAlpha() { return rawRelative?.[0]; },
    reading(kind) {
      const raw = kind === 'relative' ? rawRelative : rawAbsolute;
      return raw && cameraFromDevice(...raw, screenAngle());
    },
    useGyroscope() {
      if (!rawRelative) return false;
      sourceLocked = true;
      source = 'relative';
      setPhase('active');
      emitCamera();
      return true;
    },
    useCompass() {
      sourceLocked = false;
      if (source !== 'relative' || !rawAbsolute) return;
      source = 'absolute';
      setPhase('active');
      emitCamera();
    },
  };
}
