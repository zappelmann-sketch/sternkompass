import { cameraDistance, cameraRotation } from './lage.mjs';
import { angleBetween } from './ausrichten.mjs';

// When rates are missing, use the age of the last orientation event.
// A redraw or a screen rotation never counts as a new sensor sample.
export const FRESH_MS = 500;
const QUIET_MS = 300;
export function createReferenceGate({
  motionFresh, now = () => performance.now(),
  setTimeout: schedule = (callback, delay) => setTimeout(callback, delay),
  clearTimeout: unschedule = id => clearTimeout(id),
} = {}) {
  let latest;
  const waiting = new Set();
  const isFresh = time => !!latest && (motionFresh?.(time) ?? time - latest.time <= FRESH_MS);

  function request(ready, notice, force = false) {
    const start = now();
    if (!force && isFresh(start)) {
      ready();
      return;
    }
    let timer, first, anchor;
    function cancel() {
      unschedule(timer);
      waiting.delete(receive);
    }
    function prompt() {
      anchor = undefined;
      notice('Handy kurz antippen, dann ruhig halten.');
    }
    function settle() {
      if (!isFresh(now())) return prompt();
      cancel();
      ready((first - start) / 1000);
    }
    function receive({ time, camera }) {
      first ??= time;
      if (anchor && cameraDistance(anchor, camera) <= .2) return;
      if (!anchor) notice('Handy ruhig halten …');
      anchor = camera;
      unschedule(timer);
      timer = schedule(settle, QUIET_MS);
    }
    receive.cancel = cancel;
    waiting.add(receive);
    if (isFresh(start)) receive({ ...latest, time: start });
    else prompt();
    return cancel;
  }

  return {
    request, isFresh,
    sample(camera, time) {
      latest = { camera, time };
      for (const receive of waiting) receive(latest);
    },
    invalidate() {
      latest = undefined;
      for (const receive of waiting) receive.cancel();
    },
  };
}

const GAP_MS = 250;
const MOVED_DEG = .3;
const BIAS_DPS = .02;
const PAIR_MIN_DEG = 2;

// Keep the signed integral even for very slow turns. Allow for a constant
// sensor bias over the entire interval, without moving the map itself.
function rotationWatch(start) {
  let x = 0, y = 0, z = 0, count = 0, angle = 0;
  let last = start, lastRate, moved = false, covered = true;
  function add(rate, time) {
    const ms = time - last;
    last = time;
    lastRate = rate;
    count++;
    if (ms < 0 || ms > GAP_MS) {
      covered = false;
      return;
    }
    const dt = ms / 1000;
    angle += Math.hypot(rate.beta, rate.gamma, rate.alpha) * dt;
    x += rate.beta * dt;
    y += rate.gamma * dt;
    z += rate.alpha * dt;
    // Keep an excursion latched even if the device returns to the start.
    const limit = MOVED_DEG + BIAS_DPS * (time - start) / 1000;
    moved ||= Math.hypot(x, y, z) > limit + 1e-9;
  }
  function continuous(time) {
    return covered && count > 0 && time >= last && time - last <= GAP_MS;
  }
  function compare(time, from, to) {
    if (!continuous(time)) return;
    const turn = cameraRotation(from, to);
    if (turn.angle < PAIR_MIN_DEG - 1e-9) return;
    // The two event streams are asynchronous. Close the final fraction of
    // the interval at the last measured rate for the comparison only.
    const dt = (time - last) / 1000;
    const integral = { x: x + lastRate.beta * dt, y: y + lastRate.gamma * dt, z: z + lastRate.alpha * dt };
    const degrees = Math.hypot(integral.x, integral.y, integral.z);
    return { ratio: degrees / turn.angle, axisAngle: degrees > 1e-9 ? angleBetween(integral, turn.axis) : null };
  }
  return {
    add, continuous, compare,
    get moved() { return moved; },
    summary() { return { count, angle, integral: Math.hypot(x, y, z) }; },
  };
}

// Undo the screen rotation in cameraFromDevice. The rotationRate axes are
// fixed to the device even if the screen turns between two readings.
function deviceFrame({ right, up, forward }, screenAngle) {
  const rad = screenAngle * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const mix = (a, b) => ({
    x: a * right.x + b * up.x, y: a * right.y + b * up.y, z: a * right.z + b * up.z,
  });
  return { right: mix(c, s), up: mix(-s, c), forward };
}

// Times use performance.now() throughout. A cached reading seeds the original
// alignment but is never counted as a new event during the exposure.
export function createCaptureMonitor(onPair) {
  const received = {};
  let active;
  let pending;
  let rates;
  let previousDevice;

  function begin(start, baseline, wait, beforeWait) {
    pending = undefined;
    function source(kind) {
      const age = baseline[kind] && Number.isFinite(received[kind])
        ? (start - received[kind]) / 1000 : undefined;
      return { age, count: 0 };
    }
    active = {
      start, baseline, exposure: rotationWatch(start), mediaTime: new Set(), presentedFrames: new Set(),
      report: {
        wait, rates: motionSummary(), beforeWait, motionCount: 0,
        relative: source('relative'), absolute: source('absolute'), video: { count: 0 },
      },
    };
  }

  function motion(rate, time) {
    if (active) active.report.motionCount++;
    if (!rate || !Number.isFinite(rate.alpha) ||
        !Number.isFinite(rate.beta) || !Number.isFinite(rate.gamma)) return false;
    // event.interval can differ by an order of magnitude from the observed cadence.
    if (received.relative !== undefined) {
      rates ??= rotationWatch(received.relative);
      rates.add(rate, time);
    }
    // A long wait before the exposure must not increase its bias allowance.
    if (!active) return false;
    active.exposure.add(rate, time);
    return active.exposure.moved;
  }

  function motionFresh(time) {
    if (rates?.moved) return false;
    if (rates?.continuous(time)) return true;
    return undefined;
  }

  function motionSummary() {
    return rates?.summary();
  }

  function sample(kind, camera, now, screenAngle = 0) {
    received[kind] = now;
    if (kind === 'relative') {
      if (onPair) {
        const device = deviceFrame(camera, screenAngle);
        const pair = rates?.compare(now, previousDevice, device);
        if (pair) onPair(pair);
        previousDevice = device;
      }
      rates = undefined;
    }
    if (active) {
      const source = active.report[kind];
      source.count++;
      const initial = active.baseline[kind];
      if (initial) source.max = Math.max(source.max ?? 0, cameraDistance(initial, camera));
    } else if (pending && kind === 'relative') {
      const { end, reference, report, refresh } = pending;
      pending = undefined;
      if (now - end > 60000) return;
      report.tail = { delay: (now - end) / 1000 };
      if (reference) {
        report.tail.angle = cameraDistance(reference, camera);
        report.tail.center = angleBetween(reference.forward, camera.forward);
      }
      refresh?.();
    }
  }

  function frame(now, metadata) {
    if (!active) return;
    const { video } = active.report;
    video.count++;
    video.last = (now - active.start) / 1000;
    video.first ??= video.last;
    // Never mix media seconds with frame numbers or use the RAF fallback as an ID.
    for (const key of ['mediaTime', 'presentedFrames']) {
      const id = metadata?.[key];
      if (Number.isFinite(id)) active[key]?.add(id);
      else active[key] = undefined;
    }
    video.distinct = active.mediaTime?.size ?? active.presentedFrames?.size;
  }

  function end(time, reference) {
    if (!active) return;
    const { report } = active;
    active = undefined;
    pending = { end: time, reference, report };
    return report;
  }

  return {
    begin, sample, frame, end, motion, motionSummary, motionFresh,
    ages(now) {
      const age = kind => Number.isFinite(received[kind]) ? (now - received[kind]) / 1000 : undefined;
      return { relative: age('relative'), absolute: age('absolute') };
    },
    // The first follow-up can arrive either before or after the worker finishes.
    onRecorded(refresh) {
      if (pending) pending.refresh = refresh;
    },
    invalidate() {
      rates = previousDevice = undefined;
      received.relative = received.absolute = undefined;
      if (pending) pending.reference = undefined;
    },
  };
}
