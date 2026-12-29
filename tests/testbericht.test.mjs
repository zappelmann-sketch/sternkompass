import test from 'node:test';
import assert from 'node:assert/strict';
import { createJournal, fileNames, photoLine } from '../docs/js/kern/testbericht.mjs';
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

test('Ereignisprotokoll behält die letzten 500 Ereignisse in Zeitfolge', () => {
  const store = memory();
  const book = createJournal(store);
  for (let i = 1; i <= 505; i++) book.event('Test ' + i, date);
  const { events } = createJournal(store);
  assert.equal(events.length, 500);
  assert.match(events[0], /Test 6$/);
  assert.match(events.at(-1), /Test 505$/);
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
