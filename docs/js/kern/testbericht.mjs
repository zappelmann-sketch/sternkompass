const number = (v, places = 2) => v.toFixed(places).replace('.', ',');
const pad = n => String(n).padStart(2, '0');
const time = date => date.toTimeString().slice(0, 8);
const value = (v, unit) => Number.isFinite(v) ? number(v) + unit : '–';

export function fileNames(date) {
  const stamp = date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) +
    '-' + time(date).replaceAll(':', '');
  const prefix = 'sternkompass-' + stamp;
  return { image: prefix + '-foto.jpg', report: prefix + '-bericht.txt', archive: prefix + '-testdaten.zip' };
}

export function viewLabel({ azimuth, altitude, roll }) {
  return 'Azimut ' + value(azimuth, '°') + ', Höhe ' + value(altitude, '°') + ', Rolle ' + value(roll, '°');
}

export function photoLine(index, date, shot) {
  return ['Foto ' + index, fileNames(date).image, time(date), viewLabel(shot),
    'Bildfeld ' + value(shot.field, '°'), 'Zoom ' + number(shot.zoom) + '×',
    'Durchsicht ' + shot.mix + ' %', 'Bildschirm ' + shot.screen + '°', 'Quelle ' + shot.source,
    'Abstand zur Marke ' + value(shot.distance, '°'), 'Alter relativ ' + value(shot.relative, ' s') +
    ', absolut ' + value(shot.absolute, ' s')].join(' · ');
}

// Keep the report independent from live calibration and from the observing site.
export function createJournal(store = () => localStorage) {
  function read(key, fallback) {
    try {
      const data = JSON.parse(store().getItem('sternkompass.' + key));
      if (Array.isArray(data)) return data;
    } catch {}
    return fallback;
  }
  function save(key, data) {
    try { store().setItem('sternkompass.' + key, JSON.stringify(data)); } catch {}
  }
  const events = read('events', []).slice(-500);
  // Part 2 downloaded files directly. Keep their original report lines separately.
  const legacy = read('photos', []);
  const photos = read('photoLines', []);
  const sessions = read('alignments', []);
  return {
    sessions, photos, events,
    saveSessions() { save('alignments', sessions); },
    event(message, date = new Date()) {
      if (events.length >= 500) events.shift();
      events.push(date.toLocaleDateString('de-DE') + ' ' + time(date) + ' · ' + message);
      save('events', events);
    },
    // IndexedDB holds the authoritative lines. Mirror them for local report access.
    setPhotos(lines) {
      photos.length = 0;
      for (const line of lines) photos.push(line);
      save('photoLines', photos);
    },
    append(report) {
      if (legacy.length) report += '\n\nFrühere Einzeldownloads\n' + legacy.join('\n');
      if (photos.length) report += '\n\nFotos\n' + photos.join('\n');
      if (events.length) report += '\n\nEreignisprotokoll\n' + events.join('\n');
      return report;
    },
    clear() {
      for (const [key, entries] of Object.entries({ events, photos: legacy, photoLines: photos, alignments: sessions })) {
        entries.length = 0;
        save(key, entries);
      }
    },
  };
}
