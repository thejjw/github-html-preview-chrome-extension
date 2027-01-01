const test = require('node:test');
const assert = require('node:assert/strict');

function fresh() {
  const key = require.resolve('../extension/lib/log.js');
  delete require.cache[key];
  const calls = [];
  const original = console.info;
  console.info = (...args) => calls.push(args);
  const api = require('../extension/lib/log.js');
  const cleanup = () => {
    console.info = original;
    delete require.cache[key];
  };
  return { api, calls, cleanup };
}

test('developer logging emits single inline allowlisted events', t => {
  const { api, calls, cleanup } = fresh();
  t.after(cleanup);
  assert.equal(api.log('content.init', { page: 'blob' }), true);
  assert.deepEqual(calls, [['[GHPreview] content.init {"page":"blob"}']]);
  api.log('source.error', { code: 'incomplete', reason: 'lines', stage: 'lines' });
  assert.deepEqual(calls[1], ['[GHPreview] source.error {"code":"incomplete","reason":"lines","stage":"lines"}']);
  api.log('background.message', { type: 'OPEN', ok: true });
  assert.deepEqual(calls[2], ['[GHPreview] background.message {"type":"OPEN","ok":true}']);
  api.log('source.fallback', { via: 'plain', reason: 'payload', shape: 'json', candidates: 1 });
  assert.deepEqual(calls[3], ['[GHPreview] source.fallback {"via":"plain","reason":"payload","shape":"json","candidates":1}']);
  assert.ok(api.EVENTS.includes('content.init'));
  assert.ok(api.EVENTS.includes('source.error'));
  assert.equal(api.init, undefined);
  assert.equal(api.setEnabled, undefined);
});

test('unknown events, metadata and raw errors never reach the console', t => {
  const { api, calls, cleanup } = fresh();
  t.after(cleanup);
  assert.equal(api.log('unknown.event', { code: 'timeout' }), false);
  assert.equal(api.log('preview.error', {
    area: 'rules', code: 'timeout', url: 'https://github.com/private/repo/blob/main/secret.html',
    path: 'docs/secret.html', repo: 'private/repo', token: 'ghp_secret', message: 'raw error text',
    contents: '<h1>secret</h1>', error: Error('raw error')
  }), true);
  assert.deepEqual(calls, [['[GHPreview] preview.error {"area":"rules","code":"timeout"}']]);
  assert.ok(!JSON.stringify(calls).includes('secret'));
  api.log('preview.render', { panes: '1', dual: 'no', compare: 0, mode: 'https://evil.example' });
  assert.deepEqual(calls[1], ['[GHPreview] preview.render']);
  api.log('preview.render', { panes: 2, dual: false, compare: true, mode: 'active' });
  assert.deepEqual(calls[2], ['[GHPreview] preview.render {"panes":2,"dual":false,"compare":true,"mode":"active"}']);
  api.log('source.error', { code: 'incomplete', reason: 'https://secret', stage: 'docs/secret', shape: 'https://secret', candidates: 'x' });
  assert.deepEqual(calls[3], ['[GHPreview] source.error {"code":"incomplete"}']);
  api.log('source.error', { code: 'incomplete', reason: 'payload', stage: 'extract', shape: 'html', candidates: 0 });
  assert.deepEqual(calls[4], ['[GHPreview] source.error {"code":"incomplete","reason":"payload","stage":"extract","shape":"html","candidates":0}']);
  assert.equal(api.code(Error('private repo path /x')), 'unknown');
  assert.equal(api.code(Error('timeout')), 'timeout');
  assert.equal(api.code(new DOMException('aborted', 'AbortError')), 'aborted');
  assert.equal(api.code(new TypeError('Failed to fetch')), 'network');
  assert.deepEqual(api.detail(Object.assign(Error('incomplete'), { reason: 'lines', stage: 'lines' })), { reason: 'lines', stage: 'lines' });
  assert.deepEqual(api.detail(Object.assign(Error('x'), { reason: 'lines', stage: 'lines', shape: 'html', candidates: 2 })),
    { reason: 'lines', stage: 'lines', shape: 'html', candidates: 2 });
  assert.deepEqual(api.detail(Object.assign(Error('x'), { reason: 'https://secret', stage: 'docs/secret', shape: 'https://secret', candidates: 'x' })), {});
});
