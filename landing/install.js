const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const editions = {
  web: ['Web', 'Web', 'web'],
  'macos-arm64': ['Mac', 'Mac · Apple', 'mac'],
  'windows-x64': ['Windows', 'Windows · x64', 'win', 'Windows 10 / 11 · Intel / AMD x64'],
  'linux-x64': ['Linux', 'Linux · x64', 'linux', 'Linux · Intel / AMD x64'],
  'linux-arm64': ['Linux ARM', 'Linux · ARM64', 'linux', 'Linux · ARM64']
};
let selected, manualChoice = false, warning, suggestedDesktop;
const isMac = !phone && /Macintosh|MacIntel|macOS/i.test([navigator.userAgent, navigator.platform].join(' '));

function formatStep(id, message) {
  const pieces = message.split('*').map((part, i) => {
    if (!(i % 2)) return part;
    const strong = document.createElement('b');
    strong.textContent = part;
    return strong;
  });
  $(id).replaceChildren(...pieces);
}

function chooseMode(name) {
  mode = name;
  $$('[data-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
  formatStep('#load', t.path[mode][0]);
  formatStep('#edit', t.path[mode][1]);
}

function systemMenu(open) {
  $('#systems').hidden = !open;
  for (const button of [$('#changeSystem'), $('#phoneChoose')]) button.setAttribute('aria-expanded', String(open));
}

function updateLinks() {
  const kind = selected && selected !== 'web' ? 'desktop' : 'web';
  const link = desktop.guides[kind][lang];
  $('.guideLink').href = $('.editionGuide').href = $('#copyFallback').href = link;
  const quick = $('#quickWeb'), asset = desktop.downloads.web;
  quick.hidden = !(isMac && selected === 'web');
  $('#shortcut').hidden = !quick.hidden;
  $('.why').setAttribute('aria-label', t.get);
  $('#goBack').setAttribute('aria-label', $('#goBack span').textContent || t.back);
  if (quick.hidden) {
    quick.removeAttribute('href');
  } else {
    quick.href = asset.href;
    quick.download = asset.file;
    $('#quickWeb span').textContent = t.macShortcut + ' · ' + asset.mb + ' ' + t.unit;
  }
  $('[data-os=web]').textContent = t.webLabel;
}

function installFor(key, manual = false) {
  manualChoice ||= manual;
  selected = key;
  updateLinks();
  const web = key === 'web';
  if (key && !web && manual) suggestedDesktop = key;
  const other = web ? suggestedDesktop : 'web';
  const alternate = $('#alternative');
  alternate.hidden = !other;
  alternate.textContent = !other ? '' : web ? t.nativeAlt + editions[other][0] : t.webAlt;
  alternate.onclick = () => { if (other) installFor(other, true); };
  const asset = desktop.downloads[key];
  const edition = editions[key];
  const download = $('#download');
  const showChoice = !edition && !phone;
  $('#mobileLink').hidden = !phone || !!edition;
  $('#getRow').hidden = !edition;
  systemMenu(showChoice);
  $$('#platformButtons button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.os === key));
  });
  $('#compatibility').hidden = !warning;
  $('#compatibility').textContent = warning ? t[warning] : '';
  $('#size').hidden = $('#notice').hidden = $('#editionHelp').hidden = !edition;
  $('#macHelp').hidden = key !== 'macos-arm64';
  $('#macHelp').open = false;
  $('#steps').classList.remove('requested');
  $('#downloadStatus').textContent = $('#linkStatus').textContent = '';
  $('#copyFallback').hidden = true;
  if (!edition) {
    download.removeAttribute('href');
    download.removeAttribute('download');
    $('#unpack').textContent = t.open;
    return;
  }
  const [label, , system, spec] = edition;
  download.href = asset.href;
  download.download = asset.file;
  $('#cta').textContent = web ? t.webCTA : t.download + label;
  const size = asset.mb + ' ' + t.unit;
  $('#size').textContent = web ? size + ' · ' + t.webSpec : [spec || t.macSpec, size, t.free].join(' · ');
  $('#notice').textContent = web ? t.webWarning : desktop.version + ' · ' + t[system + 'Warning'];
  $('#editionHelp span').textContent = web ? t.webHelp : t.desktopHelp;
  formatStep('#unpack', web ? t.webLaunch : t[system] + ' ' + t.launch);
  if (manual) {
    download.focus({preventScroll: true});
    download.scrollIntoView({block: 'nearest'});
  }
}

async function detectSystem() {
  const hints = navigator.userAgentData;
  const id = [navigator.userAgent, navigator.platform, hints?.platform].join(' ');
  if (phone || /CrOS/i.test(id)) return installFor(null);
  const mac = isMac || /macOS/i.test(id);
  const win = /Windows|Win32|Win64/i.test(id);
  const linux = /Linux/i.test(id);
  const arm = /arm64|aarch64/i.test(id);
  const known32 = /i[3-6]86|armv7|armv8l|Win32; x86/i.test(id);
  warning = known32 ? 'bits' : win && arm ? 'arm' : null;
  let key = mac ? 'macos-arm64' : win ? 'windows-x64' : linux ? (arm ? 'linux-arm64' : 'linux-x64') : null;
  // Safari also reports MacIntel on Apple Silicon. Web works for either CPU.
  function suggest() {
    suggestedDesktop = warning ? null : key;
    installFor(mac || warning === 'arm' ? 'web' : suggestedDesktop);
  }
  suggest();
  if (!hints?.getHighEntropyValues || !key) return;
  try {
    const {architecture, bitness} = await hints.getHighEntropyValues(['architecture', 'bitness']);
    if (manualChoice) return;
    if (mac && architecture === 'x86') warning = 'intel';
    else if (win && architecture === 'arm') warning = 'arm';
    else if (bitness === '32') warning = 'bits';
    else if (linux && architecture === 'arm') key = 'linux-arm64';
    suggest();
  } catch { /* The manual picker also works without browser client hints. */ }
}

for (const [key, edition] of Object.entries(editions)) {
  const button = document.createElement('button');
  button.textContent = edition[1];
  button.dataset.os = key;
  button.onclick = () => installFor(key, true);
  $('#platformButtons').append(button);
}

$('#changeSystem').onclick = $('#phoneChoose').onclick = () => systemMenu($('#systems').hidden);
$('#quickWeb').onclick = () => {
  showFinish(false);
  downloadStarted();
};
$('#download').onclick = downloadStarted;
function downloadStarted() {
  $('#steps').classList.add('requested');
  $('#downloadStatus').textContent = selected === 'web' ? t.webRequested : t.requested;
}
$('#sendLink').onclick = async () => {
  const url = $('.guideLink').href;
  try {
    if (navigator.share) return await navigator.share({title: 'Cueproof', url});
    await navigator.clipboard.writeText(url);
    $('#linkStatus').textContent = t.copied;
  } catch (error) {
    if (error.name !== 'AbortError') $('#copyFallback').hidden = false;
  }
};
$$('[data-mode]').forEach(button => { button.onclick = () => chooseMode(button.dataset.mode); });
