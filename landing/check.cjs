// Exercise the shared HTML as a file, including its audio, downloads and saved challenge.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const pw = process.env.PW_CURRENT ? require('../target/desktop/pw-new/node_modules/playwright-core')
  : require('../target/gui-tools/node_modules/playwright-core');
const family = process.env.FAMILY || 'chrome';
const game = path.resolve(process.argv[2] || 'target/Cueproof-Duel.html');
const url = pathToFileURL(game).href;
const version = fs.readFileSync('desktop/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1];
const release = 'https://github.com/t3chn/cueproof/releases/download/desktop-v' + version + '/';
const web = require('../web/release.json');
const webUrl = 'https://github.com/t3chn/cueproof/releases/download/web-v' + web.version + '/' + web.file;
const options = process.env.CHROMIUM_EXECUTABLE ? {executablePath: process.env.CHROMIUM_EXECUTABLE} : {channel: 'chrome'};
const issues = [];
const results = process.env.CUEPROOF_QA_DIR;
const mark = (s) => console.log(family, s);

async function open(browser, locale, width, height, source = url, profile = null) {
  const page = await browser.newPage({locale, viewport: {width, height}, acceptDownloads: true});
  page.setDefaultTimeout(11000);
  page.on('pageerror', e => issues.push(e.message.slice(0, 150)));
  await page.route('**/*', route => {
    const request = route.request().url();
    if (/^(file:|data:|blob:)/.test(request)) return route.continue();
    issues.push('Unexpected network request to ' + new URL(request).host);
    return route.abort();
  });
  if (profile) await page.addInitScript(data => {
    for (const key of ['userAgent', 'platform', 'maxTouchPoints']) {
      Object.defineProperty(navigator, key, {get: () => data[key] || ''});
    }
    Object.defineProperty(navigator, 'userAgentData', {get: () => ({
      platform: data.platform,
      getHighEntropyValues: async () => ({architecture: data.arch, bitness: data.bits || '64'})
    })});
  }, profile);
  await page.goto(source);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('#languages [aria-pressed="true"]');
  return page;
}

async function checkLayout(page) {
  const overflow = await page.evaluate(() => {
    const bad = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('page');
    for (const element of document.querySelectorAll('button, a, h1, h2, #finalScore, #languages, #steps li, #choices')) {
      if (!element.offsetWidth || element.closest('dialog:not([open])')) continue;
      const box = element.getBoundingClientRect();
      if (box.left < -2 || box.right > innerWidth + 2) bad.push(element.id || element.className || element.tagName);
      if (element.closest('footer') && box.height < 42) bad.push('small footer target');
    }
    if (document.body.innerText.includes('undefined')) bad.push('missing copy');
    return bad;
  });
  assert.deepEqual(overflow, []);
}

async function download(page, selector, directory) {
  const pending = page.waitForEvent('download');
  await page.click(selector);
  const file = await pending;
  const location = path.join(directory, path.basename(file.suggestedFilename()));
  await file.saveAs(location);
  return location;
}

async function heard(page, file) {
  await page.waitForFunction(clip => {
    const audio = playing?.audio;
    return audio && audio.readyState >= 2 && audio.currentTime > 0.025 &&
      !audio.muted && audio.volume > 0 && audio.src === clip && audio.duration > 1.7;
  }, file);
}

async function checkCredit(page, locale) {
  const link = page.getByRole('link', {name: /heurema\.dev/});
  await page.evaluate(() => {
    window.creditCalls = [];
    window.open = (...args) => { window.creditCalls.push(args); return null; };
  });
  const calls = () => page.evaluate(() => window.creditCalls);
  assert.match(await link.getAttribute('title'), locale === 'ru' ? /новой вкладке/ : /new tab/);
  await page.locator('#sources').focus();
  await page.keyboard.press('Tab');
  assert.ok(await link.evaluate(el => el === document.activeElement));
  assert.ok(await link.locator('span').last().isVisible());
  await link.hover();
  await link.evaluate(el => el.click());
  assert.deepEqual(await calls(), []);
  const destination = ['https://heurema.dev', '_blank', 'noopener,noreferrer'];
  await link.press('Enter');
  assert.deepEqual(await calls(), [destination]);
  await link.click();
  assert.deepEqual(await calls(), [destination, destination]);
}

async function exercise(page, locale, tmp) {
  const ru = locale === 'ru';
  const rounds = ru ? [['orbit', 1], ['speech', 0], ['time', 1]]
    : [['dust', 0], ['treasure', 1], ['clock', 0]];
  const wav = file => 'data:audio/wav;base64,' + fs.readFileSync(file).toString('base64');
  const clip = name => wav('landing/assets/' + name + '.wav');
  assert.equal(await page.getAttribute('html', 'lang'), locale);
  assert.equal(await page.textContent('#start span'), ru ? 'В бой' : 'Ring the bell');
  await checkLayout(page);
  await page.click('#start');
  for (const [i, [name, right]] of rounds.entries()) {
    await heard(page, clip(name));
    await checkLayout(page);
    assert.equal(await page.locator('#choices .choice').count(), 2);
    await page.locator('.choice').nth(i === 1 ? 1 - right : right).click();
    await page.waitForSelector('#next');
    assert.equal(await page.locator('.choice.correct').innerText(), await page.locator('.choice').nth(right).innerText());
    assert.equal(await page.locator('.choice:disabled').count(), 2);
    await checkLayout(page);
    if (i === 0) {
      const verdict = await page.innerText('#verdict');
      const other = ru ? 'en' : 'ru';
      await page.click('[data-lang=' + other + ']');
      await page.waitForSelector('#lobby');
      await page.click('[data-lang=' + locale + ']');
      assert.equal(await page.innerText('#verdict'), verdict);
      await page.click('.why');
      await page.click('#goBack');
      assert.equal(await page.innerText('#verdict'), verdict);
    }
    await page.click('#next');
  }
  assert.equal(await page.innerText('#finalScore'), '2 : 1');
  assert.equal(await page.textContent('#spokenWord'), ru ? 'глупостью' : 'is not');
  await page.click('#rehear');
  await heard(page, clip(rounds[1][0]));
  await page.click('#rehear');
  assert.match(await page.innerText('#load'), ru ? /Создать субтитры/ : /Create subtitles/);
  await page.click('[data-mode=check]');
  assert.match(await page.innerText('#load'), ru ? /Проверить субтитры/ : /Check subtitles/);
  await checkLayout(page);
  for (const target of ['macos-arm64', 'windows-x64', 'linux-x64', 'linux-arm64']) {
    if (!await page.isVisible('#systems')) await page.click('#changeSystem');
    await page.click('[data-os=' + target + ']');
    const name = 'Cueproof-' + version + '-' + target + (target.includes('linux') ? '.tar.gz' : '.zip');
    assert.equal(await page.getAttribute('#download', 'href'), release + name);
    assert.equal(await page.getAttribute('#download', 'download'), name);
    assert.ok((await page.innerText('#notice')).startsWith(version + ' · '));
    assert.equal(await page.isVisible('#macHelp'), target.startsWith('macos'));
    await checkLayout(page);
  }
  await page.click('#alternative');
  assert.equal(await page.getAttribute('#download', 'href'), webUrl);
  assert.equal(await page.getAttribute('#download', 'download'), web.file);
  assert.match(await page.innerText('#unpack'), /Cueproof-Web\.html/);
  assert.match(await page.innerText('#notice'), ru ? /Бета/ : /beta/i);
  assert.ok(!(await page.isVisible('#macHelp')));
  assert.match(await page.getAttribute('.guideLink', 'href'), /\/web\/guide/);
  await checkLayout(page);
  await page.click('.sampleLink');
  await page.click('#samplePlay');
  const voice = 'desktop/examples/satellite-' + locale + '.wav';
  await heard(page, wav(voice));
  await page.waitForSelector('#captions .current');
  await page.click('#samplePlay');
  assert.match(await page.innerText('#captions'), ru ? /компас/ : /radio/);
  await page.click('#reveal');
  assert.equal(await page.locator('#captions div').count(), 3);
  assert.match(await page.innerText('#captions'), ru ? /спутник/ : /satellite/);
  await checkLayout(page);
  for (const [selector, source] of [['#saveSample', voice],
    ['#saveBefore', 'landing/assets/satellite-' + locale + '-before.srt'],
    ['#saveAfter', 'landing/assets/satellite-' + locale + '-fixed.srt']]) {
    const saved = await download(page, selector, tmp);
    const bytes = fs.readFileSync(saved);
    if (selector === '#saveSample') assert.equal(bytes.equals(fs.readFileSync(source)), true);
    else assert.equal(bytes.toString('utf8'), fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n'));
  }
  await page.click('#close');
  await checkCredit(page, locale);
  const png = fs.readFileSync(await download(page, '#card', tmp));
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  const friend = await download(page, '#challenge', tmp);
  assert.ok(fs.readFileSync(friend, 'utf8').includes('name="cueproof-duel" content="' + locale + '-2"'));
  if (results) fs.writeFileSync(path.join(results, family + '-' + locale + '-card.png'), png);
  await page.goto(pathToFileURL(friend).href);
  assert.equal(await page.getAttribute('html', 'lang'), locale);
  assert.match(await page.innerText('#invite'), /2/);
  await page.click('#start');
  await heard(page, clip(rounds[0][0]));
  assert.equal(await page.getByRole('link', {name: /heurema\.dev/}).count(), 1);
  await page.close();
  mark(locale + ' · 3 voiced rounds, 2 modes, 5 download links, sample WAV and both SRTs, score card and challenge OK');
}

async function run() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cueproof-duel-'));
  let browser;
  try {
    browser = family === 'chrome' ? await pw.chromium.launch(options) : await pw[family].launch();
    for (const [locale, w, h] of [['en', 1392, 865], ['ru', 390, 844]]) {
      await exercise(await open(browser, locale === 'ru' ? 'ru-RU' : 'en-US', w, h), locale, temp);
    }
    const profiles = [
      ['Macintosh', 'MacIntel', 'arm', 'web'],
      ['Macintosh', 'MacIntel', 'x86', 'web'],
      ['Windows NT 10.0; Win64', 'Win32', 'x86', 'windows-x64'],
      ['Windows NT 10.0; ARM64', 'Win32', 'arm', 'web'],
      ['Linux x86_64', 'Linux', 'x86', 'linux-x64'],
      ['Linux aarch64', 'Linux', 'arm', 'linux-arm64'],
      ['Linux i686', 'Linux', 'x86', null, '32'],
      ['CrOS', 'Linux', 'x86', null],
      ['iPhone Mobile', 'iPhone', 'arm', 'phone'],
      ['Macintosh', 'MacIntel', 'arm', 'phone', '64', 5]
    ];
    for (const [userAgent, platform, arch, expected, bits, maxTouchPoints] of profiles) {
      const page = await open(browser, 'de-DE', 320, 660, url, {userAgent, platform, arch, bits, maxTouchPoints});
      assert.equal(await page.getAttribute('html', 'lang'), 'en');
      const quick = platform === 'MacIntel' && expected === 'web';
      assert.equal(await page.isVisible('#quickWeb'), quick);
      if (quick) {
        assert.equal(await page.getAttribute('#quickWeb','href'), webUrl);
        assert.equal(await page.getAttribute('#quickWeb','download'), web.file);
      }
      await page.click('.why');
      assert.equal(await page.isVisible('#mobileLink'), expected === 'phone');
      assert.equal(await page.isVisible('#systems'), expected === null);
      if (expected === 'web') {
        assert.equal(await page.getAttribute('#download', 'href'), webUrl);
        assert.equal(await page.isVisible('#alternative'), platform === 'MacIntel' && arch === 'arm');
      } else if (expected && expected !== 'phone') {
        assert.ok((await page.getAttribute('#download', 'href')).includes('-' + expected + '.'));
      } else assert.equal(await page.getAttribute('#download', 'href'), null);
      await checkLayout(page);
      await page.click('[data-lang=ru]');
      assert.match(await page.innerText('#purpose'), /слушает видео/);
      if (expected==='web') {
        assert.equal(await page.getAttribute('#download', 'href'), webUrl);
        assert.match(await page.innerText('#unpack'), /Загрузок/);
        assert.match(await page.getAttribute('.editionGuide', 'href'), /guide\.ru\.md$/);
      }
      await checkLayout(page);
      await page.close();
    }
    assert.deepEqual(issues, []);
    mark('10 platform profiles, direct download and language switch, no external game requests OK');
  } finally {
    if (browser) await browser.close();
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

run().catch(error => {
  console.error(String(error.stack || error).slice(0, 1200), issues.slice(0, 3));
  process.exitCode = 1;
});
