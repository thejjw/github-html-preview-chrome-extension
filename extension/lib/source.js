// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview;
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const errorCode = error => globalThis.GHPreviewLog?.code(error) ?? 'unknown';
  const errorDetail = error => globalThis.GHPreviewLog?.detail?.(error) || {};
  const failure = (message, reason, stage) => Object.assign(Error(message), { reason, stage });
  const gistOrigins = ['https://gist.github.com/*', 'https://gist.githubusercontent.com/*'];
  function noteSource(result) {
    if (result?.primary === 'layout') log('source.primary', { via: 'layout' });
    else if (result?.recovered === 'html' || result?.recovered === 'plain') log('source.recovered', { via: result.recovered });
  }

  // Gist raw file hashes and revision hashes are different. Pin the page to its archive revision.
  async function getGist(page, signal) {
    if (!await chrome.permissions.contains({ origins: gistOrigins })) throw Error('gist');
    const { data, url } = await core.download(page.sourceUrl, signal, 24 * 1024 * 1024);
    if (url.origin + url.pathname !== page.sourceUrl.split('#')[0]) throw Error('unavailable');
    const text = await data.text();
    const base = new URL(page.base).pathname;
    const files = [];
    let sha = page.sha;
    for (const [, href] of text.matchAll(/<a\s[^>]*?\bhref="([^"]+)"/gi)) {
      if (!href.startsWith(base + '/')) continue;
      const tail = href.slice(base.length);
      const archive = tail.match(/^\/archive\/([a-f0-9]{40}(?:[a-f0-9]{24})?)\.zip$/i);
      if (archive) sha ||= archive[1];
      const raw = tail.match(/^\/raw\/([a-f0-9]{40}(?:[a-f0-9]{24})?)\/([^/?#]+)$/i);
      if (!raw) continue;
      const name = decodeURIComponent(raw[2]);
      if (!core.HTML.test(name) || /[\\/]/.test(name)) continue;
      const anchor = '#file-' + name.toLowerCase().replace(/[^\w-]/g, '-');
      if (!files.some(file => file.name === name)) files.push({ name, anchor, href });
    }
    const selected = page.anchor ? files.find(f => f.anchor === page.anchor) : files[0];
    if (!sha || !selected) throw Error('incomplete');
    const raw = await core.download('https://gist.githubusercontent.com' + selected.href, signal, core.MAX_HTML_BYTES);
    if (raw.url.origin !== 'https://gist.githubusercontent.com' || raw.url.pathname !== selected.href) throw Error('unavailable');
    return { ...page, files, sha, pinned: page.base + '/' + sha + selected.anchor,
      path: selected.name, filename: selected.name, html: core.validateHtml(await raw.data.text()) };
  }

  function request(origin, message, signal) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const port = chrome.tabs.connect(origin, { name: 'preview-source', frameId: 0 });
      let settled = false;
      function done(value, error) {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', cancel);
        port.disconnect();
        if (error) reject(error);
        else resolve(value);
      }
      const cancel = () => done(null, signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      port.onDisconnect.addListener(() => {
        // No receiver after extension reload or when the original tab was closed.
        void chrome.runtime.lastError;
        if (!settled) log('source.fallback', { via: 'fetch', reason: 'port' });
        done(null);
      });
      port.onMessage.addListener(({ result, error, reason, stage, shape, candidates }) => {
        if (!settled && error === 'access') log('source.fallback', { via: 'fetch', reason: 'access' });
        if (!error || error === 'access') { done(result, null); return; }
        const failureError = Error(error);
        failureError.reason = reason;
        failureError.stage = stage;
        failureError.shape = shape;
        failureError.candidates = candidates;
        done(result, failureError);
      });
      port.postMessage(message);
    });
  }
  /** Prefer the signed-in tab and fall back to host-authorized fetch if it has closed. */
  async function load(value, origin, initial, signal) {
    let via = 'fetch';
    try {
      const page = core.parseBlobUrl(value);
      if (!page) throw Error('unavailable');
      if (page.gist) {
        via = 'gist';
        const result = await getGist(page, signal);
        log('source.loaded', { via: 'gist' });
        return result;
      }
      via = 'port';
      const source = await request(origin, { type: 'SOURCE', url: page.sourceUrl, initial }, signal);
      signal.throwIfAborted();
      if (!source) {
        via = 'fetch';
        const result = await core.fetchSource(page.sourceUrl, signal);
        log('source.loaded', { via: 'fetch' });
        noteSource(result);
        return result;
      }
      // Never accept a fetch base from a content script.
      if (!core.SHA.test(source.sha) || !page.target.endsWith('/' + source.path) ||
          (review.pinned(page) && page.target !== source.sha + '/' + source.path)) {
        throw failure('incomplete', 'validation', 'validation');
      }
      const { sha, path } = source;
      const result = { ...page, sha, path, html: core.validateHtml(source.html),
        pinned: page.base + '/blob/' + sha + '/' + core.encodePath(path),
        rawRoot: 'https://raw.githubusercontent.com/' + page.owner + '/' + page.repo + '/' + sha + '/' };
      log('source.loaded', { via: 'tab' });
      noteSource(source);
      return result;
    } catch (error) {
      const code = errorCode(error);
      if (code !== 'aborted') {
        const detail = errorDetail(error);
        const fallback = via === 'port' ? 'port' : 'fetch';
        log('source.error', { code, reason: detail.reason || fallback, stage: detail.stage || fallback,
          shape: detail.shape, candidates: detail.candidates });
      }
      throw error;
    }
  }
  /** Check the original PR, never a URL supplied by previewed content. */
  async function checkRevision({ pr, origin }, signal) {
    const head = await request(origin, { type: 'PR_HEAD', pr }, signal);
    signal.throwIfAborted();
    return core.SHA.test(head) ? head : core.checkRevision(pr, signal);
  }
  /** Fetch immutable diff headers only after an explicit file discovery request. */
  async function discover({ origin, pr, revision, base }, signal) {
    const message = { type: 'DIFF', pr, revision, base };
    const result = await request(origin, message, signal) || await review.diffFiles(message, signal);
    const valid = (url, sha) => {
      const page = core.parseBlobUrl(url);
      return page && !page.gist && page.base === pr.split('/pull/')[0] && core.splitTarget(page).revision === sha;
    };
    if (!Array.isArray(result.files) || result.files.length > 100 || result.files.some(item =>
      !valid(item.url, item.change === 'deleted' ? base : revision) || (item.before && !valid(item.before, base)))) throw Error('incomplete');
    return result;
  }
  globalThis.previewSource = { load, gistOrigins, checkRevision, discover };
})();
