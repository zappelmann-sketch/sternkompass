import test from 'node:test';
import assert from 'node:assert/strict';
import { findLightPoints, recognizeSky } from '../docs/js/himmel/erkennung.mjs';
import { cameraFromAngles, cameraDistance } from '../docs/js/himmel/lage.mjs';
import { cameraFocalLength, projectCamera } from '../docs/js/himmel/kamera.mjs';
import { starsAt } from '../docs/js/himmel/sterne.mjs';
import { BOCHUM } from '../docs/js/himmel/jupiter.mjs';

const width = 1920, height = 1080;
const objects = starsAt(new Date('2026-12-20T02:00:00Z'), BOCHUM)
  .filter(star => star.altitude > 0)
  .map(star => ({ ...star, key: star.hip }));
const stamp = () => performance.now();

test('Light points on a spatially varying background, with hot pixels and a building', (t) => {
  const luma = Float32Array.from({ length: width * height }, (_, i) =>
    10 + (i % width) / 160 + ((i * 179 % 1531) / 1531 - .5) * 2);
  for (let y = 300; y < height; y++) for (let x = 0; x < 550; x++) luma[y * width + x] += 45;
  for (let i = 0; i < 100; i++) luma[(i * 19081 + 57)%luma.length] = 250;
  const expected = [[787.23, 492.73, 54], [911.44, 182.64, 24], [1601.71, 798.41, 12]];
  for (const [x, y, level] of expected) for (let j = Math.floor(y) - 5; j <= y + 5; j++) for (let i = Math.floor(x) - 5; i <= x + 5; i++) {
    luma[j * width + i] += level * Math.exp(-((i + .5 - x)**2 + (j + .5 - y)**2)/3.2);
  }
  const start = stamp();
  const result = findLightPoints(luma, width, height);
  t.diagnostic('findLightPoints: '+(stamp()-start).toFixed(1)+' ms');
  assert.equal(result.length, 3);
  for (let i = 0; i < expected.length; i++) assert.ok(Math.hypot(result[i].x - expected[i][0], result[i].y - expected[i][1]) < .2);
});

function rolled(azimuth, altitude, roll) {
  const {forward, right, up}=cameraFromAngles(azimuth, altitude);
  const c = Math.cos(roll * Math.PI/180), s = Math.sin(roll * Math.PI/180);
  const combine = (a, b) => Object.fromEntries(['x', 'y', 'z'].map(k => [k, a * right[k] + b * up[k]]));
  return {forward, right:combine(c, s), up:combine(-s, c)};
}

function scene(width, height, truth, half, brightNoise = false) {
  const f = cameraFocalLength(width, height, width, height, 73.4);
  const projected = objects.map(object => ({object, ...projectCamera(object.vector, truth, width, height, false, f)}))
    .filter(p => p.visible && p.x >= 10 && p.x <= width - 10 && p.y >= 10 && p.y <= height - 10 && (!half || p.x > width * .5))
    .sort((a, b) => a.object.magnitude - b.object.magnitude);
  const valid = projected.filter((_, i) => i%6 !== 3).slice(0, 42).map((p, i) => {
    const x = (p.x - width/2)/f, y = (p.y - height/2)/f;
    const radial = .004 * (x * x + y * y);
    return {x:p.x + x * f * radial + Math.sin(i * 9.4), y:p.y + y * f * radial + Math.cos(i * 8.2), flux:1400/(i + 1), peak:100/(i + 1)};
  });
  const falsePoints = Array.from({length:Math.floor(valid.length * 3/7)}, (_, i) => ({
    x:width * ((i * .618 + .23)%1), y:height * ((i * .414 + .11)%1), flux:brightNoise ? 5000 + i : 950/(i + 1), peak:15,
  }));
  return [...valid, ...falsePoints].sort((a, b) => b.flux - a.flux);
}

for (const [w, h, az, alt, roll, half, offset] of [
  [1920, 1080, 190, 41, 12, false, 180],
  [1080, 1920, 273, 58, -26, true, 147],
  [1920, 1080, 61, 85, 31, false, -109],
]) {
  test('Recognizes the sky with inaccurate heading: '+[w,h,az,alt],(t)=>{
    const truth = rolled(az, alt, roll);
    const points = scene(w, h, truth, half);
    const start = stamp();
    const result = recognizeSky(points, {width:w, height:h, field:73.4 * (half?1.04:.96), camera:rolled(az + offset, alt - 5, roll + 5), objects});
    t.diagnostic('recognizeSky ('+points.length+' points): '+(stamp()-start).toFixed(1)+' ms');
    assert.ok(result);
    assert.ok(cameraDistance(result.camera, truth) < .3, String(cameraDistance(result.camera, truth)));
    assert.ok(Math.abs(result.field - 73.4) < .7, String(result.field));
    assert.ok(result.matches.length >= 5);
  });
}
test('Rejects an unrelated set of sixty points and fewer than five detections',()=>{
  const points = Array.from({length:60}, (_, i) => ({x:width * ((i * .618 + .23)%1), y:height * ((i * .7276 + .41)%1), flux:60 - i, peak:12}));
  const context = {width, height, field:73.4, camera:rolled(101, 58, 4), objects};
  assert.equal(recognizeSky(points, context), null);
  assert.equal(recognizeSky(points.slice(0, 4), context), null);
});

test('Recovers when every false point ranks ahead of the catalog stars', (t) => {
  const truth = rolled(220, 37, 17);
  const points = scene(width, height, truth, true, true);
  const start = stamp();
  const result = recognizeSky(points, {
    width, height, field: 75.8, camera: rolled(40, 42, 12), objects,
  });
  t.diagnostic('recognizeSky with dominant false points: '+(stamp()-start).toFixed(1)+' ms');
  assert.ok(result);
  assert.ok(cameraDistance(result.camera, truth) < .3);
  assert.ok(Math.abs(result.field - 73.4) < .7);
});
test('Rejects two identical patterns at different headings', () => {
  const truth = rolled(171, 49, 8);
  const f = cameraFocalLength(width, height, width, height, 73.4);
  const visible = objects.map(object => ({
    object, ...projectCamera(object.vector, truth, width, height, false, f),
  })).filter(p => p.visible && p.x >= 40 && p.x <= width - 40 && p.y >= 40 && p.y <= height - 40)
    .sort((a, b) => a.object.magnitude - b.object.magnitude).slice(0, 25);
  const catalog = visible.flatMap(({ object }) => [
    object, { ...object, key: -object.key,
      vector: { x: -object.vector.x, y: -object.vector.y, z: object.vector.z } },
  ]);
  assert.equal(recognizeSky(visible.map((p, i) => ({ ...p, flux: 25 - i })), {
    width, height, field: 73.4, camera: truth, objects: catalog,
  }), null);
});

test('Uses Capella and Castor instead of unresolved companions, without changing the catalog', () => {
  const capella = objects.find(o => o.name === 'Capella');
  const castor = objects.find(o => o.name === 'Castor');
  const center = Object.fromEntries(['x','y','z'].map(k => [k, capella.vector[k] + castor.vector[k]]));
  const truth = cameraFromAngles(Math.atan2(center.x, center.y)*180/Math.PI,
    Math.atan2(center.z, Math.hypot(center.x, center.y))*180/Math.PI);
  const f = cameraFocalLength(width, height, width, height, 73.4);
  const visible = objects.filter(o => o.hip !== 0).map(object => ({
    object, ...projectCamera(object.vector, truth, width, height, false, f),
  })).filter(p => p.visible && p.x >= 40 && p.x <= width - 40 && p.y >= 40 && p.y <= height - 40)
    .sort((a,b) => a.object.magnitude-b.object.magnitude).slice(0,30);
  const companions = [
    { ...capella, magnitude: capella.magnitude + 1, name: '', hip: 0, key: 'companion-capella' },
    { ...castor, name: '', hip: 0, key: 'companion-castor' },
  ];
  const catalog = Object.freeze([...companions, ...visible.map(p => p.object)]);
  const result = recognizeSky(visible.map((p,i) => ({ ...p, flux: 40-i })), {
    width, height, field: 73.4, camera: truth, objects: catalog,
  });
  const matches = result.matches.map(p => p.object);
  assert.ok(matches.includes(capella) && matches.includes(castor));
  assert.ok(!matches.some(object => companions.includes(object)));
});

test('Finds bright compact cores through halos and saturation, rejecting flat and broad lights', () => {
  const w = 360, h = 220;
  const stars = [[55.3,70.7,310,2.7], [113.68,180.8,130,4.0]];
  for (const gain of [1, 1.6]) {
    const luma = new Float32Array(w*h);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const px=x+.5, py=y+.5;
      let value=3+x*.003;
      for (const [cx,cy,peak,sigma] of stars) value+=peak*Math.exp(-((px-cx)**2+(py-cy)**2)/(2*sigma**2));
      value+=200*Math.exp(-((px-267)**2+(py-99)**2)/(2*17**2));
      if (x>=155 && x<176 && y>=23 && y<35) value+=155;
      luma[y*w+x]=Math.min(255,value*gain);
    }
    const points=findLightPoints(luma,w,h);
    assert.equal(points.length,2,JSON.stringify(points));
    for (const [x,y] of stars) assert.ok(points.some(p=>Math.hypot(p.x-x,p.y-y)<1));
  }
});
