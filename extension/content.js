// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview, t = previewMessage;
  const marker = 'data-local-html-preview';
  let scheduled = false;
  let previous = '', shared = '';
  let diff;

  async function open(url, before, button) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'OPEN', url, before,
        files: diff ? [...diff.rows.values()] : [], revision: diff?.head, base: diff?.base });
      if (!result?.ok) throw Error();
    } catch {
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

  function reconcile() {
    scheduled = false;
    if (previous !== location.pathname) {
      previous = location.pathname;
      document.querySelectorAll('[' + marker + ']').forEach(el => el.remove());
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
            try { result = core.extractSource(texts, page); } catch { /* Fetch fresh after a soft navigation. */ }
          }
          response = { result: result || await core.fetchSource(page.sourceUrl, signal) };
        }
      } catch (error) {
        const code = signal.reason?.message || error.message;
        response = { error: ['timeout','large','empty','binary','incomplete','unavailable','prFailed'].includes(code) ? code : 'access' };
      } finally { clearTimeout(timer); }
      if (!signal.aborted || response.error === 'timeout') {
        try { port.postMessage(response); } catch { /* The caller closed while parsing. */ }
      }
    }
    port.onMessage.addListener(accept);
  });
})();
