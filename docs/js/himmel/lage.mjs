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

export function cameraFromDevice(alpha, beta, gamma, screenAngle = 0) {
  const a = alpha * DEG, b = beta * DEG, g = gamma * DEG;
  const ca = Math.cos(a), sa = Math.sin(a);
  const cb = Math.cos(b), sb = Math.sin(b);
  const cg = Math.cos(g), sg = Math.sin(g);
  // Columns of Rz(alpha) Rx(beta) Ry(gamma), in east/north/up coordinates.
  const x = { x: ca * cg - sa * sb * sg, y: sa * cg + ca * sb * sg, z: -cb * sg };
  const y = { x: -sa * cb, y: ca * cb, z: sb };
  const forward = { x: -ca * sg - sa * sb * cg, y: -sa * sg + ca * sb * cg, z: -cb * cg };
  const c = Math.cos(screenAngle * DEG), s = Math.sin(screenAngle * DEG);
  return {
    forward,
    right: { x: c * x.x - s * y.x, y: c * x.y - s * y.y, z: c * x.z - s * y.z },
    up: { x: s * x.x + c * y.x, y: s * x.y + c * y.y, z: s * x.z + c * y.z },
  };
}

function quaternion({ right, up, forward }) {
  // right, up and -forward are the columns of a proper rotation.
  const trace = right.x + up.y - forward.z;
  if (trace > 0) {
    const d = 2 * Math.sqrt(1 + trace);
    return [(up.z + forward.y) / d, (-forward.x - right.z) / d, (right.y - up.x) / d, d / 4];
  }
  if (right.x >= up.y && right.x >= -forward.z) {
    const d = 2 * Math.sqrt(1 + right.x - up.y + forward.z);
    return [d / 4, (up.x + right.y) / d, (-forward.x + right.z) / d, (up.z + forward.y) / d];
  }
  if (up.y >= -forward.z) {
    const d = 2 * Math.sqrt(1 + up.y - right.x + forward.z);
    return [(up.x + right.y) / d, d / 4, (-forward.y + up.z) / d, (-forward.x - right.z) / d];
  }
  const d = 2 * Math.sqrt(1 - forward.z - right.x - up.y);
  return [(-forward.x + right.z) / d, (-forward.y + up.z) / d, d / 4, (right.y - up.x) / d];
}

function cameraFromQuaternion(x, y, z, w) {
  return {
    right: { x: 1 - 2 * (y*y + z*z), y: 2 * (x*y + z*w), z: 2 * (x*z - y*w) },
    up: { x: 2 * (x*y - z*w), y: 1 - 2 * (x*x + z*z), z: 2 * (y*z + x*w) },
    forward: { x: -2 * (x*z + y*w), y: -2 * (y*z - x*w), z: 2 * (x*x + y*y) - 1 },
  };
}

export function interpolateCamera(previous, target, fraction) {
  if (fraction <= 0) return previous;
  if (fraction >= 1) return target;
  const a = quaternion(previous);
  const b = quaternion(target);
  const alignment = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3];
  const sign = alignment < 0 ? -1 : 1;
  let left = 1 - fraction;
  let right = fraction;
  if (Math.abs(alignment) < .9995) {
    const angle = Math.acos(Math.abs(alignment));
    const divisor = Math.sin(angle);
    left = Math.sin(left * angle) / divisor;
    right = Math.sin(right * angle) / divisor;
  }
  right *= sign;
  const x = left*a[0] + right*b[0];
  const y = left*a[1] + right*b[1];
  const z = left*a[2] + right*b[2];
  const w = left*a[3] + right*b[3];
  const norm = Math.hypot(x, y, z, w);
  return cameraFromQuaternion(x / norm, y / norm, z / norm, w / norm);
}

// Columns of startᵀ · end in the initial image frame (right, up, toward the viewer).
export function cameraRotation(start, end) {
  const local = v => ({ x: dot(start.right, v), y: dot(start.up, v), z: -dot(start.forward, v) });
  const [x, y, z, w] = quaternion({
    right: local(end.right), up: local(end.up), forward: local(end.forward),
  });
  const length = Math.hypot(x, y, z);
  if (length < 1e-12) return { angle: 0 };
  // Pick the shortest turn. At exactly 180° both signs describe the same rotation.
  const scale = (w < 0 ? -1 : 1) / length;
  return {
    angle: 2 * Math.atan2(length, Math.abs(w)) / DEG,
    axis: { x: x * scale, y: y * scale, z: z * scale },
  };
}

export function cameraDistance(a, b) {
  const cosine = (dot(a.right, b.right) + dot(a.up, b.up) + dot(a.forward, b.forward) - 1) / 2;
  return Math.acos(Math.max(-1, Math.min(1, cosine))) / DEG;
}

export function smoothCamera(previous, target, dtMs) {
  if (cameraDistance(previous, target) < .045) return target;
  return interpolateCamera(previous, target, -Math.expm1(-Math.max(0, dtMs) / 80));
}

export function northOffset(absolute, relative) {
  // The horizontal entries of R_abs · R_rel^T. Screen rotation cancels out.
  const entry = (i, j) => absolute.right[i] * relative.right[j] +
    absolute.up[i] * relative.up[j] + absolute.forward[i] * relative.forward[j];
  return Math.atan2(entry('y', 'x') - entry('x', 'y'), entry('x', 'x') + entry('y', 'y')) / DEG;
}

export function meanCamera(samples) {
  if (samples.length === 1) return samples[0].camera;
  const base = quaternion(samples.at(-1).camera);
  const sum = [0, 0, 0, 0];
  for (const { camera, weight } of samples) {
    const q = quaternion(camera);
    const agreement = q[0]*base[0] + q[1]*base[1] + q[2]*base[2] + q[3]*base[3];
    for (let i = 0; i < 4; i++) sum[i] += q[i] * (agreement < 0 ? -weight : weight);
  }
  const norm = Math.hypot(...sum);
  return norm > 0 ? cameraFromQuaternion(...sum.map((value) => value / norm)) : samples.at(-1).camera;
}
