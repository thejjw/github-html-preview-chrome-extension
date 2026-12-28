const { test } = require('node:test');
const assert = require('node:assert/strict');
global.GitHubHtmlPreview = require('../extension/lib/core.js');
require('../extension/lib/review.js');
require('../extension/lib/resources.js');
require('../extension/lib/assets.js');
const prefix = 'https://github.com/sample/demo/blob/';
const sha = 'a'.repeat(40), pinned = prefix + sha + '/index.html';

test('only bounded pinned share hints survive fragment parsing', () => {
  const url = review.share({ pinned }, { pinned }, { width: 390, height: 600 }, 'overlay', 'test #1');
  assert.deepEqual(review.context(url + '&mode=active&raw=true'), { width: 390, height: 600, layout: 'overlay', heading: 'test #1', before: pinned });
  for (const invalid of [url.replace(sha, 'main'), url.replace('390', '10000'), url.replace('overlay', 'active'), url + 'x'.repeat(4096)]) {
    assert.equal(review.context(invalid), null);
  }
});

test('a PR check rejects other pull requests, ambiguous heads, redirects to login and missing metadata', async () => {
  const pr = 'https://github.com/sample/demo/pull/14', original = global.fetch;
  const toc = head => '<details-menu src="/sample/demo/pull/14/show_toc?sha2=' + head + '"></details-menu>';
  const check = (html, url = pr + '/changes') => {
    global.fetch = async () => ({ url, ok: true, body: new Response(html).body, headers: new Headers() });
    return GitHubHtmlPreview.checkRevision(pr, new AbortController().signal);
  };
  try {
    assert.equal(await check(toc(sha)), sha);
    await assert.rejects(check(toc(sha).replace('/14/', '/15/')), /prFailed/);
    await assert.rejects(check(toc(sha) + toc('b'.repeat(40))), /prFailed/);
    await assert.rejects(check(toc(sha), 'https://github.com/login'), /prFailed/);
    await assert.rejects(check('<body>No metadata</body>'), /prFailed/);
  } finally { global.fetch = original; }
});

test('author IDs take precedence over repeated titles and generated IDs do not influence matches', () => {
  const h = (text, anchor = '') => ({ text, level: 2, anchor });
  const left = [h('Same','stable'), h('Same'), h('Lost')];
  const result = review.headings(left, [h('Same'), h('Renamed','stable'), h('Added')]);
  assert.deepEqual(result.map(p => p.before), [left[1], left[0], undefined, left[2]]);
  assert.ok(!result.at(-1).after);
});

test('parallel cyclic imports terminate; common CSS and preferred fonts download once', async () => {
  const calls = [], get = async path => {
    calls.push(path);
    if (path === 'a.css') return '@import"b.css";';
    if (path === 'b.css') return '@import"a.css";@font-face{src:url(font.ttf),url(font.woff2)}';
    return 'data:font/woff2;base64,AAAA';
  };
  const resolve = previewResources.resources({ path: 'test.html' }, 'repo', get, () => {});
  const both = await Promise.all([resolve('a.css', true), resolve('b.css', true)]);
  assert.ok(both.every(value => value.startsWith('data:text/css')));
  assert.deepEqual(calls.sort(), ['a.css','b.css','font.woff2']);
});

test('idle downloads report timeout while user cancellation remains an abort', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const file = { sha, base: 'https://github.com/sample/demo' };
  const original = global.fetch;
  global.fetch = (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  try {
    const controller = new AbortController();
    const read = assetReader(file, controller.signal, () => {});
    const idle = assetReader(file, new AbortController().signal, () => {});
    const stalled = assert.rejects(idle('idle.css', true), /timeout/);
    const canceled = assert.rejects(read('cancel.css', true), { name: 'AbortError' });
    controller.abort();
    t.mock.timers.tick(20000);
    await Promise.all([stalled, canceled]);
  } finally { global.fetch = original; }
});

test('two panes share four slots, queued aborts never fetch, duplicate requests reuse bytes', async () => {
  const file = { sha, base: 'https://github.com/sample/demo', rawRoot: 'https://raw.githubusercontent.com/sample/demo/' + sha + '/' };
  const original = global.fetch, calls = [], release = [];
  global.fetch = async url => {
    calls.push(url);
    if (calls.length <= 4) await new Promise(r => release.push(r));
    return { ok: true, body: new Response('p{}').body, headers: new Headers(), url: file.rawRoot + url.split('/').at(-1) };
  };
  try {
    const a = new AbortController(), b = new AbortController();
    const first = assetReader(file, a.signal, () => {}), second = assetReader(file, b.signal, () => {});
    const active = ['1.css','2.css','3.css','4.css','5.css','1.css'].map(name => first(name, true));
    const canceled = assert.rejects(second('cancel.css', true), { name: 'AbortError' });
    assert.equal(calls.length, 4);
    b.abort();
    release.forEach(done => done());
    await Promise.all([...active, canceled]);
    assert.equal(calls.length, 5);
    assert.ok(!calls.some(url => url.endsWith('cancel.css')));
  } finally { global.fetch = original; }
});
