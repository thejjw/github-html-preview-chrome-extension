// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  // A site is a virtual directory on one pinned revision. Never interpret a base as a host.
  function relative(value, path, site = {}) {
    if (!value || /^(?:[a-z][\w+.-]*:|\/\/|#)|\\/i.test(value) || /%(?:2f|5c|25|2e)/i.test(value.split(/[?#]/)[0])) return null;
    try {
      const root = site.root || '', prefix = site.prefix || '';
      if (root && !path.startsWith(root)) return null;
      const url = new URL(value, 'https://repo.invalid/' + GitHubHtmlPreview.encodePath(path.slice(root.length)));
      if (url.origin !== 'https://repo.invalid') return null;
      let dest = decodeURIComponent(url.pathname.slice(1));
      if (value.startsWith('/') && prefix && (dest === prefix || dest.startsWith(prefix + '/'))) dest = dest.slice(prefix.length + 1);
      return { path: root + dest, suffix: url.search + url.hash, hash: url.hash, directory: url.pathname.endsWith('/') };
    } catch { return null; }
  }

  /** Walk CSS strings, comments, imports and URL functions without splitting on semicolons. */
  async function rewriteCss(text, resolve) {
    // Modern Chrome prefers WOFF2. Keep alternate sources if that file fails.
    if (resolve.repository) {
      const fonts = /@font-face\s*\{[^{}]*\}/gi;
      let result = '', start = 0;
      for (const match of text.matchAll(fonts)) {
        const rule = match[0];
        const preferred = rule.match(/url\(\s*['"]?([^'")\s]+\.woff2(?:[?#][^'")\s]*)?)['"]?\s*\)/i);
        if (!preferred || /data:/i.test(rule) || !relative(preferred[1], 'font.css')) continue;
        const loaded = await resolve(preferred[1]);
        if (!loaded) continue;
        result += text.slice(start, match.index) + rule.replace(/(\bsrc\s*:)[^;}]+;?/gi, () => 'src:url("' + loaded + '") format("woff2");');
        start = match.index + rule.length;
      }
      text = result + text.slice(start);
    }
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
    const downloads = new Map();
    function resolver(path, ancestors = []) {
      const resolve = async (input, css = false) => {
        const value = input.trim();
        if (!value || /\.eot(?:[?#]|$)/i.test(value)) return '';
        if (/^(data:|blob:|#)/i.test(value)) return value;
        if (mode === 'local') {
          fail(css ? 'css' : 'asset', value, 'blocked');
          return '';
        }
        const part = relative(value, path, file.site);
        if (mode === 'active') {
          if (part && file.rawRoot) return file.rawRoot + GitHubHtmlPreview.encodePath(part.path) + part.suffix;
          const https = value.replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://');
          if (/^https:\/\//i.test(https)) return https;
          if (value) fail('asset', value);
          return '';
        }
        if (!part || file.gist || --references < 0 || ancestors.length >= 6 || ancestors.includes(part.path)) {
          fail(css ? 'css' : 'asset', value, part ? 'budget' : 'blocked');
          return '';
        }
        try {
          const key = (css ? 'css:' : 'asset:') + part.path;
          // Two concurrent stylesheets may import each other. Memoize bytes only.
          if (!downloads.has(key)) downloads.set(key, get(part.path, css, value));
          let result = await downloads.get(key);
          if (css) {
            file.inspectCss?.(result);
            const body = await rewriteCss(result, resolver(part.path, [...ancestors, part.path]));
            result = 'data:text/css;charset=utf-8,' + encodeURIComponent(body);
          }
          characters -= result.length;
          if (characters < 0) throw Error('budget');
          return result + part.hash;
        } catch (error) {
          fail(css ? 'css' : 'asset', part.path, error.message || 'missing');
          return '';
        }
      };
      resolve.repository = mode === 'repo';
      return resolve;
    }
    return resolver(file.documentBase ?? file.path);
  }
  globalThis.previewResources = { relative, rewriteCss, srcset, resources };
})();
