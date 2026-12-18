import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { angularDifference, jupiterAt } from '../docs/js/himmel/jupiter.mjs';

const ref = JSON.parse(readFileSync(new URL('./reference/jupiter-bochum.json', import.meta.url), 'utf8'));

for (const { id, utc, koerper } of ref.zeitpunkte) {
  test('Astronomy Engine gegen Horizons · ' + id, () => {
    const actual = jupiterAt(new Date(utc));
    const expected = koerper.jupiter;
    const az = angularDifference(actual.azimuth, expected.azimut) * Math.cos(expected.hoehe * Math.PI / 180);
    const jupiterError = Math.hypot(az, actual.altitude - expected.hoehe) * 3600;
    assert.ok(jupiterError <= 10, 'Jupiter: ' + jupiterError + '″');
    for (const moon of actual.moons) {
      const reference = koerper[moon.id];
      const target = reference.blossesAuge;
      assert.equal(moon.eclipsed, /^[uU]/.test(reference.sichtbarkeit), moon.id + ': Kernschatten');
      const error = Math.hypot(moon.right - target.rechts, moon.up - target.hoch);
      assert.ok(error <= 1, moon.id + ': ' + error + '″');
    }
  });
}



test('Io wirft bei B2 einen eigenen Schatten auf die sichtbare Jupiterscheibe', () => {
  const b2 = ref.zeitpunkte.find(({ id }) => id === 'B2');
  const scene = jupiterAt(new Date(b2.utc));
  assert.deepEqual(scene.moons.filter(({ shadow }) => shadow).map(({ id }) => id), ['io']);
  const io = scene.moons.find(({ id }) => id === 'io');
  assert.ok(io.shadow.radius > 0);
  assert.ok(Math.hypot(io.shadow.right, io.shadow.up) < scene.diameter / 2);
  assert.ok(io.shadow.right > io.right && scene.sunDirection.right < 0);
  assert.ok(Math.abs(Math.hypot(...Object.values(scene.sunDirection)) - 1) < 1e-12);
});
