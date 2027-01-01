const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/lib/core.js');
const log = require('../extension/lib/log.js');

const sha = 'a'.repeat(40);
const sourceUrl = 'https://github.com/sample/demo/blob/main/docs/index.html';
const payload = { repo: { ownerLogin: 'sample', name: 'demo' }, path: 'docs/index.html',
  refInfo: { name: 'main', currentOid: sha }, blob: { rawLines: ['<h1>Recovered</h1>'] } };
const base = 'https://github.com/sample/demo';
const layoutUrl = base + '/_layout/main/docs/index.html';
const styledUrl = base + '/_styled/' + sha + '/docs/index.html';
const layout = { payload: { codeViewBlobLayoutRoute: {
  refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
  blob: { displayUrl: sourceUrl + '?raw=true', headerInfo: { isGitLfs: false }, truncated: false }
} } };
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
  assert.equal(result.recovered, 'plain');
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
    assert.equal(error.stage, 'layout');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 0);
    return true;
  });
  assert.equal(state.calls.length, 3);
  assert.equal(state.calls[1].url, sourceUrl + '?plain=1');
  assert.equal(state.calls[2].url, layoutUrl);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'layout', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'layout', reason: 'exhausted', shape: 'html', candidates: 0 } }
  ]);
});

test('fetchSource recovers split layout and styled payload when normal and plain lack payload', async t => {
  const state = setup(t);
  const styled = { payload: { 'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Recovered</h1>'] } } };
  state.handler = url => {
    if (url === sourceUrl) return response(html('no payload'), sourceUrl);
    if (url === sourceUrl + '?plain=1') return response(html(
      '<script type="application/json">{"payload":null}</script><script type="application/json">{"payload":null}</script>'), url);
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response(JSON.stringify(styled), url, 'application/json');
    throw Error('unexpected URL');
  };
  const controller = new AbortController();
  const result = await core.fetchSource(sourceUrl, controller.signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(result.recovered, 'layout');
  assert.deepEqual(state.calls.map(call => call.url), [sourceUrl, sourceUrl + '?plain=1', layoutUrl, styledUrl]);
  assert.deepEqual(state.calls.map(call => call.options.headers), [
    { Accept: 'text/html' }, { Accept: 'text/html' }, { Accept: 'application/json' }, { Accept: 'application/json' }
  ]);
  for (const call of state.calls) {
    assert.equal(call.options.credentials, 'include');
    assert.equal(call.options.signal, controller.signal);
  }
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'layout', reason: 'payload', shape: 'html', candidates: 2 } }
  ]);
  assert.ok(!JSON.stringify(state.lines).includes('sample'));
  assert.ok(!JSON.stringify(state.lines).includes('docs/index.html'));
});

test('fetchSource preserves slash refs and encoded paths in recovery URLs', async t => {
  const state = setup(t);
  const encoded = 'https://github.com/sample/demo/blob/feature/topic/docs/hello%20world.xhtml';
  const layoutPath = base + '/_layout/feature/topic/docs/hello%20world.xhtml';
  const styledPath = base + '/_styled/' + sha + '/docs/hello%20world.xhtml';
  const splitLayout = { payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'feature/topic', currentOid: sha }, path: 'docs/hello world.xhtml',
    blob: { displayUrl: encoded + '?raw=true', headerInfo: { isGitLfs: false }, truncated: false }
  } } };
  state.handler = url => {
    if (url === encoded) return response(html('no payload'), url);
    if (url === encoded + '?plain=1') return response(html('no payload'), url);
    if (url === layoutPath) return response(JSON.stringify(splitLayout), url, 'application/json');
    if (url === styledPath) return response(JSON.stringify({ payload: {
      'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Encoded</h1>'] } } }), url, 'application/json');
    throw Error('unexpected URL');
  };
  const result = await core.fetchSource(encoded, new AbortController().signal);
  assert.equal(result.html, '<h1>Encoded</h1>');
  assert.equal(result.recovered, 'layout');
  assert.deepEqual(state.calls.map(call => call.url), [encoded, encoded + '?plain=1', layoutPath, styledPath]);
});

test('fetchSource rejects blocked layout before styled fetch', async t => {
  const state = setup(t);
  const lfs = { payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
    blob: { displayUrl: sourceUrl + '?raw=true', headerInfo: { isGitLfs: true }, truncated: false }
  } } };
  state.handler = url => {
    if (url === sourceUrl) return response(html('no payload'), sourceUrl);
    if (url === sourceUrl + '?plain=1') return response(html('no payload'), url);
    if (url === layoutUrl) return response(JSON.stringify(lfs), url, 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'lfs');
    assert.equal(error.stage, 'content');
    assert.equal(error.shape, 'html');
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [sourceUrl, sourceUrl + '?plain=1', layoutUrl]);
});

test('fetchSource rejects mismatched layout before styled fetch', async t => {
  const state = setup(t);
  const mismatch = { payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
    blob: { displayUrl: 'https://github.com/other/demo/blob/main/docs/index.html?raw=true' }
  } } };
  state.handler = url => {
    if (url === sourceUrl) return response(html('no payload'), sourceUrl);
    if (url === sourceUrl + '?plain=1') return response(html('no payload'), url);
    if (url === layoutUrl) return response(JSON.stringify(mismatch), url, 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'repo');
    assert.equal(error.stage, 'layout');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 0);
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [sourceUrl, sourceUrl + '?plain=1', layoutUrl]);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'layout', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'layout', reason: 'exhausted', shape: 'html', candidates: 0 } }
  ]);
});

test('fetchSource rejects a wrong styled response URL', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === sourceUrl) return response(html('no payload'), sourceUrl);
    if (url === sourceUrl + '?plain=1') return response(html('no payload'), url);
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response(JSON.stringify({ payload: {
      'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Wrong URL</h1>'] } } }), 'https://github.com/login', 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'unavailable');
    assert.equal(error.reason, 'redirect');
    assert.equal(error.stage, 'styled');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 0);
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [sourceUrl, sourceUrl + '?plain=1', layoutUrl, styledUrl]);
});

test('fetchSource rejects invalid styled lines without retrying', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === sourceUrl) return response(html('no payload'), sourceUrl);
    if (url === sourceUrl + '?plain=1') return response(html('no payload'), url);
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response(JSON.stringify({ payload: {
      'codeViewBlobLayoutRoute.StyledBlob': { rawLines: [42] } } }), url, 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'lines');
    assert.equal(error.stage, 'lines');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 0);
    return true;
  });
  assert.equal(state.calls.length, 4);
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
