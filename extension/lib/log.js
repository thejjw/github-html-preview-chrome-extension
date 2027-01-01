// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// Central structured logging. Events and metadata are allowlisted so raw URLs,
// paths, repository data, errors, tokens and document contents are never written.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GHPreviewLog = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  // Enable only in a disposable developer build.
  const DEBUG = false;
  // Bump when changing shipped extension code so console logs identify the build.
  const REVISION = 4;
  const PREFIX = '[GHPreview]';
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
    via: new Set(['tab', 'fetch', 'gist', 'plain', 'layout', 'html']),
    reason: new Set([
      'payload', 'blob', 'metadata', 'repo', 'path', 'ref', 'lines', 'truncated', 'lfs', 'binary',
      'validation', 'redirect', 'fetch', 'port', 'access', 'invalid', 'unknown', 'exhausted', 'unsupported'
    ]),
    stage: new Set(['extract', 'match', 'lines', 'content', 'validation', 'fetch', 'port', 'layout', 'styled']),
    shape: new Set(['html', 'json', 'other', 'empty']),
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
    'source.primary': ['via'],
    'source.recovered': ['via'],
    'source.fallback': ['via', 'reason', 'stage', 'shape', 'candidates'],
    'source.error': ['code', 'reason', 'stage', 'shape', 'candidates'],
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
    stage: value => VALUES.stage.has(value),
    shape: value => VALUES.shape.has(value),
    scope: value => VALUES.scope.has(value),
    trigger: value => VALUES.trigger.has(value),
    area: value => VALUES.area.has(value),
    code: value => VALUES.code.has(value),
    status: value => [429, 500, 502, 503, 504].includes(value),
    files: count, panes: count, loaded: count, cached: count, failures: count, candidates: count,
    ok: bool, reused: bool, dirty: bool, closed: bool, enabled: bool, granted: bool,
    dual: bool, compare: bool, partial: bool, changed: bool, clear: bool, remap: bool
  };

  function write(event, data) {
    console.info(PREFIX + ' ' + event + ' ' + JSON.stringify({ rev: REVISION, ...data }));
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

  /** Extract only allowlisted diagnosis fields from an error. */
  function detail(error) {
    const result = {};
    if (!error || typeof error !== 'object') return result;
    if (VALUES.reason.has(error.reason)) result.reason = error.reason;
    if (VALUES.stage.has(error.stage)) result.stage = error.stage;
    if (VALUES.shape.has(error.shape)) result.shape = error.shape;
    if (count(error.candidates)) result.candidates = error.candidates;
    return result;
  }

  /** Emit a structured event when this build enables developer logging. */
  function log(event, meta) {
    if (!DEBUG) return false;
    const data = sanitize(event, meta);
    if (!data) return false;
    write(event, data);
    return true;
  }

  return { PREFIX, EVENTS: Object.freeze(Object.keys(SCHEMA)), log, code, detail };
});
