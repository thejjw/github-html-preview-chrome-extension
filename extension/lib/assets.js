// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// This module runs only in the privileged preview, never inside repository HTML.
(() => {
  'use strict';
  const { encodePath, download, SHA } = GitHubHtmlPreview;
  const types = {
    css: 'text/css', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf'
  };

  // One queue across both panes. Reserve work in discovery order; prioritize CSS.
  const queue = [[], []];
  let running = 0;
  function pump() {
    while (running < 4) {
      const job = queue[0].shift() || queue[1].shift();
      if (!job) return;
      if (job.signal.aborted) { job.reject(job.signal.reason); continue; }
      running++;
      job.load().then(job.resolve, job.reject).finally(() => { running--; pump(); });
    }
  }

  // Successful original bytes only. Keep the cache scoped to live repository panes.
  const bytes = new Map(), limit = 16 * 1024 * 1024;
  let used = 0, epoch = 0;
  const scope = file => file.base + '@' + file.sha;
  function drop(key) {
    used -= bytes.get(key).data.size;
    bytes.delete(key);
  }
  globalThis.retainAssets = function (views) {
    const live = new Set(views.filter(v => v.mode === 'repo').map(v => scope(v.file)));
    epoch++;
    for (const [key, item] of bytes) if (!live.has(item.scope)) drop(key);
  };
  function store(key, file, data) {
    if (bytes.has(key)) drop(key);
    while (used + data.size > limit || bytes.size >= 128) drop(bytes.keys().next().value);
    used += data.size;
    bytes.set(key, { scope: scope(file), data });
  }
  /** One immutable repository and bounded cache per render. Never cache rewritten CSS. */
  globalThis.assetReader = function (file, signal, progress, fresh = false, fingerprints) {
    const generation = epoch;
    const cache = new Map();
    let remaining = 12 * 1024 * 1024;
    return async function readAsset(path, css) {
      signal.throwIfAborted();
      if (file.gist || !SHA.test(file.sha) || typeof path !== 'string' || path.length > 1024 ||
          /[\\%?#\x00-\x1f]/.test(path) || path.split('/').some(s => !s || s === '..' || s === '.')) throw Error('unsupported');
      const ext = path.split('.').pop().toLowerCase();
      if (!Object.hasOwn(types, ext) || (ext === 'css') !== css) throw Error('unsupported');
      if (cache.has(path)) return cache.get(path);
      if (cache.size >= 48 || remaining <= 0) throw Error('budget');
      async function convert(data) {
        // Compare original bytes, not the data URLs or revision-dependent rewritten CSS.
        if (fingerprints) {
          const digest = await crypto.subtle.digest('SHA-256', await data.arrayBuffer());
          signal.throwIfAborted();
          fingerprints.set(path, Array.from(new Uint8Array(digest)).join('.'));
        }
        if (css) return data.text();
        const reader = new FileReader();
        return new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(data.slice(0, data.size, types[ext]));
        });
      }
      async function load() {
        if (remaining <= 0) throw Error('budget');
        const key = scope(file) + '/' + path;
        const hit = !fresh && bytes.get(key);
        if (hit) {
          remaining -= hit.data.size;
          if (remaining < 0) throw Error('budget');
          progress(0, path, hit.data.size);
          return convert(hit.data);
        }
        const encoded = encodePath(path);
        const request = file.base + '/raw/' + file.sha + '/' + encoded;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel, { once: true });
        let timer, response;
        function charge(size) {
          clearTimeout(timer);
          remaining -= size;
          if (remaining < 0) throw Error('budget');
          progress(size, path);
          timer = setTimeout(() => controller.abort(Error('timeout')), 20000);
        }
        try {
          charge(0);
          response = await download(request, controller.signal, css ? 512 * 1024 : 4 * 1024 * 1024, charge);
        } catch (error) {
          // A stalled response body may reject with AbortError instead of our timeout.
          controller.signal.throwIfAborted();
          throw error;
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
        }
        const { data, url, type } = response;
        // Private Raw redirects can carry a temporary token. Never forward that URL.
        if (decodeURIComponent(url.origin + url.pathname) !== decodeURIComponent(file.rawRoot + encoded)) throw Error('redirect');
        if (/text\/html/i.test(type) || (!css && !data.size)) throw Error('missing');
        if (!signal.aborted && generation === epoch) store(key, file, data);
        return convert(data);
      }
      const pending = new Promise((resolve, reject) => {
        queue[css ? 0 : 1].push({ load, signal, resolve, reject });
        pump();
      });
      cache.set(path, pending);
      return pending;
    };
  };
})();
