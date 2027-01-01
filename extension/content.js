// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview, t = previewMessage;
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const errorCode = error => globalThis.GHPreviewLog?.code(error) ?? 'unknown';
  const marker = 'data-local-html-preview';
  let scheduled = false;
  let previous = '', shared = '';
  let diff;

  function pageKind() {
    if (core.parseBlobUrl(location.href)) return 'blob';
    if (/\/(pull\/\d+|commit\/|compare\/)/.test(location.pathname)) return 'diff';
    if (/^\/[^/]+\/[^/]+\/?(?:tree\/.*)?$/.test(location.pathname)) return 'listing';
    return 'other';
  }

  async function open(url, before, button) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'OPEN', url, before,
        files: diff ? [...diff.rows.values()] : [], revision: diff?.head, base: diff?.base, headRepo: diff?.headRepo });
      if (!result?.ok) throw Error('unavailable');
      log('content.open', { ok: true });
    } catch (error) {
      log('content.open', { ok: false, code: errorCode(error) });
      const notice = document.createElement('span');
      notice.setAttribute('role', 'alert');
      notice.textContent = t('unavailable');
      (button?.parentElement || document.body).append(notice);
      setTimeout(() => notice.remove(), 8000);
    } finally { if (button) button.disabled = false; }
  }

  function attach(parent, url, before, after) {
    if (!parent || !core.parseBlobUrl(url)) return;
    const existing = parent.querySelector('[' + marker + ']');
    const identity = url + '|' + (before || '');
    if (existing?.getAttribute(marker) === identity) return;
    existing?.remove();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm ml-1';
    button.setAttribute(marker, identity);
    button.textContent = t(before ? 'compare' : 'preview');
    const page = location.pathname;
    button.addEventListener('click', event => {
      if (event.isTrusted && location.pathname === page) open(url, before, button);
    });
    if (after) after.after(button);
    else parent.append(button);
  }

  // This entry point does not require an HTML file to be present in the diff.
  function pagePicker() {
    const existing = document.querySelector('[data-compare-page]');
    if (!diff?.base || !diff.head || !/^\/[^/]+\/[^/]+\/pull\/\d+\/(files|changes)$/.test(location.pathname)) {
      existing?.remove();
      return;
    }
    if (existing?.dataset.comparePage === diff.key) return;
    existing?.remove();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm';
    button.textContent = t('choosePage');
    const { key, head, base } = diff;
    button.dataset.comparePage = key;
    button.onclick = event => {
      if (!event.isTrusted || diff?.key !== key || !key.startsWith(location.pathname + location.search + ':')) return;
      const path = window.prompt(t('pagePath'), 'index.html')?.trim().replace(/^\//, '');
      if (!path) return;
      if (path.length > 1024 || !core.HTML.test(path) || /[\\?#\x00-\x1f]/.test(path) || path.split('/').some(s => !s || s === '.' || s === '..')) {
        window.alert(t('badPage'));
        return;
      }
      const repo = location.origin + '/' + location.pathname.split('/').slice(1, 3).join('/');
      const at = sha => repo + '/blob/' + sha + '/' + core.encodePath(path);
      const item = diff.rows.get(path) || { url: at(head), before: at(base) };
      if (!diff.rows.has(path) && diff.rows.size < 100) diff.rows.set(path, item);
      open(item.url, item.before, button);
    };
    const bar = document.querySelector('.pr-toolbar, [data-testid="diff-toolbar"], main, [role="main"]');
    (bar || document.body).prepend(button);
  }

  function reconcile() {
    scheduled = false;
    if (previous !== location.pathname) {
      if (previous) log('content.navigate', { page: pageKind() });
      previous = location.pathname;
      document.querySelectorAll('[' + marker + ']').forEach(el => el.remove());
      document.querySelector('[data-compare-page]')?.remove();
      shared = '';
    }
    const previousDiff = diff;
    diff = undefined;
    const page = core.parseBlobUrl(location.href);
    if (page) {
      const raw = document.querySelector('a[data-testid="raw-button"], a[data-testid="raw-file-button"], a[href*="/raw/"], #raw-url');
      if (raw) attach(raw.parentElement, page.sourceUrl, '', raw);
      if (/^#htmlpreview(?:\?|$)/.test(location.hash) && shared !== location.href) {
        shared = location.href;
        history.replaceState(history.state, '', location.pathname + location.search);
        open(shared);
      } else if (!location.hash) shared = '';
      return;
    }
    if (/\/(pull\/\d+|commit\/|compare\/)/.test(location.pathname)) {
      diff = discoverDiff(previousDiff, attach);
      pagePicker();
    } else {
      for (const cell of document.querySelectorAll('td.react-directory-row-name-cell-large-screen, td.react-directory-row-name-cell-small-screen, td.content')) {
        const link = cell.querySelector('a[href*="/blob/"]');
        if (link) attach(cell, link.href);
      }
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(reconcile, 60);
  }
  for (const event of ['turbo:load', 'turbo:render', 'soft-nav:end']) document.addEventListener(event, schedule);
  for (const event of ['popstate', 'hashchange']) window.addEventListener(event, schedule);
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  log('content.init', { page: pageKind() });
  schedule();

  // One port per request: closing the preview or canceling aborts the same-origin transfer.
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'preview-source' || !port.sender?.url?.startsWith(chrome.runtime.getURL('preview.html?'))) return;
    const controller = new AbortController();
    port.onDisconnect.addListener(() => controller.abort());
    async function accept(message) {
      port.onMessage.removeListener(accept);
      const { signal } = controller;
      const timer = setTimeout(() => controller.abort(Error('timeout')), 18000);
      const type = ['SOURCE', 'PR_HEAD', 'DIFF'].includes(message?.type) ? message.type : 'OTHER';
      let response;
      try {
        if (message.type === 'PR_HEAD') {
          response = { result: await core.checkRevision(message.pr, signal) };
        } else if (message.type === 'DIFF') {
          response = { result: await review.diffFiles(message, signal) };
        } else {
          const page = core.parseBlobUrl(message.url);
          if (!page || page.gist) throw Error('unavailable');
          let result;
          if (message.initial && page.sourceUrl === core.parseBlobUrl(location.href)?.sourceUrl) {
            const texts = Array.from(document.querySelectorAll('script[data-target="react-app.embeddedData"]'), n => n.textContent);
            try { result = core.extractSource(texts, page); }
            catch (error) { log('content.error', { area: 'extract', code: errorCode(error) }); /* Fetch fresh after a soft navigation. */ }
          }
          response = { result: result || await core.fetchSource(page.sourceUrl, signal) };
        }
      } catch (error) {
        const code = signal.reason?.message || error.message;
        const reason = ['timeout','large','empty','binary','incomplete','unavailable','prFailed'].includes(code) ? code : 'access';
        response = { error: reason, ...(globalThis.GHPreviewLog?.detail?.(error) || {}) };
      } finally { clearTimeout(timer); }
      const logCode = signal.aborted && response.error !== 'timeout' ? 'aborted' : response.error;
      log('content.source', { type, ok: !response.error, code: logCode });
      if (!signal.aborted || response.error === 'timeout') {
        try { port.postMessage(response); } catch (error) { log('content.error', { area: 'port', code: errorCode(error) }); /* The caller closed while parsing. */ }
      }
    }
    port.onMessage.addListener(accept);
  });
})();
