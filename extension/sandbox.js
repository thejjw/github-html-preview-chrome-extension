// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const { relative, rewriteCss, srcset, resources } = previewResources;
  const send = data => parent.postMessage(data, '*');
  const waiting = new Map();
  let inner, documentUrl, sequence = 0, started = false;

  // Only our parser asks for files. The inner document has no asset request channel.
  function get(path, css, original) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      waiting.set(id, ({ value, error }) => error ? reject(Error(error)) : resolve(value));
      send({ type: 'ASSET', path, css, id, original: original.split(/[?#]/)[0].slice(0, 300) });
    });
  }

  // Installed only in explicitly executable previews. Reports are untrusted UI hints.
  function report() {
    const send = data => parent.postMessage(data, '*');
    addEventListener('error', event => {
      const node = event.target;
      if (!(node instanceof Element)) return;
      const url = node.currentSrc || node.src || node.href || node.poster;
      if (typeof url === 'string' && /^https:/i.test(url)) send({ type: 'FAIL', kind: node.localName, url });
    }, true);
    let applying = false;
    addEventListener('scroll', () => {
      const extent = document.documentElement.scrollHeight - innerHeight;
      if (extent > 0 && !applying) send({ type: 'SCROLL', fraction: scrollY / extent });
    }, { passive: true });
    addEventListener('message', e => {
      if (e.source !== parent || e.data?.type !== 'SYNC') return;
      applying = true;
      scrollTo({ top: e.data.fraction * (document.documentElement.scrollHeight - innerHeight), behavior: 'instant' });
      requestAnimationFrame(() => requestAnimationFrame(() => { applying = false; }));
    });
  }

  async function prepare({ html, file, mode }) {
    const active = mode === 'active';
    const xhtml = /\.xhtml$/i.test(file.path);
    const doc = new DOMParser().parseFromString(html, xhtml ? 'application/xhtml+xml' : 'text/html');
    if (!doc.head || !doc.body || doc.querySelector('parsererror')) throw Error('invalid');
    const base = doc.querySelector('base[href]')?.getAttribute('href')?.trim();
    if (base) {
      const target = relative(base, file.path, file.site);
      if (target) file.documentBase = target.path;
      else file.ignoredBase = true;
    }
    const metadata = describeDocument(doc, file, !active);
    const issues = new Set();
    const fail = (kind, url, reason = 'missing') => {
      if (!url || issues.size >= 100 || issues.has(url)) return;
      issues.add(url);
      send({ type: 'FAIL', kind, url: url.slice(0, 1024), reason });
    };
    const resolve = resources(file, mode, get, fail);
    const links = new Map(), external = new Set(), sources = new Set();
    const skipped = mode === 'local' && (doc.querySelector('script,link[rel=stylesheet]') !== null ||
      [...doc.querySelectorAll('img[src],img[srcset]')].some(node => !/^(data:|blob:)/i.test(node.getAttribute('src') || '')));
    doc.querySelectorAll('base,object,embed,portal,frame,frameset,meta[http-equiv]').forEach(n => n.remove());
    for (const embedded of doc.querySelectorAll('iframe')) {
      if (!active || !embedded.hasAttribute('srcdoc')) embedded.remove();
      else embedded.removeAttribute('src');
    }
    if (!active) {
      for (const script of doc.querySelectorAll('script[src]')) fail('script', script.getAttribute('src'), 'scriptsOff');
      doc.querySelectorAll('script,audio,video,track,svg animate,svg set').forEach(n => n.remove());
      for (const form of doc.querySelectorAll('form')) form.replaceWith(...form.childNodes);
      for (const node of doc.querySelectorAll('*')) {
        for (const attr of [...node.attributes]) {
          if (/^on|^(?:ping|target|formaction|action|download)$/i.test(attr.name)) node.removeAttributeNode(attr);
          if (attr.name === 'xlink:href' && !attr.value.startsWith('#')) {
            if (node.localName === 'image') node.setAttribute('href', attr.value);
            node.removeAttributeNode(attr);
          }
        }
      }
    }
    for (const node of doc.querySelectorAll('a,area')) {
      const value = (node.getAttribute('href') || '').trim();
      if (value.startsWith('#')) continue;
      node.removeAttribute('href');
      if (!value || (active && /^javascript:/i.test(value))) continue;
      const target = relative(value, file.documentBase ?? file.path, file.site);
      let hint = file.disabledHint;
      if (target && !file.gist && target.path.length < 1024) {
        const path = target.path + (target.directory ? 'index.html' : '');
        const key = path + target.hash;
        if (GitHubHtmlPreview.HTML.test(path) && (links.has(key) || links.size < 100)) {
          links.set(key, { path, hash: target.hash.slice(0, 600), guess: target.directory });
          hint = file.linkHint;
        } else if (!GitHubHtmlPreview.HTML.test(path) && sources.size < 50) sources.add(path);
      } else if (/^https:\/\//i.test(value) && (external.has(value) || external.size < 50)) {
        external.add(value);
        hint = file.externalHint;
      }
      if (!node.hasAttribute('title')) node.setAttribute('title', hint);
      if (hint !== file.disabledHint) node.setAttribute('data-preview-link', '');
    }
    const work = [];
    async function rewrite(node, name, css = false) {
      const value = await resolve(node.getAttribute(name), css);
      if (value) node.setAttribute(name, value);
      else if (css) node.remove();
      else node.removeAttribute(name);
    }
    for (const node of doc.querySelectorAll('link')) {
      if (!node.relList?.contains('stylesheet') || !node.hasAttribute('href')) node.remove();
      else work.push(rewrite(node, 'href', true));
    }
    if (mode !== 'local') {
      for (const node of doc.querySelectorAll('style')) work.push(rewriteCss(node.textContent, resolve).then(css => { node.textContent = css; }));
      for (const node of doc.querySelectorAll('[style]')) work.push(rewriteCss(node.getAttribute('style'), resolve).then(css => node.setAttribute('style', css)));
    }
    // Reserve the bounded asset budget for style dependencies before image fanout.
    await Promise.all(work);
    work.length = 0;
    for (const [selector, name] of [
      ['img,script,audio,video,source,track,input', 'src'], ['video', 'poster'], ['image,use', 'href']
    ]) {
      for (const node of doc.querySelectorAll(selector)) if (node.hasAttribute(name)) work.push(rewrite(node, name));
    }
    for (const node of doc.querySelectorAll('source[srcset],img[srcset]')) {
      work.push(srcset(node.getAttribute('srcset'), resolve).then(value => {
        if (value) node.setAttribute('srcset', value);
        else node.removeAttribute('srcset');
      }));
    }
    await Promise.all(work);
    const create = tag => doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
    const hints = create('style');
    hints.textContent = '@layer previewHints{:where([data-preview-link]){color:LinkText;text-decoration:underline;cursor:help}}';
    doc.head.prepend(hints);
    const csp = create('meta');
    csp.setAttribute('http-equiv', 'Content-Security-Policy');
    csp.setAttribute('content', active
      ? "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: data: blob:; style-src 'unsafe-inline' https:; img-src https: data: blob:; font-src https: data: blob:; media-src https: data: blob:; frame-src 'self'; connect-src https: wss: data: blob:; form-action 'none'; base-uri 'none'"
      : "default-src 'none'; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data: blob:; form-action 'none'; base-uri 'none'");
    doc.head.prepend(csp);
    if (active) {
      const reporter = create('script');
      reporter.textContent = '(' + report.toString() + ')()';
      csp.after(reporter);
    }
    inner = document.createElement('iframe');
    inner.title = file.path;
    inner.setAttribute('sandbox', active ? 'allow-scripts' : '');
    inner.referrerPolicy = 'no-referrer';
    if (xhtml) {
      const xml = new XMLSerializer().serializeToString(doc.documentElement);
      const url = URL.createObjectURL(new Blob([xml], { type: 'application/xhtml+xml' }));
      documentUrl = url;
      inner.src = url;
    } else {
      documentUrl = 'about:srcdoc';
      inner.srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;
    }
    const ready = () => send({ type: 'READY', links: [...links.values()], sources: [...sources], external: [...external], skipped, metadata });
    if (!active) inner.addEventListener('load', ready, { once: true });
    document.body.replaceChildren(inner);
    if (active) ready();
  }

  addEventListener('message', event => {
    const data = event.data;
    if (event.source === parent) {
      if (data?.type === 'RENDER' && !started) {
        started = true;
        prepare(data).catch(() => send({ type: 'INVALID' }));
      } else if (data?.type === 'RESOURCE' && waiting.has(data.id)) {
        waiting.get(data.id)(data);
        waiting.delete(data.id);
      } else if (data?.type === 'JUMP' && inner?.getAttribute('sandbox') === '') {
        inner.contentWindow.location.replace(documentUrl + '#' + encodeURIComponent(data.id));
      } else if (data?.type === 'SYNC') inner?.contentWindow.postMessage(data, '*');
    } else if (inner && event.source === inner.contentWindow) {
      if (data?.type === 'FAIL' && typeof data.url === 'string' && typeof data.kind === 'string') {
        send({ type: 'FAIL', url: data.url.slice(0, 2048), kind: data.kind.slice(0, 30) });
      } else if (data?.type === 'SCROLL' && Number.isFinite(data.fraction)) {
        send({ type: 'SCROLL', fraction: Math.max(0, Math.min(1, data.fraction)) });
      }
    }
  });
  send({ type: 'BOOT' });
})();
