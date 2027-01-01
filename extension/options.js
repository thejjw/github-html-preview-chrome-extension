// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(async () => {
  'use strict';
  const el = id => document.getElementById(id), t = preferences.message;
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const errorCode = error => globalThis.GHPreviewLog?.code(error) ?? 'unknown';
  globalThis.GHPreviewLog?.init();
  const keys = ['language', 'theme', 'layout', 'width', 'height', 'zoom', 'reuse', 'outline', 'diagnostics', 'debugLogging', 'compact'];
  let presets;
  function list() {
    el('presets').replaceChildren(...presets.map(({ name, width, height }, i) => {
      const row = document.createElement('div'), button = document.createElement('button');
      row.className = 'preset';
      button.textContent = t('remove');
      button.type = 'button';
      button.onclick = () => { presets.splice(i, 1); list(); el('name').focus(); };
      row.append(name + ' · ' + width + ' × ' + (height || t('auto')), button);
      return row;
    }));
    el('add').disabled = presets.length >= 12;
  }
  function fill(prefs) {
    for (const key of keys) {
      const input = el(key);
      if (input.type === 'checkbox') input.checked = Boolean(prefs[key]);
      else input.value = input.type === 'number' && !prefs[key] ? '' : prefs[key];
    }
    el('name').placeholder = t('presetName');
    el('add').textContent = t('save') + ' · ' + t('scale');
    presets = [...prefs.presets];
    list();
  }
  try { fill(await preferences.load()); log('preferences.load', { ok: true }); }
  catch (error) {
    log('preferences.load', { ok: false, code: errorCode(error) });
    preferences.translate(el('recover'));
    el('recover').hidden = false;
    el('retry').onclick = () => location.reload();
    return;
  }
  // Do not let an initial storage read overwrite the user's first selection.
  el('settings').hidden = false;
  el('reset').onclick = () => fill(preferences.defaults);
  el('add').onclick = () => {
    const name = el('name').value.trim();
    if (!name) return el('name').focus();
    if (!el('width').value) return el('width').focus();
    if (!el('settings').reportValidity()) return;
    presets = presets.filter(p => p.name !== name);
    presets.push({ name, width: Number(el('width').value), height: Number(el('height').value) });
    el('name').value = '';
    list();
  };
  el('settings').onsubmit = async event => {
    event.preventDefault();
    const display = { presets };
    for (const key of keys) {
      if (key === 'reuse') continue;
      const input = el(key);
      display[key] = input.type === 'checkbox' ? input.checked : ['zoom','width','height'].includes(key) ? Number(input.value) : input.value;
    }
    try {
      await chrome.storage.local.set({ display, reuse: el('reuse').checked });
      // Apply the new logging preference here before writing the save event.
      globalThis.GHPreviewLog?.setEnabled(display.debugLogging !== false);
      fill(await preferences.load());
      el('result').textContent = t('saved');
      log('preferences.save', { ok: true });
    } catch (error) {
      el('result').textContent = t('saveError');
      log('preferences.save', { ok: false, code: errorCode(error) });
    }
  };
})();
