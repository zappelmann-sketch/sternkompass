import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { angularDifference, jupiterAt } from '../docs/js/himmel/jupiter.mjs';

const ref = JSON.parse(readFileSync(new URL('./reference/jupiter-bochum.json', import.meta.url), 'utf8'));

for (const { id, utc, koerper } of ref.zeitpunkte) {
  test('Astronomy Engine gegen Horizons · ' + id, () => {
    const actual = jupiterAt(new Date(utc));
    const expected = koerper.jupiter;
    assert.equal(actual.centralMeridian.system, 'III');
    const meridianError = Math.abs(angularDifference(
      actual.centralMeridian.longitudeDegreesWest, expected.zentralmeridian.systemIII,
    ));
    assert.ok(meridianError <= .1, 'System-III-Zentralmeridian: ' + meridianError + '°');
    const sun = expected.sonnenrichtung;
    assert.ok(Math.hypot(
      actual.sunDirection.right - sun.rechts,
      actual.sunDirection.up - sun.hoch,
      actual.sunDirection.toward - sun.zumBeobachter,
    ) <= .0002, 'Sonnenrichtung');
    const az = angularDifference(actual.azimuth, expected.azimut) * Math.cos(expected.hoehe * Math.PI / 180);
    const jupiterError = Math.hypot(az, actual.altitude - expected.hoehe) * 3600;
    assert.ok(jupiterError <= 10, 'Jupiter: ' + jupiterError + '″');
    for (const moon of actual.moons) {
      const reference = koerper[moon.id];
      const target = reference.blossesAuge;
      const shadow = reference.schattenAufJupiter;
      if (shadow === null) {
        assert.equal(moon.shadow, null, moon.id + ': kein Mondschatten');
      } else {
        assert.ok(moon.shadow?.radius > 0, moon.id + ': sichtbarer Kernschatten');
        const offset = Math.hypot(moon.shadow.right - shadow.rechts, moon.shadow.up - shadow.hoch);
        assert.ok(offset <= .05, moon.id + ': Schattenmitte ' + offset + '″');
      }
      assert.equal(moon.eclipsed, /^[uU]/.test(reference.sichtbarkeit), moon.id + ': Kernschatten');
      const error = Math.hypot(moon.right - target.rechts, moon.up - target.hoch);
      assert.ok(error <= 1, moon.id + ': ' + error + '″');
    }
  });
}
