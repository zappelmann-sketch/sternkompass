import { traceGrid } from '../himmel/gradnetz.mjs';
import { project, vectorFromAngles } from '../himmel/lage.mjs';
import { projectCamera } from '../himmel/kamera.mjs';

const CARDINALS = ['N', 'O', 'S', 'W'].map((name, index) => ({
  name, vector: vectorFromAngles(index * 90, 0),
}));
const rings = [0, 30, 60].map((altitude) => Array.from(
  { length: 121 }, (_, index) => vectorFromAngles(index * 3, altitude),
));
const hourLines = Array.from({ length: 8 }, (_, index) => Array.from(
  { length: 31 }, (_, step) => vectorFromAngles(index * 45, step * 3),
));
const DAY_COLORS = ['#9bbaff', '#c4d6ff', '#edf2ff', '#ffe4b9', '#ffc692'];
const STAR_SIZES = [.72, .92, 1.12, 1.38, 1.68, 2.03];
const textWidths = new Map();
const labelSlots = new Map();
let atlas;
let atlasKey;

function starsForPalette(night, light) {
  const key = night ? light : 'day';
  if (atlas && atlasKey === key) return atlas;
  const colors = night ? ['rgb(' + Math.round(118 + (light - 38) * 2.3) + ',36,36)'] : DAY_COLORS;
  // A single sprite sheet avoids switching image sources between stars.
  atlas = document.createElement('canvas');
  atlas.width = 16 * STAR_SIZES.length;
  atlas.height = 16 * colors.length;
  const ctx = atlas.getContext('2d');
  colors.forEach((color, row) => {
    ctx.fillStyle = color;
    STAR_SIZES.forEach((radius, index) => {
      ctx.globalAlpha = .67 + index * .065;
      ctx.beginPath();
      ctx.arc(index * 16 + 8, row * 16 + 8, radius * 2, 0, Math.PI * 2);
      ctx.fill();
    });
  });
  atlasKey = key;
  return atlas;
}

const inside = ({ x, y, visible }, w, h) => visible && x >= 0 && y >= 0 && x <= w && y <= h;

function paintGround(ctx, camera, width, height, mirrored, night) {
  ctx.fillStyle = night ? '#0a0000' : '#080d16';
  const { forward, right, up } = camera;
  const level = Math.hypot(forward.x, forward.y);
  if (level < 1e-6) {
    if (forward.z < 0) ctx.fillRect(0, 0, width, height);
    return;
  }
  // The visible half of the horizon as a polyline: huge arcs are drawn inaccurately by some browsers.
  const ahead = { x: forward.x / level, y: forward.y / level };
  const points = [];
  for (let offset = -90; offset <= 90; offset += 2) {
    const c = Math.cos(offset * Math.PI / 180), s = Math.sin(offset * Math.PI / 180);
    points.push(project({ x: ahead.x * c + ahead.y * s, y: ahead.y * c - ahead.x * s, z: 0 }, camera, width, height, mirrored));
  }
  // Close the area far outside the screen, on the side of the nadir.
  const reach = 4 * (width + height) / Math.hypot(right.z, up.z);
  const dx = -right.z * reach * (mirrored ? -1 : 1), dy = up.z * reach;
  const first = points[0], last = points.at(-1);
  ctx.beginPath();
  ctx.moveTo(first.x + dx, first.y + dy);
  for (const point of points) ctx.lineTo(point.x, point.y);
  ctx.lineTo(last.x + dx, last.y + dy);
  ctx.fill();
}

function paintGrid(ctx, camera, width, height, state, locate, color, occupied) {
  const [band, scale] = state.scaleBounds ?? [];
  const left = (scale?.right ?? 0) + 22;
  const top = (band?.bottom ?? state.gridTop ?? 50) + 12;
  const labels = [];
  const horizon = new Path2D();
  const lines = new Path2D();
  let labeled;
  traceGrid(camera, width, height, state.cameraFocal, locate, (line, point, previous) => {
    const path = line.altitude === 0 ? horizon : lines;
    if (!previous) path.moveTo(point.x, point.y);
    else path.lineTo(point.x, point.y);
    if (!previous || labeled === line) return;
    const elevation = line.altitude !== undefined;
    if (!elevation && state.headingKnown === false) return;
    // Intersect the actual projected segment with the label margin, even at high zoom.
    const edge = elevation ? left : top;
    const a = elevation ? previous.x : previous.y, b = elevation ? point.x : point.y;
    if (a === b || (a - edge) * (b - edge) > 0) return;
    const t = (edge - a) / (b - a);
    const x = previous.x + (point.x - previous.x) * t;
    const y = previous.y + (point.y - previous.y) * t;
    if (x < 17 || x > width - 18 - (band ? 0 : state.gridRight ?? 0) || y < 14 || y > height - 38 ||
        (elevation ? y < top + 16 : x < left + 30)) return;
    if (labels.some(label => Math.abs(label.x - x) < 40 && Math.abs(label.y - y) < 17)) return;
    labels.push({ x, y, value: (line.altitude ?? line.azimuth) + '°' });
    labeled = line;
  });
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.globalAlpha *= .36;
  ctx.lineWidth = 1;
  ctx.stroke(lines);
  ctx.lineWidth = 1.6;
  ctx.globalAlpha *= 1.65;
  ctx.stroke(horizon);
  ctx.font = '12px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha *= 1.4;
  for (const { value, x, y } of labels) {
    ctx.fillText(value, x, y);
    const half = ctx.measureText(value).width / 2 + 4;
    occupied.push({ left: x - half, right: x + half, top: y - 9, bottom: y + 9 });
  }
  ctx.restore();
}

function paintMark(ctx, point, color) {
  if (!point.visible) return;
  const { x, y } = point;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, 2 * Math.PI);
  ctx.moveTo(x - 14, y);
  ctx.lineTo(x + 14, y);
  ctx.moveTo(x, y - 14);
  ctx.lineTo(x, y + 14);
  ctx.stroke();
  ctx.restore();
}

export function paintStarChart(ctx, frame, camera, width, height, state, ink) {
  const locate = state.cameraFocal
    ? (vector) => projectCamera(vector, camera, width, height, state.mirrored, state.cameraFocal)
    : (vector) => project(vector, camera, width, height, state.mirrored);
  const markerPoints = frame.planets.map((planet) => ({ ...planet, ...locate(planet.vector) }));
  if (ctx.globalAlpha <= 0) return markerPoints;
  const grid = state.grid && !state.photoOverlay;
  if (!state.cameraFocal) paintGround(ctx, camera, width, height, state.mirrored, state.night);
  const testColor = state.night ? 'hsl(0 100% ' + Math.min(state.light, 50) + '%)' : '#8dd8ee';
  const occupied = state.photoOverlay ? [] : state.scaleBounds?.slice() ?? [];
  if (state.guideBounds) occupied.push(state.guideBounds);
  if (grid) paintGrid(ctx, camera, width, height, state, locate, testColor, occupied);
  if (state.mark && !state.photoOverlay) paintMark(ctx, locate(state.mark), state.night ? testColor : '#ffba52');
  if (state.hideSkyObjects) return markerPoints;

  function path(points) {
    ctx.beginPath();
    let drawing = false;
    for (const vector of points) {
      const { x, y, visible } = locate(vector);
      if (visible && drawing) ctx.lineTo(x, y);
      else if (visible) ctx.moveTo(x, y);
      drawing = visible;
    }
    ctx.stroke();
  }

  if (!grid) {
    const alpha = ctx.globalAlpha;
    ctx.lineWidth = 1;
    ctx.strokeStyle = ink;
    ctx.globalAlpha = alpha * .12;
    for (const line of [...rings.slice(1), ...hourLines]) path(line);
    ctx.globalAlpha = alpha * .55;
    path(rings[0]);
    ctx.globalAlpha = alpha;
  }

  const sprites = starsForPalette(state.night, state.light);
  const labels = [];
  for (const star of frame.stars) {
    if (star.vector.z < 0) continue;
    const point = locate(star.vector);
    if (!inside(point, width, height)) continue;
    const size = Math.max(0, Math.min(5, Math.floor(5.5 - star.magnitude)));
    const color = state.night ? 0 : Math.max(0, Math.min(4, Math.floor(((star.colorIndex ?? .5) + .4) * 2)));
    if (state.comparison) {
      // Leave the actual camera peak visible even at perfect alignment.
      ctx.strokeStyle = '#910000';
      ctx.lineWidth = .8;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3 + size * .5, 0, Math.PI * 2);
      ctx.stroke();
    } else ctx.drawImage(sprites, size * 16, color * 16, 16, 16, point.x - 4, point.y - 4, 8, 8);
    if (star.name) labels.push({ ...point, name: star.name });
  }

  ctx.font = '12px system-ui';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const visiblePlanets = markerPoints.filter((point) =>
    (point.altitude >= 0 || point.id === 'jupiter') && inside(point, width, height));
  for (const { x, y } of visiblePlanets) {
    occupied.push({ left: x - 8, right: x + 8, top: y - 8, bottom: y + 8 });
  }

  function label({ x, y, name }, offset = 7) {
    if (!textWidths.has(name)) textWidths.set(name, ctx.measureText(name).width);
    const textWidth = textWidths.get(name);
    const slots = [[x + offset, y - 5], [x - textWidth - offset, y - 5], [x + offset, y + 17]];
    const guide = state.guideBounds;
    if (grid) slots.push([x - textWidth / 2, y + 22]);
    // If the guide covers the point itself, try its edges as well.
    if (guide && x >= guide.left - offset && x <= guide.right + offset && y >= guide.top && y <= guide.bottom) {
      if (y > guide.bottom - 12) slots.push([x + offset, guide.bottom + 13]);
      slots.push([Math.max(x + offset, guide.right + 3), y - 5],
        [Math.min(x - offset, guide.left - 3) - textWidth, y - 5]);
    }
    const last = labelSlots.get(name) ?? 0;
    for (let shift = 0; shift < slots.length; shift++) {
      const slot = (last + shift) % slots.length;
      const [left, baseline] = slots[slot];
      const box = { left: left - 2, right: left + textWidth + 2, top: baseline - 12, bottom: baseline + 3 };
      if (box.left < 4 || box.right > width - 4 || box.top < 37 || box.bottom > height - 38) continue;
      if (occupied.some((other) => box.left < other.right && box.right > other.left &&
          box.top < other.bottom && box.bottom > other.top)) continue;
      occupied.push(box);
      labelSlots.set(name, slot);
      ctx.strokeStyle = state.night ? '#100000' : '#080d1a';
      ctx.lineWidth = 2;
      ctx.strokeText(name, left, baseline);
      ctx.fillStyle = ink;
      ctx.fillText(name, left, baseline);
      return;
    }
  }

  const recognizedNames = new Set();
  const ringObjects = state.photoOverlay ? [] : state.recognizedObjects ?? [];
  for (const object of ringObjects) {
    const point = locate(object.vector);
    if (!inside(point, width, height)) continue;
    ctx.strokeStyle = state.comparison ? '#bc0000' : state.night ? '#e66' : '#9fe4ff';
    ctx.lineWidth = state.comparison ? 1 : 1.5;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 8, 0, Math.PI * 2);
    ctx.stroke();
    if (object.name) {
      label({ ...point, name: object.name }, 10);
      recognizedNames.add(object.name);
    }
  }
  for (const point of visiblePlanets) {
    if (state.photoOverlay) {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!recognizedNames.has(point.name)) label(point, 11);
  }
  for (const { name, vector } of (state.headingKnown === false ? [] : CARDINALS)) {
    const point = locate(vector);
    if (inside(point, width, height)) label({ ...point, name });
  }
  for (const star of labels) if (!recognizedNames.has(star.name)) label(star);
  return markerPoints;
}
