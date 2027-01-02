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
    ', absolut ' + value(shot.absolute, ' s'),
    ...(shot.frames ? ['Nachtfoto: ' + shot.frames + ' Kamerabilder'] : [])].join(' · ');
}

// Only copy public camera properties. Browser-specific IDs are used solely
// to associate the active track with one of the enumerated inputs.
export function cameraLines(inputs, limits, settings) {
  function show(value) {
    if (Array.isArray(value)) return value.map(show).join(', ') || '–';
    if (typeof value === 'number') return String(Math.round(value * 100) / 100).replace('.', ',');
    return value == null || value === '' ? '–' : String(value);
  }
  const lines = ['Videoeingänge: ' + (inputs?.length ?? '–')];
  for (const [index, input] of (inputs ?? []).entries()) {
    const active = input.deviceId && input.deviceId === settings.deviceId;
    let facing;
    try { facing = input.getCapabilities?.().facingMode; } catch {}
    if (!facing?.length && active) facing = settings.facingMode ?? limits.facingMode;
    const label = (input.label || '').replace(/[\r\n]/g, ' ');
    const privateLabel = /[\\/]|(?:device|group)id[:=]/i.test(label) ||
      [input.deviceId, input.groupId].some(id => id && label.includes(id));
    lines.push((index + 1) + '. ' + (privateLabel ? '–' : show(label)) + ' · facingMode ' + show(facing));
  }
  const zoom = limits.zoom ? show(limits.zoom.min) + '–' + show(limits.zoom.max) : '–';
  lines.push('Aktive Spur: maximal ' + show(limits.width?.max) + ' × ' + show(limits.height?.max) +
    ' px · zoom ' + zoom + ' · focusMode ' + show(limits.focusMode));
  const fields = ['width', 'height', 'aspectRatio', 'frameRate', 'facingMode', 'resizeMode', 'zoom',
    'focusMode', 'focusDistance', 'exposureMode', 'exposureTime', 'exposureCompensation',
    'whiteBalanceMode', 'colorTemperature', 'iso', 'brightness', 'contrast', 'saturation',
    'sharpness', 'pan', 'tilt', 'torch', 'backgroundBlur'];
  const values = fields.filter(key => settings[key] != null).map(key => key + '=' + show(settings[key]));
  lines.push('Einstellungen: ' + (values.join(' · ') || '–'));
  return lines;
}

function rateComparison(pairs) {
  const ratios = pairs.map(pair => pair.ratio).sort((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const median = ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
  let largest;
  for (const { axisAngle } of pairs) {
    if (Number.isFinite(axisAngle)) largest = Math.max(largest ?? 0, axisAngle);
  }
  return 'Drehrate/Lage: ' + pairs.length + (pairs.length === 1 ? ' Paar' : ' Paare') +
    ' · Verhältnis (Median) ' + value(median, '') +
    ' · größter Achsenwinkel ' + (largest == null ? '–' : number(largest, 1) + '°');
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
  let cameras = read('cameras', []);
  const events = read('events', []).slice(-500);
  const ratePairs = read('ratePairs', []);
  // Part 2 downloaded files directly. Keep their original report lines separately.
  const legacy = read('photos', []);
  const photos = read('photoLines', []);
  const sessions = read('alignments', []);
  return {
    sessions, photos, events,
    ratePair(pair) {
      ratePairs.push(pair);
      save('ratePairs', ratePairs);
    },
    setCameras(lines) {
      cameras = lines;
      save('cameras', cameras);
    },
    saveSessions() { save('alignments', sessions); },
    event(message, date = new Date()) {
      if (events.length >= 500) events.shift();
      events.push(date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + time(date) + ' · ' + message);
      save('events', events);
    },
    // IndexedDB holds the authoritative lines. Mirror them for local report access.
    setPhotos(lines) {
      photos.length = 0;
      for (const line of lines) photos.push(line);
      save('photoLines', photos);
    },
    append(report) {
      if (ratePairs.length || events.length) report += '\n\n' + rateComparison(ratePairs);
      if (legacy.length) report += '\n\nFrühere Einzeldownloads\n' + legacy.join('\n');
      if (photos.length) report += '\n\nFotos\n' + photos.join('\n');
      if (cameras.length) report += '\n\nKameraliste\n' + cameras.join('\n');
      if (events.length) report += '\n\nEreignisprotokoll\n' + events.join('\n');
      return report;
    },
    clear() {
      for (const [key, entries] of Object.entries({ cameras, events, ratePairs, photos: legacy, photoLines: photos, alignments: sessions })) {
        entries.length = 0;
        save(key, entries);
      }
    },
  };
}
