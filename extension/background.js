// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
importScripts('lib/log.js', 'lib/core.js', 'lib/review.js', 'lib/raw-mime-rules.js');
const core = GitHubHtmlPreview;
const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
const errorCode = error => globalThis.GHPreviewLog?.code(error) ?? 'unknown';
globalThis.GHPreviewLog?.init();
log('background.started');
const rules = GitHubRawMimeRules.createManager(chrome.declarativeNetRequest);
const previewUrl = chrome.runtime.getURL('preview.html');
const session = chrome.storage.session;
const key = tabId => 'preview:' + tabId;
const msg = name => chrome.i18n.getMessage(name);

// Tab creation, navigation notifications and late saves can arrive out of order.
let pending = Promise.resolve();
function queue(operation) {
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result;
}
// SESSION and navigation callbacks queue behind this operation until the tab is bound.
async function openPreview(value, origin, before, files = [], revision = '', base = '', headRepo = '') {
  const page = core.parseBlobUrl(value);
  if (!page || !origin) throw Error('unavailable');
  const { reuse } = await chrome.storage.local.get('reuse');
  let tab;
  if (reuse && !new URL(value).hash.startsWith('#htmlpreview')) {
    const records = await session.get(null);
    for (const [name, record] of Object.entries(records)) {
      if (!name.startsWith('preview:') || record.dirty || record.windowId !== origin.windowId) continue;
      const id = Number(name.slice(8));
      const current = await chrome.tabs.get(id).catch(error => {
        log('background.error', { area: 'tab', code: errorCode(error) });
        return null;
      });
      if (current?.url === previewUrl + '?id=' + record.id && !current.pendingUrl && current.windowId === origin.windowId) {
        tab = current;
        break;
      }
    }
  }
  const fresh = !tab;
  const id = crypto.randomUUID(), url = previewUrl + '?id=' + id;
  tab ||= await chrome.tabs.create({ windowId: origin.windowId, url, active: true });
  const name = key(tab.id);
  const old = !fresh && (await session.get(name))[name];
  let queued = 0;
  try {
    const context = review.context(value);
    const queue = files.slice(0, 100).flatMap(item => {
      const file = core.parseBlobUrl(item.url), base = core.parseBlobUrl(item.before);
      if (!review.pinned(file) || file.gist || item.url.length > 2048) return [];
      return [{ url: file.base + '/blob/' + core.encodePath(file.target), before: review.pinned(base) && !base.gist ? base.sourceUrl : '',
        change: ['added', 'deleted', 'renamed', 'modified'].includes(item.change) ? item.change : '' }];
    });
    queued = queue.length;
    const pr = origin.url?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?=\/|$)/)?.[0];
    await session.set({ [name]: { id, windowId: tab.windowId, origin: origin.id, source: page.sourceUrl,
      before: context ? '' : core.parseBlobUrl(before)?.sourceUrl || '', context, files: queue, pr: pr || '',
      base: core.SHA.test(base) ? base : '',
      headRepo: /^[\w.-]+\/[\w.-]+$/.test(headRepo) ? headRepo : '',
      revision: pr && /\/pull\/\d+\/(?:files|changes)$/.test(new URL(origin.url).pathname) &&
        core.SHA.test(revision) ? revision : '' } });
    if (!fresh) await chrome.tabs.update(tab.id, { url, active: true });
    log('background.session.open', { reused: !fresh, files: queued, ok: true });
  } catch (error) {
    log('background.session.open', { reused: !fresh, files: queued, ok: false, code: errorCode(error) });
    if (old) await session.set({ [name]: old });
    else await session.remove(name);
    if (fresh && tab) await chrome.tabs.remove(tab.id).catch(error => log('background.error', { area: 'tab', code: errorCode(error) }));
    throw error;
  }
}

/** Only a bound extension preview may access its session metadata or Raw rules. */
async function handle(message, sender) {
  if (message.type === 'OPEN' && sender.frameId === 0 && sender.url?.startsWith('https://github.com/')) {
    return openPreview(message.url, sender.tab, message.before, message.files, message.revision, message.base, message.headRepo);
  }
  const tabId = GitHubRawMimeRules.previewTabId(sender, previewUrl);
  if (tabId === null || sender.frameId !== 0) throw Error('expired');
  const name = key(tabId), record = (await session.get(name))[name];
  if (!record || sender.url !== previewUrl + '?id=' + record.id) throw Error('expired');
  if (message.type === 'SESSION') {
    await rules.setEnabled(tabId, false);
    if (record.dirty) await protectDraft(tabId, record, false);
    return record;
  }
  if (message.type === 'DRAFT') {
    const dirty = Boolean(message.dirty);
    try {
      await protectDraft(tabId, record, dirty);
      log('background.session.draft', { dirty, ok: true });
    } catch (error) {
      log('background.session.draft', { dirty, ok: false, code: errorCode(error) });
      throw error;
    }
    return;
  }
  if (message.type === 'SAVE') {
    try {
      const source = core.parseBlobUrl(message.source), pinned = core.parseBlobUrl(message.pinned);
      if (!source || !pinned) throw Error('unavailable');
      const context = source.sourceUrl === record.source && !message.before ? record.context : null;
      await session.set({ [name]: { ...record, context, source: source.sourceUrl, pinned: pinned.sourceUrl,
        before: core.parseBlobUrl(message.before)?.sourceUrl || '' } });
      log('background.session.save', { ok: true });
    } catch (error) {
      log('background.session.save', { ok: false, code: errorCode(error) });
      throw error;
    }
  } else if (message.type === 'RULES') {
    const enabled = Boolean(message.enabled);
    try {
      if (enabled && !await chrome.permissions.contains({ origins: [GitHubRawMimeRules.RAW_ORIGIN] })) {
        log('background.permission.denied', { scope: 'raw' });
        throw Error('permission');
      }
      await rules.setEnabled(tabId, enabled);
      log('background.rules', { enabled, ok: true });
    } catch (error) {
      log('background.rules', { enabled, ok: false, code: errorCode(error) });
      throw error;
    }
  }
}

// Only undo a discard preference this preview actually changed.
async function protectDraft(id, record, dirty) {
  if (dirty === !!record.dirty) return;
  const restoreDiscard = dirty && (await chrome.tabs.get(id)).autoDiscardable === true;
  if (restoreDiscard || record.restoreDiscard) await chrome.tabs.update(id, { autoDiscardable: !dirty });
  try {
    await session.set({ [key(id)]: { ...record, dirty, restoreDiscard } });
  } catch (error) {
    log('background.error', { area: 'draft', code: errorCode(error) });
    if (restoreDiscard || record.restoreDiscard) await chrome.tabs.update(id, { autoDiscardable: dirty });
    throw error;
  }
}

const MESSAGE_TYPES = new Set(['OPEN', 'SESSION', 'DRAFT', 'SAVE', 'RULES']);
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const type = MESSAGE_TYPES.has(message?.type) ? message.type : 'OTHER';
  queue(() => handle(message, sender)).then(
    value => { log('background.message', { type, ok: true }); reply({ ok: true, value }); },
    error => { log('background.message', { type, ok: false, code: errorCode(error) }); reply({ ok: false }); }
  );
  return true;
});

// A tab ID survives top-level navigations, unlike the user's opt-in.
async function cleanup(id, closed) {
  const name = key(id), record = (await session.get(name))[name];
  if (!record) return;
  const tab = !closed && await chrome.tabs.get(id).catch(error => {
    log('background.error', { area: 'cleanup', code: errorCode(error) });
    return null;
  });
  const expected = previewUrl + '?id=' + record.id;
  if (!tab || (tab.pendingUrl || tab.url) !== expected) {
    if (tab && record.restoreDiscard) await chrome.tabs.update(id, { autoDiscardable: true }).catch(error => {
      log('background.error', { area: 'cleanup', code: errorCode(error) });
    });
    await session.remove(name);
    await rules.setEnabled(id, false);
    log('background.session.cleanup', { closed });
  }
}
chrome.tabs.onRemoved.addListener(id => queue(() => cleanup(id, true)).catch(error => {
  log('background.error', { area: 'cleanup', code: errorCode(error) });
}));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading') queue(() => cleanup(id, false)).catch(error => {
    log('background.error', { area: 'cleanup', code: errorCode(error) });
  });
});
chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (origins?.includes(GitHubRawMimeRules.RAW_ORIGIN)) {
    log('background.permission.removed', { scope: 'raw' });
    queue(() => rules.clear()).catch(error => log('background.error', { area: 'rules', code: errorCode(error) }));
  }
});
chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({ id: 'file', title: msg('preview'), contexts: ['link'],
      targetUrlPatterns: ['https://github.com/*/*/blob/*', 'https://gist.github.com/*/*'] });
    chrome.contextMenus.create({ id: 'gist', title: msg('preview'), contexts: ['page'], documentUrlPatterns: ['https://gist.github.com/*'] });
    log('background.installed', { ok: true });
  } catch (error) {
    log('background.installed', { ok: false, code: errorCode(error) });
  }
});
function launch(tab, url, trigger) {
  queue(() => openPreview(url, tab)).then(
    () => log('background.launch', { trigger, ok: true }),
    error => {
      log('background.launch', { trigger, ok: false, code: errorCode(error) });
      return chrome.action.setBadgeText({ tabId: tab.id, text: '!' }).catch(error => {
        log('background.error', { area: 'badge', code: errorCode(error) });
      });
    }
  );
}
chrome.contextMenus.onClicked.addListener((info, tab) => launch(tab, info.linkUrl || info.pageUrl, 'context'));
chrome.commands.onCommand.addListener((command, tab) => { if (command === 'preview' && tab) launch(tab, tab.url, 'command'); });
chrome.action.onClicked.addListener(tab => launch(tab, tab.url, 'action'));
