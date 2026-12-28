// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview, t = previewMessage;
  const marker = 'data-local-html-preview';
  let scheduled = false;
  let previous = '', shared = '';
  let discovered = [], revision = '';

  async function open(url, before, button) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'OPEN', url, before, files: discovered, revision });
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
    discovered = [];
    revision = '';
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
      // GitHub supplies the actual diff range, which can differ from the current base tip.
      const toc = document.querySelector('details-menu[src*="/show_toc?"]');
      const range = toc && new URL(toc.getAttribute('src'), location.origin).searchParams;
      const base = range?.get('sha1'), head = range?.get('sha2');
      if (core.SHA.test(head)) revision = head;
      const repo = location.origin + '/' + location.pathname.split('/').slice(1, 3).join('/');
      for (const file of document.querySelectorAll('.js-file, [data-file-path], [data-testid="diff-file"]')) {
        const header = file.querySelector('.file-header, [data-testid="file-header"], [data-testid="diff-file-header"]');
        if (!header) continue;
        const path = header.dataset.path || file.dataset.filePath || file.dataset.tagsearchPath;
        const link = Array.from(header.querySelectorAll('a[href*="/blob/"]')).find(a => {
          const parsed = core.parseBlobUrl(a.href);
          return path && parsed?.target?.slice(41) === path && core.SHA.test(parsed.target.slice(0, 40));
        });
        const parent = header.querySelector('.file-info') || header;
        const previousPath = header.dataset.oldPath || file.dataset.oldPath || path;
        const original = core.SHA.test(base) && previousPath && repo + '/blob/' + base + '/' + core.encodePath(previousPath);
        const removed = header.dataset.fileDeleted === 'true';
        const added = header.dataset.fileAdded === 'true';
        const url = removed && original ? original : link?.href;
        if (!url || !core.parseBlobUrl(url)) continue;
        const before = !removed && !added && original && core.parseBlobUrl(url).target.startsWith(head + '/') ? original : '';
        attach(parent, url, before);
        if (discovered.length < 100 && !discovered.some(item => item.url === url)) {
          const change = removed ? 'deleted' : added ? 'added' : previousPath !== path ? 'renamed' :
            header.dataset.fileModified === 'true' ? 'modified' : '';
          discovered.push({ url, before, change });
        }
      }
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

  // Same-origin fallback when Chrome blocks cookies in extension-initiated requests.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (!sender.url?.startsWith(chrome.runtime.getURL('preview.html?'))) return;
    if (message.type === 'PR_HEAD' && core.pullRequest(message.pr)) {
      core.checkRevision(message.pr, AbortSignal.timeout(10000)).then(reply, () => reply(null));
      return true;
    }
    if (message.type !== 'SOURCE') return;
    const page = core.parseBlobUrl(message.url);
    if (!page || page.gist) return;
    if (message.initial && page.sourceUrl === core.parseBlobUrl(location.href)?.sourceUrl) {
      const texts = Array.from(document.querySelectorAll('script[data-target="react-app.embeddedData"]'), node => node.textContent);
      try { reply(core.extractSource(texts, page)); return; } catch { /* Fall through to a fresh response. */ }
    }
    core.fetchSource(message.url, AbortSignal.timeout(18000)).then(reply, () => reply(null));
    return true;
  });
})();
