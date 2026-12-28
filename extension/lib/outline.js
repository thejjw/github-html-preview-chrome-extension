// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// Only the isolated parser sees repository markup. Send bounded, text-only metadata.
(() => {
  'use strict';
  globalThis.describeDocument = function (doc, file, staticMode) {
    const counts = new Map(), origins = new Set(), headings = [];
    const images = [], scripts = [], styles = [];
    for (const node of doc.querySelectorAll('[id]')) counts.set(node.id, (counts.get(node.id) || 0) + 1);
    for (const node of doc.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (headings.length >= 200) break;
      const text = node.textContent.trim().replace(/\s+/g, ' ').slice(0, 180);
      if (!text || node.id.length > 200 || (node.id && counts.get(node.id) > 1)) continue;
      const anchor = node.id;
      if (!anchor && staticMode) {
        let id = 'preview-section-' + headings.length;
        while (counts.has(id)) id += '-';
        node.id = id;
      }
      headings.push({ text, anchor, id: node.id, level: Number(node.localName[1]) });
    }
    function note(value, list) {
      if (!value || /^(?:data:|blob:|#)/i.test(value)) return;
      try {
        const url = new URL(value, file.rawRoot || 'https://local.invalid/');
        if (!/^https?:$/.test(url.protocol) || url.hostname === 'local.invalid') return;
        if (origins.size < 64) origins.add(url.origin);
        if (list && list.length < 500) {
          // Exclude query strings and the revision prefix from the comparison.
          const local = previewResources.relative(value.trim(), file.path);
          list.push((local ? local.path : url.origin + url.pathname).slice(0, 300));
        }
      } catch { /* Ignore malformed resource references. */ }
    }
    for (const node of doc.querySelectorAll('[src],[poster],link[href],image[href],use[href]')) {
      const tag = node.localName;
      const list = tag === 'script' ? scripts : tag === 'img' || tag === 'image' ? images :
        tag === 'link' && node.relList?.contains('stylesheet') ? styles : null;
      note(node.getAttribute('src') || node.getAttribute('href'), list);
      note(node.getAttribute('poster'));
    }
    for (const node of doc.querySelectorAll('[srcset]')) {
      for (const [, value] of node.getAttribute('srcset').matchAll(/(\S+)(?:\s+[\d.]+[wx])?/g)) note(value.replace(/^,+|,+$/g, ''), images);
    }
    for (const node of doc.querySelectorAll('style,[style]')) {
      const css = node.localName === 'style' ? node.textContent : node.getAttribute('style');
      for (const match of css.matchAll(/(?:@import\s*(?:url\(\s*)?|url\(\s*)["']?([^\s"')]+)/gi)) note(match[1]);
    }
    return { headings, images, scripts, styles, origins: [...origins].sort() };
  };
})();
