const assert = require('node:assert/strict');
const test = require('node:test');
const manifest = require('../extension/manifest.json');
const core = require('../extension/lib/core.js');
global.GitHubHtmlPreview = core;
require('../extension/lib/assets.js');
require('../extension/lib/resources.js');

test('no permanent access to Raw, Gist, arbitrary URLs, extension frames or cookies', () => {
  assert.deepEqual(manifest.host_permissions, ['https://github.com/*']);
  assert.deepEqual(manifest.optional_host_permissions.sort(), ['https://gist.github.com/*', 'https://gist.githubusercontent.com/*', 'https://raw.githubusercontent.com/*']);
  assert.equal(manifest.web_accessible_resources, undefined);
  for (const permission of ['identity','cookies','tabs','declarativeNetRequest']) assert.ok(!manifest.permissions.includes(permission));
  assert.doesNotMatch(manifest.content_security_policy.sandbox, /allow-same-origin/);
});

test('static broker refuses traversal, unsupported resources and oversized inputs before download', async () => {
  let calls = 0;
  const read = assetReader({ base: 'https://github.com/o/r', sha: 'a'.repeat(40) }, AbortSignal.abort());
  const previous = global.fetch;
  global.fetch = async () => { calls++; throw Error(); };
  try {
    for (const path of ['../secret.png','a/../b.png','/b.png','x%2Fy.jpg','a.js','a.css','a.png?x','a\\b.jpg','a'.repeat(1025)+'.png']) {
      await assert.rejects(read(path, false));
    }
    assert.equal(calls, 0);
  } finally { global.fetch = previous; }
});

test('responsive candidates keep embedded commas and density descriptors', async () => {
  const resolve = previewResources.resources({ path: 'docs/test.html', rawRoot: 'https://raw.example/' }, 'active');
  const result = await previewResources.srcset('https://cdn.example/w_400,h_300/a.jpg 1x, ../b.png 2x', resolve);
  assert.equal(result, 'https://cdn.example/w_400,h_300/a.jpg 1x, https://raw.example/b.png 2x');
  const repo = previewResources.resources({ path: 'docs/test.html' }, 'repo', async path => path, assert.fail);
  for (const gap of [' ', '']) {
    assert.equal(await previewResources.srcset('a.png 1x,' + gap + 'b.png 2x', repo), 'docs/a.png 1x, docs/b.png 2x');
  }
  assert.equal(await repo(''), '');
  assert.equal(await repo('icons.eot?#iefix'), '');
});

test('resolves nested CSS, keeps local SVG fragments and terminates import cycles', async () => {
  const requests = [], failures = [];
  const resolve = previewResources.resources({ path: 'docs/a.html' }, 'repo', async (path, css) => {
    requests.push(path);
    return css ? '@import"a.css";p{background:url(../images/x.png)}' : 'data:image/png;base64,AA';
  }, (_, url) => failures.push(url));
  const css = await previewResources.rewriteCss('@import url("/styles/a.css"); .x {fill:url(#gradient)}', resolve);
  assert.match(css, /url\(#gradient\)/);
  assert.deepEqual(requests, ['styles/a.css','images/x.png']);
  assert.deepEqual(failures, ['a.css']);
  const active = previewResources.resources({ path: 'index.html' }, 'active');
  const input = '@import url("https://fonts.example/css?family=Inter:wght@400;700");h1{color:red}';
  assert.equal(await previewResources.rewriteCss(input, active), input);
});
