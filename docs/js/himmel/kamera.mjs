export const DEFAULT_CAMERA_FIELD = 73.4;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

export function cameraFocalLength(videoWidth, videoHeight, width, height, field, zoom = 1) {
  const cover = zoom * Math.max(width / videoWidth, height / videoHeight);
  return cover * Math.max(videoWidth, videoHeight) / (2 * Math.tan(field * Math.PI / 360));
}

export function cameraCrop(videoWidth, videoHeight, width, height, zoom) {
  const scale = zoom * Math.max(width / videoWidth, height / videoHeight);
  const cropWidth = width / scale, cropHeight = height / scale;
  return {
    x: (videoWidth - cropWidth) / 2, y: (videoHeight - cropHeight) / 2,
    width: cropWidth, height: cropHeight,
  };
}

export function projectCamera(vector, { forward, right, up }, width, height, mirrored, focalLength) {
  const depth = dot(vector, forward);
  if (depth <= 1e-6) return { x: 0, y: 0, visible: false };
  const scale = focalLength / depth;
  return {
    x: width / 2 + dot(vector, right) * scale * (mirrored ? -1 : 1),
    y: height / 2 - dot(vector, up) * scale,
    visible: true,
  };
}
