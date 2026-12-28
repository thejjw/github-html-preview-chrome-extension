// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview;
  const gistOrigins = ['https://gist.github.com/*', 'https://gist.githubusercontent.com/*'];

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
      const archive = tail.match(/^\/archive\/([a-f0-9]{40})\.zip$/i);
      if (archive) sha ||= archive[1];
      const raw = tail.match(/^\/raw\/([a-f0-9]{40})\/([^/?#]+)$/i);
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

  /** Prefer the signed-in tab and fall back to host-authorized fetch if it has closed. */
  async function load(value, origin, initial, signal) {
    const page = core.parseBlobUrl(value);
    if (!page) throw Error('unavailable');
    if (page.gist) return getGist(page, signal);
    const source = await chrome.tabs.sendMessage(origin, { type: 'SOURCE', url: page.sourceUrl, initial },
      { frameId: 0 }).catch(() => null);
    signal.throwIfAborted();
    if (!source) return core.fetchSource(page.sourceUrl, signal);
    // Never accept a fetch base from a content script.
    if (!core.SHA.test(source.sha) || !page.target.endsWith('/' + source.path)) throw Error('incomplete');
    const { sha, path } = source;
    return { ...page, sha, path, html: core.validateHtml(source.html),
      pinned: page.base + '/blob/' + sha + '/' + core.encodePath(path),
      rawRoot: 'https://raw.githubusercontent.com/' + page.owner + '/' + page.repo + '/' + sha + '/' };
  }
  /** Check the original PR, never a URL supplied by previewed content. */
  async function checkRevision({ pr, origin }, signal) {
    const head = await chrome.tabs.sendMessage(origin, { type: 'PR_HEAD', pr }, { frameId: 0 }).catch(() => null);
    signal.throwIfAborted();
    return core.SHA.test(head) ? head : core.checkRevision(pr, signal);
  }
  globalThis.previewSource = { load, gistOrigins, checkRevision };
})();
