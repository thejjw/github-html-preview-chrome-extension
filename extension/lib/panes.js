// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const t = preferences.message;
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const allowed = new Set(['scriptsOff', 'blocked', 'unsupported', 'budget', 'redirect', 'missing', 'assetLarge', 'permission', 'timeout', 'access']);
  const frames = new Map();

  /** Scope readiness and resource replies to one iframe lifetime. */
  function create(file, mode, side, signal, progress, onChange, onScroll, site, fresh) {
    const section = document.createElement('section');
    const band = document.getElementById('pane').content.firstElementChild.cloneNode(true);
    preferences.translate(band);
    band.querySelector('[value=repo]').title = t('repoHint');
    const sheet = document.createElement('div'), canvas = document.createElement('div');
    const frame = document.createElement('iframe'), grip = document.createElement('div');
    frame.setAttribute('sandbox', 'allow-scripts');
    section.className = 'preparing';
    section.inert = true;
    sheet.className = 'sheet';
    canvas.className = 'canvas';
    grip.title = t('resize');
    grip.className = 'grip';
    frame.title = t(side) + ' · ' + file.path;
    frame.src = mode === 'active' ? 'active.html' : 'sandbox.html';
    canvas.append(frame);
    sheet.append(canvas, grip);
    section.append(sheet);
    document.getElementById('panes').append(section);
    const win = frame.contentWindow;
    let resolve, reject, timer, started, read, seen = 0, bytes = 0, done = 0;
    const sizes = new Map(), cached = new Map(), originals = new Map();
    const ready = new Promise((yes, no) => { resolve = yes; reject = no; });
    const entries = new Map(), fingerprints = new Map();
    const view = { section, band, canvas, sheet, frame, grip, file, mode, side, ready, entries, dispose, send, site,
      fingerprints,
      get transferred() { return bytes; },
      metadata: null, get count() { return [...entries.values()].filter(item => !['loaded','blocked','scriptsOff'].includes(item.state)).length; } };
    function send(data) { win.postMessage(data, '*'); }
    function dispose() {
      clearTimeout(timer);
      frames.delete(win);
      section.remove();
      band.remove();
      reject(new DOMException('Canceled', 'AbortError'));
      signal.removeEventListener('abort', dispose);
    }
    signal.addEventListener('abort', dispose, { once: true });
    function pulse(size = 0, path, reused) {
      if (reused !== undefined) cached.set(path, reused);
      clearTimeout(timer);
      bytes += size;
      if (path) sizes.set(path, (sizes.get(path) || 0) + size);
      if (seen) progress({ bytes, done, seen });
      // Queued downloads have their own timeout, starting when admitted to the pool.
      if (seen === done) timer = setTimeout(() => reject(Error('timeout')), 30000);
    }
    function record(name, state, size) {
      if (!name || /^(?:data|blob):/i.test(name)) return;
      let safe = name.split(/[?#]/)[0].slice(0, 300);
      if (/^https?:/i.test(name)) {
        try { const url = new URL(name); safe = (url.origin + url.pathname).slice(0, 300); } catch { return; }
      }
      if (!safe || entries.size >= 120 || entries.get(safe)?.state === state) return;
      entries.set(safe, { name: safe, state, size, cached: cached.has(name), original: originals.get(name) });
      if (view.metadata && !view.updating) {
        view.updating = true;
        requestAnimationFrame(() => {
          view.updating = false;
          if (frames.has(win)) onChange(view);
        });
      }
    }
    if (mode === 'repo') read = assetReader(file, signal, pulse, fresh, fingerprints);
    pulse();
    frames.set(win, async data => {
      if (data?.type === 'BOOT' && !started) {
        started = true;
        const { path, gist, rawRoot, html } = file;
        send({ type: 'RENDER', html, mode, file: { path, gist, rawRoot, site,
          queryHidden: t('queryHidden'),
          linkHint: t('linkedHint'), externalHint: t('externalHint'), disabledHint: t('disabledHint') } });
      } else if (data?.type === 'ASSET' && read && data.id === seen + 1 && seen < 512) {
        seen++;
        pulse();
        try {
          originals.set(data.path, data.original);
          const value = await read(data.path, data.css);
          if (signal.aborted) return;
          record(data.path, 'loaded', cached.get(data.path) ?? sizes.get(data.path) ?? 0);
          send({ type: 'RESOURCE', id: data.id, value });
        } catch (error) {
          if (signal.aborted) return;
          const reason = error.message === 'large' ? 'assetLarge' : allowed.has(error.message) ? error.message : 'missing';
          send({ type: 'RESOURCE', id: data.id, error: reason });
        }
        done++;
        pulse();
      } else if (data?.type === 'READY' && !view.metadata) {
        clearTimeout(timer);
        read = null;
        Object.assign(view, { metadata: data.metadata, links: data.links, sources: data.sources, external: data.external, skipped: data.skipped });
        const values = [...entries.values()];
        log('preview.pane.ready', { mode,
          loaded: values.filter(item => item.state === 'loaded').length,
          cached: values.filter(item => item.state === 'loaded' && item.cached).length,
          failures: view.count });
        resolve(view);
      } else if (data?.type === 'INVALID') {
        log('preview.pane.invalid', { mode });
        reject(Error('invalid'));
      }
      else if (data?.type === 'FAIL' && typeof data.url === 'string') record(data.url, allowed.has(data.reason) ? data.reason : 'unknown');
      else if (data?.type === 'SCROLL' && mode === 'active' && !view.scrolling) {
        view.scrolling = true;
        requestAnimationFrame(() => {
          view.scrolling = false;
          if (frames.has(win)) onScroll(view, data.fraction);
        });
      }
    });
    return view;
  }

  window.addEventListener('message', event => frames.get(event.source)?.(event.data));
  globalThis.createPane = create;
})();
