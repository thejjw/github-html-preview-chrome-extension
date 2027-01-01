// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview;
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const safe = path => typeof path === 'string' && path.length <= 1024 && !/[\\\x00-\x1f]/.test(path) &&
    path.split('/').every(s => s && s !== '.' && s !== '..');
  const changes = { add: 'added', added: 'added', addition: 'added', delete: 'deleted', removed: 'deleted',
    deleted: 'deleted', deletion: 'deleted', rename: 'renamed', renamed: 'renamed', modified: 'modified', change: 'modified' };
  function status(value) {
    const key = String(value).toLowerCase();
    return Object.hasOwn(changes, key) ? changes[key] : '';
  }
  const payloads = new WeakMap();
  function metadata() {
    const entries = new Map(), range = {}, owners = new Set();
    for (const toc of document.querySelectorAll('details-menu[src*="/show_toc?"]')) {
      let url;
      try { url = new URL(toc.getAttribute('src'), location.origin); } catch { log('content.error', { area: 'diff', code: 'invalid' }); continue; }
      const pr = location.pathname.match(/^\/[^/]+\/[^/]+\/pull\/\d+/)?.[0];
      if (url.origin === location.origin && (!pr || url.pathname.toLowerCase() === pr.toLowerCase() + '/show_toc')) {
        const base = url.searchParams.get('sha1'), head = url.searchParams.get('sha2');
        if (!core.SHA.test(head)) continue;
        if (range.head && (range.head !== head || range.base !== base)) return { entries, head: '', base: '' };
        range.base = base;
        range.head = head;
      }
    }
    // GitHub replaces the embedded payload during soft navigation. Ignore stale PR data.
    for (const node of document.querySelectorAll('script[data-target="react-app.embeddedData"]')) {
      const text = node.textContent;
      let cached = payloads.get(node);
      if (!cached || cached.text !== text) {
        cached = { text };
        try { cached.data = JSON.parse(text).payload; } catch { log('content.error', { area: 'diff', code: 'invalid' }); /* Not a GitHub data payload. */ }
        payloads.set(node, cached);
      }
      const info = core.pullMetadata(cached.data, location.origin + location.pathname.split('/').slice(0, 5).join('/'));
      if (!info) continue;
      if ((range.head && range.head !== info.head) || (info.base && range.base && range.base !== info.base)) {
        return { entries: new Map(), head: '', base: '' };
      }
      range.head = info.head;
      if (info.headRepo) owners.add(info.headRepo);
      range.base ||= info.base;
      const { files } = info;
      if (!Array.isArray(files)) continue;
      for (const item of files) {
        if (!safe(item?.path)) continue;
        const old = item.previousFilename || item.oldPath || item.path;
        if (safe(old)) entries.set(item.path, { old, change: status(item.changeType || item.status) });
      }
    }
    return { entries, headRepo: owners.size === 1 ? [...owners][0] : '',
      base: core.SHA.test(range.base) ? range.base : '', head: core.SHA.test(range.head) ? range.head : '' };
  }

  /** Preserve previously seen rows when GitHub virtualizes the diff; never infer a base from comments. */
  globalThis.discoverDiff = function (previous, attach) {
    const { entries, base, head, headRepo } = metadata();
    const repo = location.origin + '/' + location.pathname.split('/').slice(1, 3).join('/');
    const key = location.pathname + location.search + ':' + head + ':' + base;
    const rows = previous?.key === key ? previous.rows : new Map();
    function entry(path, old, change, href) {
      if (!safe(path) || !safe(old) || !core.HTML.test(path)) return;
      const at = (revision, name) => revision && repo + '/blob/' + revision + '/' + core.encodePath(name);
      const earlier = at(base, old);
      const url = change === 'deleted' ? earlier || href : href || at(head, path);
      const page = core.parseBlobUrl(url);
      if (!page || !review.pinned(page) || page.gist) return;
      const before = change !== 'deleted' && change !== 'added' && page.target.startsWith(head + '/') && core.HTML.test(old) ? earlier : '';
      const item = { url: page.sourceUrl, before, change };
      if (rows.size < 100 || rows.has(path)) rows.set(path, item);
      return item;
    }
    for (const [path, info] of entries) if (!rows.has(path)) entry(path, info.old, info.change);
    const headers = new Set(document.querySelectorAll('.file-header, [data-testid="file-header"], [data-testid="diff-file-header"], [data-testid="diff-file-header-container"]'));
    // Menu links may materialize only after the row is expanded.
    for (const link of document.querySelectorAll('[data-file-path] a[href*="/blob/"], [data-tagsearch-path] a[href*="/blob/"]')) {
      const header = link.closest('header, [role="heading"], [class*="DiffFileHeader"]');
      if (header && !header.closest('.review-comment, .js-comment-body, [data-testid="comment-body"]')) headers.add(header);
    }
    for (const header of headers) {
      const file = header.closest('.js-file,[data-file-path],[data-tagsearch-path],[data-testid="diff-file"], [data-testid="diff-entry"]') || header;
      const path = header.dataset.path || file.dataset.filePath || file.dataset.tagsearchPath || header.querySelector('[data-path]')?.dataset.path;
      if (!safe(path) || !core.HTML.test(path)) continue;
      const link = [...header.querySelectorAll('a[href*="/blob/"]')].find(a => {
        const page = core.parseBlobUrl(a.href);
        return review.pinned(page) && !page.gist && core.splitTarget(page).path === path;
      });
      const info = entries.get(path), old = info?.old || header.dataset.oldPath || file.dataset.oldPath || path;
      const marker = header.querySelector('[data-change-type], [aria-label="Added"], [aria-label="Deleted"], [aria-label="Modified"], [aria-label="Renamed"]');
      let change = info?.change || status(header.dataset.changeType || file.dataset.changeType || marker?.dataset.changeType || marker?.getAttribute('aria-label'));
      if (!change) change = ['deleted','added','modified'].find(type => [header,file].some(n => n.getAttribute('data-file-' + type) === 'true')) || (old !== path ? 'renamed' : '');
      const expected = change === 'deleted' ? base : head;
      const matches = link && (!expected || core.splitTarget(core.parseBlobUrl(link.href)).revision === expected);
      const item = entry(path, old, change, matches ? link?.href : '');
      if (!item) continue;
      // A zero-line base could also mean an empty file. Offer Preview without claiming Added.
      const empty = !change && /@@ -0,0 \+1(?:,\d+)? @@/.test(file.querySelector('.blob-code-hunk')?.textContent || '');
      if (empty) item.before = '';
      attach(header.querySelector('.file-info') || header, item.url, item.before);
    }
    return { rows, key, head, base, headRepo };
  };
})();
