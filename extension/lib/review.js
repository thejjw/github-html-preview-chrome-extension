// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// Shared URL format: presentation hints only. No HTML, authentication or execution state.
(() => {
  'use strict';
  const core = GitHubHtmlPreview;
  const layouts = ['split', 'flip', 'overlay'];
  const clamp = (value, low, high) => Math.min(high, Math.max(low, Math.round(Number(value) || low)));
  const pinned = page => Boolean(page && (page.gist ? page.sha : core.SHA.test(page.target.split('/')[0])));

  /** Decode only a pinned comparison, viewport and an existing heading anchor. */
  function context(value) {
    const page = core.parseBlobUrl(value);
    if (!pinned(page) || page.gist) return null;
    const hash = new URL(value).hash;
    if (hash.length > 4096 || !hash.startsWith('#htmlpreview?')) return null;
    const params = new URLSearchParams(hash.slice(13));
    const layout = params.get('layout') || 'split';
    const width = Number(params.get('width')), height = Number(params.get('height'));
    const heading = params.get('section') || '';
    const previous = params.get('before');
    const other = previous && core.parseBlobUrl(previous);
    if (params.get('v') !== '1' || !layouts.includes(layout) || !Number.isInteger(width) || !Number.isInteger(height) ||
        (width && (width < 240 || width > 3840)) || (height && (height < 200 || height > 3840)) ||
        heading.length > 200 || /[\x00-\x1f]/.test(heading) || (previous && (!pinned(other) || other.gist))) return null;
    return { layout, width, height, heading, before: other?.sourceUrl || '' };
  }

  /** Never combine an untrusted fragment with an automatic secondary retrieval. */
  function share(file, before, dimensions, layout, heading) {
    const params = new URLSearchParams({ v: '1', layout, width: dimensions.width, height: dimensions.height });
    if (before && !before.gist) params.set('before', before.pinned);
    if (heading && heading.length <= 200) params.set('section', heading);
    const value = file.pinned + '#htmlpreview?' + params;
    if (!context(value)) throw Error('copyError');
    return value;
  }

  /** Keep an exact pair when following a document link across different repositories. */
  function follow(after, before, source, path) {
    const target = core.encodePath(path);
    const ref = core.parseBlobUrl(source).target.slice(0, -after.path.length - 1);
    const at = file => file.base + '/blob/' + file.sha + '/' + target;
    return { url: at(after), source: after.base + '/blob/' + core.encodePath(ref) + '/' + target,
      before: before && !before.gist ? at(before) : '' };
  }

  /** Pair author-provided IDs first, then match equivalent headings in document order. */
  function headings(left, right) {
    const remaining = new Set(left);
    const ids = new Map(left.filter(h => h.anchor).map(h => [h.anchor, h]));
    const pairs = right.map(after => {
      const before = ids.get(after.anchor);
      if (before) remaining.delete(before);
      return { before, after };
    });
    for (const pair of pairs) {
      if (pair.before) continue;
      for (const h of remaining) {
        if (h.level === pair.after.level && h.text === pair.after.text) {
          pair.before = h;
          remaining.delete(h);
          break;
        }
      }
    }
    return pairs.concat([...remaining].map(before => ({ before })));
  }

  /** Escape user-controlled path text and use only canonical GitHub revision URLs. */
  function summary(rows, notes) {
    const escape = str => str.replace(/[\r\n]/g, ' ').replace(/[\\[\]\x60*_<>|]/g, '\\$&');
    return rows.map(({ file, side, width, height, mode, count }) =>
      '- ' + side + ': [' + escape(file.path) + ' · ' + file.sha.slice(0, 8) + '](<' + file.pinned + '>) · ' +
      width + ' × ' + height + ' px · ' + mode + ' · ' + count).join('\n') + (notes.trim() ? '\n\n' + notes.trim() : '');
  }
  function gitPath(raw) {
    if (raw === '/dev/null') return '';
    let path = raw;
    if (raw.startsWith('"')) {
      // Git quotes non-ASCII path bytes with octal escapes.
      const bytes = raw.slice(1, -1).replace(/\\([0-7]{3}|["\\])/g, (_, s) =>
        s.length === 3 ? String.fromCharCode(parseInt(s, 8)) : s);
      path = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
    }
    if (/[\\\x00-\x1f]/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..')) throw Error('incomplete');
    return path;
  }
  /** Read only Git diff headers. Files never come from the untrusted hunk body. */
  function parseDiff(text, repo, base, revision) {
    const files = [];
    let partial = false;
    // Only LF starts a Git record. Stop at the first hunk, even if deleted text resembles a header.
    for (const block of text.matchAll(/(?<=^|\n)diff --git ([^\n]+)\n((?:(?:index |(?:new|deleted) file mode |(?:old|new) mode |similarity index |rename (?:from|to) |--- |\+\+\+ )[^\n]*\n)*)/g)) {
      if (!/\.x?html?\b/i.test(block[1])) continue;
      const lines = block[2].split('\n');
      const field = name => lines.find(line => line.startsWith(name))?.slice(name.length).split('\t')[0];
      const old = field('rename from '), renamed = field('rename to ');
      const minus = field('--- '), plus = field('+++ ');
      let a, b;
      try {
        if (old && renamed) { a = gitPath(old); b = gitPath(renamed); }
        else if (minus && plus) { a = gitPath(minus).slice(2); b = gitPath(plus).slice(2); }
        else { partial = true; continue; }
      } catch { partial = true; continue; }
      if (!core.HTML.test(b || a)) continue;
      if (files.length === 100) { partial = true; break; }
      const at = (sha, path) => repo + '/blob/' + sha + '/' + core.encodePath(path);
      files.push({ url: b ? at(revision, b) : at(base, a), before: b && core.HTML.test(a) ? at(base, a) : '',
        change: !a ? 'added' : !b ? 'deleted' : a === b ? 'modified' : 'renamed' });
    }
    return { files, partial };
  }
  /** Compare only the immutable pair selected by the GitHub diff. */
  async function diffFiles({ pr, revision, base }, signal) {
    if (!core.pullRequest(pr) || !core.SHA.test(revision) || !core.SHA.test(base)) throw Error('incomplete');
    const repo = pr.split('/pull/')[0];
    const request = repo + '/compare/' + base + '...' + revision + '.diff';
    const { data, url, type } = await core.download(request, signal, 8 * 1024 * 1024);
    if (url.href !== request || /html/i.test(type)) throw Error('incomplete');
    return parseDiff(await data.text(), repo, base, revision);
  }
  const identity = file => (file.gist ? file.base.slice(8) : file.owner + '/' + file.repo);
  globalThis.review = { clamp, pinned, context, share, follow, headings, summary, layouts, identity, parseDiff, diffFiles };
})();
