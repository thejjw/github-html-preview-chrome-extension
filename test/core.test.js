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

test('source extraction failures carry fixed diagnosis reasons and stages', () => {
  const diagnose = (texts, target = page) => {
    try { core.extractSource(texts, target); assert.fail('expected failure'); }
    catch (error) { return { message: error.message, reason: error.reason, stage: error.stage }; }
  };
  const good = payload;
  assert.deepEqual(diagnose([]), { message: 'incomplete', reason: 'payload', stage: 'extract' });
  assert.deepEqual(diagnose(['{']), { message: 'incomplete', reason: 'payload', stage: 'extract' });
  assert.deepEqual(diagnose(['{"payload":null}']), { message: 'incomplete', reason: 'payload', stage: 'extract' });
  assert.deepEqual(diagnose([json({ ...good, blob: null })]), { message: 'incomplete', reason: 'blob', stage: 'extract' });
  assert.deepEqual(diagnose([json({ ...good, refInfo: null })]), { message: 'incomplete', reason: 'metadata', stage: 'extract' });
  assert.deepEqual(diagnose([json({ ...good, repo: { ...repo, name: 'other' } })]), { message: 'incomplete', reason: 'repo', stage: 'match' });
  assert.deepEqual(diagnose([json({ ...good, path: 'other.xhtml' })]), { message: 'incomplete', reason: 'path', stage: 'match' });
  assert.deepEqual(diagnose([json({ ...good, refInfo: { ...refInfo, name: 'other' } })]), { message: 'incomplete', reason: 'ref', stage: 'match' });
  assert.deepEqual(diagnose([json({ ...good, refInfo: { ...refInfo, name: 'b'.repeat(40) } })]), { message: 'incomplete', reason: 'ref', stage: 'match' });
  assert.deepEqual(diagnose([json({ ...good, blob: {} })]), { message: 'incomplete', reason: 'lines', stage: 'lines' });
  assert.deepEqual(diagnose([json({ ...good, blob: { rawLines: [42] } })]), { message: 'incomplete', reason: 'lines', stage: 'lines' });
  assert.deepEqual(diagnose([json({ ...good, truncated: true })]), { message: 'incomplete', reason: 'truncated', stage: 'content' });
  assert.deepEqual(diagnose([json({ ...good, blob: { ...good.blob, isTruncated: true } })]), { message: 'incomplete', reason: 'truncated', stage: 'content' });
  assert.deepEqual(diagnose([json({ ...good, blob: { ...good.blob, headerInfo: { isGitLfs: true } } })]), { message: 'incomplete', reason: 'lfs', stage: 'content' });
  assert.deepEqual(diagnose([json({ ...good, blob: { ...good.blob, isBinary: true } })]), { message: 'binary', reason: 'binary', stage: 'content' });
  assert.deepEqual(diagnose([json({ ...good, blob: { rawLines: [] } })]), { message: 'empty', reason: 'validation', stage: 'validation' });
  assert.deepEqual(diagnose([json({ ...good, blob: { rawLines: ['a\0b'] } })]), { message: 'binary', reason: 'validation', stage: 'validation' });
  assert.deepEqual(diagnose([json({ ...good, repo: { ...repo, name: 'other' } }), json({ ...good, blob: null })]),
    { message: 'incomplete', reason: 'repo', stage: 'match' });
});
