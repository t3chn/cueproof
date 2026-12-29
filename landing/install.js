const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const editions = {
  'macos-arm64': ['Mac', 'Mac · Apple', 'mac'],
  'windows-x64': ['Windows', 'Windows · x64', 'win', 'Windows 10 / 11 · Intel / AMD x64'],
  'linux-x64': ['Linux', 'Linux · x64', 'linux', 'Linux · Intel / AMD x64'],
  'linux-arm64': ['Linux ARM', 'Linux · ARM64', 'linux', 'Linux · ARM64']
};
let selected, manualChoice = false, warning;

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

function installFor(key, manual = false) {
  manualChoice ||= manual;
  selected = key;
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
  $('#size').hidden = $('#notice').hidden = !edition;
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
  $('#cta').textContent = t.download + label;
  $('#size').textContent = [spec || t.macSpec, asset.mb + ' ' + t.unit, t.free].join(' · ');
  $('#notice').textContent = desktop.version + ' · ' + t[system + 'Warning'];
  formatStep('#unpack', t[system] + ' ' + t.launch);
  if (manual) {
    download.focus({preventScroll: true});
    download.scrollIntoView({block: 'nearest'});
  }
}

async function detectSystem() {
  const hints = navigator.userAgentData;
  const id = [navigator.userAgent, navigator.platform, hints?.platform].join(' ');
  if (phone || /CrOS/i.test(id)) return installFor(null);
  const mac = /Macintosh|MacIntel|macOS/i.test(id);
  const win = /Windows|Win32|Win64/i.test(id);
  const linux = /Linux/i.test(id);
  const arm = /arm64|aarch64/i.test(id);
  const known32 = /i[3-6]86|armv7|armv8l|Win32; x86/i.test(id);
  warning = known32 ? 'bits' : win && arm ? 'arm' : null;
  let key = mac ? 'macos-arm64' : win ? 'windows-x64' : linux ? (arm ? 'linux-arm64' : 'linux-x64') : null;
  // Safari reports MacIntel on Apple Silicon. Keep the M1 requirement visible.
  installFor(warning ? null : key);
  if (!hints?.getHighEntropyValues || !key) return;
  try {
    const {architecture, bitness} = await hints.getHighEntropyValues(['architecture', 'bitness']);
    if (manualChoice) return;
    if (mac && architecture === 'x86') warning = 'intel';
    else if (win && architecture === 'arm') warning = 'arm';
    else if (bitness === '32') warning = 'bits';
    else if (linux && architecture === 'arm') key = 'linux-arm64';
    installFor(warning ? null : key);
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
$('#download').onclick = () => {
  $('#steps').classList.add('requested');
  $('#downloadStatus').textContent = t.requested;
};
$('#sendLink').onclick = async () => {
  const url = $('.guideLink').href;
  try {
    if (navigator.share) return await navigator.share({title: 'Cueproof Desktop', url});
    await navigator.clipboard.writeText(url);
    $('#linkStatus').textContent = t.copied;
  } catch (error) {
    if (error.name !== 'AbortError') $('#copyFallback').hidden = false;
  }
};
$$('[data-mode]').forEach(button => { button.onclick = () => chooseMode(button.dataset.mode); });
