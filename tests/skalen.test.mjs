import test from 'node:test';
import assert from 'node:assert/strict';
import { altitudePosition, altitudeReading, compassPosition, compassReading, directionName, wrapAzimuth } from '../docs/js/himmel/skalen.mjs';

test('Direction uses the original angle while degrees round to north', () => {
  for (const [angle, label] of [[0, '0° N'], [359.6, '0° N'], [360, '0° N'], [11.2, '11° N'],
    [11.3, '11° NNO'], [348.7, '349° NNW'], [348.8, '349° N'], [285, '285° WNW']]) {
    assert.equal(compassReading(angle, 15, true).label, label);
  }
  assert.equal(directionName(11.25), 'NNO');
  assert.equal(directionName(348.75), 'N');
  assert.equal(wrapAzimuth(-1), 359);
  assert.equal(wrapAzimuth(720), 0);
});

test('No made-up heading before calibration, zenith starts at 85 degrees', () => {
  assert.deepEqual(compassReading(0, 30, false), { mode: 'unknown', label: 'Richtung unbekannt' });
  assert.equal(compassReading(180, 84.9, true).mode, 'normal');
  assert.equal(compassReading(180, 85, true).label, 'Zenit');
  assert.equal(compassReading(180, 90, false).label, 'Richtung unbekannt');
});

test('Ticks cross north without a visual discontinuity and move down as altitude increases', () => {
  const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-8);
  close(compassPosition(359.6) + 360 * 100 / 480 - compassPosition(.4), .8 * 100 / 480);
  close(compassPosition(0), -12.5);
  assert.equal(altitudeReading(-5).label, '-5°');
  assert.equal(altitudeReading(52.2).label, '52°');
  close(altitudePosition(90), 0);
  close(altitudePosition(0), -50);
  close(altitudePosition(-90), -100);
  close(altitudePosition(10) - altitudePosition(-5), 15 * 100 / 180);
});
