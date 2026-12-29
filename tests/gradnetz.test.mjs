import test from 'node:test';
import assert from 'node:assert/strict';
import { gridLines, traceGrid, markAlignment, markDirection } from '../docs/js/himmel/gradnetz.mjs';
import { anglesFromVector, cameraFromAngles, cameraFromDevice, project } from '../docs/js/himmel/lage.mjs';
import { projectCamera } from '../docs/js/himmel/kamera.mjs';
import { angleBetween, transferAlignment } from '../docs/js/himmel/ausrichten.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b);

test('Grid parallels and meridians have exact crossings from −20 to 80 degrees', () => {
  const lines = gridLines();
  const rings = lines.filter(l => l.altitude !== undefined);
  const meridians = lines.filter(l => l.azimuth !== undefined);
  assert.deepEqual(rings.map(l => l.altitude), Array.from({ length: 11 }, (_, i) => i * 10 - 20));
  assert.deepEqual(meridians.map(l => l.azimuth), Array.from({ length: 36 }, (_, i) => i * 10));
  for (const line of lines) {
    for (const [i, vector] of line.vectors.entries()) {
      const { azimuth, altitude } = anglesFromVector(vector);
      if (line.altitude !== undefined) near(altitude, line.altitude);
      else near(azimuth, line.azimuth);
      if (i) assert.ok(angleBetween(line.vectors[i-1], vector) <= 2 + 1e-8);
    }
  }
  for (const ring of rings) for (const meridian of meridians) {
    assert.deepEqual(ring.vectors[meridian.azimuth], meridian.vectors[(ring.altitude + 20) / 2]);
  }
});

test('Neither projection draws or connects grid points behind a rolled camera', () => {
  const camera = cameraFromDevice(344, 127, 21, 90);
  for (const focal of [0, 620, 4960]) {
    const locate = v => focal ? projectCamera(v, camera, 844, 390, true, focal)
      : project(v, camera, 844, 390, true);
    let count = 0;
    traceGrid(camera, 844, 390, focal, locate, (line, point, previous, vector) => {
      const f = camera.forward;
      assert.ok(f.x*vector.x + f.y*vector.y + f.z*vector.z > 0);
      assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
      if (previous) count++;
    });
    assert.ok(count > 0);
  }
});

test('Averaged mark remains fixed in the world through slew, mirroring and camera zoom', () => {
  const initial = cameraFromAngles(150, 0);
  const mark = markDirection([{ camera: cameraFromAngles(149.9, 0), time: 0 },
    { camera: cameraFromAngles(150.1, 0), time: 500 }], 1000);
  near(angleBetween(mark, initial.forward), 0);
  for (const camera of [cameraFromAngles(170, 0), cameraFromAngles(150, 20)]) {
    near(angleBetween(mark, camera.forward), 20);
    for (const mirrored of [true, false]) for (const focal of [0, 620, 1240]) {
      const { x, y } = focal ? projectCamera(mark, camera, 844, 390, mirrored, focal)
        : project(mark, camera, 844, 390, mirrored);
      const shift = focal ? focal * Math.tan(Math.PI / 9)
        : 422 * Math.tan(Math.PI / 18) / Math.tan(Math.PI / 10);
      near(x, 422 + (camera.forward.z ? 0 : mirrored ? shift : -shift));
      near(y, 195 + (camera.forward.z ? shift : 0));
    }
  }
});

test('The averaged gyro pose transfers seamlessly into the displayed frame, including roll', () => {
  const samples = (alpha) => [0, 1, 2].map((i) => ({
    camera: cameraFromDevice(alpha + (i - 1) * .1, 114, -8, 90), time: i * 400,
  }));
  const relative = samples(359.98), displayed = samples(137);
  const { reference, solved } = markAlignment(relative, displayed, 1200);
  near(angleBetween(solved.forward, markDirection(displayed, 1200)), 0);
  const after = transferAlignment(cameraFromDevice(359.98, 114, -8, 90), reference, solved);
  for (const axis of ['forward', 'right', 'up']) {
    near(angleBetween(after[axis], displayed[1].camera[axis]), 0);
  }
});

test('A gyro mark remains world-fixed after a slew with an independent heading origin', () => {
  const exposure = camera => [{ time: 0, camera }];
  const relative = cameraFromAngles(307, 0), displayed = cameraFromAngles(170, 0);
  const { reference, solved } = markAlignment(exposure(relative), exposure(displayed), 1000);
  const mark = solved.forward;
  for (const [azimuth, altitude] of [[327, 0], [307, 20], [287, 0]]) {
    const current = transferAlignment(cameraFromAngles(azimuth, altitude), reference, solved);
    const expected = cameraFromAngles(azimuth - 137, altitude);
    near(angleBetween(current.forward, mark), 20);
    for (const axis of ['forward', 'right', 'up']) near(angleBetween(current[axis], expected[axis]), 0);
    const actual = projectCamera(mark, current, 844, 390, false, 530);
    const target = projectCamera(mark, expected, 844, 390, false, 530);
    near(actual.x, target.x);
    near(actual.y, target.y);
  }
});
