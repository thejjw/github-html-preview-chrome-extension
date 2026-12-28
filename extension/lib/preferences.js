// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const defaults = { width: 0, height: 0, zoom: 100, layout: 'split', outline: false,
    diagnostics: true, theme: 'system', language: 'system', presets: [] };
  let dictionary;
  const message = key => dictionary?.[key]?.message || chrome.i18n.getMessage(key) || key;
  /** Presentation settings never contain repository URLs or execution decisions. */
  async function load() {
    const { display = {}, reuse = false } = await chrome.storage.local.get(['display', 'reuse']);
    const prefs = { ...defaults, ...display, reuse };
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
