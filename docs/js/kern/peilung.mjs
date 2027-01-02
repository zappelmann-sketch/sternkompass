import { alignCamera, alignmentObjects, angleBetween, applyAlignment, classifyMeasurement, secondStars, suggestFirstStar } from '../himmel/ausrichten.mjs';
import { FRESH_MS } from '../himmel/aufnahme.mjs';
import { anglesFromVector, meanCamera } from '../himmel/lage.mjs';
import { directionName, wrapAzimuth } from '../himmel/skalen.mjs';

const WINDOW_MS = 400;
const TIMER_WINDOW_MS = 1000;
const HISTORY_MS = 2000;
const TIMER_MS = 5000;
const CHOICE_INTERVAL = 500;
const NO_SECOND = 'Kein geeigneter Stern. Der Test bleibt offen.';
const NOT_COUNTED = 'über 10° daneben, nicht gewertet';
const degrees = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
const degree = (number) => degrees.format(Math.abs(number) < .05 ? 0 : number).replace('-', '−') + '°';
const sourceName = (source) => source === 'absolute' ? 'absolut' : 'relativ';
const cameraLabel = (used) => 'Gezielt: ' + (used ? 'mit Kamera' : 'ohne Kamera');

const HISTORY_KEY = 'sternkompass.recognitionHistory';
const MAX_ATTEMPTS = 30;

function decimal(number) {
  return number.toFixed(2).replace('-0.00', '0.00').replace('-', '−').replace('.', ',');
}

function turnLabel(turn) {
  if (!turn) return '–';
  const axis = turn.axis;
  if (!axis) return degree(turn.angle) + ' (–)';
  return degree(turn.angle) + ' (' + [axis.x, axis.y, axis.z].map(decimal).join('; ') + ')';
}

function rotationLine({ stars, gyro, axisAngle, ratio, centerError }) {
  const angleLabel = value => Number.isFinite(value) ? degree(value) : '–';
  return '  Drehung (rechts, oben, zum Betrachter): Sterne ' + turnLabel(stars) +
    ' · Kreisel ' + turnLabel(gyro) + ' · Achsenwinkel ' + angleLabel(axisAngle) +
    ' · Kreisel/Sterne ' + (Number.isFinite(ratio) ? decimal(ratio) : '–') +
    ' · Fehler Bildmitte ' + angleLabel(centerError);
}

function captureLine({ relative, absolute, video, tail, wait, rates, beforeWait, motionCount }) {
  const seconds = value => Number.isFinite(value) ? decimal(value) + ' s' : '–';
  const angle = value => Number.isFinite(value) ? degree(value) : '–';
  const source = values => 'Alter ' + seconds(values.age) + ', ' + values.count + ' neu, max. ' + angle(values.max);
  const after = tail ? seconds(tail.delay) + ', Drehung ' + angle(tail.angle) +
    ', Bildmitte ' + angle(tail.center) : '–';
  const events = n => n + (n === 1 ? ' Ereignis' : ' Ereignisse');
  const rotation = data => events(data.count) + ', Drehweg ' + decimal(data.angle) +
    '°, Integral ' + decimal(data.integral ?? data.filtered) + '°';
  const details = [
    wait != null && 'Wartezeit auf frischen Kreiselwert ' + seconds(wait),
    beforeWait && 'devicemotion vor dem Warten: ' + rotation(beforeWait),
    rates && 'devicemotion seit letztem Kreiselwert: ' + rotation(rates),
    motionCount != null && 'devicemotion in der Belichtung: ' + events(motionCount),
  ].filter(Boolean);
  return '  Aufnahme: Relativ ' + source(relative) + ' · Absolut ' + source(absolute) +
    ' · Video ' + video.count + ' Bilder, erstes ' + seconds(video.first) + ', letztes ' + seconds(video.last) +
    ', verschieden ' + (video.distinct ?? '–') + ' · Nachlauf ' + after + (details.length ? '\n  ' + details.join(' · ') : '');
}

export function recognitionLine(date, { count, rms, motion, drift, gyroscope, azimuth, altitude, rotation, capture }) {
  const time = date.toTimeString().slice(0, 8);
  const outcome = count ? count + ' Sterne, Rest ' + degree(rms)
    : motion ? 'zu viel Bewegung' : 'keine sicher erkannt';
  const heading = Number.isFinite(azimuth)
    ? Math.round(wrapAzimuth(azimuth)) % 360 + '° ' + directionName(azimuth)
    : 'Richtung unbekannt';
  const offset = drift ? 'Drift ' + degree(drift.angle) + ' in ' + drift.seconds + ' s' : '–';
  const line = [time, outcome, heading + ', ' + Math.round(altitude) + '°', offset,
    gyroscope ? 'Kreisel' : 'Kompass'].join(' · ');
  const diagnostic = capture ? '\n' + captureLine(capture) : '';
  return line + diagnostic + (rotation ? '\n' + rotationLine(rotation) : '');
}

export function gyroLine(date, { seconds, gyro, compass, screenAngle, rawUncertain }) {
  const { angle, axis } = gyro.residual;
  const components = axis ? [axis.x, axis.y, axis.z].map(decimal).join('; ') : '–';
  const comparison = compass
    ? degree(compass.turn) + ', ' + degree(compass.residual.angle) + ' daneben' : '–';
  return [date.toTimeString().slice(0, 8), seconds + ' s',
    rawUncertain ? 'roh unsicher (Handy aufrecht)' : 'roh ' + degree(gyro.raw),
    'App-Lage ' + degree(gyro.turn) + ', Endlage ' + degree(angle) + ' neben Start (Achse ' + components + ')',
    'Kompass ' + comparison, 'Bildschirm ' + screenAngle + '°'].join(' · ');
}

// Use the original reference of each correction. A mark can temporarily
// switch the live sensor to the gyroscope over a compass calibration.
export function referencesLostOnPause(mark, recognition, starSource) {
  return {
    mark: !!mark,
    recognition: !!recognition?.gyroscope,
    star: starSource === 'relative',
  };
}

export function createRecognitionHistory(getStore = () => localStorage) {
  return sessionLines(HISTORY_KEY, recognitionLine, MAX_ATTEMPTS, getStore);
}

function sessionLines(key, format, limit, getStore = () => localStorage) {
  // Persist only the displayed lines, never the observing site or raw sensor samples.
  let lines = [];
  let attempt = 0;
  try {
    const saved = JSON.parse(getStore().getItem(key) ?? globalThis.sessionStorage?.getItem(key) ?? null);
    if (Array.isArray(saved)) lines = saved.filter(line => typeof line === 'string').slice(-limit);
  } catch {
    // The in-memory report is still available when storage is disabled.
  }
  function persist() {
    try { getStore().setItem(key, JSON.stringify(lines)); } catch {}
  }
  return {
    lines,
    clear() { attempt++; lines.length = 0; persist(); },
    add(entry, date = new Date()) {
      lines.push(format(date, entry));
      if (lines.length > limit) lines.shift();
      persist();
      // A late sample belongs only to the last attempt, never to the next one.
      const generation = ++attempt;
      return () => {
        if (attempt !== generation) return;
        lines[lines.length - 1] = format(date, entry);
        persist();
      };
    },
  };
}

export function formatPointingReport(version, utc, sessions, history = [], gyroTests = []) {
  const lines = ['Sternkompass · Testbericht', 'App-Version: ' + version, 'Datum/Uhrzeit (UTC): ' + utc];
  for (const session of sessions) {
    if (session.recognition) {
      const { count, rms, gyroscope, drift } = session.recognition;
      lines.push('', 'Ausgerichtet: Sternerkennung, ' + count + ' Sterne, Rest ' + degree(rms),
        'Lage danach: ' + (gyroscope ? 'Kreisel' : 'Kompass'));
      if (drift) lines.push('Seit der letzten Erkennung: ' + drift.seconds + ' s, Karte lag ' + degree(drift.angle) + ' daneben');
      continue;
    }
    lines.push('', 'Quelle: ' + sourceName(session.source), 'Erstes Objekt: ' + session.name,
      cameraLabel(session.withCamera),
      'Kompasskorrektur: ' + degree(session.correction.yaw) + ' · Höhenkorrektur: ' + degree(session.correction.pitch),
      'Alter der Ausrichtung: ' + Math.max(0, Math.round((Date.parse(utc) - Date.parse(session.utc)) / 1000)) + ' s',
      'Bildschirmwinkel bei Ausrichtung: ' + degree(session.screenAngle),
      'Acht-Hinweis: ' + (session.hint ? 'ja' : 'nein'));
    if (!session.measurements.length) lines.push('Zweitstern-Test offen.');
    for (const [index, result] of session.measurements.entries()) {
      const measurement = 'Messung ' + (index + 1) + ': ' + result.name;
      if (result.counted === false) {
        lines.push(measurement + ' · ' + NOT_COUNTED, cameraLabel(result.withCamera));
        continue;
      }
      lines.push(measurement + ' · Abstand: ' + degree(result.separation),
        cameraLabel(result.withCamera),
        'Rest gesamt: ' + degree(result.total) + ' · waagerecht: ' + degree(result.horizontal) +
        ' · in der Höhe: ' + degree(result.vertical),
        'Bildschirmwinkel: ' + degree(result.screenAngle) + ' · Acht-Hinweis: ' + (result.hint ? 'ja' : 'nein'));
    }
  }
  if (history.length) lines.push('', 'Erkennungen dieser Sitzung', ...history.slice(-MAX_ATTEMPTS));
  if (gyroTests.length) lines.push('', 'Kreiseltests dieser Sitzung', ...gyroTests);
  return lines.join('\n');
}

function keyOf(object) {
  return object.id ?? 'hip-' + object.hip;
}

export function createPointing({ element, referenceGate, version, journal, onChange, onCalibration, isSky, cameraActive }) {
  const map = element('map');
  const alignButton = element('align');
  const panel = element('align-panel');
  const alignControls = element('align-actions');
  const options = element('align-options');
  const error = element('pointing-status');
  const measureControls = element('second-actions');
  const secondButton = element('second-star');
  const measurementsBlock = element('second-test-controls');
  const measureButton = element('second-measure');
  const alignTimer = element('align-timer');
  const secondTimer = element('second-timer');
  const countdownLabel = element('pointing-countdown');
  const copy = element('copy-report');
  const fallback = element('report-text');
  const samples = [];
  const sessions = journal.sessions;
  const history = createRecognitionHistory();
  const gyroTests = sessionLines('sternkompass.gyroTests', gyroLine, Infinity);
  const hasReport = () => journal.events.length || journal.photos.length || sessions.length ||
    history.lines.length || gyroTests.lines.length;
  let skyFrame;
  let source;
  let alignment;
  let open = false;
  let activeTest = false;
  let hint = false;

  let selectedKey;
  let choiceKeys = [];
  let choiceTimer = 0;
  let lastChoiceUpdate = -Infinity;
  let protectChoiceUntil = 0;
  const choicePointers = new Set();
  const choiceTouches = new Set();
  let secondKey;
  let candidates = [];
  let firstSuggestion;
  let resultText = '';
  let lastShownSecond;
  let countdown;
  let cancelReference;
  let readingGeneration = 0;
  let revealSecond = false;

  function message(value) {
    error.hidden = !value;
    error.textContent = value;
    error.toggleAttribute('data-pointing-instruction', value.startsWith('Peile ') || value.startsWith('Wähle '));
  }

  function record(camera, screenAngle) {
    const time = performance.now();
    if (samples.length && samples.at(-1).screenAngle !== screenAngle) samples.length = 0;
    while (samples.length > 1 && samples[1].time < time - HISTORY_MS) samples.shift();
    samples.push({ camera, screenAngle, time });
    scheduleChoices();
  }

  function capture(stamp, windowMs = WINDOW_MS) {
    const now = performance.now();
    const time = Number.isFinite(stamp) && stamp >= now - HISTORY_MS && stamp <= now ? stamp : now;
    const last = samples.findLast((sample) => sample.time <= time);
    if (!last) return null;
    const start = time - windowMs;
    const weighted = [];
    for (let i = 0; i < samples.length; i++) {
      const current = samples[i];
      if (open && source === 'relative' && time - current.time > FRESH_MS) continue;
      const duration = Math.min(time, samples[i+1]?.time ?? time) - Math.max(start, current.time);
      if (duration > 0) weighted.push({ camera: current.camera, weight: duration });
    }
    const camera = weighted.length ? meanCamera(weighted) : last.camera;
    return { camera, screenAngle: last.screenAngle, frame: skyFrame, source, sampledAt: last.time,
      generation: readingGeneration, withCamera: cameraActive(),
      utc: new Date(Date.now() - (now - time)).toISOString() };
  }

  function withCapture(button, action) {
    let press;
    let pointer = false;
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      pointer = true;
      press = capture(event.timeStamp);
    });
    button.addEventListener('pointercancel', () => { pointer = false; press = undefined; });
    button.addEventListener('click', (event) => {
      const reading = event.detail > 0 && pointer ? press : capture();
      pointer = false;
      press = undefined;
      cancelCountdown();
      if (!reading || reading.generation !== readingGeneration || !isSky()) return;
      if (reading.source !== source) {
        message('Kompassquelle geändert. Bitte erneut peilen.');
        onChange();
        return;
      }
      action(reading);
    });
  }
  function cancelCountdown() {
    if (cancelReference) {
      cancelReference();
      cancelReference = undefined;
      message('');
    }
    if (!countdown) return;
    window.clearTimeout(countdown.timeout);
    countdown = undefined;
    countdownLabel.hidden = true;
  }

  function startCountdown(kind, action) {
    if (!samples.length) return;
    cancelCountdown();
    revealSecond = false;
    const timer = { kind, due: performance.now() + TIMER_MS, timeout: 0 };
    countdown = timer;
    function tick() {
      if (countdown !== timer) return;
      if (document.hidden || !isSky()) return cancelCountdown();
      const remaining = timer.due - performance.now();
      if (remaining > 0) {
        const seconds = Math.ceil(remaining / 1000);
        countdownLabel.textContent = String(seconds);
        countdownLabel.hidden = false;
        timer.timeout = window.setTimeout(tick, Math.ceil(remaining - (seconds - 1) * 1000));
      } else {
        const reading = capture(undefined, TIMER_WINDOW_MS);
        cancelCountdown();
        if (!reading) return;
        try {
          navigator.vibrate?.(70);
        } catch {
          // A vibration is optional; the visible result is the feedback.
        }
        action(reading);
      }
    }
    tick();
    onChange();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelCountdown();
  });

  function lookup(frame, key) {
    return frame?.planets.find((object) => keyOf(object) === key) ??
      frame?.stars.find((object) => keyOf(object) === key);
  }

  function missingSecondText() {
    return NO_SECOND + (firstSuggestion
      ? ' Richte an ' + firstSuggestion.first.name + ' aus, dann geht ' + firstSuggestion.second.name + '.'
      : '');
  }

  function showSecond() {
    const current = candidates.find((candidate) => keyOf(candidate) === secondKey);
    const status = current?.name ?? missingSecondText();
    const targetLabel = element('second-target');
    const label = current ? 'Ziel: ' + current.name : '';
    if (targetLabel.textContent !== label) targetLabel.textContent = label;
    if (lastShownSecond !== status) {
      element('second-star-name').textContent = status;
      lastShownSecond = status;
    }
    element('second-other').hidden = !activeTest || candidates.length < 2;
    measureButton.hidden = !activeTest || !current;
    secondTimer.hidden = measureButton.hidden;
    return current;
  }

  function updateSky(frame) {
    skyFrame = frame;
    scheduleChoices();
    if (!alignment) return;
    const first = lookup(frame, alignment.key);
    candidates = first ? secondStars(frame.stars, first.vector).filter(({ name }) => name) : [];
    firstSuggestion = candidates.length ? null : suggestFirstStar(frame.stars, frame.planets);
    const previous = secondKey;
    if (!candidates.some((candidate) => keyOf(candidate) === secondKey)) secondKey = candidates[0] && keyOf(candidates[0]);
    const current = showSecond();
    if (activeTest && previous !== secondKey) {
      revealSecond = false;
      if (countdown?.kind === 'second') cancelCountdown();
      message(current ? 'Peile ' + current.name + ' an und tippe auf Messen.' : missingSecondText());
    }
  }

  function render(sky, frozen = false) {
    const canAim = samples.length > 0 && !frozen;
    alignButton.toggleAttribute('data-inactive', !source || !sky);
    alignButton.disabled = !source || !sky || open || !canAim;
    element('align-set').disabled = alignTimer.disabled = !selectedKey || !canAim;
    measureButton.disabled = secondTimer.disabled = !canAim;
    element('align-reset').hidden = !alignment || !sky;
    panel.hidden = !open || !sky;
    alignControls.hidden = panel.hidden;
    element('status').hidden = sky && (open || activeTest);
    element('crosshair').hidden = !sky || (!open && !(activeTest && secondKey));
    map.toggleAttribute('data-pointing', open && sky);
    measurementsBlock.hidden = !alignment || !sky;
    measureControls.hidden = !activeTest || !secondKey || open || !sky;
    secondButton.disabled = open;
    const pressed = String(activeTest);
    if (secondButton.getAttribute('aria-pressed') !== pressed) secondButton.setAttribute('aria-pressed', pressed);
    const action = activeTest ? 'Zweitstern-Test beenden' : 'Zweiten Stern prüfen';
    if (secondButton.textContent !== action) secondButton.textContent = action;
    copy.hidden = !hasReport() || !sky;
    element('second-result').hidden = !resultText || !sky;
    if (!sky) {
      cancelCountdown();
      message('');
      fallback.hidden = true;
    }
  }

  function reset() {
    alignment = undefined;
    activeTest = false;
    revealSecond = false;
    secondKey = undefined;
    candidates = [];
    firstSuggestion = undefined;
    resultText = '';
    lastShownSecond = undefined;
    closePanel();
    message('');
    fallback.hidden = true;
    onCalibration();
  }

  function setSource(next) {
    if (source === next) return;
    cancelCountdown();
    source = next;
    samples.length = 0;
    hint = false;
    if (!source) reset();
  }

  function corrected(camera) {
    return alignment ? applyAlignment(camera, alignment.correction) : camera;
  }

  function closePanel() {
    cancelCountdown();
    open = false;
    choicePointers.clear();
    choiceTouches.clear();
    window.clearTimeout(choiceTimer);
    choiceTimer = 0;
  }

  function scheduleChoices() {
    if (!open || selectedKey || choiceTimer || choicePointers.size || choiceTouches.size || !isSky()) return;
    const time = performance.now();
    const wait = Math.max(0, lastChoiceUpdate + CHOICE_INTERVAL - time, protectChoiceUntil - time);
    if (wait > 0) choiceTimer = window.setTimeout(scheduleChoiceUpdate, Math.ceil(wait));
    else updateChoices();
  }

  function scheduleChoiceUpdate() {
    choiceTimer = 0;
    scheduleChoices();
  }

  function updateChoices() {
    const current = samples.at(-1);
    if (!current || !skyFrame) return;
    lastChoiceUpdate = performance.now();
    const available = alignmentObjects(skyFrame.stars, skyFrame.planets);
    const view = corrected(current.camera).forward;
    const height = anglesFromVector(view).altitude;
    const distance = (object) => source === 'absolute' || alignment
      ? angleBetween(view, object.vector) : Math.abs(height - object.altitude);
    const choices = available.map((object) => ({ object, distance: distance(object) }))
      .sort((a, b) => a.distance - b.distance).slice(0, 5).map(({ object }) => object);
    const keys = choices.map(keyOf);
    if (keys.length !== choiceKeys.length || keys.some((key, index) => key !== choiceKeys[index])) {
      const focused = document.activeElement?.dataset.key;
      choiceKeys = keys;
      options.replaceChildren(...choices.map((choice, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'align-option-' + (index + 1);
        button.textContent = choice.name;
        button.dataset.key = keyOf(choice);
        button.setAttribute('aria-pressed', 'false');
        return button;
      }));
      options.inert = false;
      [...options.children].find((button) => button.dataset.key === focused)?.focus({ preventScroll: true });
    }
    options.inert = false;
    if (!choices.length) message('Kein helles Objekt über 15° zur Auswahl.');
    else if (error.textContent === 'Kein helles Objekt über 15° zur Auswahl.') message('');
  }

  function openPanel() {
    if (!samples.length || !skyFrame) return;
    cancelCountdown();
    selectedKey = undefined;
    protectChoiceUntil = 0;
    options.inert = true;
    for (const option of options.querySelectorAll('button')) option.setAttribute('aria-pressed', 'false');
    element('align-set').disabled = true;
    alignTimer.disabled = true;
    message('');
    open = true;
    scheduleChoices();
    onChange();
    map.scrollIntoView({ block: 'nearest' });
  }

  function releaseChoiceProtection() {
    // Let the click select the pressed row before a delayed reorder can replace it.
    protectChoiceUntil = performance.now() + 100;
    scheduleChoices();
  }

  options.addEventListener('pointerdown', ({ pointerId }) => choicePointers.add(pointerId));
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, ({ pointerId }) => {
      if (choicePointers.delete(pointerId)) releaseChoiceProtection();
    });
  }

  // Native horizontal scrolling can cancel the pointer while the finger is still down.
  options.addEventListener('touchstart', ({ changedTouches }) => {
    for (const touch of changedTouches) choiceTouches.add(touch.identifier);
  }, { passive: true });
  for (const type of ['touchend', 'touchcancel']) {
    window.addEventListener(type, ({ changedTouches }) => {
      let released = false;
      for (const touch of changedTouches) released = choiceTouches.delete(touch.identifier) || released;
      if (released) releaseChoiceProtection();
    }, { passive: true });
  }
  alignButton.addEventListener('click', openPanel);
  options.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-key]');
    if (!button) return;
    if (selectedKey !== button.dataset.key) cancelCountdown();
    selectedKey = button.dataset.key;
    element('align-set').disabled = false;
    alignTimer.disabled = false;
    for (const option of options.querySelectorAll('button')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
    message('');
  });
  element('align-cancel').addEventListener('click', () => {
    closePanel();
    message('');
    onChange();
    alignButton.focus({ preventScroll: true });
  });
  element('align-reset').addEventListener('click', reset);

  function alignReading(reading) {
    if (!open || !source) return;
    if (source !== 'relative') return setAlignment(reading);
    cancelReference = referenceGate.request(wait => {
      cancelReference = undefined;
      // Waiting invalidates the pre-tap window. Use only the quiet interval.
      const current = wait == null ? reading : capture(undefined, 300);
      if (current && isSky() && open) setAlignment(current);
    }, message, performance.now() - reading.sampledAt > FRESH_MS);
  }

  function setAlignment(reading) {
    const star = lookup(reading.frame, selectedKey);
    if (!star) return;
    const correction = alignCamera(reading.camera, star.vector);
    if (!correction) {
      message('Höhe passt nicht zu ' + star.name + '. Anderes Objekt?');
      onChange();
      return;
    }
    alignment = {
      key: selectedKey, name: star.name, correction, source,
      utc: reading.utc, screenAngle: reading.screenAngle, hint,
      withCamera: reading.withCamera,
      measurements: [],
    };
    sessions.push(alignment);
    journal.saveSessions();
    activeTest = false;
    secondKey = undefined;
    closePanel();
    resultText = '';
    updateSky(skyFrame);
    message('');
    onCalibration(reading.camera);
    alignButton.focus({ preventScroll: true });
  }
  withCapture(element('align-set'), alignReading);
  alignTimer.addEventListener('click', () => {
    if (open && selectedKey && isSky()) startCountdown('align', alignReading);
  });

  secondButton.addEventListener('click', () => {
    if (!alignment || open) return;
    cancelCountdown();
    activeTest = !activeTest;
    revealSecond = false;
    const target = showSecond();
    if (activeTest) map.scrollIntoView({ block: 'nearest' });
    message(activeTest ? (target ? 'Peile ' + target.name + ' an und tippe auf Messen.'
      : missingSecondText()) : '');
    onChange();
  });

  element('second-other').addEventListener('click', () => {
    if (!activeTest || candidates.length < 2) return;
    cancelCountdown();
    const index = candidates.findIndex((star) => keyOf(star) === secondKey);
    secondKey = keyOf(candidates[(index + 1) % candidates.length]);
    revealSecond = false;
    message('Peile ' + showSecond().name + ' an und tippe auf Messen.');
    onChange();
  });

  function measureReading(reading) {
    if (!alignment || open || !activeTest) return;
    const star = lookup(reading.frame, secondKey);
    const first = lookup(reading.frame, alignment.key);
    if (!star || !first || !secondStars([star], first.vector).length) {
      message(missingSecondText());
      onChange();
      return;
    }
    const residual = classifyMeasurement(corrected(reading.camera), star, reading.frame.stars, reading.frame.planets);
    revealSecond = true;
    if (residual.counted) {
      alignment.measurements.push({ name: star.name, separation: angleBetween(first.vector, star.vector),
        total: residual.total, horizontal: residual.horizontal, vertical: residual.vertical,
        screenAngle: reading.screenAngle, hint, withCamera: reading.withCamera });
      resultText = star.name + ' · Rest ' + degree(residual.total) + ' · waagerecht ' +
        degree(residual.horizontal) + ' · in der Höhe ' + degree(residual.vertical);
      message(resultText);
    } else {
      alignment.measurements.push({ name: star.name, counted: false, withCamera: reading.withCamera });
      resultText = star.name + ' · ' + NOT_COUNTED;
      message(residual.otherName
        ? 'Das sieht nach ' + residual.otherName + ' aus. Gesucht ist ' + star.name + ': Folge dem Pfeil bis zum Ring.'
        : 'Weit neben ' + star.name + '. Folge dem Pfeil bis zum Ring und miss noch einmal.');
    }
    if (!sessions.includes(alignment)) sessions.push(alignment);
    journal.saveSessions();
    element('second-result').textContent = resultText;
    onChange();
  }
  withCapture(measureButton, measureReading);
  secondTimer.addEventListener('click', () => {
    if (activeTest && secondKey && !open && isSky()) startCountdown('second', measureReading);
  });

  function currentReport() {
    return journal.append(formatPointingReport(version, new Date().toISOString(), sessions, history.lines, gyroTests.lines));
  }

  copy.addEventListener('click', async () => {
    if (!hasReport()) return;
    const report = currentReport();
    try {
      await navigator.clipboard.writeText(report);
      fallback.hidden = true;
      message('Testbericht kopiert.');
    } catch {
      fallback.value = report;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      message('Testbericht markiert. Du kannst ihn jetzt kopieren.');
    }
    onChange();
  });

  return {
    record, updateSky, render, setSource, corrected, currentReport,
    clearReport() {
      journal.clear();
      history.clear();
      gyroTests.clear();
      if (alignment) alignment.measurements.length = 0;
      fallback.value = '';
      fallback.hidden = true;
      onChange();
    },
    resetAlignment: reset,
    recordGyroTest(result) {
      gyroTests.add(result);
      fallback.hidden = true;
      onChange();
      return gyroTests.lines.at(-1);
    },
    recordRecognition(recognition, basis, headingKnown, capturedAt) {
      if (recognition.count) {
        const { count, rms, gyroscope, drift } = recognition;
        sessions.push({ recognition: { count, rms, gyroscope, drift } });
        journal.saveSessions();
      }
      const { azimuth, altitude } = anglesFromVector(basis.forward);
      const refresh = history.add({ ...recognition, altitude, azimuth: headingKnown ? azimuth : undefined,
        gyroscope: recognition.gyroscope ?? (source === 'relative') }, capturedAt);
      return () => {
        refresh();
        if (!fallback.hidden) fallback.value = currentReport();
      };
    },
    get readingAvailable() { return samples.length > 0; },
    cancelExposure() {
      readingGeneration++;
      cancelCountdown();
    },
    invalidateReadings() {
      readingGeneration++;
      samples.length = 0;
      cancelCountdown();
    },
    hideSecondOverlay(near) {
      if (!near) revealSecond = false;
      return near && !revealSecond;
    },
    get name() { return alignment?.name; },
    get alignmentSource() { return alignment?.source; },
    get headingKnown() { return source !== 'relative' || !!alignment; },
    get target() { return activeTest && !open ? candidates.find((star) => keyOf(star) === secondKey) : undefined; },
    get testing() { return activeTest && !open; },
    get secondRevealed() { return revealSecond; },
    get aligning() { return open; },
    setHint(visible) {
      hint = visible;
      if (visible && alignment && !alignment.hint) { alignment.hint = true; journal.saveSessions(); }
    },
  };
}
