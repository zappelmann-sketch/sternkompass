import { anglesFromVector } from './lage.mjs';

const DEG = Math.PI / 180;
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

export function applyAlignment(camera, { yaw, pitch }) {
  const adjusted = pitchCamera(camera, pitch);
  const cosine = Math.cos(yaw * DEG), sine = Math.sin(yaw * DEG);
  const rotate = ({ x, y, z }) => ({ x: cosine*x + sine*y, y: cosine*y - sine*x, z });
  return { forward: rotate(adjusted.forward), right: rotate(adjusted.right), up: rotate(adjusted.up) };
}

export function secondStars(stars, firstVector) {
  return stars.filter((star) => {
    if (star.magnitude >= 1.5 || star.altitude < 20) return false;
    const angle = angleBetween(star.vector, firstVector);
    return angle >= 60 - 1e-9 && angle <= 90 + 1e-9;
  }).sort((a, b) => a.magnitude - b.magnitude);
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
