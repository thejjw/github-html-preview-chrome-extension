// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// Central structured logging. Events and metadata are allowlisted so raw URLs,
// paths, repository data, errors, tokens and document contents are never written.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GHPreviewLog = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const PREFIX = '[GHPreview]';
  const MAX_BUFFERED = 64;
  const SAFE_CODES = new Set([
    'access', 'aborted', 'assetLarge', 'binary', 'blocked', 'budget', 'canceled', 'compareError',
    'copyError', 'empty', 'expired', 'failed', 'gist', 'incomplete', 'invalid', 'kept', 'large',
    'missing', 'network', 'noBase', 'permission', 'prFailed', 'redirect', 'saveError', 'scriptsOff',
    'timeout', 'unavailable', 'unknown', 'unsupported'
  ]);
  const VALUES = {
    page: new Set(['blob', 'diff', 'listing', 'other']),
    mode: new Set(['local', 'repo', 'active']),
    type: new Set(['OPEN', 'SESSION', 'DRAFT', 'SAVE', 'RULES', 'SOURCE', 'PR_HEAD', 'DIFF', 'OTHER']),
    action: new Set(['open', 'initial', 'reload', 'fresh', 'latest', 'back', 'forward', 'link', 'queue']),
    via: new Set(['tab', 'fetch', 'gist']),
    reason: new Set(['port', 'access', 'invalid']),
    scope: new Set(['raw', 'gist']),
    trigger: new Set(['context', 'command', 'action']),
    area: new Set([
      'extract', 'port', 'diff', 'tab', 'open', 'draft', 'cleanup', 'badge', 'rules', 'queue', 'install',
      'init', 'preferences', 'clipboard', 'pair', 'dual', 'link', 'share', 'session', 'static', 'compare',
      'permission', 'operation', 'user', 'source', 'render', 'pane'
    ]),
    code: SAFE_CODES
  };
  // Fixed event catalog. Unknown event names are dropped instead of being written.
  const SCHEMA = {
    'content.init': ['page'],
    'content.navigate': ['page'],
    'content.open': ['ok', 'code'],
    'content.source': ['type', 'ok', 'code'],
    'content.error': ['area', 'code'],
    'background.started': [],
    'background.installed': ['ok', 'code'],
    'background.message': ['type', 'ok', 'code'],
    'background.session.open': ['reused', 'files', 'ok', 'code'],
    'background.session.save': ['ok', 'code'],
    'background.session.draft': ['dirty', 'ok', 'code'],
    'background.session.cleanup': ['closed'],
    'background.rules': ['enabled', 'ok', 'code'],
    'background.permission.denied': ['scope'],
    'background.permission.removed': ['scope'],
    'background.launch': ['trigger', 'ok', 'code'],
    'background.error': ['area', 'code'],
    'fetch.retry': ['status'],
    'fetch.error': ['code'],
    'source.loaded': ['via'],
    'source.fallback': ['via', 'reason'],
    'source.error': ['code'],
    'preferences.load': ['ok', 'code'],
    'preferences.save': ['ok', 'code'],
    'preview.session': ['ok', 'code'],
    'preview.render': ['panes', 'dual', 'compare', 'mode'],
    'preview.navigate': ['action', 'ok', 'code'],
    'preview.mode': ['mode', 'ok', 'code'],
    'preview.compare': ['ok', 'code'],
    'preview.permission': ['scope', 'granted'],
    'preview.permission.removed': ['scope'],
    'preview.error': ['area', 'code'],
    'preview.pane.ready': ['mode', 'loaded', 'cached', 'failures'],
    'preview.pane.invalid': ['mode'],
    'preview.discover': ['ok', 'files', 'partial', 'code'],
    'preview.prCheck': ['ok', 'changed', 'code'],
    'preview.static': ['ok', 'clear', 'remap', 'code'],
    'preview.cancel': ['area']
  };
  const count = value => Number.isInteger(value) && value >= 0 && value <= 100000;
  const bool = value => typeof value === 'boolean';
  const VALIDATORS = {
    page: value => VALUES.page.has(value),
    mode: value => VALUES.mode.has(value),
    type: value => VALUES.type.has(value),
    action: value => VALUES.action.has(value),
    via: value => VALUES.via.has(value),
    reason: value => VALUES.reason.has(value),
    scope: value => VALUES.scope.has(value),
    trigger: value => VALUES.trigger.has(value),
    area: value => VALUES.area.has(value),
    code: value => VALUES.code.has(value),
    status: value => [429, 500, 502, 503, 504].includes(value),
    files: count, panes: count, loaded: count, cached: count, failures: count,
    ok: bool, reused: bool, dirty: bool, closed: bool, enabled: bool, granted: bool,
    dual: bool, compare: bool, partial: bool, changed: bool, clear: bool, remap: bool
  };

  let enabled = false;
  let initialized = false;
  let explicit = null;
  let listening = false;
  let initPromise = null;
  const buffered = [];

  function write(event, data) {
    if (Object.keys(data).length) console.info(PREFIX + ' ' + event, data);
    else console.info(PREFIX + ' ' + event);
  }

  // Keep only allowlisted fields with validated primitive values.
  function sanitize(event, meta) {
    const fields = Object.hasOwn(SCHEMA, event) ? SCHEMA[event] : null;
    if (!fields) return null;
    const data = {};
    if (meta && typeof meta === 'object') {
      for (const key of fields) {
        if (!Object.hasOwn(meta, key)) continue;
        try {
          const value = meta[key];
          if (VALIDATORS[key](value)) data[key] = value;
        } catch { /* Ignore malformed metadata. */ }
      }
    }
    return data;
  }

  /** Map an error to a fixed safe code without exposing its message. */
  function code(error) {
    if (typeof error === 'string') return SAFE_CODES.has(error) ? error : 'unknown';
    if (!error || typeof error !== 'object') return 'unknown';
    if (error.name === 'AbortError') return 'aborted';
    if (error.name === 'TimeoutError') return 'timeout';
    const message = typeof error.message === 'string' ? error.message : '';
    if (SAFE_CODES.has(message)) return message;
    if (error.name === 'TypeError' && /^(?:Failed to fetch|NetworkError|Load failed)/i.test(message)) return 'network';
    return 'unknown';
  }

  function listen() {
    if (listening) return;
    const storage = root.chrome && root.chrome.storage;
    if (!storage?.onChanged?.addListener) return;
    listening = true;
    storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes || typeof changes !== 'object' || !Object.hasOwn(changes, 'display')) return;
      const next = changes.display?.newValue;
      setEnabled(!(next && typeof next === 'object' && next.debugLogging === false));
    });
  }

  /** Load the persisted preference before releasing buffered startup events. */
  function init() {
    if (initPromise) return initPromise;
    listen();
    initPromise = (async () => {
      let value = true;
      try {
        const storage = root.chrome && root.chrome.storage;
        if (storage?.local?.get) {
          const stored = await storage.local.get('display');
          const display = stored?.display;
          value = !(display && typeof display === 'object' && display.debugLogging === false);
        }
      } catch { value = false; }
      initialized = true;
      enabled = explicit === null ? value : explicit;
      const pending = buffered.splice(0);
      if (enabled) for (const [event, data] of pending) write(event, data);
      return enabled;
    })();
    return initPromise;
  }

  /** Apply a live preference change to this context. */
  function setEnabled(value) {
    explicit = value !== false;
    enabled = explicit;
    if (!enabled) buffered.length = 0;
  }

  /** Emit a structured event if it is in the fixed catalog and logging is enabled. */
  function log(event, meta) {
    if (initialized && !enabled) return false;
    const data = sanitize(event, meta);
    if (!data) return false;
    if (!initialized) {
      if (buffered.length < MAX_BUFFERED) buffered.push([event, data]);
      return true;
    }
    write(event, data);
    return true;
  }

  return {
    PREFIX, MAX_BUFFERED, EVENTS: Object.freeze(Object.keys(SCHEMA)),
    init, setEnabled, isEnabled: () => enabled, log, code
  };
});
