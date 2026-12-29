import { cameraDistance, cameraRotation, meanCamera, northOffset } from './lage.mjs';

export function alphaStep(previous, current) {
  return (current - previous + 540) % 360 - 180;
}

// northOffset gives the signed twist about world vertical of next · previousᵀ.
// Unlike heading from the forward vector, it also works when looking steeply up.
function track(start) {
  let last = start;
  let raw = 0, turn = 0;
  return {
    add(next) {
      if (Number.isFinite(next.alpha)) raw += alphaStep(last.alpha, next.alpha);
      turn += northOffset(next.camera, last.camera);
      last = next;
    },
    get turn() { return turn; },
    finish(end) {
      this.add(end);
      return { raw, turn, residual: cameraRotation(start.camera, end.camera) };
    },
  };
}

function average(samples, end) {
  if (!samples.length) return undefined;
  const base = samples[0].alpha;
  let sum = 0, duration = 0;
  const weighted = samples.map(({ camera, alpha, time }, index) => {
    const weight = Math.max(.001, (samples[index + 1]?.time ?? end) - time);
    if (Number.isFinite(base)) sum += weight * alphaStep(base, alpha);
    duration += weight;
    return { camera, weight };
  });
  return { camera: meanCamera(weighted), alpha: Number.isFinite(base) ? base + sum / duration : undefined };
}

// Sensor events can stop completely while stationary. Carry the last sample
// through the quiet interval and weight each reading by its actual duration.
export function createGyroTest(relative, absolute, time) {
  const latest = { relative, absolute };
  let rawUncertain = Math.abs(relative.beta) > 75;
  let tracks;
  let startTime;
  let window;
  function settle(now) {
    window = { relative: [], absolute: [] };
    for (const kind of ['relative', 'absolute']) {
      if (latest[kind]) window[kind].push({ ...latest[kind], time: now });
    }
  }
  settle(time);

  return {
    noteBeta(beta) {
      if (Math.abs(beta) > 75) rawUncertain = true;
    },
    sample(kind, reading, now) {
      latest[kind] = reading;
      tracks?.[kind]?.add(reading);
      if (!window) return false;
      if (kind === 'relative' && cameraDistance(window.relative[0].camera, reading.camera) > .4) {
        settle(now);
        return true;
      }
      window[kind].push({ ...reading, time: now });
      return false;
    },
    get turn() { return tracks?.relative.turn; },
    beginEnd: settle,
    finishWindow(now) {
      const gyro = average(window.relative, now);
      const compass = average(window.absolute, now);
      window = undefined;
      if (!tracks) {
        startTime = now;
        tracks = { relative: track(gyro), absolute: compass && track(compass) };
        // Include the difference from the mean to the last instantaneous reading.
        tracks.relative.add(latest.relative);
        tracks.absolute?.add(latest.absolute);
        return undefined;
      }
      return {
        seconds: Math.round((now - startTime) / 1000),
        rawUncertain,
        gyro: tracks.relative.finish(gyro),
        compass: tracks.absolute?.finish(compass),
      };
    },
  };
}
