const test = require('node:test');
const assert = require('node:assert/strict');

function fresh(storageValue, { fail = false } = {}) {
  const key = require.resolve('../extension/lib/log.js');
  delete require.cache[key];
  const calls = [], listeners = [];
  const original = console.info;
  console.info = (...args) => calls.push(args);
  global.chrome = {
    storage: {
      local: { get: async () => { if (fail) throw Error('storage secret'); return storageValue; } },
      onChanged: { addListener: listener => listeners.push(listener) }
    }
  };
  const api = require('../extension/lib/log.js');
  const cleanup = () => {
    console.info = original;
    delete global.chrome;
    delete require.cache[key];
  };
  return { api, calls, listeners, cleanup };
}

test('logging is on by default and flushes buffered startup events', async t => {
  const { api, calls, cleanup } = fresh({});
  t.after(cleanup);
  assert.equal(api.log('content.init', { page: 'blob' }), true);
  assert.equal(calls.length, 0);
  assert.equal(await api.init(), true);
  assert.equal(api.isEnabled(), true);
  assert.deepEqual(calls, [['[GHPreview] content.init', { page: 'blob' }]]);
  api.log('background.message', { type: 'OPEN', ok: true });
  assert.deepEqual(calls[1], ['[GHPreview] background.message', { type: 'OPEN', ok: true }]);
  assert.ok(api.EVENTS.includes('content.init'));
  assert.ok(api.EVENTS.includes('preview.render'));
});

test('a saved off preference suppresses early and later events', async t => {
  const { api, calls, cleanup } = fresh({ display: { debugLogging: false } });
  t.after(cleanup);
  api.log('preview.render', { panes: 1, dual: false, compare: false, mode: 'local' });
  assert.equal(calls.length, 0);
  assert.equal(await api.init(), false);
  assert.equal(api.isEnabled(), false);
  assert.equal(calls.length, 0);
  let touched = false;
  const meta = { get area() { touched = true; return 'rules'; }, code: 'timeout' };
  assert.equal(api.log('preview.error', meta), false);
  assert.equal(touched, false);
  assert.equal(calls.length, 0);
});

test('storage changes switch logging live and ignore other areas', async t => {
  const { api, calls, listeners, cleanup } = fresh({ display: { debugLogging: true } });
  t.after(cleanup);
  await api.init();
  assert.equal(listeners.length, 1);
  const [listener] = listeners;
  api.log('content.init', { page: 'blob' });
  assert.equal(calls.length, 1);
  listener({ display: { newValue: { debugLogging: false } } }, 'local');
  assert.equal(api.isEnabled(), false);
  api.log('content.init', { page: 'blob' });
  assert.equal(calls.length, 1);
  listener({ display: { newValue: { debugLogging: true } } }, 'sync');
  assert.equal(api.isEnabled(), false);
  listener({ display: { newValue: { debugLogging: true } } }, 'local');
  assert.equal(api.isEnabled(), true);
  api.log('content.init', { page: 'blob' });
  assert.equal(calls.length, 2);
  listener({ display: {} }, 'local');
  assert.equal(api.isEnabled(), true);
});

test('unknown events, metadata and raw errors never reach the console', async t => {
  const { api, calls, cleanup } = fresh({});
  t.after(cleanup);
  await api.init();
  assert.equal(api.log('unknown.event', { code: 'timeout' }), false);
  assert.equal(api.log('preview.error', {
    area: 'rules', code: 'timeout', url: 'https://github.com/private/repo/blob/main/secret.html',
    path: 'docs/secret.html', repo: 'private/repo', token: 'ghp_secret', message: 'raw error text',
    contents: '<h1>secret</h1>', error: Error('raw error')
  }), true);
  assert.deepEqual(calls, [['[GHPreview] preview.error', { area: 'rules', code: 'timeout' }]]);
  assert.ok(!JSON.stringify(calls).includes('secret'));
  api.log('preview.render', { panes: '1', dual: 'no', compare: 0, mode: 'https://evil.example' });
  assert.deepEqual(calls[1], ['[GHPreview] preview.render']);
  api.log('preview.render', { panes: 2, dual: false, compare: true, mode: 'active' });
  assert.deepEqual(calls[2], ['[GHPreview] preview.render', { panes: 2, dual: false, compare: true, mode: 'active' }]);
  assert.equal(api.code(Error('private repo path /x')), 'unknown');
  assert.equal(api.code(Error('timeout')), 'timeout');
  assert.equal(api.code(new DOMException('aborted', 'AbortError')), 'aborted');
  assert.equal(api.code(new TypeError('Failed to fetch')), 'network');
});

test('a failed preference read discards startup logs until a successful settings change', async t => {
  const { api, calls, listeners, cleanup } = fresh(null, { fail: true });
  t.after(cleanup);
  api.log('background.started');
  assert.equal(await api.init(), false);
  assert.equal(calls.length, 0);
  api.log('content.init', { page: 'blob' });
  assert.equal(calls.length, 0);
  const [listener] = listeners;
  listener({ display: { newValue: { debugLogging: true } } }, 'local');
  assert.equal(api.isEnabled(), true);
  api.log('content.init', { page: 'blob' });
  assert.deepEqual(calls, [['[GHPreview] content.init', { page: 'blob' }]]);
});
