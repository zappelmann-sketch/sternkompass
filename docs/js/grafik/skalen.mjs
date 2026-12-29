import { altitudeReading, compassReading, directionName } from '../himmel/skalen.mjs';

function buildStrip(strip, start, end, axis, step, name) {
  const ticks = document.createDocumentFragment();
  for (let angle = start; step > 0 ? angle <= end : angle >= end; angle += step) {
    const tick = document.createElement('span');
    tick.style[axis] = (angle - start) * 100 / (end - start) + '%';
    tick.className = 'scale-tick';
    const label = name(angle);
    if (label) {
      const caption = document.createElement('span');
      caption.textContent = label;
      tick.append(caption);
    }
    if (angle % (axis === 'left' ? 15 : 10) === 0) tick.classList.add('major');
    if (axis === 'top' && angle === 0) tick.classList.add('horizon');
    ticks.append(tick);
  }
  strip.append(ticks);
}

export function createMapScales(element, redraw) {
  const band = element('compass-band'), scale = element('altitude-scale');
  const horizontal = element('compass-strip'), vertical = element('altitude-strip');
  const heading = element('compass-value'), height = element('altitude-value');
  const oldDirection = element('direction');
  const map = element('map'), top = element('map-top'), bottom = element('map-notices');
  let observer, lastMode, lastHeading, lastHeight;
  let active = false;
  const bounds = [];

  function measure() {
    if (!active) return;
    const center = map.clientHeight / 2;
    const half = scale.clientHeight / 2;
    const insetTop = Math.max(0, top.offsetTop + top.offsetHeight + 4 - center + half);
    const insetBottom = Math.max(0, center + half + 4 - bottom.offsetTop);
    scale.style.clipPath = 'inset(' + insetTop + 'px -48px ' + insetBottom + 'px 0)';

    // Cache the painted areas in the same CSS pixels as the label boxes.
    const rect = map.getBoundingClientRect();
    const x = rect.left + map.clientLeft, y = rect.top + map.clientTop;
    const compass = band.getBoundingClientRect();
    bounds.length = 0;
    bounds.push({ left: compass.left - x, right: compass.right - x,
      top: compass.top - y, bottom: compass.bottom - y });
    if (!scale.hidden) {
      const strip = scale.getBoundingClientRect();
      bounds.push({ left: strip.left - x, right: height.getBoundingClientRect().right - x,
        top: strip.top + insetTop - y, bottom: strip.bottom - insetBottom - y });
    }
  }

  function prepare() {
    buildStrip(horizontal, -60, 420, 'left', 5, angle => angle % 45 === 0 ? directionName(angle) : '');
    buildStrip(vertical, 90, -90, 'top', -5, angle => angle % 10 === 0 ? angle + '°' : '');
    // Only re-evaluate the space taken by messages when their boxes actually resize.
    observer = new ResizeObserver(() => {
      if (!active) return;
      measure();
      redraw();
    });
  }

  return function update(enabled, azimuth, altitude, known, hasReading) {
    const newLayout = active !== enabled || scale.hidden === hasReading;
    if (active !== enabled) {
      active = enabled;
      band.hidden = !enabled;
      oldDirection.hidden = enabled;
      if (enabled) {
        if (!observer) prepare();
        for (const box of [map, top, bottom, scale]) observer.observe(box);
      } else observer.disconnect();
    }
    if (!enabled) {
      if (!scale.hidden) scale.hidden = true;
      return;
    }
    const reading = compassReading(azimuth, altitude, known && hasReading);
    const modeChanged = lastMode !== reading.mode;
    if (modeChanged) {
      lastMode = band.dataset.mode = reading.mode;
    }
    if (lastHeading !== reading.label) {
      lastHeading = heading.textContent = reading.label;
    }
    if (reading.position !== undefined) {
      horizontal.style.transform = 'translate3d(' + reading.position + '%, 0, 0)';
    }
    if (scale.hidden === hasReading) scale.hidden = !hasReading;
    if (newLayout || modeChanged) measure();
    if (!hasReading) return bounds;
    const elevation = altitudeReading(altitude);
    vertical.style.transform = 'translate3d(0, ' + elevation.position + '%, 0)';
    if (lastHeight !== elevation.label) {
      lastHeight = height.textContent = elevation.label;
    }
    return bounds;
  };
}
