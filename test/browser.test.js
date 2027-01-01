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
  const file = decodeURIComponent(parts.join('/')), revision = ref === 'main' ? latest : ref;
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
  return page.locator('section[data-pane="' + index + '"]').frameLocator('iframe').frameLocator('iframe');
}

async function open(ctx, tab) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  page.on('pageerror', error => console.error(error.message));
  await page.waitForSelector('#mode:enabled, #retry:visible');
  assert.ok(await page.isEnabled('#mode'), await page.locator('#notice').innerText());
  return page;
}

function watchConsole(target, sink) {
  target.on('console', message => {
    const args = message.args();
    if (!args.length) { sink.push(Promise.resolve({ text: message.text(), values: [] })); return; }
    sink.push(Promise.all(args.map(arg => arg.jsonValue().catch(() => null)))
      .then(values => ({ text: message.text(), values })));
  });
}

function parseLog(line) {
  if (typeof line !== 'string' || !line.startsWith('[GHPreview] ')) return null;
  const rest = line.slice('[GHPreview] '.length);
  const space = rest.indexOf(' ');
  const event = space === -1 ? rest : rest.slice(0, space);
  try {
    return { event, data: space === -1 ? {} : JSON.parse(rest.slice(space + 1)), line };
  } catch { return null; }
}

async function readLogs(sink) {
  const entries = await Promise.all(sink);
  return entries.map(entry => parseLog(entry.values[0])).filter(Boolean);
}

function assertLog(entry, event, fields) {
  assert.equal(entry.event, event);
  assert.ok(Number.isInteger(entry.data.rev) && entry.data.rev >= 1);
  const { rev, ...rest } = entry.data;
  assert.deepEqual(rest, fields);
}

async function watchWorker(worker) {
  await worker.evaluate(() => {
    globalThis.__ghLogs = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      const original = console[level].bind(console);
      console[level] = (...args) => {
        try {
          globalThis.__ghLogs.push(args.map(arg => typeof arg === 'string' || typeof arg === 'number' || typeof arg === 'boolean'
            ? arg : JSON.parse(JSON.stringify(arg))));
        } catch { globalThis.__ghLogs.push([String(args[0])]); }
        original(...args);
      };
    }
  });
}

async function workerLogs(worker) {
  return (await worker.evaluate(() => globalThis.__ghLogs || []))
    .map(args => parseLog(args[0])).filter(Boolean);
}

async function setup(t, pregranted = false, debug = false) {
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
  if (debug) {
    const logFile = path.join(folder, 'lib', 'log.js');
    const source = fs.readFileSync(logFile, 'utf8');
    fs.writeFileSync(logFile, source.replace('const DEBUG = false;', 'const DEBUG = true;'));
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
    if (url.startsWith(root + '/_layout/') || url.startsWith(root + '/_styled/')) return route.fulfill({ status: 404 });
    if (url.startsWith(root + '/blob/')) return route.fulfill({ contentType: 'text/html', body: blob(url, latest) });
    if (url.startsWith('https://gist.github.com/sample/abcd1234')) return route.fulfill({ contentType: 'text/html',
      body: '<a href="/sample/abcd1234/archive/' + old + '.zip">Zip</a><a href="/sample/abcd1234/raw/' + sha + '/example.html">Raw</a>' });
    if (url.startsWith('https://gist.githubusercontent.com/')) return route.fulfill({ contentType: 'text/plain', body: '<h1>Gist</h1>' });
    if (url === root + '/pull/1/files') return route.fulfill({ contentType: 'text/html', body:
      '<details-menu src="/sample/demo/pull/1/show_toc?sha1=' + old + '&amp;sha2=' + sha + '"></details-menu>' +
      '<div class="js-file"><div class="file-header" data-path="docs/index.html"><a href="' + root + '/blob/' + sha + '/docs/index.html">View file</a></div></div>' +
      '<div class="js-file"><div class="file-header" data-path="next.xhtml" data-file-deleted="false"><a href="' + root + '/blob/' + sha + '/next.xhtml">View file</a></div>' +
      '<table><tr><td class="blob-num-hunk"></td><td class="blob-num-hunk"></td><td class="blob-code-hunk">@@ -0,0 +1,19 @@</td></tr></table></div>' });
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
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByRole('heading', { name: 'Next' }).waitFor();
  await page.click('#back');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByText('Report').waitFor();
  advance();
  await page.reload();
  await body(page).getByText('Report').waitFor();
  await page.click('#latest');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByText('Original').waitFor();
  await page.click('#compare');
  await page.fill('#other', sha);
  await page.press('#other', 'Enter');
  await page.waitForSelector('#mode:enabled, #retry:visible');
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
  await ctx.route(root + '/compare/' + old + '...' + sha + '.diff', route => route.fulfill({ contentType: 'text/plain', body:
    'diff --git a/empty.html b/empty.html\nnew file mode 100644\nindex 0..1\ndiff --git a/new.html b/new.html\n--- /dev/null\n+++ b/new.html\n@@ -0,0 +1 @@\n+new\n' }));
  await page.click('#discover');
  await page.waitForSelector('#discover:enabled');
  assert.equal(await page.locator('#queue option').count(), 4);
  await page.click('#next');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByRole('heading', { name: 'Next' }).waitFor();
  assert.equal(await page.locator('section').count(), 1);
  await page.click('#prev');
  await page.waitForSelector('#mode:enabled, #retry:visible');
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
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await page.waitForSelector('#retry:visible');
  assert.equal(await page.inputValue('#other'), old);
  assert.equal(await page.locator('section').count(), 1);
  await page.click('#cancel');
  deny('');
  await page.click('#retry');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await page.waitForSelector('#beforeMode:enabled');
  await page.reload();
  await body(page, 0).getByText('Original').waitFor();
  await body(page, 1).getByText('Report').waitFor();
  await mode(page, 'active');
  assert.equal(await page.inputValue('#beforeMode'), 'local');
  assert.equal(await page.locator('.band strong:visible').count(), 1);
  await body(page, 1).getByText('Interactive').waitFor();
  deny('main');
  await page.click('#latest');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await page.waitForSelector('#retry:visible');
  await body(page, 1).getByText('Interactive').waitFor();
  assert.equal(await page.inputValue('#mode'), 'active');
  deny('');
  await page.click('#retry');
  await page.waitForSelector('#mode:enabled, #retry:visible');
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
  await page.check('#checked');
  const summary = await page.innerText('#result');
  for (const value of [sha, old, 'Check colors', 'px']) assert.ok(summary.includes(value));
  await page.selectOption('#layout', 'flip');
  await page.click('#swap');
  assert.ok(await page.locator('section[data-pane="1"]').evaluate(node => node.inert));
  await page.selectOption('#layout', 'overlay');
  await page.locator('#opacity').fill('35');
  assert.equal(await page.locator('section[data-pane="1"]').evaluate(node => node.style.opacity), '0.35');
  assert.equal(await original.textContent(), 'Original');
  await page.click('#collapse');
  await page.fill('#height', '3000');
  await page.press('#height', 'Tab');
  await page.locator('section[data-pane="1"]').evaluate(node => { node.scrollTop = 280; });
  await page.waitForFunction(() => document.querySelector('section[data-pane="0"]').scrollTop === 280);
  await page.fill('#height', '');
  await page.press('#height', 'Tab');
  await page.selectOption('#layout', 'split');
  await page.selectOption('#tool', 'outline');
  await page.selectOption('#pages', 'next.xhtml');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page, 1).getByRole('heading', { name: 'Next' }).waitFor();
  await jump();
  await page.click('#back');
  await page.waitForSelector('#mode:enabled, #retry:visible');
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
  await page.waitForSelector('#mode:enabled, #retry:visible');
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
  await page.click('#collapse');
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
  assert.equal(await options.locator('#debugLogging').count(), 0);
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

test('isolates drafts across pinned documents, protects reused tabs and lets reviewers stop scripts', async t => {
  const { ctx, tab } = await setup(t);
  await tab.goto(source);
  const page = await open(ctx, tab);
  await page.click('summary');
  await page.check('#reuse');
  await page.click('#tools');
  await page.selectOption('#tool', 'summary');
  await page.fill('#notes', 'Private draft');
  await page.check('#checked');
  await page.selectOption('#pages', 'next.xhtml');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByRole('heading', { name: 'Next' }).waitFor();
  assert.equal(await page.inputValue('#notes'), '');
  await page.fill('#notes', 'Another note');
  await page.click('#back');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByText('Report').waitFor();
  assert.equal(await page.inputValue('#notes'), 'Private draft');
  assert.ok(await page.isChecked('#checked'));
  assert.ok(await page.isVisible('#forward'));
  const state = await ctx.serviceWorkers()[0].evaluate(() => chrome.storage.session.get(null));
  assert.equal(Object.values(state)[0].dirty, true);
  assert.equal(await page.evaluate(async () => (await chrome.tabs.getCurrent()).autoDiscardable), false);
  assert.doesNotMatch(JSON.stringify(state), /Private draft|Another note/);
  await page.click('#forward');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByRole('heading', { name: 'Next' }).waitFor();
  await page.click('#back');
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await body(page).getByRole('heading', { name: 'Report' }).waitFor();
  const extra = await open(ctx, tab);
  assert.notEqual(page.url(), extra.url());
  await page.bringToFront();
  await page.selectOption('#mode', 'active');
  assert.match(await page.innerText('#question'), /sample\/demo/);
  await page.click('button[value=ok]');
  await page.waitForSelector('#mode:enabled');
  await body(page).getByText('Interactive').waitFor();
  await page.setViewportSize({ width: 980, height: 680 });
  assert.equal(await page.locator('header .group').evaluate(n => n.getBoundingClientRect().right <= document.querySelector('#sizing').getBoundingClientRect().left), true);
  await page.click('#stopAll');
  await page.waitForSelector('#mode:enabled');
  await body(page).getByText('Report').waitFor();
  await page.click('summary');
  await page.click('#clearReview');
  await page.click('button[value=ok]');
  await page.waitForSelector('#mode:enabled');
  assert.equal(await page.inputValue('#notes'), '');
  assert.equal(await page.locator('#drafts option').count(), 1);
  await page.waitForFunction(async () => (await chrome.tabs.getCurrent()).autoDiscardable);
});

test('site paths, health, breakpoints, navigation and accessible resize controls', async t => {
  const { ctx, tab } = await setup(t);
  const fixture = '<base href="sub/"><style>@media (min-width:768px){h1{color:red}}</style>' +
    '<h1>Report</h1><h3>Detail</h3><a href="#gone">missing</a><img src="/product/img.png">' +
    '<a href="chapter.html#end">Chapter</a><a href="/product/guide/">Guide</a><b id="x"></b><i id="x"></i>';
  await ctx.route(source, route => route.fulfill({ contentType: 'text/html', body: blob(source, sha).replace(
    JSON.stringify(html).replaceAll('<','\\u003c'), JSON.stringify(fixture).replaceAll('<','\\u003c')) }));
  await tab.goto(source);
  const page = await open(ctx, tab);
  await page.click('summary');
  await page.click('#site');
  await page.selectOption('#root','docs/');
  await page.fill('#prefix','/product/');
  await page.click('#paths .primary');
  await page.waitForSelector('#siteStatus');
  assert.match(await page.locator('#announce').innerText(), /sample\/demo \/ docs\/index.html/);
  assert.match(await page.innerText('#pages'), /docs\/guide\/index.html/);
  assert.match(await page.innerText('#pages'), /docs\/sub\/chapter.html#end/);
  await page.click('#tools');
  await page.selectOption('#tool','health');
  const health = await page.innerText('#health');
  for (const issue of ['Duplicate IDs','Unresolved local anchors','Skipped heading','without alt']) assert.ok(health.includes(issue), health);
  await page.selectOption('#tool','breakpoints');
  await page.getByRole('button', { name: '768 px', exact: true }).click();
  assert.equal(await page.inputValue('#width'), '768');
  const slider = page.getByRole('slider', { name: /Resize/i });
  await slider.focus();
  assert.equal(await slider.getAttribute('aria-valuenow'), '768');
  await page.locator('.grip').press('ArrowRight');
  assert.equal(await page.inputValue('#custom'), '769');
  await page.getByText('Compare adjacent widths').click();
  await page.waitForFunction(() => document.querySelector('#second').value === '769');
  assert.equal(await page.inputValue('#custom'), '767');
  await page.click('#collapse');
  assert.ok(await page.isHidden('#advanced'));
  await page.press('#collapse', 'Enter');
  assert.ok(await page.isVisible('#advanced'));
  await page.keyboard.press('Alt+KeyR');
  assert.ok(await page.isVisible('#resourceFilter'));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'tools');
  await page.keyboard.press('Alt+KeyO');
  await page.selectOption('#tool', 'breakpoints');
  if (process.env.PREVIEW_SHOTS) {
    await page.screenshot({ path: path.join(process.env.PREVIEW_SHOTS, 'review.png') });
    fs.writeFileSync(path.join(process.env.PREVIEW_SHOTS, 'accessibility.txt'), await page.locator('body').ariaSnapshot());
  }
});

test('react diff rows can load late or disappear without forgetting discovered files', async t => {
  const { ctx, tab } = await setup(t);
  const revision = 'c'.repeat(64), url = root + '/pull/17/changes';
  await ctx.route(url, route => route.fulfill({ contentType: 'text/html', body:
    '<details-menu src="/sample/demo/pull/17/show_toc?sha1=' + old + '&amp;sha2=' + revision + '"></details-menu>' +
    '<div data-file-path="one.html"><div data-testid="diff-file-header"><a href="' + root + '/blob/' + revision + '/one.html">View file</a></div></div>' +
    '<button onclick="document.querySelector(\'[data-file-path]\').remove();document.querySelector(\'template\').after(document.querySelector(\'template\').content)">Next row</button>' +
    '<template><div data-file-path="file+@.html" data-change-type="renamed" data-old-path="old.html"><div data-testid="diff-file-header"></div></div></template>' }));
  await tab.goto(url);
  await tab.waitForSelector('[data-local-html-preview]');
  await tab.getByText('Next row').click();
  const page = await open(ctx, tab);
  assert.equal(await page.locator('#queue option').count(), 3);
  assert.match(await page.getAttribute('#source','href'), /file%2B%40\.html/);
  assert.match(await page.getAttribute('#previousSource','href'), /old\.html/);
});
test('inaccessible base needs an explicit file-only review and unknown PR origin stays visible', async t => {
  const { ctx, tab } = await setup(t);
  await ctx.route(root + '/blob/' + old + '/**', route => route.fulfill({ status: 404 }));
  await tab.goto(root + '/pull/1/files');
  const page = await open(ctx, tab);
  await page.selectOption('#mode', 'active');
  assert.match(await page.innerText('#explain'), /may come from a fork/);
  await page.click('#cancel');
  await page.keyboard.press('Alt+KeyM');
  assert.ok(await page.isDisabled('#checked'));
  await page.fill('#notes','Cannot compare');
  await page.click('#dismiss');
  await page.waitForSelector('#checked:enabled');
  await page.check('#checked');
  assert.match(await page.innerText('#queue'), /Reviewed/);
});
test('CSS-only PR: pinned page, fork disclosure, atomic cancellation and byte changes', async t => {
  const { ctx, tab } = await setup(t, true);
  const pr = root + '/pull/3/files';
  const payload = { pullRequest: { number: 3, baseRepository: { nameWithOwner: 'sample/demo' },
    headRepository: { nameWithOwner: 'other/fork' }, headRefOid: sha, mergeBaseOid: old } };
  await ctx.route(pr, route => route.fulfill({ contentType: 'text/html', body:
    '<main><script data-target="react-app.embeddedData" type="application/json">' + JSON.stringify({ payload }) +
    '</script><div class="file-header" data-path="style.css"></div></main>' }));
  await tab.goto(pr);
  tab.once('dialog', dialog => dialog.accept('/docs/styled.html'));
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-compare-page]')]);
  await page.waitForSelector('#beforeMode:enabled');
  assert.match(await page.getAttribute('#previousSource','href'), new RegExp(old));
  await page.selectOption('#mode','active');
  assert.match(await page.innerText('#explain'), /Fork: other\/fork/);
  await page.click('#cancel');
  const network = await ctx.newCDPSession(page);
  await network.send('Fetch.enable', { patterns: [root + '/raw/*', raw + '*'].map(urlPattern => ({ urlPattern })) });
  let hold = true, started;
  const waiting = new Promise(resolve => { started = resolve; });
  network.on('Fetch.requestPaused', async ({ requestId, request }) => {
    if (hold) { started(); return; }
    const redirect = request.url.startsWith(root);
    await network.send('Fetch.fulfillRequest', { requestId, responseCode: redirect ? 302 : 200,
      responseHeaders: redirect ? [{ name: 'Location', value: request.url.replace(root + '/raw/', raw) }] : [{ name: 'Content-Type', value: 'text/plain' }],
      body: Buffer.from(redirect ? '' : request.url.includes(old) ? 'h1{color:red}' : 'h1{color:green}').toString('base64') });
  });
  async function both() {
    await page.getByRole('button', { name: 'Load repository assets for both' }).click();
    await page.click('button[value=ok]');
  }
  await both();
  await waiting;
  await page.click('#stop');
  for (const id of ['beforeMode','mode']) assert.equal(await page.inputValue('#' + id), 'local');
  hold = false;
  await both();
  await page.waitForSelector('#mode:enabled');
  for (const id of ['beforeMode','mode']) assert.equal(await page.inputValue('#' + id), 'repo');
  await page.click('#commands');
  await page.fill('#searchCommands','document changes');
  await page.press('#searchCommands','Enter');
  assert.match(await page.innerText('#changes'), /style.css · Bytes differ/);
  assert.equal(await body(page, 1).locator('h1').evaluate(n => getComputedStyle(n).color), 'rgb(0, 128, 0)');
});

test('reviews follow the exact pair, content edits and unique source locations', async t => {
  const { ctx, tab } = await setup(t);
  await ctx.route(root + '/blob/**', route => {
    const url = route.request().url(), prior = url.includes(old);
    const value = prior ? 'Before' : 'After';
    const doc = ['<head><title>Test</title><script>void 0</script></head><h2 id="intro">' + value + '</h2>',
      '<p>' + value + ' paragraph</p>', '<ul><li>' + value + ' item<ul><li>same</li></ul></li></ul>',
      '<a href="/' + value + '?secret=42">Questions?</a>', '<img alt="' + value + '">',
      '<table><tr><td><div>' + value + ' cell</div></td></tr></table>', '<p>A' + (prior ? '  ' : ' ') + 'B</p>',
      '<p>' + value + ' twice</p>', '<p>' + value + ' twice</p>', '<footer>' + value + ' footer</footer>',
      '<section><h2 id="install">Install</h2>' + value + ' instructions</section>'].join('\n');
    const original = blob(url, sha), rawLines = original.match(/"rawLines":\[.*?\]/)[0];
    return route.fulfill({ contentType: 'text/html', body: original.replace(rawLines,
      '"rawLines":' + JSON.stringify(doc.split('\n')).replaceAll('<','\\u003c')) });
  });
  await tab.goto(source);
  const page = await open(ctx, tab);
  async function compare(rev) {
    await page.click('#compare');
    await page.fill('#other', rev);
    await page.press('#other','Enter');
    await page.waitForSelector('#beforeMode:enabled');
  }
  await compare(old);
  await page.keyboard.press('Alt+KeyK');
  await page.press('#searchCommands','Escape');
  assert.ok(await page.isHidden('#palette'));
  await page.keyboard.press('Alt+KeyM');
  await page.fill('#notes','Keep these notes');
  await page.check('#checked');
  await page.selectOption('#tool','changes');
  const changes = await page.innerText('#changes');
  for (const part of ['Heading: After','After paragraph','Before item','Questions? → /After','alt="Before"','Before cell']) assert.ok(changes.includes(part), changes);
  assert.equal(changes.match(/Before cell/g)?.length, 1);
  assert.equal(changes.match(/After cell/g)?.length, 1);
  assert.match(changes, /After footer/);
  assert.match(changes, /Install[\s\S]*After instructions/);
  assert.doesNotMatch(changes,/secret=42|Paragraph: A B/);
  await page.uncheck('#changes input');
  assert.match(await page.innerText('#changes'), /Paragraph: A B/);
  for (const [text, hash] of [['After paragraph','#L2'], ['After twice','']]) {
    const [opened] = await Promise.all([ctx.waitForEvent('page'), page.locator('#changes .inserted').filter({ hasText: text }).first().locator('button').click()]);
    assert.equal(new URL(opened.url()).hash, hash);
    await opened.close();
  }
  await page.click('#compare');
  await page.waitForSelector('#mode:enabled');
  await compare('c'.repeat(40));
  await page.selectOption('#tool','summary');
  assert.equal(await page.inputValue('#notes'),'Keep these notes');
  assert.equal(await page.isChecked('#checked'),false);
  assert.match(await page.innerText('#priorReview'), new RegExp(old));
  // Chromium's permission API rejects extension origins. Use only this disposable profile.
  await ctx.grantPermissions(['clipboard-read','clipboard-write']);
  await page.bringToFront();
  await page.click('#copyAll');
  const report = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(report.includes('[ ]') && report.includes('c'.repeat(40)) && !report.includes(old));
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
  await page.click('#collapse');
  await page.click('#dual');
  await page.waitForSelector('#second:visible');
  await page.click('summary');
  await page.click('#reload');
  await page.waitForSelector('#mode:enabled');
  assert.deepEqual(await page.locator('.band select').evaluateAll(nodes => nodes.map(n => n.value)), ['repo','repo']);
  assert.equal(requests.filter(url => url.startsWith(raw)).length, 1);
  await page.click('#dual');
  await page.click('.resources');
  assert.match(await page.innerText('#resourcesList'), /Reused/);
  await page.click('#close');
  await page.click('summary');
  await page.click('#freshLoad');
  await page.waitForSelector('#mode:enabled');
  assert.equal(requests.filter(url => url.startsWith(raw)).length, 2);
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
  await page.waitForSelector('#mode:enabled, #retry:visible');
  await page.waitForSelector('#mode:enabled');
  assert.equal(await page.locator('section').count(), 2, JSON.stringify([requests, await page.locator('aside').innerText()]));
  await body(page).getByText('Gist').waitFor();
  assert.equal(await page.locator('.band>a').first().getAttribute('href'), 'https://gist.github.com/sample/abcd1234/' + old + '#file-example-html');
});

test('enabled disposable copy logs structured, privacy-safe events', async t => {
  const { ctx, tab, deny } = await setup(t, false, true);
  const logs = [];
  ctx.on('page', page => watchConsole(page, logs));
  watchConsole(tab, logs);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await watchWorker(worker);
  await tab.goto(source);
  const page = await open(ctx, tab);
  await page.waitForSelector('#mode:enabled');
  await page.waitForTimeout(100);
  await page.click('summary');
  await page.click('#reload');
  await page.waitForSelector('#mode:enabled');
  deny('main');
  await page.click('#latest');
  await page.waitForSelector('#retry:visible');
  await page.waitForSelector('#mode:enabled');
  deny('');
  await page.click('#retry');
  await page.waitForSelector('#mode:enabled');
  await page.waitForTimeout(150);
  const entries = await readLogs(logs);
  const names = entries.map(entry => entry.event);
  for (const expected of [
    'content.init',
    'preferences.load',
    'preview.session',
    'preview.render',
    'preview.navigate',
    'preview.pane.ready',
    'source.loaded'
  ]) assert.ok(names.includes(expected), expected + ' missing from ' + names.join(', '));
  assert.ok(entries.some(entry => entry.event === 'preview.navigate' &&
    entry.data.ok === false && entry.data.code === 'access'), JSON.stringify(entries));
  const serialized = JSON.stringify(entries.map(entry => entry.line));
  for (const secret of ['sample', 'demo', 'docs/index.html', 'https://', 'Report', 'Original', 'aaaaaaaa', 'token', '<h1', 'Failed to fetch']) {
    assert.ok(!serialized.includes(secret), 'leaked ' + secret + ': ' + serialized);
  }
  const wlogs = await workerLogs(worker);
  const wnames = wlogs.map(entry => entry.event);
  for (const expected of [
    'background.message',
    'background.session.open',
    'background.session.save',
    'background.rules'
  ]) assert.ok(wnames.includes(expected), expected + ' missing from ' + wnames.join(', '));
  const workerSerialized = JSON.stringify(wlogs.map(entry => entry.line));
  for (const secret of ['sample', 'demo', 'docs/index.html', 'https://', 'Report', 'Original', 'aaaaaaaa', 'token']) {
    assert.ok(!workerSerialized.includes(secret), 'worker leaked ' + secret + ': ' + workerSerialized);
  }
});

test('enabled disposable copy ignores a stale stored preference', async t => {
  const { ctx, tab } = await setup(t, false, true);
  const logs = [];
  ctx.on('page', page => watchConsole(page, logs));
  watchConsole(tab, logs);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await watchWorker(worker);
  await worker.evaluate(() => chrome.storage.local.set({ display: { debugLogging: false, diagnostics: false } }));
  await tab.goto(source);
  const page = await open(ctx, tab);
  await page.waitForSelector('#mode:enabled');
  await page.waitForTimeout(150);
  const names = (await readLogs(logs)).map(entry => entry.event);
  for (const expected of ['content.init', 'preview.render', 'preview.navigate']) {
    assert.ok(names.includes(expected), expected + ' missing from ' + names.join(', '));
  }
  const wnames = (await workerLogs(worker)).map(entry => entry.event);
  assert.ok(wnames.includes('background.message'), wnames.join(', '));
  assert.ok(wnames.includes('background.session.open'), wnames.join(', '));
  const base = page.url().replace(/\/preview\.html.*$/, '');
  const options = await ctx.newPage();
  await options.goto(base + '/options.html');
  await options.waitForSelector('#settings:visible');
  assert.equal(await options.locator('#debugLogging').count(), 0);
  assert.equal(await options.isChecked('#diagnostics'), false);
});

test('shipping package stays silent across contexts, errors and stored preferences', async t => {
  const { ctx, tab, deny } = await setup(t);
  const logs = [];
  ctx.on('page', page => watchConsole(page, logs));
  watchConsole(tab, logs);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await watchWorker(worker);
  await worker.evaluate(() => chrome.storage.local.set({ display: { debugLogging: true } }));
  await tab.goto(source);
  const page = await open(ctx, tab);
  await page.waitForSelector('#mode:enabled');
  await page.evaluate(() => document.getElementById('reload').click());
  await page.waitForSelector('#mode:enabled');
  await tab.evaluate(() => {
    history.pushState(null, '', '/sample/demo/blob/main/other/index.html');
    document.dispatchEvent(new Event('turbo:load'));
  });
  const base = page.url().replace(/\/preview\.html.*$/, '');
  const options = await ctx.newPage();
  watchConsole(options, logs);
  await options.goto(base + '/options.html');
  await options.waitForSelector('#settings:visible');
  assert.equal(await options.locator('#debugLogging').count(), 0);
  assert.equal(await options.isChecked('#diagnostics'), true);
  await options.click('.primary');
  await options.waitForFunction(() => document.getElementById('result').textContent.trim().length > 0);
  deny('main');
  await page.evaluate(() => document.getElementById('latest').click());
  await page.waitForSelector('#retry:visible');
  deny('');
  await page.waitForTimeout(200);
  assert.deepEqual(await readLogs(logs), []);
  assert.deepEqual(await workerLogs(worker), []);
  assert.deepEqual(await worker.evaluate(() => globalThis.__ghLogs || []), []);
});

test('directory listing source failure logs one privacy-safe diagnosis in preview', async t => {
  const { ctx, tab } = await setup(t, false, true);
  const listing = root + '/tree/main/docs';
  const target = root + '/blob/main/docs/index.html';
  const layoutUrl = root + '/_layout/main/docs/index.html';
  const seen = [];
  await ctx.route(listing, route => route.fulfill({ contentType: 'text/html', body:
    '<table><tr><td class="react-directory-row-name-cell-large-screen"><a href="' + target + '">index.html</a></td></tr></table>' }));
  await ctx.route(layoutUrl, route => { seen.push('layout'); return route.fulfill({ status: 404 }); });
  await ctx.route(target, route => { seen.push('blob'); return route.fulfill({ contentType: 'text/html', body:
    '<script type="application/json" data-target="react-app.embeddedData">' +
    JSON.stringify({ payload: { path: 'docs/index.html', refInfo: { currentOid: sha, name: 'main' },
      repo: { ownerLogin: 'sample', name: 'demo' }, blob: {} } }) + '</script>' }); });
  const previewLogs = [];
  ctx.on('page', page => watchConsole(page, previewLogs));
  await tab.goto(listing);
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  await page.waitForSelector('#retry:visible');
  await page.waitForTimeout(100);
  assert.deepEqual(seen, ['layout', 'blob']);
  const entries = await readLogs(previewLogs);
  const errors = entries.filter(entry => entry.event === 'source.error');
  assert.equal(errors.length, 1);
  assertLog(errors[0], 'source.error', { code: 'incomplete', reason: 'lines', stage: 'lines' });
  assert.match(await page.innerText('#notice'), /GitHub did not provide complete source for this revision\./);
  const serialized = JSON.stringify(entries.map(entry => entry.line));
  for (const secret of ['sample', 'demo', 'docs/index.html', '/tree/', 'https://', 'index.html', 'secret']) {
    assert.ok(!serialized.includes(secret), 'leaked ' + secret + ': ' + serialized);
  }
});

test('directory listing missing payload recovers from plain response and renders', async t => {
  const { ctx, tab } = await setup(t);
  const listing = root + '/tree/main/docs';
  const target = root + '/blob/main/docs/index.html';
  const layoutUrl = root + '/_layout/main/docs/index.html';
  const seen = [];
  await ctx.route(listing, route => route.fulfill({ contentType: 'text/html', body:
    '<table><tr><td class="react-directory-row-name-cell-large-screen"><a href="' + target + '">index.html</a></td></tr></table>' }));
  await ctx.route(layoutUrl, route => { seen.push('layout'); return route.fulfill({ status: 404 }); });
  await ctx.route(target, route => { seen.push('blob'); return route.fulfill({ contentType: 'text/html', body: '<html><body>no payload</body></html>' }); });
  await ctx.route(target + '?plain=1', route => {
    seen.push('plain');
    return route.fulfill({ contentType: 'text/html', body:
      '<script data-target="react-app.embeddedData">' +
      JSON.stringify({ payload: { repo: { ownerLogin: 'sample', name: 'demo' }, path: 'docs/index.html',
        refInfo: { name: 'main', currentOid: sha }, blob: { rawLines: ['<h1>Recovered</h1>'] } } }) + '</script>' });
  });
  const logs = [];
  ctx.on('page', page => watchConsole(page, logs));
  watchConsole(tab, logs);
  await tab.goto(listing);
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  await page.waitForSelector('#mode:enabled');
  await body(page).getByText('Recovered').waitFor();
  assert.deepEqual(seen, ['layout', 'blob', 'plain']);
  assert.equal(await page.getAttribute('#source', 'href'), target.replace('main', sha));
  assert.deepEqual(await readLogs(logs), []);
});

test('directory listing falls back to blob HTML when layout is unsupported', async t => {
  const { ctx, tab } = await setup(t);
  const listing = root + '/tree/main/docs';
  const target = root + '/blob/main/docs/index.html';
  const layoutUrl = root + '/_layout/main/docs/index.html';
  const seen = [];
  await ctx.route(listing, route => route.fulfill({ contentType: 'text/html', body:
    '<table><tr><td class="react-directory-row-name-cell-large-screen"><a href="' + target + '">index.html</a></td></tr></table>' }));
  await ctx.route(layoutUrl, route => { seen.push('layout'); return route.fulfill({ status: 404 }); });
  await ctx.route(target, route => { seen.push('blob'); return route.fulfill({ contentType: 'text/html', body:
    '<script type="application/json">' + JSON.stringify({ payload: { repo: { ownerLogin: 'sample', name: 'demo' },
      path: 'docs/index.html', refInfo: { name: 'main', currentOid: sha }, blob: { rawLines: ['<h1>Blob fallback</h1>'] } } }) +
    '</script>' }); });
  await ctx.route(target + '?plain=1', route => { seen.push('plain'); return route.fulfill({ status: 404 }); });
  const previewLogs = [];
  ctx.on('page', page => watchConsole(page, previewLogs));
  await tab.goto(listing);
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  await page.waitForSelector('#mode:enabled');
  await body(page).getByText('Blob fallback').waitFor();
  assert.deepEqual(seen, ['layout', 'blob']);
  assert.deepEqual(await readLogs(previewLogs), []);
});

test('directory listing uses primary split layout and styled source in two requests', async t => {
  const { ctx, tab } = await setup(t);
  const listing = root + '/tree/main/docs';
  const target = root + '/blob/main/docs/index.html';
  const layoutUrl = root + '/_layout/main/docs/index.html';
  const styledUrl = root + '/_styled/' + sha + '/docs/index.html';
  const seen = [];
  await ctx.route(listing, route => route.fulfill({ contentType: 'text/html', body:
    '<table><tr><td class="react-directory-row-name-cell-large-screen"><a href="' + target + '">index.html</a></td></tr></table>' }));
  await ctx.route(target, route => { seen.push('blob'); return route.fulfill({ status: 404 }); });
  await ctx.route(target + '?plain=1', route => { seen.push('plain'); return route.fulfill({ status: 404 }); });
  await ctx.route(layoutUrl, route => {
    seen.push('layout');
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ payload: { codeViewBlobLayoutRoute: {
      refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
      blob: { displayUrl: target + '?raw=true', headerInfo: { isGitLfs: false }, truncated: false }
    } } }) });
  });
  await ctx.route(styledUrl, route => {
    seen.push('styled');
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ payload: {
      'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Split primary</h1>'] } } }) });
  });
  const previewLogs = [];
  ctx.on('page', page => watchConsole(page, previewLogs));
  await tab.goto(listing);
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  await page.waitForSelector('#mode:enabled');
  await body(page).getByText('Split primary').waitFor();
  assert.deepEqual(seen, ['layout', 'styled']);
  assert.equal(await page.getAttribute('#source', 'href'), target.replace('main', sha));
  assert.deepEqual(await readLogs(previewLogs), []);
});

test('directory listing primary layout mismatch fails closed without blob fallback', async t => {
  const { ctx, tab } = await setup(t);
  const listing = root + '/tree/main/docs';
  const target = root + '/blob/main/docs/index.html';
  const layoutUrl = root + '/_layout/main/docs/index.html';
  const styledUrl = root + '/_styled/' + sha + '/docs/index.html';
  const seen = [];
  await ctx.route(listing, route => route.fulfill({ contentType: 'text/html', body:
    '<table><tr><td class="react-directory-row-name-cell-large-screen"><a href="' + target + '">index.html</a></td></tr></table>' }));
  await ctx.route(layoutUrl, route => {
    seen.push('layout');
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ payload: { codeViewBlobLayoutRoute: {
      refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
      blob: { displayUrl: 'https://github.com/other/demo/blob/main/docs/index.html?raw=true' }
    } } }) });
  });
  await ctx.route(styledUrl, route => { seen.push('styled'); return route.fulfill({ status: 404 }); });
  await ctx.route(target, route => { seen.push('blob'); return route.fulfill({ status: 404 }); });
  const previewLogs = [];
  ctx.on('page', page => watchConsole(page, previewLogs));
  await tab.goto(listing);
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  await page.waitForSelector('#retry:visible');
  await page.waitForTimeout(100);
  assert.deepEqual(seen, ['layout']);
  assert.match(await page.innerText('#notice'), /GitHub did not provide complete source for this revision\./);
  assert.deepEqual(await readLogs(previewLogs), []);
});

test('embedded source in an open blob tab uses zero network requests', async t => {
  const { ctx, tab, requests } = await setup(t);
  const previewLogs = [];
  ctx.on('page', page => watchConsole(page, previewLogs));
  await tab.goto(source);
  const before = requests.length;
  const page = await open(ctx, tab);
  await body(page).getByText('Report').waitFor();
  await page.waitForTimeout(100);
  assert.deepEqual(requests.slice(before), []);
  assert.deepEqual(await readLogs(previewLogs), []);
});

test('enabled disposable copy logs primary layout without recovered label', async t => {
  const { ctx, tab } = await setup(t, false, true);
  const listing = root + '/tree/main/docs';
  const target = root + '/blob/main/docs/index.html';
  const layoutUrl = root + '/_layout/main/docs/index.html';
  const styledUrl = root + '/_styled/' + sha + '/docs/index.html';
  await ctx.route(listing, route => route.fulfill({ contentType: 'text/html', body:
    '<table><tr><td class="react-directory-row-name-cell-large-screen"><a href="' + target + '">index.html</a></td></tr></table>' }));
  await ctx.route(layoutUrl, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ payload: { codeViewBlobLayoutRoute: {
    refInfo: { name: 'main', currentOid: sha }, path: 'docs/index.html',
    blob: { displayUrl: target + '?raw=true', headerInfo: { isGitLfs: false }, truncated: false }
  } } }) }));
  await ctx.route(styledUrl, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ payload: {
    'codeViewBlobLayoutRoute.StyledBlob': { rawLines: ['<h1>Primary log</h1>'] } } }) }));
  const previewLogs = [];
  ctx.on('page', page => watchConsole(page, previewLogs));
  await tab.goto(listing);
  const [page] = await Promise.all([ctx.waitForEvent('page'), tab.click('[data-local-html-preview]')]);
  await page.waitForSelector('#mode:enabled');
  await body(page).getByText('Primary log').waitFor();
  await page.waitForTimeout(100);
  const entries = await readLogs(previewLogs);
  const primary = entries.find(entry => entry.event === 'source.primary');
  assert.ok(primary);
  assertLog(primary, 'source.primary', { via: 'layout' });
  assert.ok(!entries.some(entry => entry.event === 'source.recovered'));
  assert.ok(!entries.some(entry => entry.event === 'source.error'));
  const serialized = JSON.stringify(entries.map(entry => entry.line));
  for (const secret of ['sample', 'demo', 'docs/index.html', '/_layout/', '/_styled/', 'Primary log']) {
    assert.ok(!serialized.includes(secret), 'leaked ' + secret + ': ' + serialized);
  }
});
