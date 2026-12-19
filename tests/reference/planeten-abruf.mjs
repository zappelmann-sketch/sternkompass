// Sollwerte für Sonne, Mond und helle Planeten am Testort, unabhängig von der App: JPL Horizons, scheinbarer Azimut und Höhe ohne Lichtbrechung.
// Aufruf: node tests/reference/planeten-abruf.mjs   (fragt nacheinander, JPL möchte nur eine Anfrage gleichzeitig)
import fs from 'node:fs';
const hier = (datei) => new URL(datei, import.meta.url);
const { ort } = JSON.parse(fs.readFileSync(hier('jupiter-bochum.json'), 'utf8'));
const ZEITEN = { A: '2027-01-10T01:00:00Z', B1: '2027-01-10T23:30:00Z', B2: '2027-01-11T01:15:00Z', B3: '2027-01-11T04:30:00Z', Winterabend: '2026-12-20T21:00:00Z', Sommernacht: '2027-07-15T22:00:00Z' };
const KOERPER = { sonne: '10', mond: '301', merkur: '199', venus: '299', mars: '499', jupiter: '599', saturn: '699' };
const DIENST = 'https://ssd.jpl.nasa.gov/api/horizons.api';

const koerper = {};
for (const [name, id] of Object.entries(KOERPER)) {
  const frage = new URLSearchParams({
    format: 'json', COMMAND: `'${id}'`, OBJ_DATA: 'NO', MAKE_EPHEM: 'YES', EPHEM_TYPE: 'OBSERVER', CENTER: "'coord@399'", COORD_TYPE: 'GEODETIC',
    SITE_COORD: `'${ort.laenge},${ort.breite},${ort.hoehe / 1000}'`, TLIST: Object.values(ZEITEN).map((z) => `'${z.slice(0, 19).replace('T', ' ')}'`).join(' '),
    TLIST_TYPE: 'CAL', TIME_TYPE: 'UT', QUANTITIES: "'4,9'", APPARENT: 'AIRLESS', ANG_FORMAT: 'DEG', EXTRA_PREC: 'YES', CSV_FORMAT: 'YES',
  });
  const { result, error } = await (await fetch(DIENST + '?' + frage)).json();
  const block = result?.match(/\$\$SOE\n([\s\S]*?)\$\$EOE/)?.[1];
  if (!block) throw new Error(`${name}: ${error ?? result}`);
  const zeilen = block.trim().split('\n').map((zeile) => zeile.split(',').map((feld) => feld.trim()));
  // Horizons sortiert nach Zeit, deshalb über die Uhrzeit zuordnen
  const nachZeit = Object.entries(ZEITEN).sort((a, b) => a[1].localeCompare(b[1]));
  if (zeilen.length !== nachZeit.length) throw new Error(`${name}: ${zeilen.length} Zeilen`);
  const lage = {};
  nachZeit.forEach(([zeit, utc], i) => {
    const [tag, uhr] = zeilen[i][0].split(' ');
    const monat = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(tag.slice(5, 8)) + 1;
    if (`${tag.slice(0, 5)}${String(monat).padStart(2, '0')}${tag.slice(8)}T${uhr.slice(0, 5)}` !== utc.slice(0, 16)) throw new Error(`${name}: ${zeilen[i][0]} passt nicht zu ${utc}`);
    const [azimut, hoehe, helligkeit] = zeilen[i].slice(3).map(Number);
    lage[zeit] = { azimut, hoehe, helligkeit: Number.isFinite(helligkeit) ? helligkeit : null };
  });
  koerper[name] = { horizons: id, lage: Object.fromEntries(Object.keys(ZEITEN).map((z) => [z, lage[z]])) };
}
fs.writeFileSync(hier('planeten-bochum.json'), JSON.stringify({
  beschreibung: 'Unabhängige Sollwerte für Sonne, Mond und helle Planeten (Stufe 2). Erzeugt mit tests/reference/planeten-abruf.mjs, nicht von Hand ändern.',
  quelle: { dienst: DIENST, abgerufen: new Date().toISOString().slice(0, 10) },
  ort: { name: ort.name, breite: ort.breite, laenge: ort.laenge, hoehe: ort.hoehe },
  einheiten: 'Grad, vom Testort aus gesehen (Mondparallaxe enthalten). Azimut ab Nord über Ost, Höhe ohne Lichtbrechung; helligkeit in Größenklassen',
  zeiten: ZEITEN, koerper,
}, null, 2) + '\n');
for (const [n, k] of Object.entries(koerper)) console.log(n.padEnd(8), Object.entries(k.lage).map(([z, l]) => `${z} ${l.azimut.toFixed(1)}/${l.hoehe.toFixed(1)} (${l.helligkeit})`).join('  '));
