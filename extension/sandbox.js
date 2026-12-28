// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const { relative, rewriteCss, srcset, resources } = previewResources;
  const send = data => parent.postMessage(data, '*');
  let inner, waiting, started = false;

  // Only our parser asks for files. The inner document has no asset request channel.
  function get(path, css) {
    return new Promise((resolve, reject) => {
      waiting = value => value ? resolve(value) : reject();
      send({ type: 'ASSET', path, css });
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
    const fail = (kind, url) => send({ type: 'FAIL', kind, url });
    const resolve = resources(file, mode, get, fail);
    const links = new Set(), external = new Set();
    const skipped = mode === 'local' && (doc.querySelector('script,link[rel=stylesheet]') !== null ||
      [...doc.querySelectorAll('img[src],img[srcset]')].some(node => !/^(data:|blob:)/i.test(node.getAttribute('src') || '')));
    doc.querySelectorAll('base,object,embed,portal,frame,frameset,meta[http-equiv]').forEach(n => n.remove());
    for (const embedded of doc.querySelectorAll('iframe')) {
      if (!active || !embedded.hasAttribute('srcdoc')) embedded.remove();
      else embedded.removeAttribute('src');
    }
    if (!active) {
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
      const target = relative(value, file.path);
      if (target && !file.gist && GitHubHtmlPreview.HTML.test(target.path)) {
        if (links.size < 100) links.add(target.path);
        node.removeAttribute('href');
      } else {
        if (/^https:\/\//i.test(value) && external.size < 50) external.add(value);
        node.removeAttribute('href');
      }
    }
    for (const node of doc.querySelectorAll('link')) {
      if (mode === 'local' || !node.relList?.contains('stylesheet')) { node.remove(); continue; }
      const url = await resolve(node.getAttribute('href') || '', true);
      if (url) node.setAttribute('href', url);
      else node.remove();
    }
    for (const [selector, name] of [
      ['img,script,audio,video,source,track,input', 'src'], ['video', 'poster'], ['image,use', 'href']
    ]) {
      for (const node of doc.querySelectorAll(selector)) {
        if (!node.hasAttribute(name)) continue;
        const value = await resolve(node.getAttribute(name));
        if (value) node.setAttribute(name, value);
        else node.removeAttribute(name);
      }
    }
    for (const node of doc.querySelectorAll('source[srcset],img[srcset]')) {
      const value = await srcset(node.getAttribute('srcset'), resolve);
      if (value) node.setAttribute('srcset', value);
      else node.removeAttribute('srcset');
    }
    if (mode !== 'local') {
      for (const node of doc.querySelectorAll('style')) node.textContent = await rewriteCss(node.textContent, resolve);
      for (const node of doc.querySelectorAll('[style]')) node.setAttribute('style', await rewriteCss(node.getAttribute('style'), resolve));
    }
    const create = tag => doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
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
      inner.onload = () => URL.revokeObjectURL(url);
      inner.src = url;
    } else inner.srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;
    document.body.replaceChildren(inner);
    send({ type: 'READY', links: [...links], external: [...external], skipped });
  }

  addEventListener('message', event => {
    const data = event.data;
    if (event.source === parent) {
      if (data?.type === 'RENDER' && !started) {
        started = true;
        prepare(data).catch(() => send({ type: 'INVALID' }));
      } else if (data?.type === 'RESOURCE' && waiting) {
        const done = waiting;
        waiting = null;
        done(data.value);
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
