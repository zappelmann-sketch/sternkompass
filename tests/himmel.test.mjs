import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOCHUM } from '../docs/js/himmel/jupiter.mjs';
import { anglesFromVector, cameraDistance, cameraFromAngles, cameraFromDevice, interpolateCamera, meanCamera, northOffset, project, smoothCamera, vectorFromAngles } from '../docs/js/himmel/lage.mjs';
import { formatPointingReport } from '../docs/js/kern/peilung.mjs';
import { alignCamera, alignmentObjects, applyAlignment, angleBetween, classifyMeasurement, pointingResidual, secondStars, suggestFirstStar } from '../docs/js/himmel/ausrichten.mjs';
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
        measurements: [entry, { ...entry, name: 'Regulus' },
      { ...concealed, name: 'Capella', counted: false, otherName: 'Beteigeuze', total: 90.123, horizontal: 18.345, vertical: 77.3 }],
  }]);
  assert.match(report, /App-Version: 0.3.2/);
  assert.match(report, /Quelle: relativ/);
  assert.match(report, /Alter der Ausrichtung: 10 s/);
  assert.match(report, /Kompasskorrektur: 12,0° · Höhenkorrektur: 2,0°/);
  assert.match(report, /Rest gesamt: 1,4° · waagerecht: −0,1° · in der Höhe: 1,4°/);
  assert.match(report, /Messung 1: Sirius/);
  assert.match(report, /Messung 2: Regulus/);
  assert.equal(report.split('\n').at(-1), 'Messung 3: Capella · über 10° daneben, nicht gewertet');
  assert.doesNotMatch(report, /Beteigeuze|90,1|18,3|77,3/);
  for (const value of Object.values(concealed)) assert.ok(!report.includes(String(value)));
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
