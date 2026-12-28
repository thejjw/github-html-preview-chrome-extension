// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  // Resolve against a synthetic site root: /images and ../images cannot change repository.
  function relative(value, path) {
    if (!value || /^(?:[a-z][\w+.-]*:|\/\/|#)|\\/i.test(value)) return null;
    try {
      const url = new URL(value, 'https://repo.invalid/' + GitHubHtmlPreview.encodePath(path));
      if (url.origin !== 'https://repo.invalid') return null;
      return { path: decodeURIComponent(url.pathname.slice(1)), suffix: url.search + url.hash, hash: url.hash };
    } catch { return null; }
  }

  /** Walk CSS strings, comments, imports and URL functions without splitting on semicolons. */
  async function rewriteCss(text, resolve) {
    const tokens = /\/\*[\s\S]*?\*\/|(@import\s*)?(?:url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|((?:\\.|[^)'"\\])*))\s*\)|"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')/gi;
    let result = '', offset = 0;
    for (const match of text.matchAll(tokens)) {
      const [token, prefix, a, b, c, d, e] = match;
      if (!prefix && !/^url\(/i.test(token)) continue;
      const value = (a ?? b ?? c ?? d ?? e).trim().replace(/\\([ '"()])/g, '$1');
      if (!value || value.startsWith('#') || /^(data|blob):/i.test(value)) continue;
      const url = await resolve(value, Boolean(prefix));
      result += text.slice(offset, match.index) + (prefix ? '@import ' : '') + 'url("' + (url || 'data:,').replace(/["\\\n\r<>]/g, encodeURIComponent) + '")';
      offset = match.index + token.length;
    }
    return result + text.slice(offset);
  }

  /** URLs in srcset can themselves contain commas (notably data URLs). */
  async function srcset(text, resolve) {
    const output = [];
    for (const match of text.matchAll(/(\S+)(?:\s+([\d.]+[wx]))?/gi)) {
      const candidate = match[1].replace(/^,+|,+$/g, '');
      if (!candidate) continue;
      const url = await resolve(candidate, false);
      if (url) output.push(url + (match[2] ? ' ' + match[2] : ''));
    }
    return output.join(', ');
  }

  /** Limit both download fanout and expansion of repeated stylesheet imports. */
  function resources(file, mode, get, fail) {
    let characters = 32 * 1024 * 1024, references = 512;
    const cache = new Map();
    function resolver(path, ancestors = []) {
      return async (input, css = false) => {
        const value = input.trim();
        if (!value || /\.eot(?:[?#]|$)/i.test(value)) return '';
        if (/^(data:|blob:|#)/i.test(value)) return value;
        if (mode === 'local') return '';
        const part = relative(value, path);
        if (mode === 'active') {
          if (part && file.rawRoot) return file.rawRoot + GitHubHtmlPreview.encodePath(part.path) + part.suffix;
          const https = value.replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://');
          if (/^https:\/\//i.test(https)) return https;
          if (value) fail('asset', value);
          return '';
        }
        if (!part || file.gist || --references < 0 || ancestors.length >= 6 || ancestors.includes(part.path)) {
          fail(css ? 'css' : 'asset', value);
          return '';
        }
        try {
          const key = (css ? 'css:' : 'asset:') + part.path;
          if (!cache.has(key)) {
            let data = await get(part.path, css);
            if (css) {
              const body = await rewriteCss(data, resolver(part.path, [...ancestors, part.path]));
              data = 'data:text/css;charset=utf-8,' + encodeURIComponent(body);
            }
            cache.set(key, data);
          }
          const result = cache.get(key);
          characters -= result.length;
          if (characters < 0) throw Error();
          return result + part.hash;
        } catch { fail(css ? 'css' : 'asset', part.path); return ''; }
      };
    }
    return resolver(file.path);
  }
  globalThis.previewResources = { relative, rewriteCss, srcset, resources };
})();
