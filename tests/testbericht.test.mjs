import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraLines, createJournal, fileNames, photoLine } from '../docs/js/kern/testbericht.mjs';
import { createRecognitionHistory, referencesLostOnPause } from '../docs/js/kern/peilung.mjs';

function memory() {
  const values = new Map();
  return () => ({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  });
}

const date = new Date(2026, 11, 29, 4, 9, 2);
const shot = { azimuth: 285.123, altitude: 52.238, roll: -1.02, field: 73.47, zoom: 2,
  mix: 65, screen: 90, source: 'Marke', distance: 19.9851, relative: .314, absolute: 2.869 };

test('Foto und Testbericht teilen denselben lokalen Zeitstempel', () => {
  assert.deepEqual(fileNames(date), {
    image: 'sternkompass-20261229-040902-foto.jpg',
    report: 'sternkompass-20261229-040902-bericht.txt',
    archive: 'sternkompass-20261229-040902-testdaten.zip',
  });
});

test('Fotoeintrag nennt die angezeigte Lage, Kamera und Sensoralter, ohne Ortsdaten', () => {
  const line = photoLine(3, date, { ...shot, site: 'privat', latitude: 12.3456 });
  for (const part of ['Foto 3', fileNames(date).image, '04:09:02', '285,12°', '52,24°', '−1,02°',
    '73,47°', '2,00×', '65 %', '90°', 'Marke', '19,99°', '0,31 s', '2,87 s']) {
    assert.ok(line.replaceAll('-', '−').includes(part.replaceAll('-', '−')), part);
  }
  assert.doesNotMatch(line, /privat|12.3456/);
  assert.match(photoLine(1, date, { ...shot, relative: undefined }), /relativ –/);
});

test('Bericht übersteht Neuladen und Leeren entfernt alle Teile', () => {
  const store = memory();
  const book = createJournal(store);
  book.event('Kamera an', date);
  book.sessions.push({ name: 'Sirius', measurements: [] });
  book.saveSessions();
  book.setPhotos([photoLine(1, date, shot)]);
  const loaded = createJournal(store);
  assert.deepEqual(loaded.sessions, book.sessions);
  loaded.setPhotos([...loaded.photos, photoLine(2, date, shot)]);
  const result = loaded.append('Testbericht');
  assert.match(result, /Foto 1[\s\S]*Foto 2[\s\S]*04:09:02 · Kamera an/);
  loaded.clear();
  assert.equal(createJournal(store).append(''), '');
  assert.deepEqual(createJournal(store).sessions, []);
});

test('Kameraliste meldet nur freigegebene Eigenschaften und keine Gerätekennungen', () => {
  const limits = { width: { max: 4096 }, height: { max: 3072 }, focusMode: ['continuous'],
    zoom: { min: 1, max: 8 }, deviceId: 'private' };
  const lines = cameraLines([
    { label: 'Vorn', getCapabilities: () => ({ facingMode: ['user'] }) },
    { label: 'Hinten', deviceId: 'private', getCapabilities() { throw Error(); } },
    { label: '/private/video' },
  ], limits, { deviceId: 'private', groupId: 'private', futureKey: 'private',
    width: 1920, aspectRatio: 1.77777, facingMode: 'environment' });
  const store = memory();
  createJournal(store).setCameras(lines);
  const loaded = createJournal(store);
  const text = loaded.append('');
  assert.match(text, /Videoeingänge: 3[\s\S]+Vorn · facingMode user[\s\S]+Hinten · facingMode environment/);
  assert.match(text, /4096 × 3072 px · zoom 1–8 · focusMode continuous/);
  assert.match(text, /width=1920 · aspectRatio=1,78/);
  assert.doesNotMatch(text, /deviceId|groupId|private/);
  loaded.clear();
  assert.equal(createJournal(store).append(''), '');
});

test('Drehrate/Lage nennt Paarzahl, Median und größten Achsenwinkel bis zum Leeren', () => {
  const store = memory();
  const book = createJournal(store);
  book.event('Zeigemodus an', date);
  assert.match(book.append(''), /Drehrate\/Lage: 0 Paare · Verhältnis \(Median\) – · größter Achsenwinkel –/);
  book.ratePair({ ratio: 0, axisAngle: null });
  assert.match(book.append(''), /1 Paar · Verhältnis \(Median\) 0,00 · größter Achsenwinkel –/);
  book.ratePair({ ratio: 1.24, axisAngle: 82.02 });
  book.ratePair({ ratio: .94, axisAngle: 2 });
  assert.match(book.append(''), /3 Paare · Verhältnis \(Median\) 0,94 · größter Achsenwinkel 82,0°/);
  book.ratePair({ ratio: 1.06, axisAngle: 1 });
  const loaded = createJournal(store);
  assert.match(loaded.append(''), /4 Paare · Verhältnis \(Median\) 1,00 · größter Achsenwinkel 82,0°/);
  loaded.clear();
  assert.equal(createJournal(store).append(''), '');
});

test('Ereignisprotokoll behält die letzten 500 Ereignisse in Zeitfolge', () => {
  const store = memory();
  const book = createJournal(store);
  for (let i = 1; i <= 505; i++) book.event('Test ' + i, date);
  const { events } = createJournal(store);
  assert.equal(events.length, 500);
  assert.match(events[0], /Test 6$/);
  assert.match(events.at(-1), /Test 505$/);
  book.event('Foto 1 gespeichert', new Date(2027, 0, 2, 4, 9, 2));
  assert.equal(book.events.at(-1), '02.01.2027 04:09:02 · Foto 1 gespeichert');
});

test('Ein später Sensorwert kann gelöschte Aufnahmen nicht zurückholen', () => {
  const store = memory();
  const history = createRecognitionHistory(store);
  const refresh = history.add({ count: 0 }, date);
  history.clear();
  refresh();
  assert.deepEqual(createRecognitionHistory(store).lines, []);
  history.add({ count: 8, rms: .1 }, date);
  const recent = [...history.lines];
  refresh();
  assert.deepEqual(createRecognitionHistory(store).lines, recent);
});

test('Bei gesperrtem Speicher bleibt der Bericht im Arbeitsspeicher verfügbar', () => {
  const book = createJournal(() => { throw Error('Speicher aus'); });
  book.setPhotos([photoLine(1, date, shot)]);
  assert.match(book.append(''), /Foto 1/);
});

test('Pause behält die Kompassausrichtung und die Sternerkennung mit Kompass', () => {
  const kept = { mark: false, recognition: false, star: false };
  assert.deepEqual(referencesLostOnPause(undefined, undefined, 'absolute'), kept);
  assert.deepEqual(referencesLostOnPause(undefined, { gyroscope: false }), kept);
  assert.deepEqual(referencesLostOnPause({}, undefined, 'absolute'), { ...kept, mark: true });
  assert.deepEqual(referencesLostOnPause({}, { gyroscope: false }), { ...kept, mark: true });
});

test('Pause verwirft die Marke und nur den jeweiligen relativen Lagebezug', () => {
  assert.deepEqual(referencesLostOnPause({}, { gyroscope: true }),
    { mark: true, recognition: true, star: false });
  assert.deepEqual(referencesLostOnPause(undefined, undefined, 'relative'),
    { mark: false, recognition: false, star: true });
});
