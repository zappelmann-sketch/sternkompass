import { paintStarChart } from '../docs/js/grafik/sternkarte.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOCHUM } from '../docs/js/himmel/jupiter.mjs';
import { cameraCrop, cameraFocalLength, DEFAULT_CAMERA_FIELD, projectCamera } from '../docs/js/himmel/kamera.mjs';
import { createOrientationSensor } from '../docs/js/sensoren/ausrichtung.mjs';
import { anglesFromVector, cameraDistance, cameraFromAngles, cameraFromDevice, interpolateCamera, meanCamera, northOffset, project, smoothCamera, vectorFromAngles } from '../docs/js/himmel/lage.mjs';
import { createRecognitionHistory, formatPointingReport, recognitionLine } from '../docs/js/kern/peilung.mjs';
import { alignCamera, alignmentObjects, applyAlignment, angleBetween, classifyMeasurement, pointingResidual, recognitionDrift, recognitionMotion, secondStars, suggestFirstStar, transferAlignment } from '../docs/js/himmel/ausrichten.mjs';
import { nextJupiterRise, planetsAt } from '../docs/js/himmel/planeten.mjs';
import { starsAt } from '../docs/js/himmel/sterne.mjs';

const reference = (name) => JSON.parse(readFileSync(new URL('./reference/' + name, import.meta.url), 'utf8'));
const stars = reference('sterne-bochum.json');
const planets = reference('planeten-bochum.json');
const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance, a + ' ≠ ' + b);
const separation = (a, b) => {
  const x = vectorFromAngles(a.azimuth, a.altitude);
  const y = vectorFromAngles(b.azimut, b.hoehe);
  return 2 * Math.asin(Math.min(1, Math.hypot(x.x - y.x, x.y - y.y, x.z - y.z) / 2)) * (180 / Math.PI);
};

for (const [label, utc] of Object.entries(stars.zeiten)) {
  test('HYG und topozentrische Planeten gegen Referenzen · ' + label, () => {
    const date = new Date(utc);
    const byHip = new Map(starsAt(date, BOCHUM).map((star) => [star.hip, star]));
    for (const [name, { hip, lage }] of Object.entries(stars.sterne)) {
      const actual = byHip.get(hip);
      assert.ok(actual, name + ' im Katalog');
      const error = separation(actual, lage[label]);
      assert.ok(error <= .02, name + ': ' + error + '°');
    }
    for (const actual of planetsAt(date, BOCHUM)) {
      const error = separation(actual, planets.koerper[actual.id].lage[label]) * 3600;
      assert.ok(error <= (actual.id === 'mond' ? 60 : 30), actual.name + ': ' + error + '″');
    }
  });
}

test('Stereografische Mitte, horizontales Sichtfeld, Abstände und Spiegelung', () => {
  const camera = cameraFromAngles(0, 0);
  const look = (azimuth, altitude, mirror) => project(vectorFromAngles(azimuth, altitude), camera, 400, 500, mirror);
  assert.deepEqual(look(0, 0), { x: 200, y: 250, visible: true });
  near(look(36, 0).x, 400);
  near(look(324, 0).x, 0);
  near(look(18, 0).x - 200, 200 - look(18, 0, true).x);
  near(look(18, 0).x - 200, 250 - look(0, 18).y);
  assert.equal(look(181, 0).visible, false);
});

test('Zenit, gekippte Kamera und Winkel in Ost-Nord-Zenit-Koordinaten', () => {
  const zenith = cameraFromAngles(137, 90);
  const center = project(vectorFromAngles(137, 90), zenith, 400, 500);
  near(center.x, 200);
  near(center.y, 250);
  const camera = { ...zenith, right: zenith.up, up: { x: -zenith.right.x, y: -zenith.right.y, z: 0 } };
  const away = project(vectorFromAngles(317, 70), zenith, 400, 500);
  const rolled = project(vectorFromAngles(317, 70), camera, 400, 500);
  near(away.y - 250, 200 - rolled.x);
  const angles = anglesFromVector(vectorFromAngles(297, -30));
  near(angles.azimuth, 297);
  near(angles.altitude, -30);
});

test('Südhalbkugel: Sternlage und topozentrische Mondparallaxe hängen vom Ort ab', () => {
  const date = new Date('2027-01-10T01:00:00Z');
  const south = { latitude: -51.4270239, longitude: 7.1925852, height: 154 };
  const atSirius = (site) => starsAt(date, site).find(({ hip }) => hip === 32349);
  assert.ok(atSirius(south).altitude > atSirius(BOCHUM).altitude + 15);
  const atMoon = (site) => planetsAt(date, site).find(({ id }) => id === 'mond');
  assert.ok(Math.abs(atMoon(south).altitude - atMoon(BOCHUM).altitude) > 15);
  const site = { latitude: -33.92, longitude: 18.42, height: 0 };
  const rise = nextJupiterRise(date, site);
  assert.ok(rise > date);
  const jupiter = planetsAt(rise, site).find(({ id }) => id === 'jupiter');
  near(jupiter.altitude, 0, .003);
});

test('Gerätelage stimmt in allen 50 Fällen mit der unabhängigen Referenz überein', () => {
  for (const sample of reference('lage.json').faelle) {
    const camera = cameraFromDevice(sample.alpha, sample.beta, sample.gamma, sample.bildschirm);
    for (const [actual, expected] of [[camera.forward, sample.blick], [camera.right, sample.rechts], [camera.up, sample.oben]]) {
      for (const [i, component] of ['x', 'y', 'z'].entries()) near(actual[component], expected[i], 6e-8);
    }
  }
});

test('Quaternionen interpolieren auf kurzem Weg über Nord und über den Zenit', () => {
  const midpoint = interpolateCamera(cameraFromAngles(359, 20), cameraFromAngles(1, 20), .5);
  near(midpoint.forward.x, 0);
  const zenith = interpolateCamera(cameraFromDevice(0, 170, 0), cameraFromDevice(0, 190, 0), .5);
  near(zenith.forward.z, 1);
  near(zenith.up.z, 0);
  near(cameraDistance(cameraFromAngles(0, 0), cameraFromAngles(180, 0)), 180);
  const axes = [zenith.forward, zenith.right, zenith.up];
  for (const [index, a] of axes.entries()) {
    near(Math.hypot(a.x, a.y, a.z), 1);
    for (const b of axes.slice(index + 1)) near(a.x*b.x + a.y*b.y + a.z*b.z, 0);
  }
});

test('80-ms-Glättung halbiert das Testzittern und bleibt unter drei Grad Nachlauf', () => {
  const center = cameraFromAngles(0, 30);
  let current = center;
  let peak = 0;
  for (let frame = 0; frame < 180; frame++) {
    current = smoothCamera(current, cameraFromAngles(5 * Math.sin(frame * Math.PI / 3), 30), 1000 / 60);
    if (frame > 60) peak = Math.max(peak, cameraDistance(center, current));
  }
  assert.ok(peak < 2.5, 'Zittern ' + peak + '°');
  current = cameraFromAngles(0, 0);
  for (let frame = 1; frame <= 180; frame++) {
    const target = cameraFromAngles(frame * .5, 0);
    current = smoothCamera(current, target, 1000 / 60);
    assert.ok(cameraDistance(current, target) < 3);
  }
});

test('Nordversatz ist bei aufrechter Lage und Bildschirmdrehung korrekt', () => {
  for (const screen of [0, 90, 180, 270]) {
    const relative = cameraFromDevice(359, 90, 35, screen);
    const absolute = cameraFromDevice(11, 90, 35, screen);
    near(northOffset(absolute, relative), 12);
  }
});

const axis = ([x, y, z]) => ({ x, y, z });
const refCamera = ({ blick, oben, rechts }) => ({ forward: axis(blick), up: axis(oben), right: axis(rechts) });

test('Ausrichtung und Übertragung auf zweite Lage gegen 30 unabhängige Referenzen', () => {
  for (const sample of reference('ausrichten.json').faelle) {
    const star = vectorFromAngles(sample.stern.azimut, sample.stern.hoehe);
    const pointing = refCamera(sample.peilung);
    const result = alignCamera(pointing, star);
    near(result.yaw, sample.gierung, 1e-5);
    near(result.pitch, sample.nick, 1e-5);
    near(angleBetween(applyAlignment(pointing, result).forward, star), 0, 1e-6);
    const corrected = applyAlignment(refCamera(sample.andereLageGemeldet), result);
    const expected = refCamera(sample.andereLageRichtig);
    for (const name of ['right', 'up', 'forward']) near(angleBetween(corrected[name], expected[name]), 0, 1e-6);
  }
});

test('Peilung verwirft zu großen oder unmöglichen Nickwinkel', () => {
  near(alignCamera(cameraFromAngles(30, 30), vectorFromAngles(45, 38)).pitch, 8);
  assert.equal(alignCamera(cameraFromAngles(30, 30), vectorFromAngles(45, 38.1)), null);
  const sideways = cameraFromDevice(0, 90, 0, 90);
  assert.equal(alignCamera(sideways, vectorFromAngles(0, 45)), null);
});

test('Zweitsternfilter und Winkelreste an der Nordgrenze', () => {
  const first = vectorFromAngles(0, 25);
  const star = (name, magnitude, azimuth, altitude) => ({ name, magnitude, altitude, vector: vectorFromAngles(azimuth, altitude) });
  const candidates = [star('A', .8, 70, 25), star('B', .1, 80, 31), star('C', 1.5, 80, 25),
    star('D', .1, 80, 19.9), star('E', .1, 55, 25), star('F', .1, 130, 25)];
  assert.deepEqual(secondStars(candidates, first).map(({ name }) => name), ['B', 'A']);
  const residual = pointingResidual(cameraFromAngles(359, 61), vectorFromAngles(1, 60));
  near(residual.horizontal, -1);
  near(residual.vertical, 1);
  assert.ok(residual.total > 1.3 && residual.total < 1.5);
});

test('Zeitgewichtetes Kameramittel behandelt Nord als stetige Richtung', () => {
  const average = meanCamera([{ camera: cameraFromAngles(358, 30), weight: 150 },
    { camera: cameraFromAngles(2, 30), weight: 150 }]);
  assert.ok(angleBetween(average.forward, vectorFromAngles(0, 30)) < .02);
});

test('Polarstern ist in Bochum nach Beteigeuze der zweite Kandidat nach Regulus', () => {
  const date = new Date('2026-12-20T02:00:00Z');
  const sky = starsAt(date, BOCHUM);
  const first = sky.find(({ name }) => name === 'Beteigeuze');
  const candidates = secondStars(sky, first.vector);
  assert.deepEqual(candidates.map(({ name }) => name), ['Regulus', 'Polarstern']);
  const polaris = candidates[1];
  assert.equal(polaris.hip, 11767);
  const result = classifyMeasurement(cameraFromAngles(polaris.azimuth, polaris.altitude), polaris, sky, []);
  assert.equal(result.counted, true);
  near(result.total, 0);
});

test('Polarstern-Ausnahme gilt nur per HIP, ab 20 Grad und zwischen 60 und 90 Grad', () => {
  const first = vectorFromAngles(0, 0);
  const polaris = (azimuth, altitude) => ({
    hip: 11767, name: 'Anderer Name', magnitude: 1.97, altitude, vector: vectorFromAngles(azimuth, altitude),
  });
  const eligible = polaris(90, 20);
  const impostor = { ...eligible, hip: 1, name: 'Polarstern' };
  assert.deepEqual(secondStars([impostor, polaris(90, 19.9), polaris(0, 20), polaris(100, 20), eligible], first),
    [eligible]);
  assert.deepEqual(alignmentObjects([{ ...eligible, magnitude: 1 }], []), []);
});

test('Testbericht exportiert nur freigegebene Felder und alle Zweitsternmessungen', () => {
  const concealed = { latitude: 51.12345, longitude: 7.98765, azimuth: 66.54321, altitude: 34.56789, ua: 'secret-user-agent' };
  const entry = { ...concealed, name: 'Sirius', separation: 67, total: 1.4, horizontal: -.1, vertical: 1.4, screenAngle: 90, hint: false };
  const report = formatPointingReport('0.3.2', '2027-01-11T01:15:10Z', [{
    ...concealed, name: 'Jupiter', source: 'relative', correction: { yaw: 12, pitch: 2 },
    utc: '2027-01-11T01:15:00Z', hint: true, screenAngle: 0,
    withCamera: true,
    measurements: [entry, { ...entry, name: 'Regulus', withCamera: true },
      { ...concealed, name: 'Capella', counted: false, withCamera: true, otherName: 'Beteigeuze', total: 90.123, horizontal: 18.345, vertical: 77.3 }],
  }]);
  assert.match(report, /App-Version: 0.3.2/);
  assert.match(report, /Quelle: relativ/);
  assert.match(report, /Alter der Ausrichtung: 10 s/);
  assert.match(report, /Kompasskorrektur: 12,0° · Höhenkorrektur: 2,0°/);
  assert.match(report, /Rest gesamt: 1,4° · waagerecht: −0,1° · in der Höhe: 1,4°/);
  assert.match(report, /Messung 1: Sirius/);
  assert.match(report, /Messung 2: Regulus/);
  assert.match(report, /Erstes Objekt: Jupiter\nGezielt: mit Kamera/);
  assert.match(report, /Messung 1: Sirius[^\n]*\nGezielt: ohne Kamera/);
  assert.match(report, /Messung 2: Regulus[^\n]*\nGezielt: mit Kamera/);
  assert.match(report, /Messung 3: Capella · über 10° daneben, nicht gewertet\nGezielt: mit Kamera$/);
  assert.doesNotMatch(report, /Beteigeuze|90,1|18,3|77,3/);
  for (const value of Object.values(concealed)) assert.ok(!report.includes(String(value)));
});

test('Kameraprojektion verwendet den zentralen Ausschnitt bei cover in beiden Formaten', () => {
  const field = DEFAULT_CAMERA_FIELD;
  const lens = cameraFocalLength(1920, 1080, 1920, 1080, field);
  assert.ok(lens >= 1285 && lens <= 1292);
  const camera = cameraFromAngles(0, 0);
  for (const [width, height] of [[785, 340], [360, 640]]) {
    const cover = Math.max(width / 1920, height / 1080);
    const focal = cameraFocalLength(1920, 1080, width, height, field);
    near(focal, cover * lens);
    const center = projectCamera(camera.forward, camera, width, height, false, focal);
    assert.deepEqual(center, { x: width / 2, y: height / 2, visible: true });
    const side = vectorFromAngles(field / 2, 0);
    near(projectCamera(side, camera, width, height, false, focal).x, (width + 1920 * cover) / 2);
    near(projectCamera(side, camera, width, height, true, focal).x, (width - 1920 * cover) / 2);
    const upper = vectorFromAngles(0, 12);
    near(projectCamera(upper, camera, width, height, false, focal).y, height / 2 - focal * Math.tan(Math.PI / 15));
    assert.equal(projectCamera(vectorFromAngles(180, 0), camera, width, height, false, focal).visible, false);
  }
});

test('Kamerazoom projiziert Videoausschnitt und Stern auf dieselben Bildkoordinaten', () => {
  const field = DEFAULT_CAMERA_FIELD;
  const camera = cameraFromAngles(0, 0);
  const star = vectorFromAngles(2, 1);
  for (const [videoWidth, videoHeight] of [[1920, 1080], [4096, 3072], [3072, 4096]]) {
    const nativeFocal = cameraFocalLength(videoWidth, videoHeight, videoWidth, videoHeight, field);
    const native = projectCamera(star, camera, videoWidth, videoHeight, false, nativeFocal);
    for (const [width, height] of [[844, 390], [390, 844]]) {
      for (const zoom of [1, 2, 3.75, 8]) {
        const crop = cameraCrop(videoWidth, videoHeight, width, height, zoom);
        const focal = cameraFocalLength(videoWidth, videoHeight, width, height, field, zoom);
        const point = projectCamera(star, camera, width, height, false, focal);
        near(point.x, (native.x - crop.x) / crop.width * width);
        near(point.y, (native.y - crop.y) / crop.height * height);
        near(crop.x + crop.width / 2, videoWidth / 2);
        near(crop.y + crop.height / 2, videoHeight / 2);
        const photoFocal = cameraFocalLength(videoWidth, videoHeight, crop.width, crop.height, field, zoom);
        const photo = projectCamera(star, camera, crop.width, crop.height, false, photoFocal);
        near(photo.x, native.x - crop.x);
        near(photo.y, native.y - crop.y);
      }
    }
  }
});

test('Sensor wartet nach Rückkehr und Bildschirmdrehung auf ein neues Lageereignis', async (t) => {
  const view = Object.assign(new EventTarget(), {
    screen: { orientation: Object.assign(new EventTarget(), { angle: 0 }) },
    setTimeout, clearTimeout,
  });
  const page = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { window: view, document: page });
  const cameras = [];
  const freshness = [];
  const sensor = createOrientationSensor({ onState() {}, onCompassHint() {},
    onCamera: (basis, angle) => cameras.push({ basis, angle }), onFreshness: (fresh) => freshness.push(fresh) });
  t.after(() => {
    sensor.stop();
    delete globalThis.window;
    delete globalThis.document;
  });
  const orient = (alpha) => view.dispatchEvent(Object.assign(new Event('deviceorientationabsolute'),
    { absolute: true, alpha, beta: 90, gamma: 0 }));
  await sensor.start();
  orient(10);
  assert.equal(cameras.length, 1);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  orient(50);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  view.screen.orientation.angle = 90;
  view.screen.orientation.dispatchEvent(new Event('change'));
  assert.equal(cameras.length, 1);
  assert.deepEqual(freshness, [false]);
  orient(60);
  assert.equal(cameras.length, 2);
  assert.equal(cameras[1].angle, 90);
  assert.deepEqual(freshness, [false, true]);
});

test('Zweitsternmessung wertet bis 10° und erkennt andere helle Objekte bis 5°', () => {
  const target = { name: 'Regulus', vector: vectorFromAngles(0, 0) };
  const misidentified = { name: 'Beteigeuze', magnitude: 2.19, vector: vectorFromAngles(60, 0) };
  const faint = { name: 'Zu schwach', magnitude: 2.2, vector: vectorFromAngles(65, 0) };
  const jupiter = { id: 'jupiter', name: 'Jupiter', vector: vectorFromAngles(80, 0) };
  const accepted = classifyMeasurement(cameraFromAngles(10, 0), target, [], []);
  assert.equal(accepted.counted, true);
  near(accepted.total, 10);
  assert.deepEqual(classifyMeasurement(cameraFromAngles(65, 0), target, [misidentified, faint], []),
    { counted: false, otherName: 'Beteigeuze' });
  assert.deepEqual(classifyMeasurement(cameraFromAngles(65.01, 0), target, [misidentified, faint], []),
    { counted: false, otherName: undefined });
  assert.deepEqual(classifyMeasurement(cameraFromAngles(81, 0), target, [], [jupiter]),
    { counted: false, otherName: 'Jupiter' });
});

test('Alternativer erster Stern ist das höchste geeignete Objekt mit Zweitstern', () => {
  const high = { name: 'Hoch', magnitude: .4, altitude: 70, vector: vectorFromAngles(0, 70) };
  const bright = { name: 'Zweiter', magnitude: .2, altitude: 20, vector: vectorFromAngles(0, 20) };
  const jupiter = { id: 'jupiter', name: 'Jupiter', altitude: 50, vector: vectorFromAngles(90, 50) };
  const lower = { name: 'Tiefer', magnitude: .8, altitude: 44, vector: vectorFromAngles(95, 44) };
  const invisible = { id: 'venus', name: 'Venus', altitude: 15, vector: vectorFromAngles(180, 15) };
  const polaris = { hip: 11767, name: 'Polarstern', magnitude: 1.97, altitude: 30, vector: vectorFromAngles(180, 30) };
  assert.deepEqual(suggestFirstStar([high, bright, lower, polaris], [invisible, jupiter]), { first: jupiter, second: bright });
  assert.deepEqual(suggestFirstStar([high, polaris], [jupiter]), { first: high, second: polaris });
  assert.equal(suggestFirstStar([high], [invisible]), null);
});

test('Recognition transfers roll and heading to a later gyroscope reading', () => {
  const reference = cameraFromDevice(13, 118, 7, 0);
  const solved = applyAlignment(reference, { yaw: 19, pitch: 2, roll: -4 });
  const later = cameraFromDevice(95, 140, -3, 0);
  assert.ok(cameraDistance(transferAlignment(reference, reference, solved), solved) < 1e-5);
  near(cameraDistance(transferAlignment(later, reference, solved), solved), cameraDistance(later, reference), 1e-5);
  assert.ok(cameraDistance(applyAlignment(reference,{yaw: 0, pitch: 0, roll: 4}),reference)>3.99);
});

test('Recognition report records confidence and following source without coordinates', () => {
  const report = formatPointingReport('0.5.0', '2026-12-20T02:00:00Z', [
    { recognition: { count: 14, rms: .11, gyroscope: true } },
    { recognition: { count: 18, rms: .09, gyroscope: false } },
  ]);
  assert.match(report, /Ausgerichtet: Sternerkennung, 14 Sterne, Rest 0,1°\nLage danach: Kreisel/);
  assert.match(report, /Ausgerichtet: Sternerkennung, 18 Sterne, Rest 0,1°\nLage danach: Kompass/);
});

test('Frozen camera chart draws stars and labels without recognition rings', (t) => {
  const calls = { stars: 0, names: [], arcs: [] };
  const ctx = {
    globalAlpha: 1,
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, strokeText() {},
    drawImage() { calls.stars++; },
    fillText(name) { calls.names.push(name); },
    measureText(name) { return { width: name.length * 7 }; },
    arc(x, y, radius) { calls.arcs.push(radius); },
  };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  t.after(() => { delete globalThis.document; });
  const camera = cameraFromAngles(30, 45);
  const star = { name: 'Sirius', magnitude: -1.46, vector: camera.forward };
  const frame = { stars: [star], planets: [] };
  for (const recognizedObjects of [false, [star]]) {
    paintStarChart(ctx, frame, camera, 320, 240, {
      cameraFocal: 220, photoOverlay: true, recognizedObjects, night: false, light: 48,
    }, '#fff');
  }
  assert.equal(calls.stars, 2);
  assert.deepEqual(calls.names, ['Sirius', 'Sirius']);
  assert.ok(!calls.arcs.includes(8));
});

function compareSlew(start, end, sensor) {
  return recognitionMotion({ solved: start, relative: sensor(start) }, { solved: end, relative: sensor(end) });
}

const panStart = cameraFromAngles(120, 33);
const panEnd = cameraFromAngles(155, 33);
const gyroNorth = pose => applyAlignment(pose, { yaw: 137, pitch: 0 });

test('A fixed gyro north offset cancels even when the compass jumps', () => {
  const previous = { solved: panStart, relative: gyroNorth(panStart), absolute: cameraFromAngles(136, 33) };
  const current = { solved: panEnd, relative: gyroNorth(panEnd), absolute: cameraFromAngles(215, 33) };
  const result = recognitionMotion(previous, current);
  near(result.stars.angle, 35);
  near(result.ratio, 1);
  near(result.axisAngle, 0);
  near(result.centerError, 0);
  // Increasing azimuth is clockwise about the zenith.
  near(result.stars.axis.x, 0);
  near(result.stars.axis.y, -Math.cos(33 * Math.PI / 180));
  near(result.stars.axis.z, Math.sin(33 * Math.PI / 180));
});

test('A fixed 16° device roll turns the pan axis without scaling the slew', () => {
  const result = compareSlew(panStart, panEnd, pose =>
    applyAlignment(gyroNorth(pose), { yaw: 0, pitch: 0, roll: 16 }));
  near(result.ratio, 1);
  near(result.axisAngle, 13.41, .01);
  assert.ok(result.gyro.axis.x < 0);
  assert.ok(result.centerError > 0);
});

test('Gyro reporting 71.2% of a pan preserves the axis', () => {
  const result = compareSlew(panStart, panEnd, pose => gyroNorth(
    pose === panStart ? panStart : cameraFromAngles(120 + 35 * .712, 33)));
  near(result.gyro.angle, 24.92);
  near(result.ratio, .712);
  near(result.axisAngle, 0);
  near(result.centerError, 8.45, .01);
  const history = createRecognitionHistory(() => null);
  history.add({ count: 31, rms: .09, altitude: 33, azimuth: 155, gyroscope: true, rotation: result });
  const report = formatPointingReport('0.5.2', '', [], history.lines);
  assert.match(report, /Sterne 35,0° \(0,00; −0,84; 0,54\) · Kreisel 24,9°/);
  assert.match(report, /Achsenwinkel 0,0° · Kreisel\/Sterne 0,71 · Fehler Bildmitte 8,5°/);
});

test('A 17° mounting offset on an altitude slew leaves the angle intact', () => {
  const middle = cameraFromAngles(120, 47.5);
  const tilted = applyAlignment(middle, { yaw: 17, pitch: 0 });
  const result = compareSlew(cameraFromAngles(120, 30), cameraFromAngles(120, 65),
    pose => transferAlignment(tilted, middle, gyroNorth(pose)));
  near(result.stars.angle, 35);
  near(result.stars.axis.x, 1);
  near(result.axisAngle, 17);
  near(result.ratio, 1);
  near(result.centerError, 9.253, .001);
});

test('Small slews keep both turns and center error, axis comparison starts at 2°', () => {
  const start = { solved: panStart, relative: panStart };
  const measure = angle => recognitionMotion(start, {
    solved: cameraFromAngles(120 + angle, 33), relative: cameraFromAngles(121, 33),
  });
  const small = measure(1.99);
  near(small.stars.angle, 1.99);
  near(small.gyro.angle, 1);
  assert.ok(small.centerError > .8);
  assert.equal(small.axisAngle, undefined);
  assert.equal(small.ratio, undefined);
  const boundary = measure(2);
  near(boundary.axisAngle, 0);
  near(boundary.ratio, .5);
  const entry = { count: 25, rms: .1, altitude: 33, gyroscope: true };
  const line = recognitionLine(new Date(), { ...entry, rotation: small });
  assert.match(line, /Sterne 2,0° .*Kreisel 1,0° .*Achsenwinkel – · Kreisel\/Sterne – · Fehler Bildmitte 0,8°/);
});

test('After a gyro restart only the stellar turn is comparable', () => {
  const rotation = recognitionMotion({ solved: panStart }, { solved: panEnd, relative: gyroNorth(panEnd) });
  near(rotation.stars.angle, 35);
  const line = recognitionLine(new Date(), { count: 22, rms: .1, altitude: 33, rotation, gyroscope: true });
  assert.match(line, /Sterne 35,0° .*Kreisel – · Achsenwinkel – · Kreisel\/Sterne – · Fehler Bildmitte –/);
});

test('Stationary exposures have no axis or ratio, pure roll leaves the center fixed', () => {
  const start = { solved: panStart, relative: panStart };
  assert.equal(recognitionMotion(undefined, start), undefined);
  const still = recognitionMotion(start, start);
  assert.equal(still.stars.axis, undefined);
  assert.equal(still.ratio, undefined);
  assert.equal(still.axisAngle, undefined);
  const roll = applyAlignment(panStart, { yaw: 0, pitch: 0, roll: -170 });
  const result = recognitionMotion(start, { solved: panStart, relative: roll });
  near(result.centerError, 0);
  near(result.gyro.axis.z, -1);
  near(result.gyro.angle, 170);
  const starsOnly = recognitionMotion(start, { solved: panEnd });
  near(starsOnly.stars.angle, 35);
  assert.equal(starsOnly.gyro, undefined);
});

test('Re-recognition measures gyro drift at the new exposure, including roll', () => {
  const reference = cameraFromDevice(13, 118, 7, 0);
  const oldSolution = applyAlignment(reference, { yaw: 19, pitch: 2, roll: -4 });
  const later = cameraFromDevice(95, 140, -3, 0);
  const expected = transferAlignment(later, reference, oldSolution);
  const solved = applyAlignment(expected, { yaw: 0, pitch: 0, roll: .6 });
  const previous = { reference, solved: oldSolution, capturedAt: 2000, gyroscope: true };
  const drift = recognitionDrift(previous, later, solved, 242400);
  assert.equal(drift.seconds, 240);
  near(drift.angle, .6, 1e-5);
  assert.equal(recognitionDrift(undefined, later, solved, 242400), undefined);
  assert.equal(recognitionDrift({ ...previous, gyroscope: false }, later, solved, 242400), undefined);
  assert.equal(recognitionDrift(previous, undefined, solved, 242400), undefined);

  const report = formatPointingReport('0.5.0', '2026-12-20T02:00:00Z', [
    { recognition: { count: 14, rms: .11, gyroscope: true } },
    { recognition: { count: 31, rms: .09, gyroscope: true, drift } },
    { recognition: { count: 18, rms: .09, gyroscope: false } },
  ]);
  assert.match(report, /31 Sterne, Rest 0,1°\nLage danach: Kreisel\nSeit der letzten Erkennung: 240 s, Karte lag 0,6° daneben/);
  assert.equal(report.split('Seit der letzten Erkennung:').length, 2);
});

test('Star labels avoid both measuring strips while their light points stay on the chart', (t) => {
  const calls = { stars: 0, names: [] };
  const ctx = {
    globalAlpha: 1,
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, strokeText() {}, arc() {},
    drawImage() { calls.stars++; },
    fillText(name) { calls.names.push(name); },
    measureText(name) { return { width: name.length * 7 }; },
  };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  t.after(() => { delete globalThis.document; });
  const camera = cameraFromAngles(285, 52);
  const width = 400, height = 300, cameraFocal = 300;
  function star(name, x, y) {
    const vector = {};
    for (const axis of ['x', 'y', 'z']) {
      vector[axis] = camera.forward[axis] + camera.right[axis] * (x - width/2) / cameraFocal
        - camera.up[axis] * (y - height/2) / cameraFocal;
    }
    return { name, magnitude: 1, vector };
  }
  const frame = {
    stars: [star('Alhena', 23, 124), star('Bellatrix', 24, 195),
      star('Rigel', 180, 43), star('Sirius', 220, 150)], planets: [],
  };
  const state = {
    cameraFocal, night: false, light: 48, headingKnown: false,
    scaleBounds: [{ left: 80, right: 320, top: 10, bottom: 60 },
      { left: 8, right: 94, top: 60, bottom: 240 }],
  };
  paintStarChart(ctx, frame, camera, width, height, state, '#fff');
  assert.equal(calls.stars, 4);
  assert.deepEqual(calls.names, ['Sirius']);
  assert.equal(state.scaleBounds.length, 2);
  calls.names.length = 0;
  paintStarChart(ctx, frame, camera, width, height, { ...state, scaleBounds: undefined }, '#fff');
  assert.deepEqual(calls.names.sort(), ['Alhena', 'Bellatrix', 'Rigel', 'Sirius']);
});

test('Recognition history preserves the old wording and records local time and drift separately', () => {
  const local = new Date(2026, 11, 29, 4, 9, 2);
  const first = { count: 29, rms: .108, gyroscope: true, azimuth: 285.2, altitude: 51.8 };
  const again = { ...first, count: 31, drift: { seconds: 240, angle: .58 } };
  const entries = [first, { ...first, count: 0, motion: true }, { ...first, count: 0, gyroscope: false }, again];
  const lines = entries.map(entry => recognitionLine(local, entry));
  assert.deepEqual(lines, [
    '04:09:02 · 29 Sterne, Rest 0,1° · 285° WNW, 52° · – · Kreisel',
    '04:09:02 · zu viel Bewegung · 285° WNW, 52° · – · Kreisel',
    '04:09:02 · keine sicher erkannt · 285° WNW, 52° · – · Kompass',
    '04:09:02 · 31 Sterne, Rest 0,1° · 285° WNW, 52° · Drift 0,6° in 240 s · Kreisel',
  ]);
  const sessions = [{ recognition: first }, { recognition: again }];
  const header = formatPointingReport('0.5.1',local.toISOString(),sessions);
  const report = formatPointingReport('0.5.1',local.toISOString(),sessions,lines);
  assert.match(header,/Seit der letzten Erkennung: 240 s, Karte lag 0,6° daneben/);
  assert.equal(report, header + '\n\nErkennungen dieser Sitzung\n' + lines.join('\n'));
  assert.doesNotMatch(recognitionLine(local, { altitude: 32.6 }), /0° N/);
});

test('Recognition history keeps the last 30 attempts oldest first across reloads', () => {
  const contents = new Map();
  const storage = { getItem: key => contents.get(key) ?? null, setItem: (key, value) => contents.set(key, value) };
  const history = createRecognitionHistory(() => storage);
  for (let i=0; i<35; i++) {
    history.add({ azimuth: 359.8, altitude: -5, motion: true, latitude: 50.123456, longitude: 10.321654 },
      new Date(2026, 11, 29, 4, 0, i));
  }
  const restored = createRecognitionHistory(() => storage);
  assert.equal(restored.lines.length, 30);
  assert.match(restored.lines[0], /^04:00:05 · zu viel Bewegung · 0° N, -5°/);
  assert.match(restored.lines.at(-1), /^04:00:34/);
  assert.doesNotMatch([...contents.values()][0], /50\.123456|10\.321654/);
  assert.match(formatPointingReport('0.5.1','2026-12-29T04:02:00Z',[],restored.lines),/Erkennungen dieser Sitzung/);
  const blocked = createRecognitionHistory(() => { throw Error('unavailable'); });
  blocked.add({ altitude: 15 });
  assert.equal(blocked.lines.length, 1);
});

test('Service worker cache and test report use the release shown in the footer', () => {
  const read = path => readFileSync(new URL('../docs/' + path, import.meta.url), 'utf8');
  const footer = read('index.html').match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];
  const version = footer.match(/Version\s+<span id="app-version">(\d+\.\d+\.\d+)<\/span>/)[1];
  const cache = read('sw.js').match(/const CACHE = ['"]([^'"]+)['"]/)[1];
  assert.equal(cache, 'sternkompass-' + version);
  const wiring = read('js/kern/app.mjs');
  assert.match(wiring, /createPointing\(\{\s*element, version: element\('app-version'\)\.textContent/);
  const report = formatPointingReport(version, '2026-12-29T04:02:00Z', []);
  assert.equal(report.split('\n')[1], 'App-Version: ' + version);
});
