const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('../extension/lib/core.js');

const sha = 'a'.repeat(40);
const base = 'https://github.com/sample/demo';
const sourceUrl = base + '/blob/main/docs/index.html';
const layoutUrl = base + '/_layout/main/docs/index.html';
const styledUrl = base + '/_styled/' + sha + '/docs/index.html';
const payload = { repo: { ownerLogin: 'sample', name: 'demo' }, path: 'docs/index.html',
  refInfo: { name: 'main', currentOid: sha }, blob: { rawLines: ['<h1>Recovered</h1>'] } };
const layout = { payload: { codeViewBlobLayoutRoute: {
  refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
  blob: { displayUrl: sourceUrl + '?raw=true', headerInfo: { isGitLfs: false }, truncated: false }
} } };
const styled = { payload: { 'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Recovered</h1>'] } } };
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

function enabledLog(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-log-'));
  const file = path.join(dir, 'log.js');
  fs.writeFileSync(file, fs.readFileSync(path.join(__dirname, '../extension/lib/log.js'), 'utf8')
    .replace('const DEBUG = false;', 'const DEBUG = true;'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return require(file);
}

function setup(t) {
  const state = { calls: [], lines: [], handler: null };
  const originalFetch = global.fetch, originalInfo = console.info, originalLog = global.GHPreviewLog;
  global.GHPreviewLog = enabledLog(t);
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

const unsupportedLayout = url => response('', url, 'text/html', 404);

test('fetchSource uses the layout and styled primary path in two requests', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response(JSON.stringify(styled), url, 'application/json');
    throw Error('unexpected URL');
  };
  const controller = new AbortController();
  const result = await core.fetchSource(sourceUrl, controller.signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(result.primary, 'layout');
  assert.equal(result.recovered, undefined);
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, styledUrl]);
  assert.deepEqual(state.calls.map(call => call.options.headers), [
    { Accept: 'application/json' }, { Accept: 'application/json' }
  ]);
  for (const call of state.calls) {
    assert.equal(call.options.credentials, 'include');
    assert.equal(call.options.signal, controller.signal);
  }
  assert.deepEqual(state.lines, []);
});

test('fetchSource preserves slash refs and encoded paths in primary URLs', async t => {
  const state = setup(t);
  const encoded = base + '/blob/feature/topic/docs/hello%20world.xhtml';
  const encodedLayout = base + '/_layout/feature/topic/docs/hello%20world.xhtml';
  const encodedStyled = base + '/_styled/' + sha + '/docs/hello%20world.xhtml';
  const splitLayout = { payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'feature/topic', currentOid: sha }, path: 'docs/hello world.xhtml',
    blob: { displayUrl: encoded + '?raw=true', headerInfo: { isGitLfs: false }, truncated: false }
  } } };
  state.handler = url => {
    if (url === encodedLayout) return response(JSON.stringify(splitLayout), url, 'application/json');
    if (url === encodedStyled) return response(JSON.stringify({ payload: {
      'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Encoded</h1>'] } } }), url, 'application/json');
    throw Error('unexpected URL');
  };
  const result = await core.fetchSource(encoded, new AbortController().signal);
  assert.equal(result.html, '<h1>Encoded</h1>');
  assert.equal(result.primary, 'layout');
  assert.deepEqual(state.calls.map(call => call.url), [encodedLayout, encodedStyled]);
});

test('only blob HTML fallbacks request text/html', async t => {
  const state = setup(t);
  state.handler = url => response('body', url, 'text/plain');
  await core.download('https://raw.githubusercontent.com/sample/demo/' + sha + '/a.css', new AbortController().signal, 1024);
  assert.equal(state.calls[0].options.headers, undefined);
});

test('fetchSource falls back to blob HTML when layout is unsupported and accepts direct JSON', async t => {
  const state = setup(t);
  state.handler = url => url === layoutUrl
    ? unsupportedLayout(url)
    : response(JSON.stringify({ payload }), sourceUrl, 'application/json');
  const result = await core.fetchSource(sourceUrl, new AbortController().signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(result.recovered, 'html');
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl]);
  assert.deepEqual(state.calls.map(call => call.options.headers), [
    { Accept: 'application/json' }, { Accept: 'text/html' }
  ]);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'layout' } }
  ]);
});

test('fetchSource supports a missing JSON layout route and omitted embeddedData type', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify({ payload: {} }), url, 'application/json');
    if (url === sourceUrl) return response(html('<script data-target="react-app.embeddedData">' +
      JSON.stringify({ payload }).replaceAll('<', '\\u003c') + '</script>'), url);
    throw Error('unexpected URL');
  };
  const result = await core.fetchSource(sourceUrl, new AbortController().signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(result.recovered, 'html');
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl]);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'layout' } }
  ]);
});

test('fetchSource falls back to blob HTML when the styled route is unsupported', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response('', url, 'text/html', 404);
    if (url === sourceUrl) return response(html(script(payload)), url);
    throw Error('unexpected URL');
  };
  const result = await core.fetchSource(sourceUrl, new AbortController().signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(result.recovered, 'html');
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, styledUrl, sourceUrl]);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'styled' } }
  ]);
});

test('fetchSource falls back once to plain for partial route-only JSON after layout is unsupported', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return unsupportedLayout(url);
    if (url === sourceUrl) return response(JSON.stringify({ meta: { title: 'private title' },
      payload: { codeViewBlobRoute: { headerInfo: { toc: null } } } }), sourceUrl, 'application/json');
    if (url === sourceUrl + '?plain=1') return response(html('<script data-target="react-app.embeddedData">' +
      JSON.stringify({ payload }).replaceAll('<', '\\u003c') + '</script>'), url);
    throw Error('unexpected URL');
  };
  const controller = new AbortController();
  const result = await core.fetchSource(sourceUrl, controller.signal);
  assert.equal(result.html, '<h1>Recovered</h1>');
  assert.equal(result.recovered, 'plain');
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl, sourceUrl + '?plain=1']);
  assert.deepEqual(state.calls.map(call => call.options.headers), [
    { Accept: 'application/json' }, { Accept: 'text/html' }, { Accept: 'text/html' }
  ]);
  for (const call of state.calls) {
    assert.equal(call.options.credentials, 'include');
    assert.equal(call.options.signal, controller.signal);
  }
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'layout' } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'blob', shape: 'json', candidates: 1 } }
  ]);
  assert.ok(!JSON.stringify(state.lines).includes('private'));
});

test('fetchSource logs safe fallback shape when missing payload is exhausted', async t => {
  const state = setup(t);
  state.handler = url => url === layoutUrl ? unsupportedLayout(url) : response(html('no payload'), url);
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'payload');
    assert.equal(error.stage, 'extract');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 0);
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl, sourceUrl + '?plain=1']);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'layout' } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'exhausted', shape: 'html', candidates: 0 } }
  ]);
});

test('fetchSource rejects an invalid plain fallback without retrying', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return unsupportedLayout(url);
    if (url === sourceUrl) return response(html('no payload'), url);
    if (url === sourceUrl + '?plain=1') return response(html(script({ ...payload, repo: { ownerLogin: 'other', name: 'demo' } })), url);
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'repo');
    assert.equal(error.stage, 'match');
    assert.equal(error.shape, 'html');
    assert.equal(error.candidates, 1);
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl, sourceUrl + '?plain=1']);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'layout' } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'exhausted', shape: 'html', candidates: 1 } }
  ]);
});

test('fetchSource rejects a redirected plain fallback response', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return unsupportedLayout(url);
    if (url === sourceUrl) return response(html('no payload'), url);
    if (url === sourceUrl + '?plain=1') return response(html(script(payload)), 'https://github.com/login');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'unavailable');
    assert.equal(error.reason, 'redirect');
    assert.equal(error.stage, 'fetch');
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl, sourceUrl + '?plain=1']);
  assert.deepEqual(state.lines.map(entry), [
    { event: 'source.fallback', fields: { via: 'html', reason: 'unsupported', stage: 'layout' } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'payload', shape: 'html', candidates: 0 } },
    { event: 'source.fallback', fields: { via: 'plain', reason: 'exhausted' } }
  ]);
});

test('fetchSource rejects mismatched layout before styled fetch', async t => {
  const state = setup(t);
  const mismatch = { payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
    blob: { displayUrl: 'https://github.com/other/demo/blob/main/docs/index.html?raw=true' }
  } } };
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify(mismatch), url, 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'repo');
    assert.equal(error.stage, 'layout');
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl]);
  assert.deepEqual(state.lines, []);
});

test('fetchSource rejects blocked layout before styled fetch', async t => {
  const state = setup(t);
  const lfs = { payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
    blob: { displayUrl: sourceUrl + '?raw=true', headerInfo: { isGitLfs: true }, truncated: false }
  } } };
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify(lfs), url, 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'lfs');
    assert.equal(error.stage, 'content');
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl]);
  assert.deepEqual(state.lines, []);
});

test('fetchSource rejects a wrong styled response URL', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response(JSON.stringify(styled), 'https://github.com/login', 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'unavailable');
    assert.equal(error.reason, 'redirect');
    assert.equal(error.stage, 'styled');
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, styledUrl]);
  assert.deepEqual(state.lines, []);
});

test('fetchSource rejects invalid styled lines without retrying', async t => {
  const state = setup(t);
  state.handler = url => {
    if (url === layoutUrl) return response(JSON.stringify(layout), url, 'application/json');
    if (url === styledUrl) return response(JSON.stringify({ payload: {
      'codeViewBlobLayoutRoute.StyledBlob': { rawLines: [42] } } }), url, 'application/json');
    throw Error('unexpected URL');
  };
  await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
    assert.equal(error.message, 'incomplete');
    assert.equal(error.reason, 'lines');
    assert.equal(error.stage, 'lines');
    return true;
  });
  assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, styledUrl]);
  assert.deepEqual(state.lines, []);
});

test('fetchSource fails closed on primary layout redirect, binary, truncated, permission and cancellation', async t => {
  const state = setup(t);
  const cases = [
    ['redirect', () => response(JSON.stringify(layout), 'https://github.com/login', 'application/json'),
      error => error.message === 'unavailable' && error.reason === 'redirect' && error.stage === 'layout'],
    ['binary', () => response(JSON.stringify({ payload: { codeViewBlobLayoutRoute: {
      refInfo: layout.payload.codeViewBlobLayoutRoute.refInfo, path: 'docs/index.html',
      blob: { displayUrl: sourceUrl + '?raw=true', isBinary: true } } } }), layoutUrl, 'application/json'),
      error => error.message === 'binary' && error.reason === 'binary' && error.stage === 'content'],
    ['truncated', () => response(JSON.stringify({ payload: { codeViewBlobLayoutRoute: {
      refInfo: layout.payload.codeViewBlobLayoutRoute.refInfo, path: 'docs/index.html',
      blob: { displayUrl: sourceUrl + '?raw=true', truncated: true } } } }), layoutUrl, 'application/json'),
      error => error.message === 'incomplete' && error.reason === 'truncated' && error.stage === 'content'],
    ['permission', () => response('forbidden', layoutUrl, 'text/html', 403), error => error.message === 'access'],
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
    assert.deepEqual(state.calls.map(call => call.url), [layoutUrl], name + ' made extra requests');
    assert.ok(!state.lines.some(line => line.includes('source.fallback')), name + ' logged fallback');
  }
});

test('fetchSource does not fall back to plain on normal mismatch, binary, truncated, auth, redirect or cancellation', async t => {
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
    state.handler = url => url === layoutUrl ? unsupportedLayout(url) : make();
    await assert.rejects(core.fetchSource(sourceUrl, new AbortController().signal), error => {
      assert.ok(check(error), name + ': ' + JSON.stringify({ message: error.message, reason: error.reason, stage: error.stage }));
      return true;
    });
    assert.deepEqual(state.calls.map(call => call.url), [layoutUrl, sourceUrl], name + ' fell back to plain');
    assert.ok(!state.lines.some(line => line.includes('"via":"plain"')), name + ' logged plain fallback');
  }
});
