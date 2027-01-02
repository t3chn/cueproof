// Exercise the public buttons in an unmodified browser profile on the actual host.
// --snapshot is a separate local rehearsal with two tiny attachment responses.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('../target/desktop/pw-new/node_modules/playwright-core');
const web = require('../web/release.json');
const sizes = require('./archives.json');
const desktop = '0.4.2';
const repo = 'https://github.com/t3chn/cueproof';
const base = repo + '/releases/download/';
const origin = 'https://cueproof.heurema.dev';
const dest = path.resolve('target/site-downloads');
const os = {darwin: 'macos', win32: 'windows', linux: 'linux'}[process.platform];
const native = os + '-' + process.arch;
const mac = os === 'macos';
const snapshot = process.argv[2] === '--snapshot' ? process.argv[3] : null;
const pageHash = process.argv[2];
assert.ok(snapshot || /^[a-f0-9]{64}$/.test(pageHash), 'Pass the expected live page SHA-256');
assert.ok(native in sizes || native === 'macos-x64', 'Unsupported test host');
const sha = data => createHash('sha256').update(data).digest('hex');
const version = file => file === web.file ? 'web-v' + web.version : 'desktop-v' + desktop;
const target = key => key === 'web' ? web.file :
  'Cueproof-' + desktop + '-' + key + (key.startsWith('linux-') ? '.tar.gz' : '.zip');
const url = key => base + version(target(key)) + '/' + target(key);
const requests = [];
let permitted;
const errors = [];

async function verify(pathname, key) {
  const name = target(key);
  const bytes = fs.statSync(pathname).size;
  const hasher = createHash('sha256');
  for await (const block of fs.createReadStream(pathname)) hasher.update(block);
  const hash = hasher.digest('hex');
  if (snapshot) {
    assert.equal(hash, sha('snapshot:' + name));
    console.log('Simulated attachment', key);
    return;
  }
  const pin = key === 'web' ? 'web/releases/' + web.version : 'desktop/releases/' + desktop;
  assert.equal(bytes, key === 'web' ? web.bytes : sizes[key]);
  assert.ok(fs.readFileSync(pin + '.sha256', 'ascii').split(/\r?\n/).includes(hash + '  ' + name));
  console.log('Verified download', new Date().toISOString(), name, bytes, hash);
}

async function click(page, selector, key) {
  const link = page.locator(selector);
  assert.equal(await link.getAttribute('href'), url(key));
  assert.equal(await link.getAttribute('download'), target(key));
  permitted = key;
  console.log('Click', new Date().toISOString(), selector, key);
  const [file] = await Promise.all([page.waitForEvent('download', {timeout: 90000}), link.click()]);
  assert.equal(file.suggestedFilename(), target(key));
  const folder = snapshot ? null : path.join(dest, key === 'web' ? 'web' : 'desktop');
  const pathname = snapshot ? await file.path() : path.join(folder, target(key));
  if (!snapshot) {
    fs.mkdirSync(folder, {recursive: true});
    assert.ok(!fs.existsSync(pathname), 'Use a fresh test directory');
    await file.saveAs(pathname);
  }
  assert.equal(await file.failure(), null);
  permitted = null;
  await verify(pathname, key);
  assert.ok(await page.locator('#steps.requested').isVisible());
  assert.ok((await page.innerText('#downloadStatus')).trim().length > 0);
}

async function check(page, key, lang) {
  await page.waitForFunction(href => document.getElementById('download').href === href, url(key));
  assert.ok(await page.locator('#download').isVisible());
  const root = key === 'web' ? 'web/guide' : 'desktop/README';
  const guide = repo + '/blob/main/' + root + (lang === 'ru' ? '.ru.md' : '.md');
  for (const link of ['.guideLink', '.editionGuide']) assert.equal(await page.getAttribute(link,'href'), guide);
  if (key === 'web') {
    assert.match(await page.innerText('#unpack'), /Cueproof-Web\.html/);
    assert.match(await page.innerText('#cta'), lang === 'ru' ? /Скачать Cueproof Web/ : /Download Cueproof Web/);
    assert.match(await page.innerText('#size'), /262/);
  } else {
    assert.ok((await page.innerText('#notice')).includes(desktop));
  }
}

async function visit(browser, lang) {
  const quick = lang === 'ru';
  const address = origin + '/?lang=' + lang + (quick ? '' : '&download=1');
  const page = await browser.newPage({locale: lang === 'ru' ? 'en-US' : 'ru-RU',
    acceptDownloads: true, viewport: {width: 1280, height: 900}, serviceWorkers: 'block'});
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message.slice(0, 150)));
  await page.route('**/*', route => {
    const request = route.request(), href = request.url();
    if (request.method() === 'GET' && request.isNavigationRequest()) {
      if (href === address) return snapshot ? route.fulfill({path: snapshot, contentType: 'text/html; charset=utf-8'}) : route.continue();
      if (permitted && href === url(permitted)) {
        requests.push(permitted);
        if (snapshot) return route.fulfill({body: 'snapshot:' + target(permitted),
          contentType: 'application/octet-stream', headers: {'Content-Disposition': 'attachment; filename="' + target(permitted) + '"'}});
        return route.continue();
      }
    }
    errors.push(request.method() + ' ' + new URL(href).host);
    return route.abort();
  });
  const response = await page.goto(address, {timeout: 60000});
  assert.equal(response.status(), 200);
  if (!snapshot) assert.equal(sha(await response.body()), pageHash, 'Unexpected site version');
  assert.equal(await page.getAttribute('html', 'lang'), lang);
  if (quick && mac) {
    assert.ok(await page.locator('#quickWeb').isVisible());
    await click(page, '#quickWeb', 'web');
  } else if (quick) {
    await page.click('#shortcut');
  }
  await check(page, mac ? 'web' : native, lang);
  if (!mac) {
    if (quick) await click(page, '#download', native);
    await page.click('#alternative');
    await check(page, 'web', lang);
    if (!quick) await click(page, '#download', 'web');
  } else if (!quick && native in sizes) {
    await page.click('#alternative');
    await check(page, native, lang);
    await click(page, '#download', native);
  }
  for (const key of Object.keys(sizes).concat('web')) {
    if (!await page.isVisible('#systems')) await page.click('#changeSystem');
    await page.click('[data-os="' + key + '"]');
    await check(page, key, lang);
  }
  assert.deepEqual(errors, []);
  console.log(lang, 'primary', mac ? 'web' : native, 'all five targets and guide links OK');
  await page.close();
}

(async () => {
  const exe = process.env.CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch(exe ? {executablePath: exe} : {channel: 'chrome'});
  try {
    console.log(snapshot ? 'LOCAL SIMULATION' : 'PUBLIC SITE', native, browser.version());
    for (const lang of ['ru','en']) await visit(browser, lang);
    assert.deepEqual(requests.sort(), (native in sizes ? [native, 'web'] : ['web']).sort());
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
