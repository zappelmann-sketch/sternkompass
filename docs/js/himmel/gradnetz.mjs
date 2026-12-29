import { meanCamera, vectorFromAngles } from './lage.mjs';

let lines;

// All ten-degree intersections are exact vertices, including the north seam.
export function gridLines() {
  if (lines) return lines;
  lines = [];
  for (let altitude = -20; altitude <= 80; altitude += 10) {
    const vectors = [];
    for (let az = 0; az <= 360; az += 1) vectors.push(vectorFromAngles(az % 360, altitude));
    lines.push({ altitude, vectors });
  }
  for (let azimuth = 0; azimuth < 360; azimuth += 10) {
    const vectors = [];
    for (let alt = -20; alt <= 80; alt += 2) vectors.push(vectorFromAngles(azimuth, alt));
    lines.push({ azimuth, vectors });
  }
  return lines;
}

// Skip directions outside the circumscribed field, with a two-degree
// margin for segments crossing the edge. Never bridge the back hemisphere.
export function traceGrid(camera, width, height, focal, locate, visit) {
  const diagonal = Math.hypot(width, height);
  const radius = focal ? Math.atan(diagonal / (2 * focal))
    : 2 * Math.atan(diagonal / width * Math.tan(Math.PI / 10));
  const minimum = Math.max(0, Math.cos(radius + Math.PI / 90));
  const { x, y, z } = camera.forward;
  for (const line of gridLines()) {
    let previous;
    for (const vector of line.vectors) {
      if (vector.x*x + vector.y*y + vector.z*z <= minimum) {
        previous = undefined;
        continue;
      }
      const point = locate(vector);
      if (!point.visible) {
        previous = undefined;
        continue;
      }
      visit(line, point, previous, vector);
      previous = point;
    }
  }
}

// The last camera reading remains valid while the sensor is stationary.
function markMean(samples, end) {
  return meanCamera(samples.map(({ camera, time }, index) => ({
    camera, weight: Math.max(.001, (samples[index + 1]?.time ?? end) - time),
  })));
}

export function markDirection(samples, end) {
  return markMean(samples, end).forward;
}

export function markAlignment(relative, displayed, end) {
  return { reference: markMean(relative, end), solved: markMean(displayed, end) };
}
