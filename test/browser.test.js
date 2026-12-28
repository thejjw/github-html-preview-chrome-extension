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
const html = '<style>h1{color:navy} rect{fill:url(#gradient)} @layer app {a{color:maroon}}</style><h1>Report</h1>' +
  '<img src="https://images.example/x"><a href="../next.xhtml">Next</a><a href="manual.pdf">PDF</a>' +
  '<a href="https://example.org/read">Read</a><script>document.querySelector("h1").textContent="Interactive"</script>' +
  '<div style="height:1400px"></div><h2 id="end">Results</h2>';
const xhtml = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Next</title></head><body><h1>Next</h1>' +
  '<div style="height:1400px"></div><h2 id="end">Results</h2></body></html>';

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
  if (value === 'active') await page.click('button[value=ok]');
  await page.waitForSelector('#mode:enabled');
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
  let latest = sha, denied = '';
  const requests = [];
  await ctx.route(url => url.protocol === 'https:' && !url.href.startsWith(raw) && !url.href.startsWith(root + '/raw/'), route => {
    const url = route.request().url();
    requests.push(url);
    if (denied && url.includes(denied)) return route.fulfill({ status: 403 });
    if (url.startsWith(root + '/blob/')) return route.fulfill({ contentType: 'text/html', body: blob(url, latest) });
    if (url.startsWith('https://gist.github.com/sample/abcd1234')) return route.fulfill({ contentType: 'text/html',
      body: '<a href="/sample/abcd1234/archive/' + old + '.zip">Zip</a><a href="/sample/abcd1234/raw/' + sha + '/example.html">Raw</a>' });
    if (url.startsWith('https://gist.githubusercontent.com/')) return route.fulfill({ contentType: 'text/plain', body: '<h1>Gist</h1>' });
    if (url === root + '/pull/1/files') return route.fulfill({ contentType: 'text/html', body:
      '<details-menu src="/sample/demo/pull/1/show_toc?sha1=' + old + '&amp;sha2=' + sha + '"></details-menu>' +
      '<div class="js-file"><div class="file-header" data-path="docs/index.html"><a href="' + root + '/blob/' + sha + '/docs/index.html">View file</a></div></div>' +
      '<div class="js-file"><div class="file-header" data-path="next.xhtml" data-file-added="true"><a href="' + root + '/blob/' + sha + '/next.xhtml">View file</a></div></div>' });
    return route.abort();
  });
  return { ctx, tab: await ctx.newPage(), requests, advance: () => { latest = old; }, deny: value => { denied = value; } };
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
  assert.match((await body(page).locator('style').allTextContents()).join(''), /url\(#gradient\)/);
  assert.equal(await body(page).getByText('Next').evaluate(n => getComputedStyle(n).color), 'rgb(128, 0, 0)');
  assert.match(await body(page).getByText('PDF').getAttribute('title'), /disabled/);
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
  await body(page).getByRole('heading', { name: 'Next' }).waitFor();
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
  await tab.locator('[data-local-html-preview]').first().click();
  await body(page, 0).getByText('Original').waitFor();
  await body(page, 1).getByText('Report').waitFor();
  assert.ok(await page.isHidden('#latest'));
  assert.equal(await page.locator('#queue option').count(), 3);
  await page.click('#prCheck');
  await page.waitForSelector('#prCheck:enabled');
  assert.match(await page.innerText('#prStatus'), /unchanged/);
  await ctx.route(root + '/pull/1/files', route => route.fulfill({ contentType: 'text/html', body:
    '<details-menu src="/sample/demo/pull/1/show_toc?sha1=' + sha + '&amp;sha2=' + old + '"></details-menu>' }), { times: 1 });
  await page.click('#prCheck');
  await page.waitForSelector('#prCheck:enabled');
  assert.match(await page.innerText('#prStatus'), /aaaaaaaa → bbbbbbbb/);
  assert.equal(await page.getAttribute('#source', 'href'), source.replace('main', sha));
  await page.click('#next');
  await body(page).getByRole('heading', { name: 'Next' }).waitFor();
  assert.equal(await page.locator('section').count(), 1);
  await page.click('#prev');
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

test('failed refresh preserves running panes; comparisons, sections and notes follow displayed revisions', async t => {
  const { ctx, tab, deny } = await setup(t);
  await tab.goto(source);
  const page = await open(ctx, tab);
  await page.click('#compare');
  await page.fill('#other', old);
  deny(old);
  await page.press('#other', 'Enter');
  await page.waitForSelector('#retry:visible');
  deny('');
  await page.reload();
  await body(page, 0).getByText('Original').waitFor();
  await body(page, 1).getByText('Report').waitFor();
  await mode(page, 'active');
  assert.equal(await page.inputValue('#beforeMode'), 'local');
  assert.equal(await page.locator('.band strong:visible').count(), 1);
  await body(page, 1).getByText('Interactive').waitFor();
  deny('main');
  await page.click('#latest');
  await page.waitForSelector('#retry:visible');
  await body(page, 1).getByText('Interactive').waitFor();
  assert.equal(await page.inputValue('#mode'), 'active');
  deny('');
  await page.click('#retry');
  await body(page, 1).getByText('Report').waitFor();
  await page.click('#tools');
  await page.fill('#filter', 'Results');
  const jump = async () => {
    await page.getByRole('button', { name: 'Results', exact: true }).click();
    for (const i of [0, 1]) {
      const heading = body(page, i).getByText('Results');
      const frame = await (await heading.elementHandle()).ownerFrame();
      await frame.waitForFunction(() => scrollY > 0, null, { polling: 25, timeout: 1500 });
    }
  };
  await jump();
  const original = await body(page).locator('h1').elementHandle();
  await original.evaluate(() => scrollTo(0, 0));
  await jump();
  assert.equal(await original.textContent(), 'Original');
  await page.selectOption('#tool', 'changes');
  assert.match(await page.locator('#changes').innerText(), /Original/);
  await page.selectOption('#tool', 'summary');
  await page.fill('#notes', 'Check colors');
  const summary = await page.innerText('#result');
  for (const value of [sha, old, 'Check colors', 'px']) assert.ok(summary.includes(value));
  await page.selectOption('#layout', 'flip');
  await page.click('#swap');
  assert.ok(await page.locator('section').last().evaluate(node => node.inert));
  await page.selectOption('#layout', 'overlay');
  await page.locator('#opacity').fill('35');
  assert.equal(await page.locator('section').last().evaluate(node => node.style.opacity), '0.35');
  assert.equal(await original.textContent(), 'Original');
  await page.fill('#height', '3000');
  await page.press('#height', 'Tab');
  await page.locator('section').last().evaluate(node => { node.scrollTop = 280; });
  await page.waitForFunction(() => document.querySelector('section').scrollTop === 280);
  await page.fill('#height', '');
  await page.press('#height', 'Tab');
  await page.selectOption('#layout', 'split');
  await page.selectOption('#tool', 'outline');
  await page.selectOption('#pages', 'next.xhtml');
  await body(page, 1).getByRole('heading', { name: 'Next' }).waitFor();
  await jump();
  await page.click('#back');
  await body(page, 0).getByText('Original').waitFor();
  await body(page, 1).getByText('Report').waitFor();
});

test('stopping a pinned refresh after the branch moves retries the commit, not the branch', async t => {
  const { ctx, tab, advance } = await setup(t);
  await tab.goto(source);
  const page = await open(ctx, tab);
  advance();
  let blocked;
  const intercepted = new Promise(resolve => { blocked = resolve; });
  await ctx.route(source.replace('main', sha), route => blocked(route), { times: 1 });
  await page.reload();
  const route = await intercepted;
  await page.click('#stop');
  await route.abort();
  await page.click('#retry');
  await body(page).getByRole('heading', { name: 'Report' }).waitFor();
  assert.equal(await page.locator('#source').getAttribute('href'), source.replace('main', sha));
});

test('shared comparisons require a click; presentation controls never grant trust', async t => {
  const { ctx, tab, requests } = await setup(t);
  const params = new URLSearchParams({ v: '1', before: source.replace('main', old), section: 'end', width: '390', layout: 'flip', mode: 'active' });
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.goto(source.replace('main', sha) + '#htmlpreview?' + params)]);
  await page.waitForSelector('#shared:visible');
  await page.reload();
  await page.waitForSelector('#shared:visible');
  assert.equal(await page.inputValue('#mode'), 'local');
  assert.equal(await page.inputValue('#width'), '390');
  assert.ok(!requests.some(url => url.includes(old)));
  await page.click('#shared');
  await page.waitForSelector('#beforeMode');
  assert.equal(await page.inputValue('#layout'), 'flip');
  assert.ok(await body(page, 1).getByText('Results').evaluate(() => scrollY > 0));
  const reads = requests.length;
  await page.click('#compare');
  await page.waitForSelector('#dual:enabled');
  assert.equal(requests.length, reads);
  await page.click('#dual');
  await page.waitForSelector('#second:visible');
  assert.deepEqual(await page.locator('.canvas').evaluateAll(nodes => nodes.map(n => n.offsetWidth)), [390, 1280]);
  await page.fill('#height', '600');
  await page.press('#height', 'Enter');
  await page.click('#rotate');
  assert.equal(await page.locator('.canvas').first().evaluate(n => n.offsetWidth), 600);
  await page.click('summary');
  const [options] = await Promise.all([ctx.waitForEvent('page'), page.click('#options')]);
  await options.waitForSelector('#settings:visible');
  await options.selectOption('#language', 'ko');
  await options.selectOption('#theme', 'dark');
  await options.fill('#width', '414');
  await options.fill('#name', 'Narrow');
  await options.click('#add');
  await options.click('.primary');
  await options.waitForSelector('html[lang=ko][data-theme=dark]');
  assert.match(await options.innerText('#presets'), /Narrow/);
  await options.reload();
  await options.waitForSelector('html[lang=ko]');
  assert.equal(await options.inputValue('#width'), '414');
  if (process.env.PREVIEW_SHOTS) await options.screenshot({ path: path.join(process.env.PREVIEW_SHOTS, 'options.png') });
  await ctx.serviceWorkers()[0].evaluate(() => chrome.storage.local.set({
    display: { width: -5, zoom: 600, presets: [null, { name: 'Broken', width: 42 }], layout: 'bad' }
  }));
  await options.reload();
  await options.waitForSelector('html[lang=en][data-theme=system]');
  assert.equal(await options.inputValue('#width'), '');
  assert.equal(await options.inputValue('#zoom'), '100');
  assert.equal(await options.inputValue('#layout'), 'split');
  assert.equal(await options.locator('.preset').count(), 0);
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
  await page.click('#dual');
  await page.waitForSelector('#second:visible');
  await page.click('summary');
  await page.click('#reload');
  await page.waitForSelector('#mode:enabled');
  assert.deepEqual(await page.locator('.band select').evaluateAll(nodes => nodes.map(n => n.value)), ['repo','repo']);
  await page.click('#dual');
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
  assert.equal(await page.locator('.band>a').first().getAttribute('href'), 'https://gist.github.com/sample/abcd1234/' + old + '#file-example-html');
});
