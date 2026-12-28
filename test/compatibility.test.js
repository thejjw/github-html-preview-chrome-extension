const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = global.GitHubHtmlPreview = require('../extension/lib/core.js');
require('../extension/lib/review.js');
require('../extension/lib/resources.js');
const base = 'https://github.com/sample/demo';

test('preserves exact 40 and 64 character revisions from blob through sharing and linked pages', () => {
  for (const length of [40, 64]) {
    const id = 'f'.repeat(length), page = core.parseBlobUrl(base + '/blob/' + id + '/docs/item.html');
    const source = core.extractSource([JSON.stringify({ payload: { repo: { ownerLogin: 'sample', name: 'demo' }, path: 'docs/item.html',
      refInfo: { name: id, currentOid: id }, blob: { rawLines: ['<p>ok</p>'] } } })], page);
    assert.equal(review.follow(source, null, source.pinned, 'next.html').url, base + '/blob/' + id + '/next.html');
    assert.equal(review.context(review.share(source, source, { width: 0, height: 0 }, 'split')).before, source.pinned);
    assert.deepEqual(core.splitTarget(page), { path: 'docs/item.html', revision: id });
  }
  for (const length of [39,41,63,65]) assert.equal(review.pinned(core.parseBlobUrl(base + '/blob/' + 'a'.repeat(length) + '/file.html')), false);
});

test('paths resolve within the selected root, respecting a deployment prefix only on segment boundaries', () => {
  const site = { root: 'docs/', prefix: 'project' };
  const resolve = value => previewResources.relative(value, 'docs/sub/test.html', site);
  assert.equal(resolve('/project/assets/a.css').path, 'docs/assets/a.css');
  assert.equal(resolve('/projected/a.css').path, 'docs/projected/a.css');
  assert.equal(resolve('../../secret.png').path, 'docs/secret.png');
  assert.equal(resolve('../guide/').directory, true);
  assert.equal(resolve('/%2e%2e/secret.png'), null);
  assert.equal(resolve('/file.html?x=y%2Fa').path, 'docs/file.html');
  assert.equal(previewResources.relative('a.css', '').path, 'a.css');
  assert.equal(resolve('//cdn.test/a'), null);
});

test('download retries transient responses once, respects backoff and cancellation', async t => {
  const get = t.mock.method(global, 'fetch');
  for (const [status, wait, expected] of [[404,0,1],[401,0,1],[403,0,1],[429,60,1],[429,0,2],[503,0,2]]) {
    let hits = 0;
    get.mock.mockImplementation(async () => {
      hits++;
      return new Response('unavailable', { status, headers: { 'Retry-After': String(wait) } });
    });
    await assert.rejects(core.download(base, new AbortController().signal, 256));
    assert.equal(hits, expected);
  }
  const controller = new AbortController();
  const last = get.mock.callCount();
  const request = core.download(base, controller.signal, 256);
  setImmediate(() => controller.abort());
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(get.mock.callCount(), last + 1);
});
test('diff discovery separates new, renamed, modified and deleted paths from arbitrary hunk text', () => {
  const diff = ['diff --git a/file.txt b/file.txt','--- a/file.txt','+++ b/file.txt','@@ -1 +1 @@',
    '+x\rdiff --git a/fake.html b/fake.html','--- a/fake.html','+++ b/fake.html',
    'diff --git a/a.html b/a.html','new file mode 100644','--- /dev/null','+++ b/a.html','@@ -0,0 +1 @@','+hello',
    'diff --git a/old.html b/new.html','similarity index 100%','rename from old.html','rename to new.html',
    'diff --git a/a.htm b/a.htm','--- a/a.htm','+++ b/a.htm','@@ -1 +1 @@','-a','+b',
    'diff --git a/b.html b/b.html','--- a/b.html','+++ /dev/null','@@ -1 +0,0 @@','-b',
    'diff --git a/p.png b/p.png','Binary files differ',''].join('\n');
  const result = review.parseDiff(diff, base, 'a'.repeat(40), 'b'.repeat(40));
  assert.equal(result.partial, false);
  assert.deepEqual(result.files.map(f => f.change), ['added','renamed','modified','deleted']);
  assert.match(result.files[1].before, /old\.html$/);
  assert.equal(result.files[0].before, '');
});
