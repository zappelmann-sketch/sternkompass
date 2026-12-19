// Prüft die Sollwerte für Stufe 2 in sich, noch ohne App: node --test tests/reference/stufe2.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const lies = (datei) => JSON.parse(fs.readFileSync(new URL(datei, import.meta.url), 'utf8'));
const { sterne, zeiten } = lies('sterne-bochum.json');
const { koerper, zeiten: planetenzeiten } = lies('planeten-bochum.json');
const { faelle } = lies('lage.json');
const jupiter = lies('jupiter-bochum.json').zeitpunkte;

const GRAD = Math.PI / 180;
const vektor = ({ azimut, hoehe }) => [Math.cos(hoehe * GRAD) * Math.sin(azimut * GRAD), Math.cos(hoehe * GRAD) * Math.cos(azimut * GRAD), Math.sin(hoehe * GRAD)];
const skalar = (a, b) => a.reduce((s, w, i) => s + w * b[i], 0);
const kreuz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const winkel = (a, b) => Math.atan2(Math.hypot(...kreuz(a, b)), skalar(a, b)) / GRAD;

test('Sterne und Planeten gelten für dieselben Zeitpunkte', () => assert.deepEqual(zeiten, planetenzeiten));

test('Abstände zwischen Sternen bleiben über alle Zeitpunkte gleich', () => {
  // Bekannte Abstände am Himmel; Aberration verschiebt sie höchstens um einige Bogensekunden
  for (const [a, b, soll] of [['Beteigeuze', 'Rigel', 18.6], ['Castor', 'Pollux', 4.5], ['Wega', 'Deneb', 23.8], ['Regulus', 'Spica', 54.1]]) {
    for (const zeit of Object.keys(zeiten)) {
      const ist = winkel(vektor(sterne[a].lage[zeit]), vektor(sterne[b].lage[zeit]));
      assert.ok(Math.abs(ist - soll) < .1, `${a}–${b} ${zeit}: ${ist.toFixed(2)}°`);
    }
  }
});

test('Polaris steht nahe dem Himmelspol', () => {
  for (const [zeit, { azimut, hoehe }] of Object.entries(sterne.Polaris.lage)) {
    assert.ok(winkel(vektor({ azimut, hoehe }), vektor({ azimut: 0, hoehe: 51.427 })) < .8, zeit);
  }
});

test('Jupiter stimmt mit den Sollwerten aus Stufe 1 überein', () => {
  for (const { id, koerper: k } of jupiter) {
    assert.ok(winkel(vektor(koerper.jupiter.lage[id]), vektor(k.jupiter)) * 3600 < 1, id);
  }
});

test('Lagefälle: Blick, oben und rechts bilden ein rechtwinkliges System', () => {
  for (const { fall, blick, oben, rechts, azimut, hoehe } of faelle) {
    for (const v of [blick, oben, rechts]) assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-6, fall);
    kreuz(rechts, oben).forEach((w, i) => assert.ok(Math.abs(w + blick[i]) < 1e-6, fall));
    if (azimut !== null) assert.ok(winkel(vektor({ azimut, hoehe }), blick) < 1e-4, fall);
  }
});
