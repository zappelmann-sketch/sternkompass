const STORAGE = 'sternkompass.landscapeSection';
const SECTIONS = {
  pointing: ['follow', 'align', 'align-reset', 'recognition-reset'],
  camera: ['camera', 'camera-controls'],
  jupiter: ['center', 'fly', 'back', 'jupiter-zoom', 'mirror', 'map-era'],
  display: ['night', 'brightness-panel', 'wake', 'fullscreen'],
  site: ['time-now', 'my-location', 'forget-location'],
  test: ['test-mode'],
  info: ['credits', 'app-footer'],
};

export function setupLandscape(element, onInset) {
  const layout = matchMedia('(orientation: landscape) and (max-height: 560px)');
  const map = element('map'), tools = element('landscape-tools');
  const toggle = element('menu-toggle'), rail = element('menu-rail'), panel = element('menu-panel');
  const shortcuts = element('camera-shortcuts');
  const originals = new Map();
  const tabs = Object.keys(SECTIONS).map(name => ({
    name, button: element('menu-' + name), group: element('panel-' + name),
  }));
  let current;
  try { current = tabs.find(tab => tab.name === localStorage.getItem(STORAGE)); } catch {}

  function preserveAndMove(control, parent) {
    // Restore the exact position, including siblings that may themselves be hidden.
    const marker = document.createComment(control.id);
    control.before(marker);
    originals.set(control, marker);
    parent.append(control);
  }

  function reserveSpace() {
    if (tools.hidden) return;
    const edge = panel.hidden ? toggle : panel;
    const space = Math.ceil(map.clientWidth - edge.getBoundingClientRect().left + 10);
    map.style.setProperty('--control-inset', space + 'px');
    onInset(space);
  }
  const resize = new ResizeObserver(reserveSpace);

  function close() {
    rail.hidden = panel.hidden = true;
    map.removeEventListener('click', freeMap);
    document.removeEventListener('keydown', escape);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Menü öffnen');
    for (const { button, group } of tabs) {
      group.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
    reserveSpace();
  }

  function open(tab, remember = false) {
    rail.hidden = false;
    map.addEventListener('click', freeMap);
    document.addEventListener('keydown', escape);
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Menü schließen');
    for (const { button, group } of tabs) {
      group.hidden = group !== tab?.group;
      button.setAttribute('aria-expanded', String(button === tab?.button));
    }
    panel.hidden = !tab;
    if (tab) {
      panel.setAttribute('aria-labelledby', tab.button.id);
      panel.scrollTop = 0;
      if (remember) {
        current = tab;
        try { localStorage.setItem(STORAGE, current.name); } catch {}
      }
    }
    reserveSpace();
  }

  const quickActions = [
    [element('quick-recognize'), element('recognize')],
    [element('quick-photo'), element('camera-photo')],
  ];
  function updateShortcuts() {
    const available = !element('camera-controls').hidden && !element('recognize').hidden;
    shortcuts.hidden = !available;
    for (const [quick, original] of quickActions) {
      quick.hidden = !available || original.hidden;
      quick.disabled = original.disabled;
    }
    element('quick-recognize').setAttribute('aria-pressed', element('recognize').getAttribute('aria-pressed'));
  }
  const cameraChanges = new MutationObserver(updateShortcuts);
  for (const [quick, original] of quickActions) {
    quick.addEventListener('click', () => original.click());
  }

  function freeMap(event) {
    if (!event.target.closest('button, input, a, textarea, #align-panel')) close();
  }
  function escape(event) {
    if (event.key !== 'Escape') return;
    close();
    toggle.focus({ preventScroll: true });
  }
  function changeLayout() {
    if (layout.matches) {
      for (const { name, group } of tabs) {
        for (const id of SECTIONS[name]) preserveAndMove(element(id), group);
      }
      preserveAndMove(element('location-status'), element('map-notices'));
      preserveAndMove(element('update-notice'), element('map-notices'));
      tools.hidden = false;
      close();
      updateShortcuts();
      for (const control of [element('camera-controls'), element('recognize'), element('camera-photo')]) {
        cameraChanges.observe(control, { attributes: true, attributeFilter: ['hidden', 'disabled', 'aria-pressed'] });
      }
      resize.observe(tools);
      resize.observe(panel);
      if (!element('photo-save').hidden) showPhoto();
    } else {
      cameraChanges.disconnect();
      resize.disconnect();
      tools.hidden = true;
      close();
      for (const [control, marker] of originals) marker.replaceWith(control);
      originals.clear();
      map.style.removeProperty('--control-inset');
      onInset(8);
    }
  }

  function showPhoto() {
    if (!layout.matches) return;
    open(tabs.find(tab => tab.name === 'camera'));
    element('photo-save').scrollIntoView({ block: 'nearest' });
  }

  toggle.addEventListener('click', () => rail.hidden ? open(current) : close());
  for (const tab of tabs) tab.button.addEventListener('click', () => open(tab, true));
  panel.addEventListener('click', event => {
    if (event.target.closest('#align, #recognize, #fly, #back, #second-star, #photo-close')) close();
  });
  layout.addEventListener('change', changeLayout);
  if (layout.matches) changeLayout();
  return { showPhoto };
}
