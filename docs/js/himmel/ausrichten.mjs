import { anglesFromVector, cameraDistance, cameraRotation } from './lage.mjs';

const DEG = Math.PI / 180;
const BRIGHT_PLANETS = new Set(['jupiter', 'mars', 'saturn', 'venus']);
const POLARIS_HIP = 11767;
const turn = (angle) => ((angle + 540) % 360) - 180;

export function angleBetween(a, b) {
  const cross = Math.hypot(a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x);
  return Math.atan2(cross, a.x*b.x + a.y*b.y + a.z*b.z) / DEG;
}

function pitchCamera(camera, pitch) {
  const cosine = Math.cos(pitch * DEG), sine = Math.sin(pitch * DEG);
  const { forward, up } = camera;
  return {
    forward: {
      x: cosine*forward.x + sine*up.x, y: cosine*forward.y + sine*up.y, z: cosine*forward.z + sine*up.z,
    },
    up: {
      x: cosine*up.x - sine*forward.x, y: cosine*up.y - sine*forward.y, z: cosine*up.z - sine*forward.z,
    },
    right: camera.right,
  };
}

export function alignCamera(camera, starVector) {
  const reach = Math.hypot(camera.forward.z, camera.up.z);
  if (Math.abs(starVector.z) > reach + 1e-10) return null;
  let pitch = 0;
  if (reach > 1e-10) {
    // fz cos(p) + uz sin(p) = reach cos(p − atan2(uz, fz)).
    const phase = Math.atan2(camera.up.z, camera.forward.z) / DEG;
    const spread = Math.acos(Math.max(-1, Math.min(1, starVector.z / reach))) / DEG;
    const candidates = [turn(phase + spread), turn(phase - spread)];
    pitch = Math.abs(candidates[0]) <= Math.abs(candidates[1]) ? candidates[0] : candidates[1];
  }
  if (Math.abs(pitch) > 8 + 1e-7) return null;
  const raised = pitchCamera(camera, pitch).forward;
  const yaw = Math.hypot(starVector.x, starVector.y) < 1e-9 ? 0
    : turn(anglesFromVector(starVector).azimuth - anglesFromVector(raised).azimuth);
  return { yaw, pitch };
}

export function applyAlignment(camera, { yaw, pitch, roll = 0 }) {
  const adjusted = pitchCamera(camera, pitch);
  const cosine = Math.cos(yaw * DEG), sine = Math.sin(yaw * DEG);
  const rotate = ({ x, y, z }) => ({ x: cosine*x + sine*y, y: cosine*y - sine*x, z });
  const right = rotate(adjusted.right), up = rotate(adjusted.up);
  const c = Math.cos(roll * DEG), s = Math.sin(roll * DEG);
  const mix = (a, b) => ({ x: a*right.x + b*up.x, y: a*right.y + b*up.y, z: a*right.z + b*up.z });
  return { forward: rotate(adjusted.forward), right: mix(c, s), up: mix(-s, c) };
}

export function transferAlignment(camera, reference, solved) {
  // Rotate between the two world frames, keeping the correction fixed on a slew.
  function rotate(v) {
    const dot = (w) => v.x*w.x + v.y*w.y + v.z*w.z;
    const r = dot(reference.right), u = dot(reference.up), f = dot(reference.forward);
    return {
      x: r*solved.right.x + u*solved.up.x + f*solved.forward.x,
      y: r*solved.right.y + u*solved.up.y + f*solved.forward.y,
      z: r*solved.right.z + u*solved.up.z + f*solved.forward.z,
    };
  }
  return { forward: rotate(camera.forward), right: rotate(camera.right), up: rotate(camera.up) };
}

export function recognitionDrift(previous, relative, solved, capturedAt) {
  if (!previous?.gyroscope || !relative) return undefined;
  const predicted = transferAlignment(relative, previous.reference, previous.solved);
  return {
    seconds: Math.round((capturedAt - previous.capturedAt) / 1000),
    angle: cameraDistance(predicted, solved),
  };
}

export function recognitionMotion(previous, current) {
  if (!previous) return undefined;
  const stars = cameraRotation(previous.solved, current.solved);
  if (!previous.relative || !current.relative) return { stars };
  const gyro = cameraRotation(previous.relative, current.relative);
  // Below 2° the axis and scale are dominated by noise. Allow roundoff at 2°.
  const comparable = stars.angle >= 2 - 1e-10;
  const predicted = transferAlignment(current.relative, previous.relative, previous.solved);
  return {
    stars, gyro,
    axisAngle: comparable && gyro.axis ? angleBetween(stars.axis, gyro.axis) : undefined,
    ratio: comparable ? gyro.angle / stars.angle : undefined,
    centerError: angleBetween(predicted.forward, current.solved.forward),
  };
}

export function secondStars(stars, firstVector) {
  return stars.filter((star) => {
    if (star.altitude < 20 || (star.hip !== POLARIS_HIP && star.magnitude >= 1.5)) return false;
    const angle = angleBetween(star.vector, firstVector);
    return angle >= 60 - 1e-9 && angle <= 90 + 1e-9;
  }).sort((a, b) => Number(a.hip === POLARIS_HIP) - Number(b.hip === POLARIS_HIP) || a.magnitude - b.magnitude);
}

export function pointingResidual(camera, starVector) {
  const actual = anglesFromVector(camera.forward);
  const expected = anglesFromVector(starVector);
  return {
    total: angleBetween(camera.forward, starVector),
    horizontal: turn(actual.azimuth - expected.azimuth) * Math.cos(expected.altitude * DEG),
    vertical: actual.altitude - expected.altitude,
  };
}

function brightObjects(stars, planets, magnitude) {
  return [
    ...planets.filter(({ id }) => BRIGHT_PLANETS.has(id)),
    ...stars.filter((star) => star.name && star.magnitude < magnitude),
  ];
}

export function alignmentObjects(stars, planets) {
  return brightObjects(stars, planets, 1.5).filter(({ altitude, hip }) => altitude > 15 && hip !== POLARIS_HIP);
}

export function suggestFirstStar(stars, planets) {
  const suitableSeconds = stars.filter(({ name, magnitude, altitude, hip }) =>
    name && (magnitude < 1.5 || hip === POLARIS_HIP) && altitude >= 20);
  const firsts = alignmentObjects(stars, planets).sort((a, b) => b.altitude - a.altitude);
  let fallback = null;
  for (const first of firsts) {
    const [second] = secondStars(suitableSeconds, first.vector);
    if (!second) continue;
    if (second.hip !== POLARIS_HIP) return { first, second };
    fallback ??= { first, second };
  }
  return fallback;
}

export function classifyMeasurement(camera, target, stars, planets) {
  const residual = pointingResidual(camera, target.vector);
  if (residual.total <= 10 + 1e-10) return { counted: true, ...residual };

  let nearest = 5 + 1e-10;
  let otherName;
  for (const object of brightObjects(stars, planets, 2.2)) {
    if (object.name === target.name) continue;
    const distance = angleBetween(camera.forward, object.vector);
    if (distance < nearest) {
      nearest = distance;
      otherName = object.name;
    }
  }
  return { counted: false, otherName };
}
