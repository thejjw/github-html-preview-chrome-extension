const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function loadSource(response, calls) {
  const core = require('../extension/lib/core.js');
  global.GitHubHtmlPreview = core;
  for (const name of ['review.js', 'source.js']) delete require.cache[require.resolve('../extension/lib/' + name)];
  require('../extension/lib/review.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-log-'));
  const file = path.join(dir, 'log.js');
  fs.writeFileSync(file, fs.readFileSync(require.resolve('../extension/lib/log.js'), 'utf8')
    .replace('const DEBUG = false;', 'const DEBUG = true;'));
  global.GHPreviewLog = require(file);
  const original = console.info;
  console.info = (...args) => calls.push(args);
  const port = {
    onMessage: { addListener: listener => { port.send = listener; } },
    onDisconnect: { addListener: listener => { port.close = listener; } },
    postMessage: () => queueMicrotask(() => port.send(response)),
    disconnect: () => {}
  };
  global.chrome = { tabs: { connect: () => port }, runtime: {} };
  require('../extension/lib/source.js');
  const cleanup = () => {
    console.info = original;
    delete global.chrome;
    delete global.GHPreviewLog;
    delete global.GitHubHtmlPreview;
    delete global.previewSource;
    for (const name of ['review.js', 'source.js']) delete require.cache[require.resolve('../extension/lib/' + name)];
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  };
  return { load: global.previewSource.load, cleanup };
}

function entry(call) {
  assert.equal(call.length, 1);
  assert.ok(call[0].startsWith('[GHPreview] '));
  const rest = call[0].slice('[GHPreview] '.length), split = rest.indexOf(' ');
  assert.ok(split > 0);
  const data = JSON.parse(rest.slice(split + 1));
  assert.ok(Number.isInteger(data.rev) && data.rev >= 1);
  const { rev, ...fields } = data;
  return { event: rest.slice(0, split), fields };
}

const page = 'https://github.com/sample/demo/blob/' + 'a'.repeat(40) + '/docs/index.html';

test('preview source logs one privacy-safe diagnosis for port errors', async t => {
  const calls = [];
  const { load, cleanup } = loadSource({ error: 'incomplete', reason: 'lines', stage: 'lines' }, calls);
  t.after(cleanup);
  await assert.rejects(load(page, 1, true, new AbortController().signal), /incomplete/);
  assert.deepEqual(calls.map(entry), [{ event: 'source.error', fields: { code: 'incomplete', reason: 'lines', stage: 'lines' } }]);
});

test('preview source drops non-allowlisted port diagnosis', async t => {
  const calls = [];
  const { load, cleanup } = loadSource({ error: 'incomplete', reason: 'https://secret', stage: 'docs/secret', shape: 'https://secret', candidates: 'x' }, calls);
  t.after(cleanup);
  await assert.rejects(load(page, 1, true, new AbortController().signal), /incomplete/);
  assert.deepEqual(calls.map(entry), [{ event: 'source.error', fields: { code: 'incomplete', reason: 'port', stage: 'port' } }]);
  assert.ok(!JSON.stringify(calls).includes('secret'));
});

test('preview source forwards exhausted fallback shape with fixed diagnosis', async t => {
  const calls = [];
  const { load, cleanup } = loadSource({ error: 'incomplete', reason: 'payload', stage: 'extract', shape: 'html', candidates: 0 }, calls);
  t.after(cleanup);
  await assert.rejects(load(page, 1, true, new AbortController().signal), /incomplete/);
  assert.deepEqual(calls.map(entry), [{ event: 'source.error', fields: { code: 'incomplete', reason: 'payload', stage: 'extract', shape: 'html', candidates: 0 } }]);
});

test('preview source reports final validation failures with fixed diagnosis', async t => {
  const calls = [];
  const { load, cleanup } = loadSource({ result: { sha: 'b'.repeat(40), path: 'docs/index.html', html: '<p>ok</p>' } }, calls);
  t.after(cleanup);
  await assert.rejects(load(page, 1, true, new AbortController().signal), /incomplete/);
  assert.deepEqual(calls.map(entry), [{ event: 'source.error', fields: { code: 'incomplete', reason: 'validation', stage: 'validation' } }]);
});

test('preview source distinguishes primary layout from actual recovery evidence', async () => {
  const cases = [
    [{ primary: 'layout' }, { event: 'source.primary', fields: { via: 'layout' } }],
    [{ recovered: 'html' }, { event: 'source.recovered', fields: { via: 'html' } }],
    [{ recovered: 'plain' }, { event: 'source.recovered', fields: { via: 'plain' } }]
  ];
  for (const [extra, signal] of cases) {
    const calls = [];
    const { load, cleanup } = loadSource({ result: { sha: 'a'.repeat(40), path: 'docs/index.html', html: '<p>ok</p>', ...extra } }, calls);
    try {
      await load(page, 1, true, new AbortController().signal);
      assert.deepEqual(calls.map(entry), [
        { event: 'source.loaded', fields: { via: 'tab' } },
        signal
      ]);
    } finally { cleanup(); }
  }
});
