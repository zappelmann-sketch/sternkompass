const DEG = Math.PI / 180;
const HALF_FOV = 36 * DEG;

export function vectorFromAngles(azimuth, altitude) {
  const az = azimuth * DEG;
  const alt = altitude * DEG;
  return { x: Math.sin(az) * Math.cos(alt), y: Math.cos(az) * Math.cos(alt), z: Math.sin(alt) };
}

export function anglesFromVector({ x, y, z }) {
  return {
    azimuth: (Math.atan2(x, y) / DEG + 360) % 360,
    altitude: Math.atan2(z, Math.hypot(x, y)) / DEG,
  };
}

export function cameraFromAngles(azimuth, altitude) {
  const az = azimuth * DEG;
  const alt = altitude * DEG;
  return {
    forward: vectorFromAngles(azimuth, altitude),
    right: { x: Math.cos(az), y: -Math.sin(az), z: 0 },
    up: { x: -Math.sin(az) * Math.sin(alt), y: -Math.cos(az) * Math.sin(alt), z: Math.cos(alt) },
  };
}

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const focalFactor = .5 / Math.tan(HALF_FOV / 2);

// Stereographic projection from the antipode onto a plane tangent at the view direction.
export function project(vector, camera, width, height, mirrored = false) {
  const forward = dot(vector, camera.forward);
  if (forward < -1e-12) return { x: NaN, y: NaN, visible: false };
  const scale = width * focalFactor / (1 + forward);
  return {
    x: width / 2 + dot(vector, camera.right) * scale * (mirrored ? -1 : 1),
    y: height / 2 - dot(vector, camera.up) * scale,
    visible: true,
  };
}
