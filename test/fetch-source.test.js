const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/lib/core.js');
const log = require('../extension/lib/log.js');

const sha = 'a'.repeat(40);
const sourceUrl = 'https://github.com/sample/demo/blob/main/docs/index.html';
const payload = { repo: { ownerLogin: 'sample', name: 'demo' }, path: 'docs/index.html',
  refInfo: { name: 'main', currentOid: sha }, blob: { rawLines: ['<h1>Recovered</h1>'] } };
const script = value => '<script type="application/json">' + JSON.stringify({ payload: value }).replaceAll('<', '\\u003c') + '</script>';
const html = body => '<!doctype html><html><body>' + body + '</body></html>';
const response = (body, url, type = 'text/html', status = 200) => ({
  ok: status >= 200 && status < 300, status, url,
  body: new Response(body).body, headers: new Headers({ 'content-type': type })
});

function entry(line) {
  assert.ok(line.startsWith('[GHPreview] '));
  const rest = line.slice('[GHPreview] '.length), split = rest.indexOf(' ');
  assert.ok(split > 0);
  const data = JSON.parse(rest.slice(split + 1));
  assert.ok(Number.isInteger(data.rev) && data.rev >= 1);
  const { rev, ...fields } = data;
  return { event: rest.slice(0, split), fields };
}

function setup(t) {
  const state = { calls: [], lines: [], handler: null };
  const originalFetch = global.fetch, originalInfo = console.info, originalLog = global.GHPreviewLog;
  global.GHPreviewLog = log;
  console.info = (...args) => state.lines.push(args[0]);
  global.fetch = async (url, options) => {
    state.calls.push({ url, options });
    return state.handler(url, options, state.calls.length);
  };
  t.after(() => {
    global.fetch = originalFetch;
    console.info = originalInfo;
    if (originalLog === undefined) delete global.GHPreviewLog;
    else global.GHPreviewLog = originalLog;
  });
  return state;
}

test('fetchSource requests text/html and accepts complete direct JSON envelopes', async t => {
  const state = setup(t);
  state.handler = () => response(JSON.stringify({ payload }), sourceUrl, 'application/json');
  const result = await core.fetchSource(sourceUrl, new AbortController().signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].url, sourceUrl);
  assert.deepEqual(state.calls[0].options.headers, { Accept: 'text/html' });
  assert.equal(state.calls[0].options.credentials, 'include');
  assert.deepEqual(state.lines, []);
});

test('only blob page fetches request text/html', async t => {
  const state = setup(t);
  state.handler = url => response('body', url, 'text/plain');
  await core.download('https://raw.githubusercontent.com/sample/demo/' + sha + '/a.css', new AbortController().signal, 1024);
  assert.equal(state.calls[0].options.headers, undefined);
});

test('fetchSource falls back once for partial route-only JSON and supports omitted script type', async t => {
  const state = setup(t);
  state.handler = (url, options, count) => count === 1
    ? response(JSON.stringify({ meta: { title: 'private title' }, payload: { codeViewBlobRoute: { headerInfo: { toc: null } } } }),
      sourceUrl, 'application/json')
    : response(html('<script data-target="react-app.embeddedData">' +
      JSON.stringify({ payload }).replaceAll('<', '\\u003c') + '</script>'), url);
  const controller = new AbortController();
  const result = await core.fetchSource(sourceUrl, controller.signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(state.calls.length, 2);
  assert.equal(state.calls[0].url, sourceUrl);
  assert.equal(state.calls[1].url, sourceUrl + '?plain=1');
  for (const call of state.calls) {
    assert.deepEqual(call.options.headers, { Accept: 'text/html' });
    assert.equal(call.options.credentials, 'include');
    assert.equal(call.options.signal, controller.signal);
  }
  assert.deepEqual(state.lines.map(entry), [{ event: 'source.fallback', fields: { via: 'plain', reason: 'blob', shape: 'json', candidates: 1 } }]);
  assert.ok(!JSON.stringify(state.lines).includes('private'));
});

test('fetchSource logs safe fallback shape when missing payload is exhausted', async t => {
  const state = setup(t);
  state.handler = url => response(html('no payload'), url);
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'payload');
    assert.equal(error.stage, 'extract');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 0);
    return true;
  });
  assert.equal(state.calls.length, 2);
  assert.equal(state.calls[1].url, sourceUrl + '?plain=1');
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'exhausted', shape: 'html', candidates: 0 } }
  ]);
});

test('fetchSource rejects an invalid fallback without retrying', async t => {
  const state = setup(t);
  state.handler = (url, options, count) => count === 1
    ? response(html('no payload'), sourceUrl)
    : response(html(script({ ...payload, repo: { ownerLogin: 'other', name: 'demo' } })), url);
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'repo');
    assert.equal(error.stage, 'match');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 1);
    return true;
  });
  assert.equal(state.calls.length, 2);
  assert.equal(state.calls[1].url, sourceUrl + '?plain=1');
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'exhausted', shape: 'html', candidates: 1 } }
  ]);
});

test('fetchSource rejects a redirected fallback response', async t => {
  const state = setup(t);
  state.handler = (url, options, count) => count === 1
    ? response(html('no payload'), sourceUrl)
    : response(html(script(payload)), 'https://github.com/login');
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'unavailable');
    assert.equal(error.reason, 'redirect');
    assert.equal(error.stage, 'fetch');
    return true;
  });
  assert.equal(state.calls.length, 2);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'exhausted' } }
  ]);
});

test('fetchSource does not fall back on mismatch, binary, truncated, auth, redirect or cancellation', async t => {
  const state = setup(t);
  const cases = [
    ['mismatch', () => response(html(script({ ...payload, repo: { ownerLogin: 'other', name: 'demo' } })), sourceUrl),
      error => error.reason === 'repo' && error.stage === 'match'],
    ['binary', () => response(html(script({ ...payload, blob: { ...payload.blob, isBinary: true } })), sourceUrl),
      error => error.reason === 'binary' && error.stage === 'content'],
    ['truncated', () => response(html(script({ ...payload, truncated: true })), sourceUrl),
      error => error.reason === 'truncated' && error.stage === 'content'],
    ['auth', () => response('forbidden', sourceUrl, 'text/html', 403), error => error.message === 'access'],
    ['redirect', () => response(html(script(payload)), 'https://github.com/login'),
      error => error.message === 'unavailable' && error.reason === 'redirect'],
    ['cancel', () => { throw new DOMException('Aborted', 'AbortError'); }, error => error.name === 'AbortError']
  ];
  for (const [name, make, check] of cases) {
    state.calls.length = 0;
    state.lines.length = 0;
    state.handler = make;
    await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
      assert.ok(check(error), name + ': ' + JSON.stringify({ message: error.message, reason: error.reason, stage: error.stage }));
      return true;
    });
    assert.equal(state.calls.length, 1, name + ' fell back');
    assert.ok(!state.lines.some(line => line.includes('source.fallback')), name + ' logged fallback');
  }
});
