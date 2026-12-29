import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraFromDevice } from '../docs/js/himmel/lage.mjs';
import { createGyroTest } from '../docs/js/himmel/kreiseltest.mjs';
import { gyroLine, formatPointingReport } from '../docs/js/kern/peilung.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' ≠ ' + b);
const pose = (alpha, screen = 90, beta = 90) => ({
  alpha, camera: cameraFromDevice((alpha + 3600) % 360, beta, 0, screen),
});

function measure(angles, scale = 1, screen = 90, beta = 90) {
  const relative = angle => pose(348 + angle * scale, screen, beta);
  const absolute = angle => pose(130 + angle, screen, beta);
  const run = createGyroTest(relative(0), absolute(0), 0);
  run.finishWindow(1000);
  let time = 1000;
  for (const angle of angles) {
    run.sample('relative', relative(angle), time += 30);
    run.sample('absolute', absolute(angle), time);
  }
  run.beginEnd(time);
  return run.finishWindow(time + 1000);
}

for (const [label, angles, total] of [
  ['crossing north', [10, 13, 16], 16],
  ['two revolutions', [120, 240, 360, 480, 600, 720], 720],
  ['reverse', [-100, -190, -270, -360], -360],
  ['jitter', [11.95, 12.02, 11.96, 12.07, 12], 12],
]) {
  test('Gyro unwrapping: ' + label, () => {
    const { gyro, compass } = measure(angles);
    near(gyro.raw, total);
    near(gyro.turn, total);
    near(compass.turn, total);
  });
}

for (const screen of [0, 90]) {
  test('Full turn and scaled yaw, screen ' + screen, () => {
    for (const beta of [30, 90, 150]) {
      const turns = [60, 120, 180, 240, 300, 360];
      const full = measure(turns, 1, screen, beta);
      near(full.gyro.turn, 360);
      near(full.gyro.residual.angle, 0);
      const { gyro, compass } = measure(turns, .712, screen, beta);
      near(gyro.raw, 256.32);
      near(gyro.turn, 256.32);
      near(gyro.residual.angle, 103.68);
      near(compass.turn, 360);
      near(compass.residual.angle, 0);
      if (beta === 90) near(screen ? gyro.residual.axis.x : gyro.residual.axis.y, screen ? 1 : -1);
    }
  });
}

test('Moving restarts the start window, stationary readings span the full interval', () => {
  const run = createGyroTest(pose(80), undefined, 0);
  assert.equal(run.sample('relative', pose(359.9), 500), true);
  assert.equal(run.sample('relative', pose(.1), 1000), false);
  run.finishWindow(1500);
  run.sample('relative', pose(60.1), 3000);
  run.beginEnd(3000);
  run.sample('relative', pose(59.9), 3500);
  const result = run.finishWindow(4000);
  near(result.gyro.raw, 60);
  near(result.gyro.turn, 60);
  near(result.gyro.residual.angle, 60);
  assert.equal(result.compass, undefined);
});

test('Gyro session follows recognition lines verbatim, including optional compass', () => {
  const result = measure([90, 180, 270, 360], .712, 90);
  const date = new Date(2026, 0, 1, 4, 12, 30);
  const line = gyroLine(date, { ...result, seconds: 41, screenAngle: 90 });
  assert.match(line, /^04:12:30 · 41 s · roh 256,3° · App-Lage 256,3°, Endlage 103,7° neben Start/);
  assert.match(line, /Kompass 360,0°, 0,0° daneben · Bildschirm 90°$/);
  const noCompass = gyroLine(date, { ...result, compass: undefined, screenAngle: 0 });
  assert.match(noCompass, /Kompass – · Bildschirm 0°/);
  const args = ['0.5.3', date.toISOString(), [], ['Eintrag']];
  assert.equal(formatPointingReport(...args, [line, noCompass]),
    formatPointingReport(...args) + '\n\nKreiseltests dieser Sitzung\n' + line + '\n' + noCompass);
});

test('Only the raw gyro value becomes uncertain above 75° at any time', () => {
  for (const beta of [-76, 76, 120, -75, 75]) {
    const run = createGyroTest({ ...pose(10), beta: beta === 120 ? beta : 10 }, undefined, 0);
    run.finishWindow(1000);
    run.noteBeta(beta);
    run.noteBeta(30);
    run.sample('relative', pose(30), 2000);
    run.beginEnd(2100);
    const result = run.finishWindow(3100);
    const line = gyroLine(new Date(), { ...result, screenAngle: 90 });
    assert.ok(line.includes(Math.abs(beta) > 75 ? 'roh unsicher (Handy aufrecht)' : 'roh 20,0°'));
    assert.match(line, /App-Lage 20,0°, Endlage 20,0° neben Start/);
  }
});
