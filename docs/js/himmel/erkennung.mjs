const DEG = Math.PI / 180;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({x:a.y * b.z - a.z * b.y, y:a.z * b.x - a.x * b.z, z:a.x * b.y - a.y * b.x});
const unit = (x, y, z) => {
  const scale = 1 / Math.hypot(x, y, z);
  return {x:x * scale, y:y * scale, z:z * scale};
};
const normalized = ({x, y, z}) => unit(x, y, z);
const basis = (a, b) => {
  const z = normalized(cross(a, b));
  return [a, cross(z, a), z];
};
const combine = (a, b, c, x, y, z) => ({x:a.x * x + b.x * y + c.x * z, y:a.y * x + b.y * y + c.y * z, z:a.z * x + b.z * y + c.z * z});
const lift = (ray, c) => combine(c.right, c.up, c.forward, ray.x, ray.y, ray.z);
const cosine = (degrees) => Math.cos(degrees * DEG);
const angle = (c) => Math.acos(Math.max(-1, Math.min(1, c)))/DEG;
const rayAt = ({x, y}, cx, cy, f) => unit(x - cx, cy - y, f);

function brightCore(queue, size, luma, background, width, height) {
  // Large connected areas cannot be stellar halos at this sampling scale.
  if (size > 4000) return null;
  let peak = 0, flux = 0;
  for (let i = 0; i < size; i++) {
    const p = queue[i], value = luma[p] - background[p];
    peak = Math.max(peak, value);
    flux += value;
  }
  const threshold = peak * .5;
  let core = 0, plateau = 0, weight = 0, sx = 0, sy = 0;
  let left = width, right = 0, top = height, bottom = 0;
  for (let i = 0; i < size; i++) {
    const p = queue[i], value = luma[p] - background[p];
    if (value <= threshold) continue;
    const x = p % width, y = (p - x) / width;
    const w = value - threshold;
    core++;
    plateau += Number(value > peak * .9);
    weight += w;
    sx += (x + .5) * w;
    sy += (y + .5) * w;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const w = right - left + 1, h = bottom - top + 1;
  if (core < 3 || core > 220 || core > size * .72 || w > 20 || h > 20 ||
      Math.max(w, h) > (core <= 40 ? 4 : 2.5) * Math.min(w, h) ||
      (core > 65 && plateau > core * .75) ||
      left < 1 || top < 1 || right >= width - 1 || bottom >= height - 1) return null;
  return { x: sx / weight, y: sy / weight, flux, peak };
}

export function findLightPoints(luma, width, height, { limit = 60 } = {}) {
  if (width < 3 || height < 3 || limit <= 0) return [];
  const tile = 32, columns = Math.ceil(width/tile), rows = Math.ceil(height/tile);
  const levels = new Float32Array(columns * rows), noise = new Float32Array(levels.length);
  const samples = [];
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < columns; tx++) {
      samples.length = 0;
      for (let y = ty * tile; y < Math.min(height, (ty + 1) * tile); y += 4) {
        for (let x = tx * tile; x < Math.min(width, (tx + 1) * tile); x += 4) samples.push(luma[y * width + x]);
      }
      samples.sort((a, b) => a - b);
      const middle = samples[samples.length>>1];
      levels[ty * columns + tx] = middle;
      noise[ty * columns + tx] = Math.max(.16, (middle - samples[Math.floor(samples.length * .16)]));
    }
  }
  const background = new Float32Array(luma.length), classification = new Uint8Array(luma.length);
  const columnAt = new Uint32Array(width), horizontalMix = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const position = Math.min(columns - 1, Math.max(0, x / tile - .5));
    columnAt[x] = Math.floor(position);
    horizontalMix[x] = position - columnAt[x];
  }
  const rowLevels = new Float64Array(columns + 1), rowNoise = new Float64Array(columns + 1);
  for (let y = 0; y < height; y++) {
    const row = Math.min(rows - 1, Math.max(0, y/tile - .5)), a = Math.floor(row), b = Math.min(rows - 1, a + 1), mixY = row - a;
    for (let c = 0; c < columns; c++) {
      rowLevels[c] = levels[a * columns + c] * (1 - mixY) + levels[b * columns + c] * mixY;
      rowNoise[c] = noise[a * columns + c] * (1 - mixY) + noise[b * columns + c] * mixY;
    }
    rowLevels[columns] = rowLevels[columns - 1];
    rowNoise[columns] = rowNoise[columns - 1];
    for (let x = 0; x < width; x++) {
      const c = columnAt[x], mixX = horizontalMix[x];
      const i = y * width + x;
      const bg = rowLevels[c] * (1 - mixX) + rowLevels[c + 1] * mixX;
      const sigma = rowNoise[c] * (1 - mixX) + rowNoise[c + 1] * mixX;
      background[i] = bg;
      const excess = luma[i] - bg;
      classification[i] = excess > Math.max(.8, 4.5 * sigma) ? 2 : excess > Math.max(.32, 2.4 * sigma) ? 1 : 0;
    }
  }
  const queue = new Int32Array(luma.length), result = [];
  for (let i = 0; i < luma.length; i++) {
    if (classification[i] !== 2) continue;
    classification[i] = 0;
    queue[0] = i;
    let size = 1, flux = 0, sx = 0, sy = 0, peak = 0, left = width, right = 0, top = height, bottom = 0;
    for (let j = 0; j < size; j++) {
      const p = queue[j], x = p%width, y = (p - x)/width;
      if (size <= 100) {
        const value = luma[p] - background[p];
        flux += value;
        sx += (x + .5) * value; sy += (y + .5) * value;
        peak = Math.max(peak, value);
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      for (let dy=-1; dy <= 1; dy++) {
        if (y + dy < 0 || y + dy >= height) continue;
        for (let dx=-1; dx <= 1; dx++) {
          const n = p + dy * width + dx;
          if (x + dx < 0 || x + dx >= width || classification[n] === 0) continue;
          classification[n] = 0;
          queue[size++] = n;
        }
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (size > 100 || w > 12 || h > 12) {
      const star = brightCore(queue, size, luma, background, width, height);
      if (star) result.push(star);
      continue;
    }
    if (size < 3 || Math.max(w, h) > 3 * Math.min(w, h) ||
       left < 1 || top < 1 || right >= width - 1 || bottom >= height - 1 || flux < peak * 1.12) continue;
    result.push({x:sx/flux, y:sy/flux, flux, peak});
  }
  return result.sort((a, b) => b.flux - a.flux).slice(0, limit);
}

const CELL = .025;
const cell = (x) => Math.floor((x + 1.05)/CELL);
const index = (x, y, z) => (x * 89 + y) * 89 + z;
const vectorIndex = (v) => index(cell(v.x), cell(v.y), cell(v.z));

function makeLookup(objects) {
  const buckets = new Map();
  // Register each star in the cells a query within one degree can reach.
  for (const object of objects) {
    const {x, y, z}=object.vector;
    const r = .018;
    for (let i = cell(x - r); i <= cell(x + r); i++) for (let j = cell(y - r); j <= cell(y + r); j++) for (let k = cell(z - r); k <= cell(z + r); k++) {
      const key = index(i, j, k);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(object);
    }
  }
  return (v, threshold) => {
    let best, score = threshold;
    for (const object of buckets.get(vectorIndex(v)) ?? []) {
      const d = dot(v, object.vector);
      if (d > score) { score = d; best = object; }
    }
    return best;
  };
}

function pairCamera(r1, r2, o1, o2) {
  const a = basis(r1, r2), b = basis(o1, o2);
  // Image right, up and forward form a left-handed basis.
  b[2] = unit(-b[2].x, -b[2].y, -b[2].z);
  return {
    right:combine(...b, a[0].x, a[1].x, a[2].x),
    up:combine(...b, a[0].y, a[1].y, a[2].y),
    forward:combine(...b, a[0].z, a[1].z, a[2].z),
  };
}

function solve(matrix) {
  for (let i = 0; i < 4; i++) {
    let row = i;
    for (let j = i + 1; j < 4; j++) if (Math.abs(matrix[j][i]) > Math.abs(matrix[row][i])) row = j;
    [matrix[i], matrix[row]] = [matrix[row], matrix[i]];
    const pivot = matrix[i][i];
    if (Math.abs(pivot) < 1e-10) return null;
    for (let k = i; k < 5; k++) matrix[i][k] /= pivot;
    for (let j = 0; j < 4; j++) {
      if (j === i) continue;
      const factor = matrix[j][i];
      for (let k = i; k < 5; k++) matrix[j][k] -= factor * matrix[i][k];
    }
  }
  return matrix.map(row => row[4]);
}

function refine(matches, c, f, cx, cy) {
  const normal = Array.from({length:4}, () => new Float64Array(5));
  for (const {point, object} of matches) {
    const r = rayAt(point, cx, cy, f), v = object.vector;
    const target = [dot(v, c.right), dot(v, c.up), dot(v, c.forward)];
    const {x, y, z}=r;
    const rows = [[0, z, -y, -x * z * z], [-z, 0, x, -y * z * z], [y, -x, 0, z * (1 - z * z)]];
    for (let k = 0; k < 3; k++) {
      const a = rows[k], residual = target[k] - [x, y, z][k];
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) normal[i][j] += a[i] * a[j];
        normal[i][4] += a[i] * residual;
      }
    }
  }
  // The fourth column is the derivative with respect to log focal length.
  const correction = solve(normal);
  if (!correction) return null;
  const [x, y, z, logF] = correction;
  const forward = normalized(lift(unit(y, -x, 1), c));
  const roughRight = lift(unit(1, z, -y), c);
  const up = normalized(cross(roughRight, forward));
  return [{forward, up, right:cross(forward, up)}, f * Math.exp(logF)];
}

function associate(points, lookup, c, f, cx, cy, radius) {
  const unique = new Map();
  const threshold = cosine(radius);
  for (const point of points) {
    const v = lift(rayAt(point, cx, cy, f), c);
    const object = lookup(v, threshold);
    if (!object) continue;
    const score = dot(object.vector, v);
    if ((unique.get(object)?.score ?? 0) < score) unique.set(object, {point, object, score});
  }
  return [...unique.values()];
}

const lens = (long, field) => long/(2 * Math.tan(field * DEG/2));
const zenith = (c) => ({x:c.right.z, y:c.up.z, z:c.forward.z});

function chance(count, trials, probability) {
  // Union bound over all subsets of the requested size (binomial upper tail).
  let bound = 1;
  for (let i = 1; i <= count; i++) bound *= probability * (trials - i + 1)/i;
  return Math.min(1, bound);
}

const planetNames = new Set(['mond', 'moon', 'merkur', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptun', 'neptune']);

function unresolvedCatalog(objects) {
  const stars = [], planets = [];
  for (const object of objects) {
    if (object.vector.z < 0) continue;
    if (object.kind === 'planet' || object.type === 'planet' || planetNames.has(object.name?.toLowerCase()) || planetNames.has(object.id)) planets.push(object);
    else stars.push(object);
  }
  // Process bright stars first, breaking ties in favor of a name, then catalog order.
  stars.sort((a, b) => a.magnitude - b.magnitude || Number(!!b.name) - Number(!!a.name));
  const separation = cosine(.1);
  return stars.filter((object, i) => {
    for (let j = 0; j < i; j++) {
      if (Math.abs(stars[j].vector.z - object.vector.z) < .00175 &&
          dot(stars[j].vector, object.vector) > separation) return false;
    }
    return true;
  }).concat(planets);
}

export function recognizeSky(input, {width, height, field, camera, objects}) {
  if (input.length < 5 || objects.length < 5 || !(field > 0 && field < 150)) return null;
  const points = [...input].sort((a, b) => b.flux - a.flux).slice(0, 60);
  const cx = width/2, cy = height/2, long = Math.max(width, height);
  const f0 = lens(long, field), fNear = lens(long, field/.96), fFar = lens(long, field/1.04);
  const sensor = zenith(camera);
  const catalog = unresolvedCatalog(objects);
  const lookup = makeLookup(catalog);
  const rays = points.map(point => rayAt(point, cx, cy, f0));
  const near = points.map(point => rayAt(point, cx, cy, fNear));
  const far = points.map(point => rayAt(point, cx, cy, fFar));
  const altitude= rays.map(r => Math.asin(Math.max(-1, Math.min(1, dot(r, sensor))))/DEG);
  const byAltitude = [...catalog].sort((a, b) => a.vector.z - b.vector.z);
  const candidates = altitude.map(a => {
    const lo = Math.sin(Math.max(0, a - 10) * DEG), hi = Math.sin(Math.min(90, a + 10) * DEG);
    return byAltitude.filter(o => o.vector.z >= lo && o.vector.z <= hi);
  });
  const brightCandidates = candidates.map(list => list.filter(object => object.magnitude <= 4.1));
  const pairs = [];
  const anchors = points.length;
  for (let i = 0; i < anchors; i++) for (let j = i + 1; j < anchors; j++) {
    const separation = angle(dot(rays[i], rays[j]));
    if (separation >= 12) pairs.push({i, j, separation, order:(i + j) * .5 + Math.abs(separation - 34) * .22});
  }
  pairs.sort((a, b) => a.order - b.order);
  let attempts = 0, best;
  const probeLimit = Math.min(points.length, 24);
  const sensorGate = cosine(8.5);
  const finalGate = cosine(7.5);
  const probeThreshold = cosine(.85);
  const coarseGate = cosine(10.5);
  const verified = [];
  const used = new Set();
  const distributed = [];
  // Cover dimmer points too: hot pixels may rank ahead of all catalog stars.
  const rankBands = [...pairs].sort((a, b) => Math.abs(a.separation - 34) - Math.abs(b.separation - 34));
  for (const pair of rankBands) {
    if (pair.i < 4 || used.has(pair.i) || used.has(pair.j)) continue;
    distributed.push(pair);
    used.add(pair.i); used.add(pair.j);
    if (distributed.length === 12) break;
  }
  const primary = [...new Set([...pairs.slice(0, 13), ...distributed])];
  const search = [
    ...primary.map(pair => ({ ...pair, pool:brightCandidates })),
    ...[...pairs.slice(0, 4), ...distributed.slice(0, 3)].map(pair => ({ ...pair, pool:candidates, fallback:true })),
  ];
  let subsequentPairs = 0;
  for (const {i, j, pool, fallback} of search) {
    if (best?.matches.length >= Math.max(14, points.length * .5) && subsequentPairs++>=5) break;
    if (fallback && best?.matches.length >= 8) break;
    const low = dot(near[i], near[j]), high = dot(far[i], far[j]);
    const tolerance = .0025;
    const sourceBasis = basis(rays[i], rays[j]);
    const g0 = dot(sensor, sourceBasis[0]), g1 = dot(sensor, sourceBasis[1]), g2 = dot(sensor, sourceBasis[2]);
    for (const a of pool[i]) for (const b of pool[j]) {
      const pairDot = dot(a.vector, b.vector);
      if (pairDot < low - tolerance || pairDot > high + tolerance) continue;
      const av = a.vector, bv = b.vector;
      const horizontal = av.x * bv.y - av.y * bv.x;
      // Zenith in the pair basis rejects implausible tilts without building a camera.
      const sin = Math.sqrt(1 - pairDot * pairDot);
      if (g0 * av.z + (g1 * (bv.z - pairDot * av.z) - g2 * horizontal)/sin < coarseGate) continue;
      const mix = Math.max(0, Math.min(1, (pairDot - low)/(high - low)));
      let f = fNear + mix * (fFar - fNear);
      let c = pairCamera(rayAt(points[i], cx, cy, f), rayAt(points[j], cx, cy, f), a.vector, b.vector);
      if (dot(zenith(c), sensor) < sensorGate) continue;
      attempts++;
      let hits = 0;
      const needed = best?.matches.length >= 12 ? 5 : points.length >= 30 ? 4 : 3;
      for (let k = 0; k < probeLimit; k++) {
        if (k === i || k === j) continue;
        const v = lift(rayAt(points[k], cx, cy, f), c);
        if (lookup(v, probeThreshold)) hits++;
        if (hits >= needed) break;
      }
      if (hits < needed) continue;
      if (verified.some(v => Math.abs(v.f - f) < f0 * .012 && dot(v.c.forward, c.forward) > cosine(.55) &&
        dot(v.c.up, c.up) > cosine(.55))) continue;
      let matches;
      for (const radius of [.85, .48, .34]) {
        matches = associate(points, lookup, c, f, cx, cy, radius);
        if (matches.length < 5) break;
        const next = refine(matches, c, f, cx, cy);
        if (!next) break;
        [c, f] = next;
      }
      if (!matches || matches.length < 5 || f < fNear * .997 || f > fFar * 1.003 || dot(zenith(c), sensor) < finalGate) continue;
      matches = associate(points, lookup, c, f, cx, cy, .33);
      if (matches.length < 5) continue;
      const errors = matches.map(m => angle(m.score));
      const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0)/errors.length);
      if (rms > .23) continue;
      const result = {c, f, matches, errors, rms};
      verified.push(result);
      if (!best || matches.length > best.matches.length || (matches.length === best.matches.length && rms < best.rms)) best = result;
    }
  }
  if (!best || verified.some(other => other.matches.length >= best.matches.length - 1 &&
    (dot(other.c.forward, best.c.forward) < cosine(.7)||dot(other.c.up, best.c.up) < cosine(.7)))) return null;
  // Estimate the accidental hit rate from the catalog density in this image.
  // The anchors already agree by construction, so count only the other matches.
  const solidAngle = 4 * Math.atan(cx * cy/(best.f * Math.hypot(best.f, cx, cy)));
  let visible = 0;
  for (const {vector:v} of catalog) {
    const z = dot(v, best.c.forward);
    if (z > 0 && Math.abs(dot(v, best.c.right)) * best.f < cx * z &&
      Math.abs(dot(v, best.c.up)) * best.f < cy * z) visible++;
  }
  const density = Math.max(catalog.length/(2 * Math.PI), visible/solidAngle) * 2;
  const probability = Math.min(1, density * Math.PI * (.33 * DEG)**2);
  if (chance(best.matches.length - 2, points.length - 2, probability) * Math.max(1, attempts) > .002) return null;
  return {
    camera:best.c, field:2 * Math.atan(long/(2 * best.f))/DEG, rms:best.rms,
    matches:best.matches.map(({point, object}, i) => ({object, x:point.x, y:point.y, error:best.errors[i]})),
  };
}
