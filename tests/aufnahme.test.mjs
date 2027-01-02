import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureMonitor, createReferenceGate } from '../docs/js/himmel/aufnahme.mjs';
import { cameraFromAngles, cameraFromDevice, cameraRotation, meanCamera } from '../docs/js/himmel/lage.mjs';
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
  assert.match(line(capture), /Nachlauf 0,25 s, Drehung 10,1°[,] Bildmitte 10,1°$/m);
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
    if (!first.tail) assert.match(line(first), /Nachlauf –$/m);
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
  assert.match(history.lines[0], /Nachlauf –$/m);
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

function simulation() {
  let now = 0;
  const timers = new Map(), notices = [], exposures = [];
  const gate = createReferenceGate({
    now: () => now,
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  let reading;
  return {
    notices, exposures,
    move(value) { reading = turn(value); gate.sample(reading, now); },
    advance(ms) {
      now += ms;
      for (const [fn, time] of timers) if (now >= time) {
        timers.delete(fn);
        fn();
      }
    },
    request() { return gate.request(wait => exposures.push({ reading, wait }), text => notices.push(text)); },
    reset: gate.invalidate,
  };
}

test('A hidden 9° turn during a sensor freeze cannot become the reference', () => {
  const s = simulation();
  s.move(0);
  s.advance(231000);
  s.request();
  assert.match(s.notices[0], /antippen/);
  s.advance(9000);
  assert.deepEqual(s.exposures, []);
  s.move(9);
  s.advance(300);
  assert.deepEqual(s.exposures, [{ reading: turn(9), wait: 9 }]);
});

test('Fresh samples during settling restart the quiet interval only on movement', () => {
  const s = simulation();
  s.move(0);
  s.advance(501);
  s.request();
  s.advance(750);
  s.move(8);
  assert.match(s.notices[1], /ruhig/);
  s.advance(200);
  s.move(9);
  s.advance(200);
  s.move(9.03);
  assert.equal(s.exposures.length, 0);
  s.advance(100);
  assert.deepEqual(s.exposures, [{ reading: turn(9.03), wait: .75 }]);
  s.request();
  assert.equal(s.exposures[1].wait, undefined);
});

test('Cancel before or after a new sensor sample and reset during settling', () => {
  for (const step of ['waiting', 'settling', 'pause']) {
    const s = simulation();
    const cancel = s.request();
    if (step === 'waiting') cancel();
    s.move(4);
    if (step === 'pause') s.reset();
    else cancel();
    s.advance(500);
    s.move(5);
    assert.deepEqual(s.exposures, []);
  }
});

test('Even a delayed timer cannot release an expired reading', () => {
  const s = simulation();
  s.request();
  s.move(0);
  s.advance(600);
  assert.equal(s.exposures.length, 0);
  s.move(4);
  s.advance(300);
  assert.deepEqual(s.exposures[0].reading, turn(4));
});

test('Rotation rate measures the angular path since the last relative sample only', () => {
  const meter = createCaptureMonitor();
  meter.sample('relative', start, 0);
  meter.motion(null, 40);
  meter.motion({ alpha: 3, beta: 4, gamma: 0 }, 100);
  meter.sample('absolute', start, 125);
  meter.motion({ alpha: -3, beta: -4, gamma: 0 }, 200);
  const gap = meter.motionSummary();
  assert.deepEqual(gap, { count: 2, angle: 1, integral: 0 });
  assert.equal(meter.motionFresh(200), false);
  meter.sample('relative', turn(9), 2300);
  meter.motion({ alpha: 1, beta: 0, gamma: 0 }, 2400);
  meter.begin(2600, { relative: turn(9) }, 1.2, gap);
  const result = line(meter.end(5600));
  assert.match(result, /Relativ Alter 0,30 s/);
  assert.match(result, /Wartezeit auf frischen Kreiselwert 1,20 s/);
  assert.match(result, /vor dem Warten: 2 Ereignisse, Drehweg 1,00°/);
  assert.match(result, /seit letztem Kreiselwert: 1 Ereignis, Drehweg 0,10°/);
  meter.invalidate();
  assert.equal(meter.motionSummary(), undefined);
});

// Use actual event spacing. The interval field is deliberately misleading.
function motionSimulation() {
  let time = 0;
  const meter = createCaptureMonitor();
  const gate = createReferenceGate({ now: () => time, motionFresh: meter.motionFresh });
  function relative(camera = start) {
    meter.sample('relative', camera, time);
    gate.sample(camera, time);
  }
  relative();
  return {
    meter, gate, relative,
    now: () => time,
    step(ms, beta, gamma = 0, alpha = 0) {
      time += ms;
      if (beta != null) meter.motion({ alpha, beta, gamma, interval: 100 }, time);
    },
  };
}

test('Continuous quiet rates keep an old pose usable without prompting, including long pauses', () => {
  for (const [hz, speed] of [[58, .18], [99, .14]]) {
    const s = motionSimulation();
    for (let n = 0; n < 280 * hz; n++) s.step(1000 / hz, n % 2 ? speed : -speed);
    let started = 0;
    s.gate.request(() => started++, assert.fail);
    assert.equal(started, 1);
    near(s.meter.motionSummary().angle, speed * 280);
    near(s.meter.motionSummary().integral, 0);
    s.meter.begin(s.now(), { relative: start });
    for (let n = 0; n < 3 * hz; n++) {
      s.step(1000 / hz, n % 2 ? speed : -speed);
      if (n === 7) s.relative();
    }
    const result = s.meter.end(s.now(), start);
    near(result.relative.age, 280);
    assert.equal(result.motionCount, 3 * hz);
    assert.equal(result.rates.count, 280 * hz);
    assert.ok(line(result).includes('devicemotion in der Belichtung: ' + 3 * hz + ' Ereignisse'));
  }
});

test('Slow unreported motion invalidates the pose until a new orientation arrives', () => {
  const s = motionSimulation();
  for (let n = 0; n < 50; n++) s.step(20, n % 2 ? .18 : -.18);
  for (let n = 0; n < 33; n++) s.step(20, 0, -.5);
  assert.equal(s.gate.isFresh(s.now()), true);
  s.step(20, 0, -.5);
  assert.equal(s.gate.isFresh(s.now()), false);
  for (let n = 0; n < 866; n++) s.step(20, 0, -.5);
  for (let n = 0; n < 200; n++) s.step(20, 0, n % 2 ? .1 : -.1);
  near(s.meter.motionSummary().integral, 9);
  let asked = '';
  const cancel = s.gate.request(assert.fail, message => { asked = message; });
  assert.match(asked, /antippen/);
  cancel();
  s.relative(turn(9));
  assert.equal(s.gate.isFresh(s.now()), true);
});

// Reproducible, zero-mean noise with 0.06 °/s standard deviation per axis.
function firstMovement(hz, seconds, speed, bias = 0) {
  const s = motionSimulation();
  let seed = 1, first;
  const next = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5;
  const noise = () => .06 * Math.sqrt(3) * (next() + next() + next() + next());
  for (let n = 1; n <= hz * seconds; n++) {
    s.step(1000 / hz, speed + .6 * bias + noise(), -.8 * bias + noise(), noise());
    if (!s.gate.isFresh(s.now())) first ??= n / hz;
    else assert.equal(first, undefined, 'a return to rest must not release the gate');
  }
  return first;
}

test('A hidden 0.1 °/s turn is detected within 5 s and 0.05 °/s within 15 s', () => {
  assert.ok(firstMovement(58, 60, .1) <= 5);
  assert.ok(firstMovement(58, 60, .05) <= 15);
});

test('Five minutes of bias and noise, or alternating rates, never invalidate a still device', () => {
  for (const hz of [58, 99]) assert.equal(firstMovement(hz, 300, 0, .012), undefined);
  const s = motionSimulation();
  for (let n = 0; n < 30000; n++) {
    const sign = n % 2 ? -1 : 1;
    s.step(10, .45 * sign, -.2 * sign, .12 * sign);
    assert.ok(s.gate.isFresh(s.now()));
  }
});

test('Exposure integrates its own movement after a long pause and across new pose readings', () => {
  const sim = motionSimulation();
  for (let n = 0; n < 600; n++) sim.step(100, 0);
  const t = sim.now();
  sim.meter.begin(t, { relative: start });
  const rate = { alpha: 0, beta: 0, gamma: .14 };
  for (let n = 1; n <= 30; n++) {
    const moved = sim.meter.motion(rate, t + 100 * n);
    assert.equal(moved, n > 25);
    if (n === 15) sim.meter.sample('relative', start, t + 1500);
  }
  sim.meter.end(t + 3000);
  sim.meter.begin(t + 3000, { relative: start });
  assert.equal(sim.meter.motion(rate, t + 3100), false);
});

test('Rate comparison uses signed device axes regardless of heading or screen rotation', () => {
  for (const screen of [0, 90, 180, 270]) {
    for (const [beta, gamma, alpha] of [[2, 0, 0], [0, -4, 0], [0, 0, 3]]) {
      const pairs = [];
      const meter = createCaptureMonitor(pair => pairs.push(pair));
      meter.sample('relative', cameraFromDevice(359, 0, 0, screen), 0, screen);
      for (let n = 1; n <= 10; n++) meter.motion({ alpha, beta, gamma }, 100 * n - 5);
      const endScreen = (screen + 90) % 360;
      meter.sample('relative', cameraFromDevice((359 + alpha) % 360, beta, gamma, endScreen), 1000, endScreen);
      assert.equal(pairs.length, 1);
      near(pairs[0].ratio, 1);
      near(pairs[0].axisAngle, 0);
    }
  }
});

test('Only consecutive covered pairs count and units, swaps and signs remain visible', () => {
  const pairs = [];
  const meter = createCaptureMonitor(pair => pairs.push(pair));
  const pose = (beta, t) => meter.sample('relative', cameraFromDevice(55, beta, 0, 90), t, 90);
  const rate = (beta, gamma, t) => meter.motion({ beta, gamma, alpha: 0 }, t);
  pose(0, 0);
  rate(10, 0, 100);
  pose(1, 100);
  rate(30 * Math.PI / 180, 0, 200);
  pose(4, 200);
  rate(0, 30, 300);
  pose(7, 300);
  rate(-30, 0, 400);
  pose(10, 400);
  rate(30, 0, 800);
  pose(13, 800);
  rate(30, 0, 900);
  meter.invalidate();
  pose(16, 900);
  assert.equal(pairs.length, 3);
  near(pairs[0].ratio, Math.PI / 180);
  near(pairs[0].axisAngle, 0);
  near(pairs[1].axisAngle, 90);
  near(pairs[2].axisAngle, 180);
});

test('Known movement overrides the 500 ms fallback even for recent values', () => {
  const s = motionSimulation();
  s.step(100, 0, 0, 4);
  assert.equal(s.gate.isFresh(s.now()), false);
  s.meter.sample('absolute', turn(2), s.now());
  s.step(100, 0, 0, -4);
  assert.equal(s.gate.isFresh(s.now()), false);
});

test('Gaps, missing rates and invalid axes do not certify an old pose', () => {
  const s = motionSimulation();
  for (let n = 0; n < 50; n++) s.step(20, .1);
  assert.equal(s.gate.isFresh(s.now()), true);
  s.step(260);
  assert.equal(s.gate.isFresh(s.now()), false);
  s.step(20, 0);
  assert.equal(s.gate.isFresh(s.now()), false);
  s.relative();
  s.step(400, NaN);
  assert.equal(s.gate.isFresh(s.now()), true);
  s.step(200, NaN);
  assert.equal(s.gate.isFresh(s.now()), false);
});

test('Device rates in °/s: beta about x, gamma about y, alpha about z with signed screen rotation', () => {
  // At zero initial beta and gamma the three local axes coincide with the
  // individual Euler increments. A nonzero heading must cancel from startᵀ·end.
  for (const angle of [0, 90, 180, 270]) {
    const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
    const base = cameraFromDevice(37, 0, 0, angle);
    for (const sign of [-1, 1]) {
      for (const [beta, gamma, alpha] of [[5, 0, 0], [0, 5, 0], [0, 0, 5]]) {
        const sim = motionSimulation();
        sim.step(100, beta * sign, gamma * sign, alpha * sign);
        const end = cameraFromDevice(37 + sign * alpha / 10, sign * beta / 10, sign * gamma / 10, angle);
        const turn = cameraRotation(base, end);
        near(turn.angle, sim.meter.motionSummary().integral);
        near(turn.axis.x, sign * (c * beta - s * gamma) / 5);
        near(turn.axis.y, sign * (s * beta + c * gamma) / 5);
        near(turn.axis.z, sign * alpha / 5);
      }
    }
  }
});
