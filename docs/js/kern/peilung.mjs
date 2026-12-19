import { alignCamera, angleBetween, applyAlignment, pointingResidual, secondStars } from '../himmel/ausrichten.mjs';
import { anglesFromVector, meanCamera } from '../himmel/lage.mjs';

const BRIGHT_PLANETS = new Set(['jupiter', 'mars', 'saturn', 'venus']);
const WINDOW_MS = 400;
const HISTORY_MS = 1000;
const CHOICE_INTERVAL = 500;
const degrees = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
const degree = (number) => degrees.format(Math.abs(number) < .05 ? 0 : number).replace('-', '−') + '°';
const sourceName = (source) => source === 'absolute' ? 'absolut' : 'relativ';

export function formatPointingReport(version, utc, sessions) {
  const lines = ['Sternkompass · Testbericht', 'App-Version: ' + version, 'Datum/Uhrzeit (UTC): ' + utc];
  for (const session of sessions) {
    lines.push('', 'Quelle: ' + sourceName(session.source), 'Erstes Objekt: ' + session.name,
      'Kompasskorrektur: ' + degree(session.correction.yaw) + ' · Höhenkorrektur: ' + degree(session.correction.pitch),
      'Alter der Ausrichtung: ' + Math.max(0, Math.round((Date.parse(utc) - Date.parse(session.utc)) / 1000)) + ' s',
      'Bildschirmwinkel bei Ausrichtung: ' + degree(session.screenAngle),
      'Acht-Hinweis: ' + (session.hint ? 'ja' : 'nein'));
    if (!session.measurements.length) lines.push('Zweitstern-Test offen.');
    for (const [index, result] of session.measurements.entries()) {
      lines.push('Messung ' + (index + 1) + ': ' + result.name + ' · Abstand: ' + degree(result.separation),
        'Rest gesamt: ' + degree(result.total) + ' · waagerecht: ' + degree(result.horizontal) +
        ' · in der Höhe: ' + degree(result.vertical),
        'Bildschirmwinkel: ' + degree(result.screenAngle) + ' · Acht-Hinweis: ' + (result.hint ? 'ja' : 'nein'));
    }
  }
  return lines.join('\n');
}

function keyOf(object) {
  return object.id ?? 'hip-' + object.hip;
}

export function createPointing({ element, version, onChange, onCalibration, isSky }) {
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
  const copy = element('copy-report');
  const fallback = element('report-text');
  const samples = [];
  const sessions = [];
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
  let resultText = '';
  let lastShownSecond;

  function message(value) {
    error.hidden = !value;
    error.textContent = value;
  }

  function record(camera, screenAngle) {
    const time = performance.now();
    if (samples.length && samples.at(-1).screenAngle !== screenAngle) samples.length = 0;
    while (samples.length > 1 && samples[1].time < time - HISTORY_MS) samples.shift();
    samples.push({ camera, screenAngle, time });
    scheduleChoices();
  }

  function capture(stamp) {
    const now = performance.now();
    const time = Number.isFinite(stamp) && stamp >= now - HISTORY_MS && stamp <= now ? stamp : now;
    const last = samples.findLast((sample) => sample.time <= time);
    if (!last) return null;
    const start = time - WINDOW_MS;
    const weighted = [];
    for (let i = 0; i < samples.length; i++) {
      const current = samples[i];
      const duration = Math.min(time, samples[i+1]?.time ?? time) - Math.max(start, current.time);
      if (duration > 0) weighted.push({ camera: current.camera, weight: duration });
    }
    const camera = weighted.length ? meanCamera(weighted) : last.camera;
    return { camera, screenAngle: last.screenAngle, frame: skyFrame, source, utc: new Date(Date.now() - (now - time)).toISOString() };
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
      if (!reading || !isSky()) return;
      if (reading.source !== source) {
        message('Kompassquelle geändert. Bitte erneut peilen.');
        onChange();
        return;
      }
      action(reading);
    });
  }
  function lookup(frame, key) {
    return frame?.planets.find((object) => keyOf(object) === key) ??
      frame?.stars.find((object) => keyOf(object) === key);
  }

  function showSecond() {
    const current = candidates.find((candidate) => keyOf(candidate) === secondKey);
    const status = current?.name ?? 'Kein geeigneter Stern. Der Test bleibt offen.';
    if (lastShownSecond !== status) {
      element('second-star-name').textContent = status;
      lastShownSecond = status;
    }
    element('second-other').hidden = !activeTest || candidates.length < 2;
    measureButton.hidden = !activeTest || !current;
    return current;
  }

  function updateSky(frame) {
    skyFrame = frame;
    scheduleChoices();
    if (!alignment) return;
    const first = lookup(frame, alignment.key);
    candidates = first ? secondStars(frame.stars, first.vector).filter(({ name }) => name) : [];
    if (!candidates.some((candidate) => keyOf(candidate) === secondKey)) secondKey = candidates[0] && keyOf(candidates[0]);
    showSecond();
  }

  function render(sky) {
    alignButton.toggleAttribute('data-inactive', !source || !sky);
    alignButton.disabled = !source || !sky || open;
    element('align-reset').hidden = !alignment || !sky;
    panel.hidden = !open || !sky;
    alignControls.hidden = panel.hidden;
    alignControls.toggleAttribute('data-reset', !!alignment);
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
    copy.hidden = !sessions.length || !sky;
    element('second-result').hidden = !resultText || !sky;
    if (!sky) {
      message('');
      fallback.hidden = true;
    }
  }

  function reset() {
    alignment = undefined;
    activeTest = false;
    secondKey = undefined;
    candidates = [];
    resultText = '';
    lastShownSecond = undefined;
    closePanel();
    message('');
    fallback.hidden = true;
    onCalibration();
  }

  function setSource(next) {
    if (source === next) return;
    source = next;
    samples.length = 0;
    hint = false;
    if (!source) reset();
  }

  function corrected(camera) {
    return alignment ? applyAlignment(camera, alignment.correction) : camera;
  }

  function closePanel() {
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
    const available = [...skyFrame.planets.filter(({ id }) => BRIGHT_PLANETS.has(id)),
      ...skyFrame.stars.filter(({ name, magnitude }) => name && magnitude < 1.5)]
      .filter(({ altitude }) => altitude > 15);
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
    selectedKey = undefined;
    protectChoiceUntil = 0;
    options.inert = true;
    for (const option of options.querySelectorAll('button')) option.setAttribute('aria-pressed', 'false');
    element('align-set').disabled = true;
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
    selectedKey = button.dataset.key;
    element('align-set').disabled = false;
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

  withCapture(element('align-set'), (reading) => {
    if (!open || !source) return;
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
      measurements: [],
    };
    sessions.push(alignment);
    activeTest = false;
    secondKey = undefined;
    closePanel();
    resultText = '';
    updateSky(skyFrame);
    message('');
    onCalibration(reading.camera);
    alignButton.focus({ preventScroll: true });
  });

  secondButton.addEventListener('click', () => {
    if (!alignment || open) return;
    activeTest = !activeTest;
    const target = showSecond();
    if (activeTest) map.scrollIntoView({ block: 'nearest' });
    message(activeTest ? (target ? 'Peile ' + target.name + ' an und tippe auf Messen.'
      : 'Kein geeigneter Stern. Der Test bleibt offen.') : '');
    onChange();
  });

  element('second-other').addEventListener('click', () => {
    if (!activeTest || candidates.length < 2) return;
    const index = candidates.findIndex((star) => keyOf(star) === secondKey);
    secondKey = keyOf(candidates[(index + 1) % candidates.length]);
    message('Peile ' + showSecond().name + ' an und tippe auf Messen.');
    onChange();
  });

  withCapture(measureButton, (reading) => {
    if (!alignment || open || !activeTest) return;
    const star = lookup(reading.frame, secondKey);
    const first = lookup(reading.frame, alignment.key);
    if (!star || !first || !secondStars([star], first.vector).length) {
      message('Kein geeigneter Stern. Der Test bleibt offen.');
      onChange();
      return;
    }
    const residual = pointingResidual(corrected(reading.camera), star.vector);
    alignment.measurements.push({ name: star.name, separation: angleBetween(first.vector, star.vector),
      total: residual.total, horizontal: residual.horizontal, vertical: residual.vertical,
      screenAngle: reading.screenAngle, hint });
    resultText = star.name + ' · Rest ' + degree(residual.total) + ' · waagerecht ' +
      degree(residual.horizontal) + ' · in der Höhe ' + degree(residual.vertical);
    element('second-result').textContent = resultText;
    message(resultText);
    onChange();
  });

  copy.addEventListener('click', async () => {
    if (!sessions.length) return;
    const report = formatPointingReport(version, new Date().toISOString(), sessions);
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
    record, updateSky, render, setSource, corrected,
    get name() { return alignment?.name; },
    get headingKnown() { return source !== 'relative' || !!alignment; },
    get target() { return activeTest && !open ? candidates.find((star) => keyOf(star) === secondKey) : undefined; },
    get testing() { return activeTest && !open; },
    get aligning() { return open; },
    setHint(visible) {
      hint = visible;
      if (visible && alignment) alignment.hint = true;
    },
  };
}
