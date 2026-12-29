import { cameraDistance } from './lage.mjs';
import { angleBetween } from './ausrichten.mjs';

// Times use performance.now() throughout. A cached reading seeds the original
// alignment but is never counted as a new event during the exposure.
export function createCaptureMonitor() {
  const received = {};
  let active;
  let pending;

  function begin(start, baseline) {
    pending = undefined;
    function source(kind) {
      const age = baseline[kind] && Number.isFinite(received[kind])
        ? (start - received[kind]) / 1000 : undefined;
      return { age, count: 0 };
    }
    active = {
      start, baseline, mediaTime: new Set(), presentedFrames: new Set(),
      report: { relative: source('relative'), absolute: source('absolute'), video: { count: 0 } },
    };
  }

  function sample(kind, camera, now) {
    received[kind] = now;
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
    begin, sample, frame, end,
    ages(now) {
      const age = kind => Number.isFinite(received[kind]) ? (now - received[kind]) / 1000 : undefined;
      return { relative: age('relative'), absolute: age('absolute') };
    },
    // The first follow-up can arrive either before or after the worker finishes.
    onRecorded(refresh) {
      if (pending) pending.refresh = refresh;
    },
    invalidate() {
      received.relative = received.absolute = undefined;
      if (pending) pending.reference = undefined;
    },
  };
}
