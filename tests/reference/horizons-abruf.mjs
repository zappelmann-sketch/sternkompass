#!/usr/bin/env node
// Holt die Referenzwerte für Test A von JPL Horizons und schreibt sie nach tests/reference/jupiter-bochum.json.
// Die Werte sind feste Testdaten: Das Skript wird nur gebraucht, um sie nachzuvollziehen oder neue Zeitpunkte aufzunehmen.
//
// Aufruf:  node tests/reference/horizons-abruf.mjs
//
// JPL bittet darum, immer nur eine Anfrage gleichzeitig zu stellen – deshalb nacheinander, ein Himmelskörper je Anfrage.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ZIEL = fileURLToPath(new URL('./jupiter-bochum.json', import.meta.url));
const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';

const ORT = {
  name: 'Sternwarte Bochum (öffentlicher Referenzort)',
  breite: 51.4270239, laenge: 7.1925852, hoehe: 154,
  quelle: 'Breite und Länge: https://de.wikipedia.org/wiki/Sternwarte_Bochum (Vorlage Coordinate, abgerufen 2026-12-18); '
    + 'Höhe: EU-DEM 25 m 153,7 m und SRTM 30 m 153 m über https://api.opentopodata.org (abgerufen 2026-12-18)',
};
const KOERPER = { jupiter: '599', io: '501', europa: '502', ganymed: '503', kallisto: '504' };
const ZEITPUNKTE = [
  { id: 'A', utc: '2027-01-10T01:00:00Z', zweck: 'Asymmetrisch: Kallisto allein auf einer Seite, Io, Europa und Ganymed auf der anderen. Eine Spiegelung fällt sofort auf.' },
  { id: 'B1', utc: '2027-01-10T23:30:00Z', zweck: 'Kurz vor dem Io-Durchgang: Io steht östlich von Jupiter.' },
  { id: 'B2', utc: '2027-01-11T01:15:00Z', zweck: 'Während des Durchgangs: Io steht vor der Jupiterscheibe.' },
  { id: 'B3', utc: '2027-01-11T04:30:00Z', zweck: 'Einige Stunden danach: Io steht westlich von Jupiter und hat die Seite gewechselt.' },
];
// 1 astrometrische RA/Dek (ICRF) · 2 scheinbare RA/Dek · 4 scheinbarer Azimut/Höhe · 6 Mondabstand X/Y · 9 Helligkeit
// 12 Sichtbarkeit des Mondes · 13 Winkeldurchmesser · 14 Punkt unter dem Beobachter (Jupiter: System III) · 17 Positionswinkel des Nordpols · 20 Entfernung
const GROESSEN = '1,2,4,6,9,12,13,14,17,20';

const zahl = (s) => (s === undefined || s === '' || s === 'n.a.' ? null : Number(s));
const runden = (x, n) => Number(x.toFixed(n));

// Lage des Mondes am Himmel, wie das bloße Auge sie sieht, auf die Tangentialebene um Jupiter projiziert.
// Bloße Differenzen von Azimut und Höhe reichen nicht: Bei Kallisto lägen sie gut 1″ daneben.
function lage(az, hoehe, jAz, jHoehe) {
  const g = Math.PI / 180, d = (az - jAz) * g, h = hoehe * g, j = jHoehe * g;
  const vorn = Math.sin(h) * Math.sin(j) + Math.cos(h) * Math.cos(j) * Math.cos(d);
  const rechts = Math.cos(h) * Math.sin(d), hoch = Math.sin(h) * Math.cos(j) - Math.cos(h) * Math.sin(j) * Math.cos(d);
  return { rechts: Math.atan2(rechts, vorn) / g * 3600, hoch: Math.atan2(hoch, vorn) / g * 3600 };
}

// Positionen relativ zur Jupitermitte in km (ICRF), zu dem Moment, in dem das Licht Jupiter verlassen hat.
const LICHT_S_JE_AE = 499.004783836, TDB_MINUS_UTC = 69.184; // 37 Schaltsekunden, Stand 2026
async function vektoren(nummer, entfernungen) {
  const jd = ZEITPUNKTE.map((z, i) => (Date.parse(z.utc) / 1000 + TDB_MINUS_UTC - entfernungen[i] * LICHT_S_JE_AE) / 86400 + 2440587.5);
  const p = new URLSearchParams({
    format: 'json', COMMAND: `'${nummer}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'VECTORS'", CENTER: "'500@599'",
    TLIST: jd.map((t) => `'${t.toFixed(9)}'`).join(' '), TLIST_TYPE: "'JD'", TIME_TYPE: "'TDB'",
    REF_SYSTEM: "'ICRF'", REF_PLANE: "'FRAME'", VEC_TABLE: "'1'", VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", CSV_FORMAT: "'YES'",
  });
  const antwort = await (await fetch(`${API}?${p}`)).json(), text = antwort.result || '';
  if (!text.includes('$$SOE')) throw new Error(`Horizons-Vektoren ${nummer}: ${antwort.error || text}`);
  return text.slice(text.indexOf('$$SOE') + 5, text.indexOf('$$EOE')).trim().split('\n').map((z) => z.split(',').slice(2, 5).map(Number));
}

// Schatten eines Mondes auf Jupiters Wolkenoberfläche (1 bar): Gerade Sonne–Mond, geschnitten mit dem abgeplatteten Körper.
// Bewusst anders gerechnet als in der App: erst in Jupiters Polachse gedreht, dann auf die Einheitskugel gestaucht.
const AEQUATOR_KM = 71492, POL_KM = 66854, JUPITERPOL = { ra: 268.057, dek: 64.495 }; // IAU, Nordpol für die 2020er Jahre gerundet
const skalar = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const richtung = (ra, dek) => { const g = Math.PI / 180; return [Math.cos(dek * g) * Math.cos(ra * g), Math.cos(dek * g) * Math.sin(ra * g), Math.sin(dek * g)]; };
function schattenpunkt(mond, sonne, zumBeobachter) {
  const pol = richtung(JUPITERPOL.ra, JUPITERPOL.dek), l = Math.hypot(pol[0], pol[1]), x = [-pol[1] / l, pol[0] / l, 0];
  const y = [pol[1] * x[2] - pol[2] * x[1], pol[2] * x[0] - pol[0] * x[2], pol[0] * x[1] - pol[1] * x[0]];
  const masse = [AEQUATOR_KM, AEQUATOR_KM, POL_KM], achsen = [x, y, pol];
  const stauchen = (v) => achsen.map((a, i) => skalar(v, a) / masse[i]);
  const m = stauchen(mond), s = stauchen(sonne), d = m.map((v, i) => v - s[i]); // von der Sonne zum Mond und darüber hinaus
  const a = skalar(d, d), b = skalar(m, d), c = skalar(m, m) - 1, w = b * b - a * c;
  if (w < 0 || b > 0) return null; // trifft Jupiter nicht, oder der Mond steht auf der Nachtseite
  const t = (-b - Math.sqrt(w)) / a, q = m.map((v, i) => v + t * d[i]);
  if (skalar(q.map((v, i) => v / masse[i]), achsen.map((e) => skalar(zumBeobachter, e))) <= 0) return null; // auf der abgewandten Seite
  return [0, 1, 2].map((k) => achsen.reduce((summe, e, i) => summe + q[i] * masse[i] * e[k], 0));
}

async function abfragen(nummer) {
  const p = new URLSearchParams({
    format: 'json', COMMAND: `'${nummer}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'OBSERVER'",
    CENTER: "'coord@399'", COORD_TYPE: "'GEODETIC'", SITE_COORD: `'${ORT.laenge},${ORT.breite},${ORT.hoehe / 1000}'`,
    TLIST: ZEITPUNKTE.map((z) => `'${z.utc.slice(0, 19).replace('T', ' ')}'`).join(' '), TLIST_TYPE: "'CAL'", TIME_TYPE: "'UT'",
    QUANTITIES: `'${GROESSEN}'`, APPARENT: "'AIRLESS'", ANG_FORMAT: "'DEG'", EXTRA_PREC: "'YES'", CSV_FORMAT: "'YES'",
  });
  const antwort = await (await fetch(`${API}?${p}`)).json();
  const text = antwort.result || '';
  if (!text.includes('$$SOE')) throw new Error(`Horizons ${nummer}: ${antwort.error || text}`);
  const spalten = text.slice(0, text.indexOf('$$SOE')).trim().split('\n').at(-2).split(',').map((s) => s.trim().replaceAll('_', '')); // Zahl der Unterstriche wechselt
  const zeilen = text.slice(text.indexOf('$$SOE') + 5, text.indexOf('$$EOE')).trim().split('\n').map((z) => z.split(',').map((s) => s.trim()));
  if (zeilen.length !== ZEITPUNKTE.length) throw new Error(`Horizons ${nummer}: ${zeilen.length} statt ${ZEITPUNKTE.length} Zeilen`);
  const quelle = /Target body name:.*\{source: (.+?)\}/.exec(text)?.[1];
  return { quelle, zeilen: zeilen.map((z) => (name) => {
    const i = spalten.findIndex((s) => s.startsWith(name));
    if (i < 0) throw new Error(`Spalte ${name} fehlt: ${spalten.join(' | ')}`);
    return z[i];
  }) };
}

const roh = {};
for (const [name, nummer] of Object.entries(KOERPER)) roh[name] = await abfragen(nummer);

const entfernungen = roh.jupiter.zeilen.map((w) => zahl(w('delta')));
const vektor = {};
for (const [name, nummer] of Object.entries({ sonne: '10', io: '501', europa: '502', ganymed: '503', kallisto: '504' })) vektor[name] = await vektoren(nummer, entfernungen);

const zeitpunkte = ZEITPUNKTE.map((z, i) => {
  const j = roh.jupiter.zeilen[i];
  const jAz = zahl(j('Azimuth')), jHoehe = zahl(j('Elevation'));
  const koerper = {};
  for (const name of Object.keys(KOERPER)) {
    const w = roh[name].zeilen[i];
    const az = zahl(w('Azimuth')), hoehe = zahl(w('Elevation'));
    const k = {
      raAstrometrisch: zahl(w('R.A.(ICRF')), dekAstrometrisch: zahl(w('DEC(ICRF')),
      raScheinbar: zahl(w('R.A.(a-app')), dekScheinbar: zahl(w('DEC(a-app')),
      azimut: az, hoehe, helligkeit: zahl(w('APmag')), durchmesser: zahl(w('Ang-diam')), entfernungAE: zahl(w('delta')),
    };
    if (name === 'jupiter') {
      k.polPositionswinkel = zahl(w('NP.ang'));
      k.zentralmeridian = { systemIII: zahl(w('ObsSub-LON')), breite: zahl(w('ObsSub-LAT')) };
    }
    else {
      k.ost = zahl(w('X(sat-prim)')); k.nord = zahl(w('Y(sat-prim)')); k.sichtbarkeit = w('vis.');
      k.abstand = zahl(w('ang-sep'));
      const { rechts, hoch } = lage(az, hoehe, jAz, jHoehe);
      k.blossesAuge = { rechts: runden(rechts, 1), hoch: runden(hoch, 1) };
      k.gespiegelt = { rechts: runden(-rechts, 1), hoch: runden(hoch, 1) };
    }
    koerper[name] = k;
  }

  // ICRF-Vektor → Bogensekunden rechts/hoch. Die Drehung von Himmelsnorden zum Zenit kommt aus Kallistos Lage in beiden Systemen.
  const g = Math.PI / 180, ra = koerper.jupiter.raAstrometrisch, dek = koerper.jupiter.dekAstrometrisch;
  const blick = richtung(ra, dek), osten = [-Math.sin(ra * g), Math.cos(ra * g), 0], norden = richtung(ra, dek + 90), km = entfernungen[i] * 149597870.7;
  const eben = (v) => { const tiefe = km + skalar(v, blick); return [skalar(v, osten) / tiefe, skalar(v, norden) / tiefe].map((q) => q / g * 3600); };
  const k = koerper.kallisto, [kOst, kNord] = eben(vektor.kallisto[i]);
  const genau = lage(k.azimut, k.hoehe, jAz, jHoehe), dreh = Math.atan2(genau.rechts, genau.hoch) - Math.atan2(-kOst, kNord);
  const auge = (v) => { const [o, n] = eben(v), w = Math.atan2(-o, n) + dreh, r = Math.hypot(o, n); return { rechts: runden(r * Math.sin(w), 2), hoch: runden(r * Math.cos(w), 2) }; };
  for (const name of Object.keys(KOERPER)) if (name !== 'jupiter') {
    const l = auge(vektor[name][i]), a = koerper[name].blossesAuge;
    if (Math.hypot(l.rechts - a.rechts, l.hoch - a.hoch) > 0.15) throw new Error(`${z.id} ${name}: Vektoren und Beobachtertabelle passen nicht zusammen`);
    const punkt = schattenpunkt(vektor[name][i], vektor.sonne[i], blick.map((v) => -v));
    koerper[name].schattenAufJupiter = punkt && auge(punkt);
  }
  const s = vektor.sonne[i], sl = Math.hypot(...s), sw = Math.atan2(-skalar(s, osten), skalar(s, norden)) + dreh, quer = Math.hypot(skalar(s, osten), skalar(s, norden)) / sl;
  koerper.jupiter.sonnenrichtung = { rechts: runden(quer * Math.sin(sw), 5), hoch: runden(quer * Math.cos(sw), 5), zumBeobachter: runden(-skalar(s, blick) / sl, 5) };
  return { ...z, koerper };
});

const ausgabe = {
  beschreibung: 'Unabhängige Sollwerte für Test A (konzept/spezifikation.md, Abschnitt Testplan). Erzeugt mit tests/reference/horizons-abruf.mjs, nicht von Hand ändern.',
  quelle: { dienst: API, ephemeriden: Object.fromEntries(Object.entries(roh).map(([n, r]) => [n, r.quelle])), abgerufen: new Date().toISOString().slice(0, 10) },
  ort: ORT,
  einheiten: {
    winkel: 'Grad, dezimal (RA ebenfalls in Grad, nicht in Stunden)',
    scheinbar: 'Äquator und Frühlingspunkt des Datums; Azimut ab Nord über Ost; Höhe ohne Lichtbrechung der Atmosphäre',
    'ost, nord': 'Abstand des Mondes von der Jupitermitte in Bogensekunden, positiv nach Osten und Norden, bezogen auf den Äquator des Datums (nicht J2000)',
    abstand: 'Winkelabstand des Mondes von der Jupitermitte in Bogensekunden, direkt von Horizons',
    blossesAuge: 'Lage in Bogensekunden, auf die Tangentialebene um Jupiter projiziert, wie man ihn freihändig sieht: rechts (wachsender Azimut) und hoch (zum Zenit)',
    gespiegelt: 'links und rechts vertauscht, wie im Teleskop mit Zenitspiegel',
    schattenAufJupiter: 'Mitte des Mondschattens auf Jupiters Wolkenoberfläche, Bogensekunden wie blossesAuge; null, wenn kein Schatten zu sehen ist. Aus Horizons-Vektoren gerechnet',
    zentralmeridian: 'Jupiter-Länge (System III, westlich gezählt) und planetografische Breite in der Scheibenmitte, Grad; Lichtlaufzeit berücksichtigt',
    sonnenrichtung: 'Einheitsvektor von Jupiter zur Sonne: rechts, hoch und zum Beobachter, wie blossesAuge',
    durchmesser: 'Bogensekunden (Jupiter: Äquatordurchmesser)',
    sichtbarkeit: 'Kennung von Horizons: * frei sichtbar, t vor der Jupiterscheibe, O hinter Jupiter, p/u teilweise/ganz im Jupiterschatten, P/U dasselbe und zugleich hinter Jupiter',
  },
  zeitpunkte,
};
fs.writeFileSync(ZIEL, JSON.stringify(ausgabe, null, 2) + '\n');
console.log(`${ZIEL}: ${zeitpunkte.length} Zeitpunkte, je ${Object.keys(KOERPER).length} Himmelskörper`);
