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
          const local = previewResources.relative(value.trim(), file.documentBase ?? file.path, file.site);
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
    // Inspect the original markup, not extension-generated IDs or injected styles.
    const health = {}, breakpoints = new Map();
    function issue(key, detail = '') {
      const item = health[key] ||= { count: 0, examples: [] };
      item.count++;
      if (detail && item.examples.length < 8) item.examples.push(detail.slice(0, 120));
    }
    if (!doc.title?.trim()) issue('noTitle');
    if (!doc.documentElement.getAttribute('lang')?.trim() && !doc.documentElement.getAttribute('xml:lang')) issue('noLang');
    if (!doc.querySelector('meta[name="viewport" i]')) issue('noViewport');
    if (file.ignoredBase) issue('ignoredBase');
    for (const [id, count] of counts) if (id && count > 1) issue('duplicateId', id);
    const named = new Set([...doc.querySelectorAll('a[name]')].map(n => n.getAttribute('name')));
    const labels = new Set([...doc.querySelectorAll('label[for]')].map(n => n.getAttribute('for')));
    let level = 0;
    for (const n of doc.querySelectorAll('img,input,textarea,select,a[href],button,h1,h2,h3,h4,h5,h6,[src],[href],video[poster]')) {
      const tag = n.localName, href = n.getAttribute('href')?.trim();
      const name = n.getAttribute('aria-label')?.trim() || n.getAttribute('aria-labelledby') || n.title;
      const hint = (n.id || n.getAttribute('name') || tag).slice(0, 120);
      if (tag === 'img' && !n.hasAttribute('alt')) issue('noAlt', hint);
      if (/^h[1-6]$/.test(tag)) {
        const next = Number(tag[1]);
        if (level && next > level + 1) issue('skippedLevel', n.textContent.trim());
        level = next;
      }
      if (!name && /^(input|select|textarea)$/.test(tag) && !/^(hidden|button|submit|reset|image)$/.test(n.type) &&
          !n.closest('label') && !(n.id && labels.has(n.id))) issue('noLabel', hint);
      if (!name && (tag === 'a' || tag === 'button') && !n.textContent.trim() && !n.querySelector('img[alt]:not([alt=""]),svg title')) issue('emptyControl', hint);
      if (tag === 'a' && href?.startsWith('#') && href.length > 1 && !/^#top$/i.test(href)) {
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* Literal percent sign. */ }
        if (!counts.has(id) && !named.has(id)) issue('brokenAnchor', href);
      }
      for (const attr of ['src','href','poster']) {
        const value = n.getAttribute(attr)?.trim();
        if (!value) continue;
        if (/^http:/i.test(value)) issue('insecureRef', hint);
        if (/^(?:ftp:|file:|javascript:|mailto:|tel:)/i.test(value)) issue('unsupportedRef', hint);
        else if (tag === 'a' && !/^(?:https?:|\/\/|#)/i.test(value)) {
          const target = previewResources.relative(value, file.documentBase ?? file.path, file.site);
          if (!target || (!target.directory && !GitHubHtmlPreview.HTML.test(target.path))) issue('unsupportedRef', hint);
        }
      }
    }
    let remaining = 2 * 1024 * 1024;
    function inspectCss(css) {
      if (remaining <= 0 || breakpoints.size >= 80) return;
      css = css.slice(0, remaining);
      remaining -= css.length;
      // CSSOM distinguishes actual media queries from comments, strings and declaration values.
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      function visit(rules, depth) {
        if (depth > 12) return;
        for (const rule of rules) {
          if (rule.type === CSSRule.MEDIA_RULE) {
            for (const part of rule.conditionText.matchAll(/\(([^()]*\b(?:min-|max-)?width\b[^()]*)\)/gi)) {
              for (const [, num, unit] of part[1].matchAll(/(\d+(?:\.\d+)?)(px|rem|em)\b/gi)) {
                const px = Math.round(Number(num) * (unit === 'px' ? 1 : 16));
                if (px >= 240 && px <= 3840 && breakpoints.size < 80) breakpoints.set(px, { px, label: num + unit });
              }
            }
          }
          if (rule.cssRules?.length) visit(rule.cssRules, depth + 1);
        }
      }
      visit(sheet.cssRules, 0);
    }
    for (const node of doc.querySelectorAll('style')) inspectCss(node.textContent);
    file.inspectCss = inspectCss;
    return { headings, images, scripts, styles, origins: [...origins].sort(), health, breakpoints };
  };
})();
