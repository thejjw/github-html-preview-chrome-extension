const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/lib/core.js');
const sha = 'abcdef01'.repeat(5);
const base = 'https://github.com/owner/repo/blob/';
const file = 'docs/hello world.xhtml';
const page = core.parseBlobUrl(base + 'feature/topic/docs/hello%20world.xhtml?plain=1#L5');
const repo = { name: 'repo', ownerLogin: 'owner' };
const refInfo = { currentOid: sha, name: 'feature/topic' };
const payload = { repo, path: file, refInfo, blob: { rawLines: ['<h1>A</h1>', '<p>B</p>'] } };
const json = payload => JSON.stringify({ payload });

test('matches path including slash refs; removes tracking and pins source and assets', () => {
  const source = core.extractSource(['{', json(payload)], page);
  assert.equal(source.pinned, base + sha + '/docs/hello%20world.xhtml');
  assert.equal(source.rawRoot, 'https://raw.githubusercontent.com/owner/repo/' + sha + '/');
  assert.equal(source.html, '<h1>A</h1>\n<p>B</p>');
  assert.equal(source.sourceUrl, base + 'feature/topic/docs/hello%20world.xhtml');
  for (const alias of ['HEAD', sha, sha.slice(0, 7)]) {
    const requested = core.parseBlobUrl(base + alias + '/' + file);
    assert.equal(core.extractSource([json({ ...payload, refInfo: { name: sha, currentOid: sha } })], requested).sha, sha);
  }
});

test('rejects wrong file, repo, ref, truncated, missing, invalid and binary GitHub data', () => {
  for (const change of [{ path: 'other/hello world.xhtml' }, { repo: { ...repo, name: 'other' } },
    { refInfo: { ...refInfo, name: 'old' } }, { truncated: true }, { blob: { ...payload.blob, isBinary: true } },
    { blob: { ...payload.blob, truncated: true } }, { blob: { rawLines: [42] } }]) {
    assert.throws(() => core.extractSource([json({ ...payload, ...change })], page));
  }
  for (const invalid of ['{', json({ rawLines: ['partial'] })]) assert.throws(() => core.extractSource([invalid], page));
  for (const invalid of ['http://github.com/a/b/blob/main/a.html', 'https://github.com.evil/a/b/blob/m/a.html',
    base + 'main/a.js', base + 'main/%ff.html', 'https://user@github.com/a/b/blob/m/b.html']) assert.equal(core.parseBlobUrl(invalid), null);
  assert.throws(() => core.validateHtml(''), /empty/);
  assert.throws(() => core.validateHtml('abc\0'), /binary/);
  assert.throws(() => core.validateHtml('é'.repeat(core.MAX_HTML_BYTES / 2 + 1)), /large/);
});

test('legacy and split React layouts both require matching metadata', () => {
  const data = { codeViewLayoutRoute: { repo, refInfo, path: file },
    codeViewBlobLayoutRoute: { refInfo, path: file, blob: {} }, 'codeViewBlobLayoutRoute.StyledBlob': payload.blob };
  assert.equal(core.extractSource([json(data)], page).html, payload.blob.rawLines.join('\n'));
  data.codeViewLayoutRoute.path = 'other/hello world.xhtml';
  assert.throws(() => core.extractSource([json(data)], page));
});
