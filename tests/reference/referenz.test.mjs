// Prüft die Referenzdaten selbst: Zeigen die Zeitpunkte wirklich die Konstellationen, für die sie ausgesucht sind?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ref = JSON.parse(fs.readFileSync(new URL('./jupiter-bochum.json', import.meta.url), 'utf8'));
const { A, B1, B2, B3 } = Object.fromEntries(ref.zeitpunkte.map((z) => [z.id, z.koerper]));
const MONDE = ['io', 'europa', 'ganymed', 'kallisto'];

test('Jupiter steht zu jedem Zeitpunkt gut sichtbar über dem Horizont', () => {
  for (const z of ref.zeitpunkte) assert.ok(z.koerper.jupiter.hoehe > 30, z.id);
});

test('Zeitpunkt A: Kallisto allein im Osten, die anderen drei im Westen, alle frei sichtbar', () => {
  assert.ok(A.kallisto.ost > 500);
  for (const m of ['io', 'europa', 'ganymed']) assert.ok(A[m].ost < -50, m);
  for (const m of MONDE) assert.equal(A[m].sichtbarkeit, '*', m);
});

test('Zeitpunkt B: Io wandert von Ost über die Jupiterscheibe nach West', () => {
  const radius = B2.jupiter.durchmesser / 2;
  assert.ok(B1.io.ost > radius && B1.io.sichtbarkeit === '*');
  assert.ok(Math.hypot(B2.io.ost, B2.io.nord) < radius && B2.io.sichtbarkeit === 't');
  assert.ok(B3.io.ost < -radius && B3.io.sichtbarkeit === '*');
});

test('Bildorientierung: gespiegelt vertauscht nur rechts und links, der Abstand stimmt mit Horizons überein', () => {
  for (const z of ref.zeitpunkte) for (const m of MONDE) {
    const { abstand, blossesAuge: auge, gespiegelt } = z.koerper[m];
    assert.equal(gespiegelt.rechts, -auge.rechts);
    assert.equal(gespiegelt.hoch, auge.hoch);
    assert.ok(Math.abs(Math.hypot(auge.rechts, auge.hoch) - abstand) < 0.1, `${z.id} ${m}`);
  }
});

test('Schatten auf Jupiter: nur Io, in B1 vor dem Durchgang und in B2 neben dem Mond', () => {
  for (const z of ref.zeitpunkte) for (const m of MONDE) {
    const schatten = z.koerper[m].schattenAufJupiter;
    assert.equal(schatten !== null, m === 'io' && (z.id === 'B1' || z.id === 'B2'), `${z.id} ${m}`);
    if (schatten) assert.ok(Math.hypot(schatten.rechts, schatten.hoch) < z.koerper.jupiter.durchmesser / 2, `${z.id} ${m}`);
  }
  assert.ok(Math.hypot(B2.io.schattenAufJupiter.rechts - B2.io.blossesAuge.rechts, B2.io.schattenAufJupiter.hoch - B2.io.blossesAuge.hoch) > 5);
});
