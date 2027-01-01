// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(async () => {
  'use strict';
  const core = GitHubHtmlPreview, t = preferences.message;
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const errorCode = error => globalThis.GHPreviewLog?.code(error) ?? 'unknown';
  globalThis.GHPreviewLog?.init();
  const el = id => document.getElementById(id);
  const raw = { origins: ['https://raw.githubusercontent.com/*'] };
  const choice = el('choice'), form = choice.querySelector('form');
  let prefs;
  try { prefs = await preferences.load(); log('preferences.load', { ok: true }); }
  catch (error) { log('preferences.load', { ok: false, code: errorCode(error) }); prefs = preferences.defaults; preferences.translate(document); }
  const trail = [], forward = [], visited = new Map();
  const inspector = createInspector(copy, async (px, second) => {
    if (pending) return;
    if (second) expand(true);
    if (second && !dual) {
      if (el('dual').disabled) return;
      await el('dual').onclick();
    }
    viewport.setWidth(px, second);
  });
  const drafts = reviewDrafts(dirty => worker('DRAFT', { dirty }).catch(error => {
    log('preview.error', { area: 'draft', code: errorCode(error) });
    status(t('saveError'));
  }), copy, target => navigate(target, 'link'), () => { if (current()) updateQueue(); });
  const sites = new Map();
  let candidates = [];
  let session, viewport, panes = [], dual = false, pending, retry, activeShare;
  const current = () => panes.at(-1)?.file;
  const before = () => !dual && panes.length === 2 ? panes[0].file : null;
  const short = file => file.sha.slice(0, 8);
  const position = () => ({ url: current().pinned, source: session.source, before: session.before, heading: inspector.anchor() });
  function siteFor(file) {
    const site = sites.get(file.base);
    return site && file.path.startsWith(site.root) ? site : { root: '', prefix: '' };
  }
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
    catch (error) { log('preview.error', { area: 'clipboard', code: errorCode(error) }); notice.textContent = t('copyError'); }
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
  function updateQueue() {
    const file = current(), files = session.files || [];
    const index = files.findIndex(item => {
      const page = core.parseBlobUrl(item.url);
      return page.base === file.base && page.target === file.sha + '/' + file.path;
    });
    const filter = el('reviewFilter').value;
    const reviewed = item => drafts.checked(item.url, item.before);
    const done = files.filter(reviewed).length;
    candidates = files.map((item, i) => i).filter(i => filter === 'all' || (filter === 'checked') === reviewed(files[i]));
    select('queue', candidates.map(i => {
      const item = files[i];
      return [i, (i + 1) + '/' + files.length + ' · ' + (reviewed(item) ? t('checked') + ' · ' : '') +
        (drafts.noted(item.url) ? '* ' : '') + (item.change ? t(item.change) + ' · ' : '') + core.splitTarget(core.parseBlobUrl(item.url)).path];
    }));
    el('queue').value = candidates.includes(index) ? index : '';
    el('queue').dataset.index = index;
    el('reviewFilter').options[0].textContent = t('allFiles') + ' · ' + done + '/' + files.length;
    el('reviewFilter').hidden = el('nextPending').hidden = !files.length;
    el('nextPending').disabled = !files.some((item, i) => i !== index && !reviewed(item));
    el('prev').hidden = el('next').hidden = !files.length;
    el('prev').disabled = !candidates.some(i => i < index);
    el('next').disabled = !candidates.some(i => i > index);
  }
  function navigateFiles() {
    const file = current(), primary = panes.at(-1);
    updateQueue();
    el('pr').hidden = !session.pr;
    el('prCheck').hidden = !session.revision;
    el('discover').hidden = !(session.revision && session.base);
    if (session.pr) el('pr').href = session.pr + '/files';
    el('back').hidden = !trail.length;
    el('forward').hidden = !forward.length;
    select('history', [...visited].reverse().filter(([id]) => id !== file.pinned).map(([id,p]) => [id,p.label]));
    select('pages', primary.links.map(({ path, hash, guess }) => [path + hash, path + hash + (guess ? ' · ' + t('suggested') : '')]));
    select('sourceFiles', primary.sources.map(path => [path, path]));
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
    if (view.mode === 'active' && view.count && !view.reported && panes.includes(view)) {
      view.reported = true;
      guidance();
    }
  }
  // Only offer actions justified by the original document or a recorded load result.
  function guidance() {
    const bar = el('guidance');
    bar.replaceChildren();
    function hint(text, label, run) {
      const group = document.createElement('span');
      group.append(text + ' ');
      const button = document.createElement('button');
      button.textContent = t(label);
      button.disabled = Boolean(pending);
      button.onclick = run;
      group.append(button);
      bar.append(group);
    }
    const both = before() && panes.every(p => !p.file.gist && p.mode !== 'active') && panes.some(p => p.mode !== 'repo');
    if (both) hint(panes[0].mode !== panes[1].mode ? t('mixed') : t('localPair'), 'bothAssets', pairAssets);
    else if (before() && panes[0].mode !== panes[1].mode) hint(t('mixed'), 'matchLocal', () => staticViews(false, null, true));
    if (prefs.diagnostics) for (const v of panes) {
      const prefix = panes.length > 1 ? t(v.side) + ': ' : '';
      if (!both && v.mode === 'local' && !v.file.gist && v.metadata.siteStyles) {
        hint(prefix + t('stylesOff'), 'repo', () => switchMode(v, 'repo', chrome.permissions.request(raw)));
      }
      if (v.mode !== 'active' && v.metadata.emptyScript) hint(prefix + t('emptyStatic'), 'inspectScript', () => consent(v, 'active'));
      if (v.metadata.health.ignoredBase && !v.file.gist) hint(prefix + t('ignoredBase'), 'site', () => el('site').click());
      if (v.count || v.denied) hint(prefix + (v.denied ? t('permission') : t('failedCount') + ': ' + v.count), 'assets', () => inspector.open('assets'));
    }
    bar.hidden = !bar.childElementCount;
  }
  function pairAssets() {
    if (pending || !before()) return;
    const names = panes.map(v => review.identity(v.file) + ' / ' + v.file.path + ' @ ' + short(v.file));
    choose('pair', t('bothAssets'), t('repoHint'), names);
    form.onsubmit = async () => {
      const op = begin();
      try {
        const granted = await chrome.permissions.request(raw);
        log('preview.permission', { scope: 'raw', granted });
        if (!granted) throw Error('permission');
        op.signal.throwIfAborted();
        const next = panes.map(v => v.mode === 'repo' && !v.denied ? v : stage(op, v.file, 'repo', v.side));
        await Promise.all(next.map(v => v.ready));
        op.signal.throwIfAborted();
        commit(next, false, inspector.anchor());
        finish(op, '');
      } catch (error) {
        log('preview.error', { area: 'pair', code: errorCode(error) });
        failed(op, error, pairAssets);
      }
    };
  }
  function controls() {
    const file = current();
    for (const id of ['reload','latest','compare','tools','dual','permalink','share','copyPath','copySha','freshLoad','clearReview','site','siteStatus']) el(id).disabled = !file || Boolean(pending);
    el('stopAll').hidden = !panes.some(p => p.mode === 'active') && !pending?.active;
    el('stopAll').disabled = Boolean(pending?.saving);
    el('commands').disabled = !file || Boolean(pending);
    for (const p of panes) p.band.querySelector('select').disabled = Boolean(pending);
    for (const button of document.querySelectorAll('.again')) button.disabled = Boolean(pending);
    if (!file) return;
    el('source').href = file.pinned;
    const identity = review.identity(file);
    el('source').textContent = file.gist ? identity + ' / ' + file.path : file.filename;
    el('source').title = identity + ' / ' + file.path;
    const crumbs = el('crumbs');
    crumbs.replaceChildren();
    crumbs.hidden = !!file.gist;
    if (!file.gist) {
      let url = file.base;
      for (const [i, segment] of [identity, ...file.path.split('/').slice(0, -1)].entries()) {
        const a = document.createElement('a');
        if (i) url += '/' + encodeURIComponent(segment);
        a.href = url;
        a.rel = 'noopener noreferrer';
        a.target = '_blank';
        a.textContent = segment;
        crumbs.append(a, ' / ');
        if (!i) url += '/tree/' + file.sha;
      }
    }
    document.title = identity + ' · ' + file.filename + ' · ' + short(file);
    el('site').disabled ||= file.gist;
    const site = siteFor(file);
    el('siteStatus').hidden = !site.root && !site.prefix;
    el('siteStatus').textContent = '/' + site.prefix + ' → /' + site.root;
    el('previousSource').hidden = !before();
    if (before()) el('previousSource').href = before().pinned;
    el('sha').textContent = short(file);
    el('latest').hidden = review.pinned(core.parseBlobUrl(session.source));
    el('share').disabled ||= file.gist || Boolean(before()?.gist);
    el('compare').textContent = t(before() ? 'closeCompare' : 'compare');
    el('dismiss').hidden = !session.before || !!before();
    el('dismiss').textContent = t('reviewAlone');
    el('sync').parentElement.hidden = panes.length !== 2 || !panes.every(v => v.mode === 'active');
    if (el('sync').parentElement.hidden) el('sync').checked = false;
    el('dual').disabled ||= Boolean(session.before);
    el('dual').dataset.unavailable = String(Boolean(session.before));
    guidance();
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
      section.dataset.pane = i;
      const anchor = band.querySelector('a');
      anchor.href = file.pinned;
      anchor.title = review.identity(file) + ' / ' + file.path;
      anchor.textContent = t(side) + (before() && before().base !== current().base ? ' · ' + review.identity(file) : '') +
        (panes.length > 1 ? ' · ' + short(file) : '');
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
    retainAssets(panes);
    const file = current();
    const partner = before()?.pinned ?? (session.before ? null : '');
    drafts.set(file, partner, () => ({ sha: file.sha, path: file.path, text: inspector.markdown(),
      original: session.source, before: partner, requested: session.before }));
    visited.delete(file.pinned);
    visited.set(file.pinned, { ...position(), label: file.path + ' @ ' + short(file) });
    if (visited.size > 100) visited.delete(visited.keys().next().value);
    el('announce').textContent = t('noticeReady') + ' · ' + el('source').title + ' · ' + panes.map(p => t(p.mode)).join(', ');
    log('preview.render', { panes: panes.length, dual, compare: panes.length === 2 && !dual, mode: panes.at(-1)?.mode || 'local' });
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
      log('preview.cancel', { area: 'operation' });
      pending.abort();
      retainAssets(panes);
      // A staged Active frame can have installed tab-wide rules before it is visible.
      rules(panes).catch(error => log('preview.error', { area: 'rules', code: errorCode(error) }));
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
    retainAssets(panes);
    rules(panes).catch(error => log('preview.error', { area: 'rules', code: errorCode(error) }));
    const kept = current() ? ' · ' + t('retained') + ' ' + short(current()) : '';
    finish(op, message(error) + (error.message === 'gist' ? '' : kept), action);
  }
  function stage(op, file, mode, side, fresh = false, site = siteFor(file)) {
    const view = createPane(file, mode, side, op.signal, ({ bytes, done, seen }) => {
      if (op === pending) status(t('progress') + ' · ' + t(side) + ' ' + done + '/' + seen + ' · ' + Math.ceil(bytes / 1024) + ' KiB');
    }, diagnostics, sync, site, fresh);
    return view;
  }
  async function switchMode(view, mode, permission) {
    if (!panes.includes(view) || pending?.saving) return;
    const op = begin();
    op.active = mode === 'active';
    controls();
    try {
      const granted = Boolean(await permission);
      if (permission) log('preview.permission', { scope: 'raw', granted });
      op.signal.throwIfAborted();
      if (mode === 'repo' && !granted) throw Error('permission');
      const useRules = mode === 'active' && granted;
      if (useRules) await rules([{ raw: true }]);
      op.signal.throwIfAborted();
      const replacement = stage(op, view.file, mode, view.side);
      replacement.raw = useRules;
      replacement.denied = permission && !granted;
      await replacement.ready;
      op.signal.throwIfAborted();
      if (view.mode === 'repo' && mode === 'repo' && lostAssets(view, replacement)) {
        op.abort();
        log('preview.mode', { mode, ok: false, code: 'kept' });
        finish(op, t('keepOld'), () => switchMode(view, 'repo', chrome.permissions.request(raw)));
        return;
      }
      const focused = view.band.contains(document.activeElement);
      commit(panes.map(p => p === view ? replacement : p), dual, inspector.anchor());
      finish(op, '');
      log('preview.mode', { mode, ok: true });
      if (focused || document.activeElement === document.body) replacement.band.querySelector('select').focus();
      await rules(panes);
    } catch (error) {
      log('preview.mode', { mode, ok: false, code: errorCode(error) });
      failed(op, error, () => mode === 'local' ? switchMode(view, mode) : consent(view, mode));
    }
  }
  function lostAssets(old, next) {
    return [...old.entries.values()].some(e => e.state === 'loaded' && next.entries.get(e.name)?.state !== 'loaded');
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
          if (before() && ['reload','fresh','latest'].includes(kind)) throw error;
          log('preview.error', { area: 'compare', code: errorCode(error) });
          problem = error.message === 'gist' ? 'gist' : 'noBase';
        }
      }
      op.signal.throwIfAborted();
      const reload = kind === 'reload' || kind === 'fresh';
      const restore = reload && await chrome.permissions.contains(raw);
      op.signal.throwIfAborted();
      const keepDual = dual && !other && (reload || kind === 'latest');
      const files = keepDual ? [file, file] : other ? [other, file] : [file];
      const next = files.map((item, i) => {
        const old = keepDual ? panes[i] : i === files.length - 1 ? panes.at(-1) : panes[0];
        const keep = restore && old?.file.pinned === item.pinned && old.mode === 'repo';
        return stage(op, item, keep ? 'repo' : 'local', i === files.length - 1 ? 'after' : 'before', kind === 'fresh');
      });
      await Promise.all(next.map(v => v.ready));
      op.signal.throwIfAborted();
      if (reload && next.some((v,i) => v.mode === 'repo' && panes[i]?.mode === 'repo' && lostAssets(panes[i], v))) {
        op.abort();
        log('preview.navigate', { action: kind, ok: false, code: 'kept' });
        finish(op, t('keepOld'), attempt);
        return;
      }
      const saved = { source, pinned: file.pinned, before: other?.pinned || target.before || '' };
      // From this point the session write and visible swap form one operation.
      op.saving = true;
      el('stop').hidden = true;
      await worker('SAVE', saved);
      op.signal.throwIfAborted();
      if (kind === 'back') { forward.push(position()); trail.pop(); }
      else if (kind === 'forward') { trail.push(position()); forward.pop(); }
      else if (previous && ['queue','link'].includes(kind)) {
        trail.push(position());
        if (trail.length > 100) trail.shift();
        forward.length = 0;
      }
      const heading = target.heading || (source === session.source ? inspector.anchor() || activeShare?.heading : '');
      if (source !== session.source || saved.before) activeShare = null;
      Object.assign(session, saved);
      commit(next, keepDual, heading);
      let text = problem ? t(problem) : next.some(v => v.skipped) && el('guidance').hidden ? t('skipped') : '';
      if (kind === 'latest' && !problem) text = previous.sha === file.sha ? t('fresh') : t('updated') + ': ' + short(previous) + ' → ' + short(file);
      finish(op, text, problem ? attempt : undefined);
      log('preview.navigate', { action: kind, ok: !problem, code: problem || undefined });
      await rules(panes);
    } catch (error) {
      log('preview.navigate', { action: kind, ok: false, code: errorCode(error) });
      failed(op, error, attempt);
    }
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
    const different = before() && before().base !== current().base;
    const prRepo = session.pr?.split('/pull/')[0];
    const head = session.revision === file.sha && prRepo === file.base ? session.headRepo : '';
    const context = session.pr ? t('fromPr') + ' #' + session.pr.split('/').at(-1) + '. ' : '';
    const origin = !head ? t('unverifiedOrigin') :
      (prRepo.toLowerCase() === 'https://github.com/' + head.toLowerCase() ? t('sameRepo') : t('fork')) + ': ' + head;
    choose(mode, t('viewedThrough') + ' ' + review.identity(file) + ' · ' + t(view.side) + ' · ' + file.path + ' @ ' + short(file),
      context + origin + ' ' + (different ? t('different') + '. ' : '') +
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
      if (!before()) {
        // A 404 can also hide a private file. Switch review scope only on explicit dismissal.
        const item = session.files.find(f => f.url === current().pinned && f.before === session.before);
        if (item) item.before = '';
      }
      session.before = '';
      commit([panes.at(-1)], false, inspector.anchor());
      finish(op, '');
      log('preview.compare', { ok: true });
      await rules(panes);
    } catch (error) {
      log('preview.compare', { ok: false, code: errorCode(error) });
      failed(op, error, closeComparison);
    }
  }
  el('dismiss').onclick = closeComparison;
  async function compare(url, typed) {
    if (pending || !current()) return;
    const op = begin();
    try {
      const file = await fetchFile(url, false, op);
      op.signal.throwIfAborted();
      const earlier = await stage(op, file, 'local', 'before').ready;
      op.signal.throwIfAborted();
      op.saving = true;
      el('stop').hidden = true;
      await worker('SAVE', { source: session.source, pinned: current().pinned, before: file.pinned });
      session.before = file.pinned;
      const heading = inspector.anchor() || activeShare?.heading;
      activeShare = null;
      commit([earlier, panes.at(-1)], false, heading);
      finish(op, '');
      log('preview.compare', { ok: true });
      await rules(panes);
    } catch (error) {
      if (pending !== op) return;
      log('preview.compare', { ok: false, code: errorCode(error) });
      op.abort();
      finish(op, error.message === 'gist' ? t('gist') : t('compareError'), () => compare(url, typed));
      if (error.message !== 'gist') askCompare(typed, t('compareError'));
    }
  }
  function askCompare(typed = '', problem = '') {
    choose('compare', t('newCompare'), problem);
    el('other').value = typed;
    el('other').select();
    form.onsubmit = event => {
      const file = current(), value = el('other').value.trim();
      const url = core.parseBlobUrl(value)?.sourceUrl || (!file.gist && /^[^\s:\\?*[\]~^]+$/.test(value) && !value.includes('..') &&
        file.base + '/blob/' + core.encodePath(value) + '/' + core.encodePath(file.path));
      if (!url || !core.parseBlobUrl(url)) {
        event.preventDefault();
        el('explain').textContent = t('compareError');
        el('other').focus();
        return;
      }
      compare(url, value);
    };
  }
  el('compare').onclick = () => before() ? closeComparison() : askCompare();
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
    } catch (error) {
      log('preview.error', { area: 'dual', code: errorCode(error) });
      failed(op, error, el('dual').onclick);
    }
  };
  el('reload').onclick = () => navigate(position(), 'reload');
  el('latest').onclick = () => navigate({ ...position(), url: session.source }, 'latest');
  el('retry').onclick = () => retry?.();
  el('stop').onclick = () => {
    const op = pending;
    log('preview.cancel', { area: 'user' });
    op.abort();
    retainAssets(panes);
    rules(panes).catch(error => log('preview.error', { area: 'rules', code: errorCode(error) }));
    finish(op, t('canceled'), current() ? undefined : () =>
      navigate({ url: session.pinned || session.source, source: session.source, before: session.before }));
  };
  el('shared').onclick = () => compare(activeShare.before, activeShare.before);
  el('gist').onclick = async () => {
    const action = retry;
    const granted = await chrome.permissions.request({ origins: previewSource.gistOrigins });
    log('preview.permission', { scope: 'gist', granted });
    if (granted) action?.();
  };
  el('pages').onchange = event => {
    if (!event.target.value) return;
    const link = panes.at(-1).links[event.target.selectedIndex - 1];
    const target = review.follow(current(), before(), session.source, link.path);
    try { target.heading = decodeURIComponent(link.hash.slice(1)); }
    catch (error) { log('preview.error', { area: 'link', code: 'invalid' }); target.heading = ''; }
    if (!before() && session.before && !dual) {
      const page = core.parseBlobUrl(session.before);
      if (review.pinned(page) && !page.gist) target.before = page.base + '/blob/' + core.splitTarget(page).revision + '/' + core.encodePath(link.path);
    }
    event.target.value = '';
    navigate(target, 'link');
  };
  el('back').onclick = () => navigate(trail.at(-1), 'back');
  el('forward').onclick = () => navigate(forward.at(-1), 'forward');
  el('history').onchange = event => { if (visited.has(event.target.value)) navigate(visited.get(event.target.value), 'link'); };
  el('sourceFiles').onchange = event => {
    const file = current(), path = event.target.value;
    el('out').hidden = !path;
    if (path) el('out').href = file.base + '/blob/' + file.sha + '/' + core.encodePath(path);
    el('external').value = '';
  };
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
  el('prev').onclick = () => move(candidates.findLast(i => i < Number(el('queue').dataset.index)));
  el('next').onclick = () => move(candidates.find(i => i > Number(el('queue').dataset.index)));
  el('reviewFilter').onchange = updateQueue;
  el('nextPending').onclick = () => {
    const index = Number(el('queue').dataset.index), files = session.files;
    for (let offset = 1; offset <= files.length; offset++) {
      const i = (index + offset) % files.length;
      if (!drafts.checked(files[i].url, files[i].before)) { move(i); break; }
    }
  };
  el('discover').onclick = async () => {
    el('discover').disabled = true;
    el('prStatus').textContent = t('loading');
    try {
      const { files, partial } = await previewSource.discover(session, AbortSignal.timeout(20000));
      if (files.length) {
        const merged = new Map(session.files.filter(item => partial || !item.change).map(item => [item.url, item]));
        for (const item of files) merged.set(item.url, item);
        session.files = [...merged.values()].slice(0, 100);
        updateQueue();
      }
      el('prStatus').textContent = partial ? t('partial') : files.length ? t('allFiles') + ': ' + files.length : t('none');
      log('preview.discover', { ok: true, files: files.length, partial: Boolean(partial) });
    } catch (error) {
      log('preview.discover', { ok: false, files: 0, partial: false, code: errorCode(error) });
      el('prStatus').textContent = t('prFailed');
    }
    finally { el('discover').disabled = false; }
  };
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
      log('preview.prCheck', { ok: true, changed: sha !== session.revision });
    } catch (error) {
      log('preview.prCheck', { ok: false, changed: false, code: errorCode(error) });
      el('prStatus').textContent = t('prFailed');
    }
    finally {
      clearTimeout(timer);
      window.removeEventListener('pagehide', cancel);
      el('prCheck').disabled = false;
    }
  };
  // Stop executable frames immediately; rebuilding from source must not prolong execution.
  async function staticViews(clear = false, remap = null, local = false) {
    if (pending?.saving || !current()) return;
    const op = begin();
    op.saving = panes.some(v => v.mode === 'active');
    el('stop').hidden = op.saving;
    el('stopAll').disabled = true;
    const heading = inspector.anchor();
    // Build static replacements from the original source; never copy a live document.
    for (const v of panes) if (v.mode === 'active') {
      v.raw = false;
      v.frame.remove();
    }
    try {
      const permitted = remap && await chrome.permissions.contains(raw);
      op.signal.throwIfAborted();
      const next = panes.map(view => {
        if (!clear && !remap && !local && view.mode !== 'active') return view;
        const mode = permitted && view.mode === 'repo' ? 'repo' : 'local';
        const scope = clear ? { root: '', prefix: '' } : remap && view.file.base === current().base &&
          view.file.path.startsWith(remap.root) ? remap : siteFor(view.file);
        return stage(op, view.file, mode, view.side, false, scope);
      });
      let rulesFailed = false;
      await Promise.all([rules([]).catch(error => { log('preview.error', { area: 'rules', code: errorCode(error) }); rulesFailed = true; }), ...next.map(v => v.ready)]);
      op.signal.throwIfAborted();
      if (remap) sites.set(current().base, remap);
      if (clear) {
        sites.clear();
        drafts.clear();
        trail.length = forward.length = 0;
        visited.clear();
        activeShare = null;
        el('reviewFilter').value = 'all';
        el('filter').value = el('resourceFilter').value = '';
        el('errorsOnly').checked = false;
        el('prStatus').textContent = '';
      }
      commit(next, dual, clear ? '' : heading);
      finish(op, rulesFailed ? t('expired') : '');
      log('preview.static', { ok: !rulesFailed, clear: Boolean(clear), remap: Boolean(remap), code: rulesFailed ? 'expired' : undefined });
    } catch (error) {
      log('preview.static', { ok: false, clear: Boolean(clear), remap: Boolean(remap), code: errorCode(error) });
      failed(op, error, () => staticViews(clear, remap, local));
    }
  }
  el('stopAll').onclick = () => staticViews();
  el('clearReview').onclick = () => {
    choose('clear', t('clearReview'), t('confirmClear'));
    form.querySelector('.primary').textContent = t('clearReview');
    form.onsubmit = () => { staticViews(true); };
  };
  el('freshLoad').onclick = () => navigate(position(), 'fresh');
  el('copySha').onclick = () => copy(current().sha);
  el('copyPath').onclick = () => copy(current().path);
  const paths = el('paths');
  function mapping() {
    const root = el('root').value;
    const prefix = el('prefix').value.trim().replace(/^\/+|\/+$/g, '');
    const invalid = /[:?#%\\\x00-\x1f]/.test(prefix) || prefix.split('/').some(s => s === '.' || s === '..' || (!s && prefix));
    el('prefix').setCustomValidity(invalid ? t('siteInvalid') : '');
    el('mapping').textContent = '/' + (prefix ? prefix + '/' : '') + 'assets/style.css → /' + root + 'assets/style.css';
    return { root, prefix };
  }
  el('root').onchange = el('prefix').oninput = mapping;
  el('pathsCancel').onclick = () => paths.close();
  el('siteStatus').onclick = el('site').onclick = () => {
    const file = current(), site = siteFor(file);
    el('root').replaceChildren(new Option('/', ''));
    let path = '';
    for (const segment of file.path.split('/').slice(0, -1)) {
      path += segment + '/';
      el('root').add(new Option('/' + path, path));
    }
    el('root').value = site.root;
    el('prefix').value = site.prefix;
    mapping();
    paths.showModal();
  };
  paths.querySelector('form').onsubmit = () => {
    staticViews(false, mapping());
  };
  function expand(open) {
    el('advanced').hidden = !open;
    el('collapse').setAttribute('aria-expanded', String(open));
  }
  expand(!prefs.compact);
  el('collapse').onclick = () => expand(el('advanced').hidden);
  setupCommands(inspector, expand);
  el('share').title = t('git');
  el('share').onclick = () => {
    try { copy(review.share(current(), before(), viewport.dimensions(), viewport.layout(), inspector.anchor())); }
    catch (error) { log('preview.error', { area: 'share', code: errorCode(error) }); status(t('copyError')); }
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
    log('preview.permission.removed', { scope: 'raw' });
    if (pending && !pending.saving) el('stop').click();
    retainAssets([]);
    for (const pane of panes) if (pane.raw || pane.mode === 'repo') {
      pane.raw = false;
      pane.denied = true;
      diagnostics(pane);
      guidance();
    }
  });
  const shortcuts = { k: 'commands', o: 'outline', r: 'assets', m: 'summary', b: 'swap', ArrowLeft: 'prev', ArrowRight: 'next' };
  el('keys').onclick = () => {
    choose('keys', t('shortcuts'), '', Object.entries(shortcuts).map(([key, name]) => 'Alt + ' + key.toUpperCase() + ' · ' + t(name)));
    form.onsubmit = null;
  };
  document.addEventListener('click', event => { if (!event.target.closest('summary')) el('more').open = false; });
  document.addEventListener('keydown', event => {
    if (choice.open || paths.open || el('palette').open) return;
    if (event.isComposing) return;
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
  window.addEventListener('pagehide', () => { pending?.abort(); panes.forEach(p => p.dispose()); retainAssets([]); });
  try {
    session = await worker('SESSION');
    log('preview.session', { ok: true });
    activeShare = session.context;
    if ((activeShare?.height ?? prefs.height) || prefs.zoom !== 100) expand(true);
    viewport = createViewport(prefs, activeShare, inspector.resized);
    if (prefs.outline) inspector.open('outline', false);
    await navigate({ url: session.pinned || session.source, source: session.source, before: session.before }, session.pinned ? 'open' : 'initial');
  } catch (error) {
    log('preview.session', { ok: false, code: errorCode(error) });
    status(t('expired'));
  }
})();
