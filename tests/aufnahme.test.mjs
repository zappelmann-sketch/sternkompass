import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureMonitor } from '../docs/js/himmel/aufnahme.mjs';
import { cameraFromAngles, meanCamera } from '../docs/js/himmel/lage.mjs';
import { applyAlignment } from '../docs/js/himmel/ausrichten.mjs';
import { createRecognitionHistory, recognitionLine, formatPointingReport } from '../docs/js/kern/peilung.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' ≠ ' + b);
const start = cameraFromAngles(150, 0);
const turn = angle => cameraFromAngles(150 + angle, 0);
const date = new Date(2026, 11, 29, 1, 15, 0);
const entry = { count: 25, rms: .1, altitude: 0, azimuth: 150, gyroscope: true };
const line = capture => recognitionLine(date, { ...entry, capture });

test('Cached relative reading keeps its reception time, no new events, first 10.1° jump during solve', () => {
  const meter = createCaptureMonitor();
  meter.sample('relative', start, 1000);
  meter.sample('absolute', turn(30), 5950);
  meter.begin(6000, { relative: start, absolute: turn(30) });
  meter.sample('absolute', turn(30.2), 6180);
  const capture = meter.end(9000, start);
  assert.deepEqual(capture.relative, { age: 5, count: 0 });
  near(capture.absolute.age, .05);
  near(capture.absolute.max, .2);
  assert.equal(capture.absolute.count, 1);
  assert.match(line(capture), /Relativ Alter 5,00 s, 0 neu, max\. –/);
  meter.sample('absolute', turn(107), 9090);
  assert.equal(capture.tail, undefined);
  meter.sample('relative', turn(10.1), 9250);
  meter.sample('relative', turn(-30), 9300);
  near(capture.tail.delay, .25);
  near(capture.tail.angle, 10.1);
  near(capture.tail.center, 10.1);
  assert.match(line(capture), /Nachlauf 0,25 s, Drehung 10,1°[,] Bildmitte 10,1°$/);
});

test('The largest offset refers to the start, the follow-up to the alignment mean', () => {
  const meter = createCaptureMonitor();
  meter.sample('relative', start, 50);
  meter.begin(100, { relative: start });
  meter.sample('relative', turn(.16), 1100);
  meter.sample('relative', turn(.08), 2100);
  meter.sample('absolute', turn(53), 2400);
  meter.sample('absolute', turn(53.3), 2800);
  const reference = meanCamera([start, turn(.16), turn(.08)].map(camera => ({ camera, weight: 1000 })));
  const capture = meter.end(3100, reference);
  assert.equal(capture.relative.count, 2);
  near(capture.relative.max, .16);
  assert.deepEqual(capture.absolute, { age: undefined, count: 2 });
  meter.sample('relative', turn(.12), 3210);
  near(capture.tail.angle, .04);
  near(capture.tail.center, .04);
});

test('Pure roll contributes to the full turn while the image center stays fixed', () => {
  const meter = createCaptureMonitor();
  meter.begin(0, { relative: start });
  const result = meter.end(3000, start);
  meter.sample('relative', applyAlignment(start, { yaw: 0, pitch: 0, roll: -10 }), 3050);
  near(result.tail.angle, 10);
  near(result.tail.center, 0);
});

test('Tail ends after 60 seconds or at the next exposure, whichever comes first', () => {
  for (const delay of [60000, 60001]) {
    const meter = createCaptureMonitor();
    meter.begin(0, { relative: start });
    const first = meter.end(3000, start);
    meter.sample('relative', turn(11), 3000 + delay);
    assert.equal(!!first.tail, delay === 60000);
    if (!first.tail) assert.match(line(first), /Nachlauf –$/);
  }
  const meter = createCaptureMonitor();
  meter.begin(0, { relative: start });
  const old = meter.end(3000, start);
  meter.begin(3200, { relative: start });
  meter.sample('relative', turn(.1), 3300);
  const next = meter.end(6200, turn(.1));
  assert.equal(old.tail, undefined);
  assert.equal(next.relative.count, 1);
  assert.equal(next.tail, undefined);
});

test('Video timestamps use accepted frames only, metadata are counted by distinct identity', () => {
  for (const key of ['mediaTime', 'presentedFrames']) {
    const meter = createCaptureMonitor();
    meter.frame(50, { [key]: 5 });
    meter.begin(1000, {});
    meter.frame(1020, { [key]: 0 });
    meter.frame(1600, { [key]: 0 });
    meter.frame(3910, { [key]: 17 });
    const capture = meter.end(4000);
    meter.frame(4010, { [key]: 31 });
    assert.deepEqual(capture.video, { first: .02, last: 2.91, count: 3, distinct: 2 });
    assert.match(line(capture), /Video 3 Bilder, erstes 0,02 s, letztes 2,91 s, verschieden 2/);
  }
});

test('Continuous presentation IDs still work when one media timestamp is missing', () => {
  const meter = createCaptureMonitor();
  meter.begin(100, {});
  meter.frame(130, { mediaTime: 32, presentedFrames: 100 });
  meter.frame(320, { presentedFrames: 115 });
  meter.frame(550, { mediaTime: 32.6, presentedFrames: 135 });
  assert.equal(meter.end(700).video.distinct, 3);
});

test('Video without complete callback metadata never claims a distinct frame count', () => {
  const meter = createCaptureMonitor();
  meter.begin(0, {});
  meter.frame(120);
  meter.frame(360, { presentedFrames: 108 });
  const capture = meter.end(3000);
  assert.equal(capture.video.distinct, undefined);
  assert.match(line(capture), /Video 2 Bilder, erstes 0,12 s, letztes 0,36 s, verschieden –/);
  meter.begin(3100, {});
  assert.match(line(meter.end(3150)), /Video 0 Bilder, erstes –, letztes –, verschieden –/);
});

test('Follow-up is added to the same stored attempt, without changing existing report text', () => {
  const memory = new Map();
  const storage = { getItem: key => memory.get(key), setItem: (key, v) => memory.set(key, v) };
  const history = createRecognitionHistory(() => storage);
  const meter = createCaptureMonitor();
  meter.sample('relative', start, 0);
  meter.begin(2000, { relative: start });
  const capture = meter.end(5000, start);
  const refresh = history.add({ ...entry, capture, latitude: 51.123456, longitude: 7.654321 }, date);
  meter.onRecorded(refresh);
  assert.match(history.lines[0], /Nachlauf –$/);
  meter.sample('relative', turn(6), 5200);
  const restored = createRecognitionHistory(() => storage);
  assert.equal(restored.lines.length, 1);
  assert.equal(restored.lines[0], line(capture));
  assert.match(restored.lines[0], /Nachlauf 0,20 s, Drehung 6,0°/);
  const args = ['0.5.5', date.toISOString(), [], restored.lines];
  const report = formatPointingReport(...args);
  assert.ok(report.includes(recognitionLine(date, entry) + '\n  Aufnahme: '));
  assert.doesNotMatch(report, /51\.123456|7\.654321|forward|right|relativeAlpha/);
});

test('Sensor reset discards the previous timestamp and the reference frame', () => {
  const meter = createCaptureMonitor();
  meter.sample('relative', start, 0);
  meter.begin(50, { relative: start });
  const result = meter.end(3050, start);
  meter.invalidate();
  meter.sample('relative', turn(123), 3200);
  near(result.tail.delay, .15);
  assert.equal(result.tail.angle, undefined);
  assert.equal(result.tail.center, undefined);
  meter.invalidate();
  meter.begin(4000, {});
  assert.equal(meter.end(7000).relative.age, undefined);
});
