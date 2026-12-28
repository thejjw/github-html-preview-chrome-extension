// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// This file runs only in the privileged preview, never inside repository HTML.
(() => {
  'use strict';
  const { encodePath, download, SHA } = GitHubHtmlPreview;
  const types = {
    css: 'text/css', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf'
  };

  /** A per-render budget; all paths are relative to one immutable repository. */
  globalThis.assetReader = function (file, signal, progress) {
    const cache = new Map();
    let remaining = 12 * 1024 * 1024;
    return async function readAsset(path, css) {
      if (file.gist || !SHA.test(file.sha) || typeof path !== 'string' || path.length > 1024 ||
          /[\\%?#\x00-\x1f]/.test(path) || path.split('/').some(s => !s || s === '..' || s === '.')) throw Error();
      const ext = path.split('.').pop().toLowerCase();
      if (!Object.hasOwn(types, ext) || (ext === 'css') !== css) throw Error();
      if (cache.has(path)) return cache.get(path);
      if (cache.size >= 48 || remaining <= 0) throw Error();
      async function load() {
        const encoded = encodePath(path);
        const request = file.base + '/raw/' + file.sha + '/' + encoded;
        const { data, url, type } = await download(request, signal, css ? 512 * 1024 : 4 * 1024 * 1024,
          size => {
            remaining -= size;
            if (remaining < 0) throw Error('large');
            progress();
          });
        // Private Raw redirects can carry a temporary token. Never forward that URL.
        if (decodeURIComponent(url.origin + url.pathname) !== decodeURIComponent(file.rawRoot + encoded) ||
            /text\/html/i.test(type) || !data.size) throw Error();
        if (css) return data.text();
        const reader = new FileReader();
        return new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(data.slice(0, data.size, types[ext]));
        });
      }
      const pending = load();
      cache.set(path, pending);
      return pending;
    };
  };
})();
