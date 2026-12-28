const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const sha = 'a'.repeat(40), old = 'b'.repeat(40);
const root = 'https://github.com/sample/demo';
const raw = 'https://raw.githubusercontent.com/sample/demo/';
const source = root + '/blob/main/docs/index.html';
const html = '<style>h1{color:navy} rect{fill:url(#gradient)}</style><h1>Report</h1>' +
  '<img src="https://images.example/x"><a href="../next.xhtml">Next</a>' +
  '<a href="https://example.org/read">Read</a><script>document.querySelector("h1").textContent="Interactive"</script>';
const xhtml = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Next</title></head><body><h1>Next</h1></body></html>';

function blob(url, latest) {
  const [ref, ...parts] = new URL(url).pathname.split('/blob/').at(-1).split('/');
  const file = parts.join('/'), revision = ref === 'main' ? latest : ref;
  const document = file.endsWith('.xhtml') ? xhtml : file.endsWith('styled.html')
    ? '<link rel="stylesheet" href="/style.css"><h1>Styled</h1><script>document.querySelector("h1").remove()</script>'
    : html.replace('Report', file.startsWith('other/') ? 'Other page' : revision === old ? 'Original' : 'Report');
  const payload = { path: file, refInfo: { currentOid: revision, name: ref },
    repo: { ownerLogin: 'sample', name: 'demo' }, blob: { rawLines: [document] } };
  return '<div><a data-testid="raw-button">Raw</a></div>' +
    '<button onclick="history.pushState(null,0,\'/sample/demo/blob/main/other/index.html\');this.remove()">Other folder</button>' +
    '<script type="application/json" data-target="react-app.embeddedData">' +
    JSON.stringify({ payload }).replaceAll('<', '\\u003c') + '</script>';
}

async function mode(page, value) {
  await page.selectOption('#mode', value);
  if (value !== 'local') await page.click('button[value=ok]');
}

function body(page, index = 0) {
  return page.locator('section').nth(index).frameLocator('iframe').frameLocator('iframe');
}

async function open(ctx, tab) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  page.on('pageerror', error => console.error(error.message));
  await page.waitForSelector('#mode:enabled, #retry:visible');
  assert.ok(await page.isEnabled('#mode'), await page.locator('#notice').innerText());
  return page;
}

async function setup(t, pregranted = false) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'github-html-preview-'));
  const folder = path.join(temp, 'extension');
  fs.mkdirSync(folder);

  execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', path.resolve('github-local-html-preview.zip'), '-C', folder]);
  // Chromium's native optional-permission dialog is not controllable in headless mode.
  // Only the separate asset test uses a disposable manifest with pre-granted hosts.
  if (pregranted) {
    const manifest = path.join(folder, 'manifest.json');
    const config = JSON.parse(fs.readFileSync(manifest));
    config.host_permissions.push(...config.optional_host_permissions);
    delete config.optional_host_permissions;
    fs.writeFileSync(manifest, JSON.stringify(config));
  }
  const ctx = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
    channel: 'chromium', headless: true, args: ['--lang=en-US', '--disable-extensions-except=' + folder, '--load-extension=' + folder]
  });
  t.after(async () => { await ctx.close(); fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 }); });
  ctx.setDefaultTimeout(6000);
  let latest = sha;
  const requests = [];
  await ctx.route(url => url.protocol === 'https:' && !url.href.startsWith(raw) && !url.href.startsWith(root + '/raw/'), route => {
    const url = route.request().url();
    requests.push(url);
    if (url.startsWith(root + '/blob/')) return route.fulfill({ contentType: 'text/html', body: blob(url, latest) });
    if (url.startsWith('https://gist.github.com/sample/abcd1234')) return route.fulfill({ contentType: 'text/html',
      body: '<a href="/sample/abcd1234/archive/' + old + '.zip">Zip</a><a href="/sample/abcd1234/raw/' + sha + '/example.html">Raw</a>' });
    if (url.startsWith('https://gist.githubusercontent.com/')) return route.fulfill({ contentType: 'text/plain', body: '<h1>Gist</h1>' });
    if (url === root + '/pull/1/files') return route.fulfill({ contentType: 'text/html', body:
      '<details-menu src="/sample/demo/pull/1/show_toc?sha1=' + old + '&amp;sha2=' + sha + '"></details-menu>' +
      '<div class="js-file"><div class="file-header" data-path="docs/index.html"><a href="' + root + '/blob/' + sha + '/docs/index.html">View file</a></div></div>' });
    return route.abort();
  });
  return { ctx, tab: await ctx.newPage(), requests, advance: () => { latest = old; } };
}

test('packaged Chromium preview: pinned files, modes, navigation, comparison and lifecycle', async t => {
  const { ctx, tab, requests, advance } = await setup(t);
  await tab.goto(source);
  const page = await open(ctx, tab);
  const navigation = await ctx.newCDPSession(page);
  const { entries } = await navigation.send('Page.getNavigationHistory');
  assert.deepEqual(entries.map(entry => entry.url), [page.url()]);
  await navigation.detach();
  const worker = ctx.serviceWorkers()[0];
  const state = () => worker.evaluate(() => chrome.storage.session.get(null));
  assert.equal(await body(page).locator('h1').textContent(), 'Report');
  assert.match(await body(page).locator('style').textContent(), /url\(#gradient\)/);
  assert.ok(!requests.some(url => url.includes('images.example')));
  assert.ok(!JSON.stringify(await state()).includes('Report'));
  assert.equal(await page.locator('#source').getAttribute('href'), source.replace('main', sha));
  await page.selectOption('#width', '390');
  assert.equal((await page.locator('.canvas').boundingBox()).width, 390);
  await page.setViewportSize({ width: 375, height: 700 });
  assert.ok(await page.evaluate(() => document.querySelector('header').scrollWidth <= innerWidth));
  if (process.env.PREVIEW_SHOTS) await page.screenshot({ path: path.join(process.env.PREVIEW_SHOTS, 'mobile.png') });
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.selectOption('#width', '0');
  await mode(page, 'active');
  await body(page).getByText('Interactive').waitFor();
  assert.ok(requests.some(url => url.includes('images.example')));
  await mode(page, 'local');
  await body(page).getByText('Report').waitFor();
  await page.selectOption('#pages', 'next.xhtml');
  await body(page).getByText('Next').waitFor();
  await page.click('#back');
  await body(page).getByText('Report').waitFor();
  advance();
  await page.reload();
  await body(page).getByText('Report').waitFor();
  await page.click('#latest');
  await body(page).getByText('Original').waitFor();
  await page.click('#compare');
  await page.fill('#other', sha);
  await page.press('#other', 'Enter');
  await body(page, 0).getByText('Report').waitFor();
  await body(page, 1).getByText('Original').waitFor();
  if (process.env.PREVIEW_SHOTS) await page.screenshot({ path: path.join(process.env.PREVIEW_SHOTS, 'desktop.png') });
  await page.click('summary');
  await page.check('#reuse');
  await tab.getByText('Other folder').click();
  await tab.click('[data-local-html-preview*="/other/"]');
  await body(page).getByText('Other page').waitFor();
  await tab.goto(root + '/pull/1/files');
  await tab.click('[data-local-html-preview]');
  await body(page, 0).getByText('Original').waitFor();
  await body(page, 1).getByText('Report').waitFor();
  await page.goto('about:blank');
  await worker.evaluate(async () => {
    if (!Object.keys(await chrome.storage.session.get(null)).length) return;
    await new Promise(resolve => {
      chrome.storage.onChanged.addListener(() => resolve());
      setTimeout(resolve, 1500);
    });
  });
  assert.deepEqual(await state(), {});
});

test('pre-granted host fixture loads pinned styles without scripts and resolves Gist revision', async t => {
  const { ctx, tab, requests } = await setup(t, true);
  await tab.goto(root + '/blob/main/docs/styled.html');
  const page = await open(ctx, tab);
  await body(page).getByText('Styled').waitFor();
  // Playwright routes intercept only the first hop of a redirect. CDP covers both.
  const network = await ctx.newCDPSession(page);
  await network.send('Fetch.enable', { patterns: [root + '/raw/*', raw + '*'].map(urlPattern => ({ urlPattern })) });
  network.on('Fetch.requestPaused', async ({ requestId, request }) => {
    requests.push(request.url);
    const redirect = request.url.startsWith(root);
    await network.send('Fetch.fulfillRequest', {
      requestId, responseCode: redirect ? 302 : 200,
      responseHeaders: redirect
        ? [{ name: 'Location', value: request.url.replace(root + '/raw/', raw) + '?token=temporary' }]
        : [{ name: 'Content-Type', value: 'text/plain' }],
      body: Buffer.from(redirect ? '' : 'h1 { color: rgb(1, 2, 3); }').toString('base64')
    });
  });
  await mode(page, 'repo');
  await page.waitForSelector('#mode:enabled');
  assert.equal(await page.inputValue('#mode'), 'repo', await page.locator('#notice').innerText());
  const heading = body(page).getByText('Styled');
  assert.equal(await heading.evaluate(node => getComputedStyle(node).color), 'rgb(1, 2, 3)', requests.join(', '));
  assert.ok(!JSON.stringify(await ctx.serviceWorkers()[0].evaluate(() => chrome.storage.session.get(null))).includes('temporary'));
  await mode(page, 'active');
  await page.waitForSelector('#mode:enabled');
  const rules = () => ctx.serviceWorkers()[0].evaluate(() => chrome.declarativeNetRequest.getSessionRules());
  assert.equal((await rules()).length, 2);
  await mode(page, 'local');
  await body(page).getByText('Styled').waitFor();
  assert.deepEqual(await rules(), []);
  await page.click('#compare');
  await page.fill('#other', 'https://gist.github.com/sample/abcd1234');
  await page.press('#other', 'Enter');
  await page.waitForSelector('#mode:enabled');
  assert.equal(await page.locator('section').count(), 2, JSON.stringify([requests, await page.locator('aside').innerText()]));
  await body(page).getByText('Gist').waitFor();
  assert.equal(await page.locator('section>a').first().getAttribute('href'), 'https://gist.github.com/sample/abcd1234/' + old + '#file-example-html');
});
