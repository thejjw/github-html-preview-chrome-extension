// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(async () => {
  'use strict';
  const core = GitHubHtmlPreview, t = preferences.message;
  const el = id => document.getElementById(id);
  const raw = { origins: ['https://raw.githubusercontent.com/*'] };
  const choice = el('choice'), form = choice.querySelector('form');
  const prefs = await preferences.load();
  const trail = [], inspector = createInspector(copy);
  let session, viewport, panes = [], dual = false, pending, retry, activeShare;
  const current = () => panes.at(-1)?.file;
  const before = () => !dual && panes.length === 2 ? panes[0].file : null;
  const short = file => file.sha.slice(0, 8);
  const position = () => ({ url: current().pinned, source: session.source, before: session.before });
  const message = error => ['timeout','expired','large','empty','binary','invalid','incomplete','gist','permission'].includes(error.message)
    ? t(error.message) : t('unavailable');

  async function worker(type, fields = {}) {
    const result = await chrome.runtime.sendMessage({ type, ...fields });
    if (!result?.ok) throw Error('expired');
    return result.value;
  }
  function status(text = '', action) {
    retry = action;
    const aside = el('notice').parentElement;
    el('notice').textContent = text;
    el('retry').hidden = !action;
    el('gist').hidden = text !== t('gist');
    el('stop').hidden = !pending || pending.saving;
    el('shared').hidden = !activeShare?.before || Boolean(pending);
    aside.hidden = !text && el('shared').hidden && !pending;
    aside.classList.toggle('warn', Boolean(action));
  }
  async function copy(value) {
    const notice = el('notice'), previous = notice.textContent, hidden = notice.parentElement.hidden;
    try { await navigator.clipboard.writeText(value); notice.textContent = t('copied'); }
    catch { notice.textContent = t('copyError'); }
    notice.parentElement.hidden = false;
    const result = notice.textContent;
    setTimeout(() => {
      if (result === notice.textContent) { notice.textContent = previous; notice.parentElement.hidden = hidden; }
    }, 2200);
  }
  function select(id, options, placeholder = id) {
    const menu = el(id);
    menu.replaceChildren(new Option(t(placeholder), ''), ...options.map(([value, label]) => new Option(label, value)));
    menu.hidden = !options.length;
  }
  function navigateFiles() {
    const file = current(), primary = panes.at(-1), files = session.files || [];
    const index = files.findIndex(item => {
      const page = core.parseBlobUrl(item.url);
      return page.base === file.base && page.target === file.sha + '/' + file.path;
    });
    select('queue', files.map((item, i) => [i, (i + 1) + '/' + files.length + ' · ' + (item.change ? t(item.change) + ' · ' : '') +
      core.parseBlobUrl(item.url).target.slice(41)]));
    el('queue').value = index < 0 ? '' : index;
    el('prev').hidden = el('next').hidden = !files.length;
    el('prev').disabled = index <= 0;
    el('next').disabled = index + 1 >= files.length;
    el('pr').hidden = !session.pr;
    el('prCheck').hidden = !session.revision;
    if (session.pr) el('pr').href = session.pr + '/files';
    el('back').hidden = !trail.length;
    select('pages', primary.links.map(path => [path, path]));
    select('files', (file.files || []).filter(f => f.name !== file.filename).map(f => [f.anchor, f.name]));
    select('external', primary.external.map(url => [url, url]));
    el('out').hidden = true;
    el('navigation').hidden = !el('navigation').querySelector(':scope > :not(span,[hidden])');
  }
  function diagnostics(view) {
    const button = view.band.querySelector('.resources'), info = view.band.querySelector('small');
    button.textContent = t('assets') + (view.entries.size ? ' · ' + view.entries.size : '');
    button.classList.toggle('warn', prefs.diagnostics && view.count > 0);
    view.band.querySelector('.again').hidden = !(view.count && view.mode === 'repo');
    info.hidden = true;
    if (view.denied || (prefs.diagnostics && view.count)) {
      info.hidden = false;
      info.textContent = view.denied ? t('rawDenied') : t('failedCount') + ': ' + view.count;
    }
    if (panes.includes(view) && ['assets', 'summary'].includes(el('tool').value)) inspector.refresh();
  }
  function controls() {
    const file = current();
    for (const id of ['reload','latest','compare','tools','dual','permalink','share']) el(id).disabled = !file || Boolean(pending);
    for (const p of panes) p.band.querySelector('select').disabled = Boolean(pending);
    for (const button of document.querySelectorAll('.again')) button.disabled = Boolean(pending);
    if (!file) return;
    el('source').href = file.pinned;
    el('source').textContent = file.path;
    document.title = file.filename + ' · ' + short(file);
    el('sha').textContent = short(file);
    el('latest').hidden = review.pinned(core.parseBlobUrl(session.source));
    el('share').disabled ||= file.gist || Boolean(before()?.gist);
    el('compare').textContent = t(before() ? 'closeCompare' : 'compare');
    el('dismiss').hidden = !session.before || !!before();
    el('sync').parentElement.hidden = panes.length !== 2 || !panes.every(v => v.mode === 'active');
    if (el('sync').parentElement.hidden) el('sync').checked = false;
    el('dual').disabled ||= Boolean(session.before);
  }
  function sync(view, fraction) {
    if (el('sync').checked && Number.isFinite(fraction) && panes.includes(view)) {
      panes.find(v => v !== view)?.send({ type: 'SYNC', fraction: Math.max(0, Math.min(1, fraction)) });
    }
  }
  function commit(next, isDual, heading) {
    for (const pane of panes) if (!next.includes(pane)) pane.dispose();
    panes = next;
    dual = isDual;
    for (const [i, view] of panes.entries()) {
      const { band, file, mode, section } = view;
      const side = dual ? (i ? 'desktop' : 'mobile') : panes.length === 1 ? 'preview' : i ? 'after' : 'before';
      view.side = side;
      section.classList.remove('preparing');
      section.style.order = i;
      const anchor = band.querySelector('a');
      anchor.href = file.pinned;
      anchor.title = file.path;
      anchor.textContent = t(side) + (panes.length > 1 ? ' · ' + short(file) : '');
      const picker = band.querySelector('select');
      picker.id = i === panes.length - 1 ? 'mode' : 'beforeMode';
      picker.setAttribute('aria-label', t(side) + ': ' + t('mode'));
      picker.value = mode;
      picker.querySelector('[value=repo]').disabled = !!file.gist;
      picker.onchange = () => {
        const requested = picker.value;
        picker.value = mode;
        if (requested === 'local') switchMode(view, requested);
        else if (requested === 'repo') switchMode(view, requested, chrome.permissions.request(raw));
        else consent(view, requested);
      };
      band.querySelector('strong').hidden = mode !== 'active';
      band.querySelector('.resources').onclick = () => inspector.open('assets');
      band.querySelector('.again').onclick = () => switchMode(view, 'repo', chrome.permissions.request(raw));
      diagnostics(view);
    }
    el('bands').replaceChildren(...panes.map(v => v.band));
    controls();
    navigateFiles();
    viewport.show(panes, dual);
    inspector.set(panes, dual, heading);
  }
  function needsRaw(file) {
    for (const [tag] of file.html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      if (/^<link/i.test(tag) && !/\bstylesheet\b/i.test(tag)) continue;
      const url = tag.match(/\s(?:src|href)\s*=\s*["']?([^\s"'>]+)/i)?.[1];
      if (url && (/^(?:https?:)?\/\/raw\.githubusercontent\.com\//i.test(url) ||
          (file.rawRoot && !/^(?:[a-z]+:|\/\/|#)/i.test(url)))) return true;
    }
    return Boolean(file.rawRoot && /@import/i.test(file.html));
  }
  const rules = views => worker('RULES', { enabled: views.some(v => v.raw) });
  // One staging lifetime per operation. Live frames stay attached, with their own permission state.
  function begin() {
    if (pending) {
      pending.abort();
      // A staged Active frame can have installed tab-wide rules before it is visible.
      rules(panes).catch(() => {});
    }
    const op = new AbortController();
    pending = op;
    controls();
    status(t('loading'));
    return op;
  }
  function finish(op, text, action) {
    if (pending !== op) return;
    pending = null;
    controls();
    status(text, action);
  }
  function failed(op, error, action) {
    if (pending !== op) return;
    op.abort();
    rules(panes).catch(() => {});
    const kept = current() ? ' · ' + t('retained') + ' ' + short(current()) : '';
    finish(op, message(error) + (error.message === 'gist' ? '' : kept), action);
  }
  function stage(op, file, mode, side) {
    const view = createPane(file, mode, side, op.signal, ({ bytes, done, seen }) => {
      if (op === pending) status(t('progress') + ' · ' + t(side) + ' ' + done + '/' + seen + ' · ' + Math.ceil(bytes / 1024) + ' KiB');
    }, diagnostics, sync);
    return view;
  }
  async function switchMode(view, mode, permission) {
    if (!panes.includes(view)) return;
    const op = begin();
    try {
      const granted = Boolean(await permission);
      op.signal.throwIfAborted();
      if (mode === 'repo' && !granted) throw Error('permission');
      const raw = mode === 'active' && granted;
      if (raw) await rules([{ raw }]);
      op.signal.throwIfAborted();
      const replacement = stage(op, view.file, mode, view.side);
      replacement.raw = raw;
      replacement.denied = permission && !granted;
      await replacement.ready;
      op.signal.throwIfAborted();
      commit(panes.map(p => p === view ? replacement : p), dual, inspector.anchor());
      finish(op, '');
      await rules(panes);
    } catch (error) {
      failed(op, error, () => mode === 'local' ? switchMode(view, mode) : consent(view, mode));
    }
  }
  async function fetchFile(value, initial, op) {
    const controller = new AbortController();
    const abort = () => controller.abort(op.signal.reason);
    op.signal.addEventListener('abort', abort, { once: true });
    let timer;
    try {
      return await Promise.race([
        previewSource.load(value, session.origin, initial, controller.signal),
        new Promise((_, reject) => {
          timer = setTimeout(() => { reject(Error('timeout')); controller.abort(); }, 25000);
        })
      ]);
    } finally { clearTimeout(timer); op.signal.removeEventListener('abort', abort); }
  }
  async function navigate(target, kind = 'open') {
    if (pending?.saving) return;
    const op = begin(), previous = current();
    const attempt = () => navigate(target, kind);
    const source = target.source || target.url;
    let other, problem;
    try {
      const file = await fetchFile(target.url, kind === 'initial', op);
      op.signal.throwIfAborted();
      if (target.before) {
        try { other = await fetchFile(target.before, false, op); }
        catch (error) {
          op.signal.throwIfAborted();
          if (before() && ['reload','latest'].includes(kind)) throw error;
          problem = error.message === 'gist' ? 'gist' : 'noBase';
        }
      }
      op.signal.throwIfAborted();
      const restore = kind === 'reload' && await chrome.permissions.contains(raw);
      op.signal.throwIfAborted();
      const keepDual = dual && !other && ['reload','latest'].includes(kind);
      const files = keepDual ? [file, file] : other ? [other, file] : [file];
      const next = files.map((item, i) => {
        const old = keepDual ? panes[i] : i === files.length - 1 ? panes.at(-1) : panes[0];
        const keep = restore && old?.file.pinned === item.pinned && old.mode === 'repo';
        return stage(op, item, keep ? 'repo' : 'local', i === files.length - 1 ? 'after' : 'before');
      });
      await Promise.all(next.map(v => v.ready));
      op.signal.throwIfAborted();
      const saved = { source, pinned: file.pinned, before: other?.pinned || target.before || '' };
      // From this point the session write and visible swap form one operation.
      op.saving = true;
      el('stop').hidden = true;
      await worker('SAVE', saved);
      op.signal.throwIfAborted();
      if (kind === 'link') trail.push(position());
      else if (kind === 'back') trail.pop();
      else if (kind === 'queue') trail.length = 0;
      const heading = source === session.source ? inspector.anchor() || activeShare?.heading : '';
      if (source !== session.source || saved.before) activeShare = null;
      Object.assign(session, saved);
      commit(next, keepDual, heading);
      let text = problem ? t(problem) : next.some(v => v.skipped) ? t('skipped') : '';
      if (kind === 'latest' && !problem) text = previous.sha === file.sha ? t('fresh') : t('updated') + ': ' + short(previous) + ' → ' + short(file);
      finish(op, text, problem ? attempt : undefined);
      await rules(panes);
    } catch (error) { failed(op, error, attempt); }
  }
  function choose(kind, title, explanation, hosts = []) {
    el('question').textContent = title;
    el('explain').textContent = explanation;
    el('hosts').replaceChildren(...hosts.map(host => { const li = document.createElement('li'); li.textContent = host; return li; }));
    el('otherLabel').hidden = kind !== 'compare';
    el('other').required = kind === 'compare';
    el('other').value = '';
    form.querySelector('.primary').textContent = t(kind === 'compare' ? 'compare' : kind === 'keys' ? 'close' : 'allow');
    choice.showModal();
    if (kind === 'compare') el('other').focus();
  }
  function consent(view, mode) {
    if (!panes.includes(view)) return;
    const file = view.file;
    const ask = mode === 'repo' || needsRaw(file);
    choose(mode, t(mode) + ' · ' + t(view.side) + ' · ' + file.path + ' @ ' + short(file),
      t(mode === 'active' ? 'warning' : 'repoHint'), mode === 'active' ? view.metadata.origins : []);
    form.onsubmit = () => { switchMode(view, mode, ask ? chrome.permissions.request(raw) : null); };
  }
  el('cancel').onclick = () => choice.close();
  async function closeComparison() {
    if (pending) return;
    const op = begin();
    try {
      op.saving = true;
      el('stop').hidden = true;
      await worker('SAVE', { source: session.source, pinned: current().pinned, before: '' });
      session.before = '';
      commit([panes.at(-1)], false, inspector.anchor());
      finish(op, '');
      await rules(panes);
    } catch (error) { failed(op, error, closeComparison); }
  }
  el('dismiss').onclick = closeComparison;
  el('compare').onclick = () => {
    if (before()) return closeComparison();
    choose('compare', t('newCompare'), '');
    form.onsubmit = () => {
      const file = current(), value = el('other').value.trim();
      const url = core.parseBlobUrl(value)?.sourceUrl || (!file.gist && /^[^\s:\\?*[\]~^]+$/.test(value) && !value.includes('..') &&
        file.base + '/blob/' + core.encodePath(value) + '/' + core.encodePath(file.path));
      if (!url) return status(t('compareError'));
      navigate({ ...position(), before: url });
    };
  };
  el('dual').onclick = async () => {
    if (dual) {
      commit([panes[0]], false, inspector.anchor());
      await rules(panes);
      return;
    }
    const op = begin();
    try {
      const mode = panes[0].mode === 'repo' && await chrome.permissions.contains(raw) ? 'repo' : 'local';
      op.signal.throwIfAborted();
      const extra = await stage(op, current(), mode, 'desktop').ready;
      op.signal.throwIfAborted();
      commit([panes[0], extra], true, inspector.anchor());
      finish(op, '');
    } catch (error) { failed(op, error, el('dual').onclick); }
  };
  el('reload').onclick = () => navigate(position(), 'reload');
  el('latest').onclick = () => navigate({ ...position(), url: session.source }, 'latest');
  el('retry').onclick = () => retry?.();
  el('stop').onclick = () => {
    const op = pending;
    op.abort();
    rules(panes).catch(() => {});
    finish(op, t('canceled'), current() ? undefined : () =>
      navigate({ url: session.pinned || session.source, source: session.source, before: session.before }));
  };
  el('shared').onclick = () => navigate({ ...position(), before: activeShare.before });
  el('gist').onclick = async () => {
    const action = retry;
    if (await chrome.permissions.request({ origins: previewSource.gistOrigins })) action?.();
  };
  el('pages').onchange = event => {
    if (!event.target.value) return;
    const target = review.follow(current(), before(), session.source, event.target.value);
    if (!before() && session.before && !dual) {
      const page = core.parseBlobUrl(session.before);
      if (review.pinned(page) && !page.gist) target.before = page.base + '/blob/' + page.target.slice(0, 40) + '/' + core.encodePath(event.target.value);
    }
    event.target.value = '';
    navigate(target, 'link');
  };
  el('back').onclick = () => navigate(trail.at(-1), 'back');
  el('files').onchange = event => {
    const file = current();
    if (event.target.value) navigate({ url: file.base + '/' + file.sha + event.target.value, source: file.base + event.target.value }, 'link');
  };
  el('external').onchange = event => {
    const value = event.target.value;
    el('out').hidden = !/^https:\/\//i.test(value);
    if (!el('out').hidden) el('out').href = value;
  };
  function move(index) {
    const item = session.files[index];
    navigateFiles();
    if (item) navigate(item, 'queue');
  }
  el('queue').onchange = event => { if (event.target.value) move(Number(event.target.value)); };
  el('prev').onclick = () => move(el('queue').selectedIndex - 2);
  el('next').onclick = () => move(el('queue').selectedIndex);
  el('prCheck').onclick = async () => {
    el('prCheck').disabled = true;
    el('prStatus').textContent = t('loading');
    const controller = new AbortController(), cancel = () => controller.abort();
    const timer = setTimeout(cancel, 20000);
    window.addEventListener('pagehide', cancel);
    try {
      const sha = await Promise.race([
        previewSource.checkRevision(session, controller.signal),
        new Promise((_, reject) => controller.signal.addEventListener('abort', reject, { once: true }))
      ]);
      el('prStatus').textContent = sha === session.revision ? t('prSame') :
        session.revision.slice(0, 8) + ' → ' + sha.slice(0, 8) + ' · ' + t('prChanged');
    } catch { el('prStatus').textContent = t('prFailed'); }
    finally {
      clearTimeout(timer);
      window.removeEventListener('pagehide', cancel);
      el('prCheck').disabled = false;
    }
  };
  el('share').title = t('git');
  el('share').onclick = () => {
    try { copy(review.share(current(), before(), viewport.dimensions(), viewport.layout(), inspector.anchor())); }
    catch { status(t('copyError')); }
  };
  el('permalink').onclick = () => copy(current().pinned);
  el('fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.onfullscreenchange = () => { el('fullscreen').textContent = t(document.fullscreenElement ? 'exitFullscreen' : 'fullscreen'); };
  el('options').onclick = () => chrome.runtime.openOptionsPage();
  el('reuse').checked = prefs.reuse;
  el('reuse').onchange = () => chrome.storage.local.set({ reuse: el('reuse').checked });
  chrome.storage.onChanged.addListener((delta, area) => {
    if (area === 'local' && delta.reuse) el('reuse').checked = Boolean(delta.reuse.newValue);
  });
  chrome.permissions.onRemoved.addListener(({ origins }) => {
    if (!origins?.includes(raw.origins[0])) return;
    if (pending && !pending.saving) el('stop').click();
    for (const pane of panes) if (pane.raw || pane.mode === 'repo') {
      pane.raw = false;
      pane.denied = true;
      diagnostics(pane);
    }
  });
  const shortcuts = { o: 'outline', r: 'assets', m: 'summary', b: 'swap', ArrowLeft: 'prev', ArrowRight: 'next' };
  el('keys').onclick = () => {
    choose('keys', t('shortcuts'), '', Object.entries(shortcuts).map(([key, name]) => 'Alt + ' + key.toUpperCase() + ' · ' + t(name)));
    form.onsubmit = null;
  };
  document.addEventListener('click', event => { if (!event.target.closest('summary')) el('more').open = false; });
  document.addEventListener('keydown', event => {
    if (choice.open) return;
    if (event.key === 'Escape') {
      if (el('more').open) el('more').open = false;
      else if (!el('inspector').hidden) inspector.open('');
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || !current() || event.target.matches('textarea,input[type=text],input[type=number]')) return;
    const name = shortcuts[event.code.startsWith('Key') ? event.code.slice(3).toLowerCase() : event.code];
    if (!name) return;
    if (['outline','assets','summary'].includes(name)) inspector.open(name);
    else if (!el(name).hidden) el(name).click();
    else return;
    event.preventDefault();
  });
  window.addEventListener('pagehide', () => { pending?.abort(); panes.forEach(p => p.dispose()); });
  try {
    session = await worker('SESSION');
    activeShare = session.context;
    viewport = createViewport(prefs, activeShare, inspector.resized);
    if (prefs.outline) inspector.open('outline', false);
    await navigate({ url: session.pinned || session.source, source: session.source, before: session.before }, session.pinned ? 'open' : 'initial');
  } catch { status(t('expired')); }
})();
