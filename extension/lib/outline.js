// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// Only the isolated parser sees repository markup. Send bounded, text-only metadata.
(() => {
  'use strict';
  globalThis.describeDocument = function (doc, file, staticMode) {
    const counts = new Map(), origins = new Set(), headings = [];
    const sections = new Map(), groups = [[]];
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
      sections.set(node, groups.length);
      headings.push({ text, anchor, id: node.id, level: Number(node.localName[1]), group: groups.length });
      groups.push([]);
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
    // Capture before URL rewriting. Group zero covers documents without headings and preambles.
    let group = 0, count = 0, truncated = false, siteStyles = false;
    const containers = 'div,footer,header,section,article,main,aside,nav,address,summary,body';
    const blocks = 'p,li,dt,dd,pre,blockquote,figcaption,caption';
    const nested = blocks + ',' + containers + ',script,style,template,table,ul,ol,h1,h2,h3,h4,h5,h6,[hidden]';
    // Visit loose text at its own position, not at the start of a section containing headings.
    const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === 3) {
          if (!node.nodeValue.trim() || node.parentElement.closest('tr,a[href],svg')) return NodeFilter.FILTER_SKIP;
          const parent = node.parentElement.closest(nested);
          return parent?.matches(containers) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        if (node.matches('[hidden],template,noscript,script,style')) return NodeFilter.FILTER_REJECT;
        return sections.has(node) || node.matches('a[href],img,tr,' + blocks) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (sections.has(n)) { group = sections.get(n); continue; }
      if (count >= 500) { truncated = true; break; }
      if (n.nodeType === 3) {
        if (n.length > 800) truncated = true;
        groups[group].push({ kind: 'div', text: n.nodeValue.slice(0, 800) });
        count++;
        continue;
      }
      const kind = n.localName;
      let text, destination;
      if (n.matches(blocks)) {
        if (n.closest('tr')) continue;
        text = '';
        for (const child of n.childNodes) {
          if (child.nodeType === 3) text += child.nodeValue;
          else if (child.nodeType === 1 && !child.matches(nested) && !child.querySelector(nested)) text += child.textContent;
          if (text.length > 800) break;
        }
        if (!text.trim()) continue;
      } else if (kind === 'a') {
        const href = n.getAttribute('href');
        if (/^(data|javascript|blob):/i.test(href.trim())) continue;
        destination = href.replace(/^(https?:\/\/)[^/\s]*@/i, '$1').split('?')[0].slice(0, 400);
        text = n.textContent.trim() + ' → ' + href;
      } else if (kind === 'img') {
        text = n.hasAttribute('alt') ? 'alt=' + JSON.stringify(n.getAttribute('alt')) : 'alt —';
      } else if (kind === 'tr') {
        const cells = Array.from(n.cells || []);
        if (cells.length > 32) truncated = true;
        text = cells.slice(0, 32).map(c => c.textContent).join(' | ');
      } else continue;
      if (text.length > 800) truncated = true;
      // Only simple literal paragraphs can be matched to a source line without a parser location.
      const literal = kind === 'p' && !n.childElementCount && !n.attributes.length && text.length <= 800 ? n.outerHTML : '';
      const display = kind === 'a' ? n.textContent.trim().slice(0, 400) + ' → ' + destination +
        (n.getAttribute('href').includes('?') ? ' (' + file.queryHidden + ')' : '') : undefined;
      groups[group].push({ kind, text: text.slice(0, 800), literal, display });
      count++;
    }
    for (const node of doc.querySelectorAll('[src],[poster],link[href],image[href],use[href]')) {
      const tag = node.localName;
      const list = tag === 'script' ? scripts : tag === 'img' || tag === 'image' ? images :
        tag === 'link' && node.relList?.contains('stylesheet') ? styles : null;
      note(node.getAttribute('src') || node.getAttribute('href'), list);
      if (list === styles && previewResources.relative(node.getAttribute('href'), file.documentBase ?? file.path, file.site)) siteStyles = true;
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
    const emptyScript = !!doc.querySelector('script') && !doc.querySelector('body img,body svg,body canvas,body video,body iframe') &&
      ![...(doc.body?.childNodes || [])].some(n => [1,3].includes(n.nodeType) && !n.matches?.('script,style,template,noscript') && n.textContent.trim());
    return { headings, images, scripts, styles, origins: [...origins].sort(), health, breakpoints,
      groups, truncated, siteStyles, emptyScript };
  };
})();
