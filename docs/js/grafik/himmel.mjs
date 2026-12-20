import { cameraFromAngles, project, vectorFromAngles } from '../himmel/lage.mjs';
import { paintStarChart } from './sternkarte.mjs';
import { projectCamera } from '../himmel/kamera.mjs';

const NAMES = { io: 'Io', europa: 'Europa', ganymed: 'Ganymed', kallisto: 'Kallisto' };

export function paint(canvas, state, system, camera, flight, globe, frame) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (state.cameraFocal) ctx.clearRect(0, 0, width, height);
  else {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, state.night ? '#0d0000' : '#080d1a');
    sky.addColorStop(1, state.night ? '#200303' : '#1a2640');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
  }

  const ink = state.night ? 'hsl(0 80% ' + Math.min(state.light, 67) + '%)' : '#dce6fa';
  const orientation = camera;
  ctx.globalAlpha = 1 - flight;
  const markers = paintStarChart(ctx, frame, orientation, width, height, state, ink);
  const direction = vectorFromAngles(system.azimuth, system.altitude);
  const target = state.cameraFocal
    ? projectCamera(direction, orientation, width, height, state.mirrored, state.cameraFocal)
    : project(direction, orientation, width, height, state.mirrored);
  let textured = false;
  if (flight > 0 && target.visible) {
    ctx.globalAlpha = flight;
    const up = cameraFromAngles(system.azimuth, system.altitude).up;
    const step = .0001;
    const length = Math.hypot(1, step);
    const top = project({
      x: (direction.x + up.x * step) / length,
      y: (direction.y + up.y * step) / length,
      z: (direction.z + up.z * step) / length,
    }, orientation, width, height, state.mirrored);
    const roll = flight < 1 && top.visible ? Math.atan2(top.x - target.x, target.y - top.y) : 0;
    textured = paintJupiter(ctx, target, width, height, system, state, ink, flight, globe, roll);
  }
  ctx.globalAlpha = 1;
  return { ...target, textured, markers };
}

function paintJupiter(ctx, center, width, height, system, state, ink, flight, globe, roll) {
  const margin = Math.min(42, width * .15);
  const maxOffset = Math.max(130, ...system.moons.map((moon) => Math.abs(moon.right)));
  const maxRise = Math.max(25, ...system.moons.map((moon) => Math.abs(moon.up)));
  const overviewScale = Math.min((width / 2 - margin) / maxOffset, (height / 2 - 112) / maxRise);
  const scale = overviewScale * state.zoom * flight;
  const radius = system.diameter * scale / 2;
  const polar = radius * system.polarRatio;
  const mirror = state.mirrored ? -1 : 1;
  const tilt = mirror * system.poleTiltDegrees * Math.PI / 180;
  const cosTilt = Math.cos(tilt);
  const sinTilt = Math.sin(tilt);
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(tilt + roll);
  ctx.beginPath();
  ctx.ellipse(0, 0, radius, polar, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.save();
  ctx.rotate(-tilt);
  const textured = globe?.(ctx, 'jupiter', 0, 0, radius, state, system) ?? false;
  ctx.restore();
  if (!textured) {
    const bands = ctx.createLinearGradient(0, -polar, 0, polar);
    const colors = state.night
      ? ['#481010', '#711919', '#461010', '#8a2323', '#5a1414', '#801d1d', '#390909']
      : ['#80685e', '#e4c6a9', '#ad765a', '#f0d7b6', '#925e46', '#d2a88f', '#7d6660'];
    colors.forEach((color, index) => bands.addColorStop(index / (colors.length - 1), color));
    ctx.fillStyle = bands;
    ctx.fillRect(-radius, -polar, radius * 2, polar * 2);
    const sunX = system.sunDirection.right * mirror * radius;
    const sunY = -system.sunDirection.up * radius;
    const shade = ctx.createRadialGradient(
      sunX * cosTilt + sunY * sinTilt, -sunX * sinTilt + sunY * cosTilt, 0, 0, 0, radius,
    );
    shade.addColorStop(.4, 'transparent');
    shade.addColorStop(1, '#0009');
    ctx.fillStyle = shade;
    ctx.fillRect(-radius, -polar, radius * 2, polar * 2);
  }
  ctx.fillStyle = '#090000';
  for (const { shadow } of system.moons) {
    if (!shadow || shadow.radius <= 0) continue;
    const x = shadow.right * scale * mirror;
    const y = -shadow.up * scale;
    ctx.beginPath();
    ctx.arc(x * cosTilt + y * sinTilt, -x * sinTilt + y * cosTilt, shadow.radius * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  if (flight < .55) return textured;
  const labels = [];
  const cosRoll = Math.cos(roll);
  const sinRoll = Math.sin(roll);
  for (const moon of system.moons) {
    const x = moon.right * scale * mirror;
    const y = -moon.up * scale;
    const equatorial = x * cosTilt + y * sinTilt;
    const axial = -x * sinTilt + y * cosTilt;
    const occulted = moon.behind && Math.hypot(equatorial / radius, axial / polar) < 1;
    if (occulted || moon.eclipsed) continue;
    const px = center.x + x * cosRoll - y * sinRoll;
    const py = center.y + x * sinRoll + y * cosRoll;
    if (px < 0 || px > width || py < 0 || py > height) continue;
    const moonRadius = Math.max(2.4, moon.radius * scale);
    let moonTexture = false;
    if (globe) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(roll);
      moonTexture = globe(ctx, moon.id, 0, 0, moonRadius, state, system);
      ctx.restore();
    }
    if (!moonTexture) {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(px, py, moonRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(px, py, moonRadius + .5, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#080202';
    ctx.stroke();
    labels.push({ x: px, y: py, radius: moonRadius, name: NAMES[moon.id] });
  }
  if (flight < 1 || labels.length === 0) return textured;
  const below = Math.max(...labels.map(({ y, radius }) => y + radius)) + 16;
  const above = Math.min(...labels.map(({ y, radius }) => y - radius)) - 6;
  const placeBelow = below + (labels.length - 1) * 17 < height - 42;
  ctx.font = '13px system-ui';
  ctx.textAlign = 'center';
  ctx.fillStyle = ink;
  ctx.strokeStyle = '#080202';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  labels.sort((a, b) => a.x - b.x);
  const rowEnds = [];
  for (const label of labels) {
    const half = ctx.measureText(label.name).width / 2 + 4;
    const x = Math.max(half, Math.min(width - half, label.x));
    const row = rowEnds.findIndex((end) => end < x - half);
    const slot = row < 0 ? rowEnds.length : row;
    rowEnds[slot] = x + half;
    const y = placeBelow ? below + slot * 17 : above - slot * 17;
    if (y > 36 && y < height - 42) {
      ctx.strokeText(label.name, x, y);
      ctx.fillText(label.name, x, y);
    }
  }
  return textured;
}
