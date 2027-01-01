// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const defaults = { width: 0, height: 0, zoom: 100, layout: 'split', outline: false,
    diagnostics: true, debugLogging: true, compact: true, theme: 'system', language: 'system', presets: [] };
  let dictionary;
  const message = key => dictionary?.[key]?.message || chrome.i18n.getMessage(key) || key;
  // Ignore unknown values from earlier versions rather than passing them into layout.
  function normalize(display) {
    const prefs = { ...defaults };
    if (!display || typeof display !== 'object') return prefs;
    const size = (n, min) => Number.isInteger(n) && n >= min && n <= 3840;
    if (size(display.width, 240)) prefs.width = display.width;
    if (size(display.height, 200)) prefs.height = display.height;
    if ([0, 50, 75, 100, 125, 150].includes(display.zoom)) prefs.zoom = display.zoom;
    if (['split','overlay','flip'].includes(display.layout)) prefs.layout = display.layout;
    if (['dark','light'].includes(display.theme)) prefs.theme = display.theme;
    if (['ko','en'].includes(display.language)) prefs.language = display.language;
    prefs.outline = display.outline === true;
    prefs.compact = display.compact !== false;
    prefs.diagnostics = display.diagnostics !== false;
    prefs.debugLogging = display.debugLogging !== false;
    if (Array.isArray(display.presets)) {
      prefs.presets = display.presets.filter(p => typeof p?.name === 'string' && p.name.trim() &&
        p.name.length <= 32 && size(p.width, 240) && (p.height === 0 || size(p.height, 200)))
        .slice(0, 12).map(({ name, width, height }) => ({ name, width, height }));
    }
    return prefs;
  }
  /** Presentation settings never contain repository URLs or execution decisions. */
  async function load() {
    const { display = {}, reuse = false } = await chrome.storage.local.get(['display', 'reuse']);
    const prefs = { ...normalize(display), reuse: reuse === true };
    const lang = ['ko','en'].includes(prefs.language) ? prefs.language : chrome.i18n.getMessage('lang');
    if (lang !== chrome.i18n.getMessage('lang')) {
      dictionary = await (await fetch(chrome.runtime.getURL('_locales/' + lang + '/messages.json'))).json();
    } else dictionary = null;
    document.documentElement.lang = lang;
    document.documentElement.dataset.theme = prefs.theme;
    translate(document);
    return prefs;
  }
  function translate(node) {
    for (const el of node.querySelectorAll('[data-text]')) el.textContent = message(el.dataset.text);
    for (const el of node.querySelectorAll('[data-label]')) {
      el.title = message(el.dataset.label);
      el.setAttribute('aria-label', el.title);
    }
  }
  globalThis.preferences = { load, translate, message, defaults };
})();
