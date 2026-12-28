// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const core = GitHubHtmlPreview, t = previewMessage;
  const el = id => document.getElementById(id);
  const mode = el('mode'), panes = el('panes'), more = el('more'), choice = el('choice');
  const raw = { origins: ['https://raw.githubusercontent.com/*'] };
  const failures = new Set(), historyStack = [];
  const form = choice.querySelector('form');
  el('cancel').onclick = () => choice.close();
  let attempted;
  let session, current, before, controller, views = [], status = '', activeMode = 'local';
  document.documentElement.lang = t('lang');
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = t(node.dataset.text);
  for (const node of document.querySelectorAll('[data-label]')) {
    node.title = t(node.dataset.label);
    node.setAttribute('aria-label', node.title);
  }
  el('share').title = t('git');

  async function worker(type, fields = {}) {
    const result = await chrome.runtime.sendMessage({ type, ...fields });
    if (!result?.ok) throw Error('expired');
    return result.value;
  }

  function notice(message = '', retry = false) {
    status = message;
    const aside = document.querySelector('aside');
    aside.hidden = !message && !failures.size;
    aside.classList.toggle('warn', Boolean(failures.size || retry || activeMode === 'active'));
    el('notice').textContent = message ? t(message) : '';
    el('retry').hidden = !(retry || failures.size);
    el('gist').hidden = message !== 'gist';
    el('failures').parentElement.hidden = !failures.size;
  }

  function failure(kind, value) {
    const safe = String(value).split(/[?#]/)[0].slice(0, 240);
    if (failures.size >= 20 || failures.has(safe)) return;
    failures.add(safe);
    const item = document.createElement('li');
    item.textContent = kind + ': ' + safe;
    el('failures').append(item);
    notice(status);
  }

  function controls() {
    const file = current;
    const url = file?.pinned || session?.source;
    if (url) el('source').href = url;
    el('source').textContent = file?.filename || t('source');
    el('source').title = url || '';
    el('sha').textContent = file?.sha.slice(0, 8) || '';
    document.title = file ? file.filename + ' · ' + t('previewTitle') : t('previewTitle');
    for (const id of ['mode', 'latest', 'compare', 'permalink', 'share']) el(id).disabled = !file;
    mode.querySelector('[value=repo]').disabled = Boolean(file?.gist || before?.gist);
    el('share').disabled = !file || file.gist;
    el('compare').textContent = t(before ? 'closeCompare' : 'compare');
    el('sync').parentElement.hidden = !(before && activeMode === 'active');
    el('back').hidden = !historyStack.length;
    el('files').hidden = !(file?.files?.length > 1);
    el('files').replaceChildren(...(file?.files || []).map(f => new Option(f.name, f.anchor, false, f.name === file.filename)));
    document.querySelector('nav').hidden = ![...document.querySelector('nav').children].some(n => !n.hidden);
  }

  // A fresh frame per mode prevents old messages or private data from crossing modes.
  function mount(file, side, signal) {
    const section = document.createElement('section');
    if (side) {
      const label = document.createElement('a');
      label.textContent = t(side) + ' · ' + file.path + ' · ' + file.sha.slice(0, 8);
      label.href = file.pinned;
      label.target = '_blank';
      label.rel = 'noopener noreferrer';
      section.append(label);
    }
    const viewport = document.createElement('div'), canvas = document.createElement('div');
    viewport.className = 'viewport';
    canvas.className = 'canvas';
    const frame = document.createElement('iframe');
    frame.title = file.path;
    frame.src = activeMode === 'active' ? 'active.html' : 'sandbox.html';
    const grip = document.createElement('div');
    grip.title = t('resize');
    grip.className = 'grip';
    grip.onpointerdown = event => {
      grip.setPointerCapture(event.pointerId);
      const start = event.clientX, width = canvas.offsetWidth;
      grip.onpointermove = move => setWidth(width + (move.clientX - start) * 2);
    };
    grip.onlostpointercapture = () => { grip.onpointermove = null; };
    canvas.append(frame, grip);
    viewport.append(canvas);
    section.append(viewport);
    panes.append(section);
    let timer;
    function progress() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!signal.aborted) {
          controller.abort();
          notice('timeout', true);
        }
      }, 20000);
    }
    const stop = () => clearTimeout(timer);
    progress();
    signal.addEventListener('abort', stop, { once: true });
    return { file, frame, progress, stop, signal, read: activeMode === 'repo' ? assetReader(file, signal, progress) : null };
  }

  window.addEventListener('message', async event => {
    const view = views.find(v => v.frame.contentWindow === event.source);
    if (!view || view.signal.aborted) return;
    const data = event.data, target = event.source;
    if (data?.type === 'BOOT' && !view.started) {
      view.started = true;
      const { path, gist, rawRoot, html } = view.file;
      target.postMessage({ type: 'RENDER', html, file: { path, gist, rawRoot }, mode: activeMode }, '*');
    } else if (data?.type === 'ASSET' && view.read && !view.busy) {
      view.busy = true;
      view.progress();
      const value = await view.read(data.path, data.css).catch(() => null);
      view.busy = false;
      if (!view.signal.aborted) target.postMessage({ type: 'RESOURCE', value }, '*');
    } else if (data?.type === 'READY' || data?.type === 'INVALID') {
      view.stop();
      view.skipped = data.skipped;
      view.read = null;
      view.done = true;
      if (data.type === 'INVALID') return notice('invalid', true);
      if (view.file === current && data.external?.length) {
        el('external').replaceChildren(new Option(t('external'), ''), ...data.external.map(url => new Option(url, url)));
        el('external').hidden = false;
        controls();
      }
      if (view.file === current && data.links?.length) {
        el('pages').replaceChildren(new Option(t('pages'), ''), ...data.links.map(path => new Option(path, path)));
        el('pages').hidden = false;
        controls();
      }
      if (views.every(v => v.done) && status === 'loading') {
        notice(activeMode === 'active' ? 'warning' : activeMode === 'repo' ? 'repoHint' :
          views.some(v => v.skipped) ? 'skipped' : '');
      }
    } else if (data?.type === 'FAIL') failure(data.kind, data.url);
    else if (data?.type === 'SCROLL' && before && el('sync').checked && !view.pending) {
      view.pending = true;
      requestAnimationFrame(() => {
        view.pending = false;
        if (!view.signal.aborted) views.find(v => v !== view)?.frame.contentWindow.postMessage({ type: 'SYNC', fraction: data.fraction }, '*');
      });
    }
  });

  function reset() {
    controller?.abort();
    controller = new AbortController();
    views = [];
    panes.replaceChildren();
    failures.clear();
    el('failures').replaceChildren();
    el('pages').hidden = true;
    el('external').hidden = el('out').hidden = true;
    notice('loading');
    return controller.signal;
  }

  function needsRaw(file) {
    if (!file) return false;
    for (const [tag] of file.html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      if (/^<link/i.test(tag) && !/\bstylesheet\b/i.test(tag)) continue;
      const url = tag.match(/\s(?:src|href)\s*=\s*["']?([^\s"'>]+)/i)?.[1];
      if (url && (/^(?:https?:)?\/\/raw\.githubusercontent\.com\//i.test(url) ||
          (file.rawRoot && !/^(?:[a-z]+:|\/\/|#)/i.test(url)))) return true;
    }
    return Boolean(file.rawRoot && /@import/i.test(file.html));
  }

  async function render(next, permission) {
    const signal = reset();
    activeMode = next;
    mode.value = next;
    mode.className = next;
    controls();
    mode.disabled = true;
    try {
      const granted = permission && await permission;
      if (signal.aborted) return;
      await worker('RULES', { enabled: Boolean(next === 'active' && granted) });
      if (signal.aborted) return;
      if (next === 'repo' && !granted) { await render('local'); notice('permission'); return; }
      if (permission && !granted) notice('rawDenied');
      if (before) views.push(mount(before, 'before', signal));
      views.push(mount(current, before ? 'after' : '', signal));
    } catch {
      if (!signal.aborted) notice('unavailable', true);
    } finally { if (!signal.aborted) mode.disabled = false; }
  }

  async function navigate(url, source = url, comparison = '', initial = false) {
    attempted = [url, source, comparison];
    const signal = reset();
    activeMode = mode.value = 'local';
    mode.className = '';
    current = before = null;
    controls();
    try {
      await worker('RULES', { enabled: false });
      const load = async value => {
        const task = new AbortController();
        const abort = () => task.abort();
        signal.addEventListener('abort', abort, { once: true });
        let timer;
        try {
          return await Promise.race([
            previewSource.load(value, session.origin, initial, task.signal),
            new Promise((_, reject) => {
              timer = setTimeout(() => { abort(); reject(Error('timeout')); }, 35000);
            })
          ]);
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
        }
      };
      const file = await load(url);
      if (signal.aborted) return;
      let other;
      if (comparison) other = await load(comparison).catch(() => null);
      if (signal.aborted) return;
      const record = { source, pinned: file.pinned, before: other?.pinned || '' };
      await worker('SAVE', record);
      if (signal.aborted) return;
      Object.assign(session, record);
      current = file;
      before = other;
      await render('local');
      if (comparison && !other && current === file) notice(initial ? 'noBase' : 'compareError');
    } catch (error) {
      if (!signal.aborted) notice(['gist','incomplete','binary','large','empty','expired','timeout'].includes(error.message) ? error.message : 'unavailable', true);
    }
  }

  function choose(kind) {
    el('explain').textContent = kind === 'compare' ? '' : t(kind === 'active' ? 'warning' : 'repoHint');
    el('otherLabel').hidden = kind !== 'compare';
    el('other').required = kind === 'compare';
    el('other').value = '';
    choice.returnValue = '';
    choice.showModal();
  }
  mode.onchange = () => {
    const next = mode.value;
    mode.value = activeMode;
    if (next === 'local') return render('local');
    choose(next);
    form.onsubmit = event => {
      if (event.submitter?.value !== 'ok') return;
      const ask = next === 'repo' || needsRaw(current) || needsRaw(before);
      render(next, ask ? chrome.permissions.request(raw) : null);
    };
  };
  el('compare').onclick = () => {
    if (before) return navigate(current.pinned, session.source);
    choose('compare');
    form.onsubmit = event => {
      if (event.submitter?.value !== 'ok') return;
      const value = el('other').value.trim();
      const url = core.parseBlobUrl(value)?.sourceUrl || (!current.gist && /^[^\s:\\?*[\]~^]+$/.test(value) && !value.includes('..') &&
        current.base + '/blob/' + core.encodePath(value) + '/' + core.encodePath(current.path));
      if (!url) return notice('compareError');
      navigate(current.pinned, session.source, url);
    };
  };
  function reload() { if (session) navigate(session.pinned || session.source, session.source, session.before); }
  el('reload').onclick = reload;
  el('retry').onclick = () => {
    if (!current) return navigate(...attempted);
    const ask = activeMode === 'repo' || (activeMode === 'active' && (needsRaw(current) || needsRaw(before)));
    render(activeMode, ask ? chrome.permissions.request(raw) : null);
  };
  el('latest').onclick = () => navigate(session.source, session.source, session.before);
  el('gist').onclick = async () => {
    if (await chrome.permissions.request({ origins: previewSource.gistOrigins })) reload();
  };
  el('pages').onchange = event => {
    if (!event.target.value) return;
    historyStack.push({ url: current.pinned, source: session.source });
    const ref = core.parseBlobUrl(session.source).target.slice(0, -current.path.length - 1);
    const target = value => current.base + '/blob/' + core.encodePath(value + '/' + event.target.value);
    navigate(target(current.sha), target(ref));
  };
  el('back').onclick = () => { const last = historyStack.pop(); navigate(last.url, last.source); };
  el('files').onchange = event => navigate(current.base + '/' + current.sha + event.target.value, current.base + event.target.value);
  el('external').onchange = event => {
    const value = event.target.value;
    el('out').hidden = !/^https:\/\//i.test(value);
    if (!el('out').hidden) el('out').href = value;
  };
  for (const id of ['share', 'permalink']) el(id).onclick = async () => {
    const previous = status;
    try {
      await navigator.clipboard.writeText(current.pinned + (id === 'share' ? '#htmlpreview' : ''));
      notice('copied');
    } catch { notice('copyError'); }
    setTimeout(() => { if (['copied', 'copyError'].includes(status)) notice(previous); }, 2000);
  };
  el('fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.onfullscreenchange = () => { el('fullscreen').textContent = t(document.fullscreenElement ? 'exitFullscreen' : 'fullscreen'); };
  document.addEventListener('click', event => { if (!event.target.closest('summary')) more.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') more.open = false; });
  function setWidth(value) {
    const size = Math.min(3840, Math.max(240, Math.round(value)));
    const custom = value !== 0 && ![390,768,1280].includes(size);
    el('width').value = custom ? 'custom' : String(value ? size : 0);
    el('custom').hidden = !custom;
    if (custom) el('custom').value = size;
    panes.style.setProperty('--width', value ? size + 'px' : '100%');
  }
  el('width').onchange = event => setWidth(Number(event.target.value === 'custom' ? el('custom').value : event.target.value));
  el('custom').onchange = event => setWidth(Number(event.target.value));
  el('reuse').onchange = () => chrome.storage.local.set({ reuse: el('reuse').checked });
  chrome.storage.local.get('reuse').then(({ reuse }) => { el('reuse').checked = Boolean(reuse); });
  window.addEventListener('pagehide', () => controller?.abort());
  worker('SESSION').then(record => {
    session = record;
    navigate(record.pinned || record.source, record.source, record.before, !record.pinned);
  }).catch(() => notice('expired'));
})();
