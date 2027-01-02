function seconds(stamp) {
  const parts = stamp.split(/[:,]/).map(Number);
  return parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / 1000;
}

function renderSample(fixed) {
  const data = examples[lang];
  $('#explanation').textContent = t.before;
  $('#sampleNote').textContent = fixed ? t.after : '';
  $('#reveal span').textContent = fixed ? t.undo : t.fix;
  $('#saveAfter').hidden = !fixed;
  $('#reveal').setAttribute('aria-pressed', String(fixed));
  const cues = (fixed ? data.after : data.before).trim().split(/\r?\n\r?\n/);
  const captions = $('#captions');
  captions.replaceChildren();
  for (const cue of cues) {
    const [, range, ...lines] = cue.split(/\r?\n/);
    const [start, end] = range.split(' --> ');
    const row = document.createElement('div');
    row.dataset.start = String(seconds(start));
    row.dataset.end = String(seconds(end));
    const time = document.createElement('span');
    time.textContent = start.slice(3, 11).replace(',', '.');
    row.append(time, lines.join(' '));
    captions.append(row);
  }
  if (!fixed) {
    const missing = document.createElement('div');
    missing.className = 'gap';
    missing.textContent = '…';
    captions.firstChild.after(missing);
  }
  markLine(playing?.audio.currentTime || 0);
  $('#reveal').onclick = () => renderSample(!fixed);
}

function markLine(time) {
  $$('#captions div').forEach(row => {
    row.classList.toggle('current', time >= Number(row.dataset.start) && time < Number(row.dataset.end));
  });
}

function showInfo(example) {
  stopAudio();
  $('#dialogTitle').textContent = example ? t.example : t.sources;
  $('#example').hidden = !example;
  $('#credits').hidden = example;
  if (example) {
    const data = examples[lang];
    const sample = 'satellite-' + lang;
    $('#saveSample').href = data.wav;
    $('#saveSample').download = sample + '.wav';
    for (const [key, selector] of [['before', '#saveBefore'], ['after', '#saveAfter']]) {
      $(selector).href = 'data:application/x-subrip;charset=utf-8,' + encodeURIComponent(data[key]);
      $(selector).download = sample + '-' + key + '.srt';
    }
    renderSample(false);
  }
  $('#info').showModal();
  $('#info').scrollTop = 0;
}
$('#samplePlay').onclick = () => listen(examples[lang].wav, $('#samplePlay'), markLine);
$$('[data-demo]').forEach(button => { button.onclick = () => showInfo(true); });
$('#sources').onclick = () => showInfo(false);
// Keep the destination out of speculative browser navigation.
$('#endCredit').onclick = event => {
  if (event.isTrusted) window.open('https://heurema.dev', '_blank', 'noopener,noreferrer');
};
$('#close').onclick = () => $('#info').close();
$('#info').onclose = stopAudio;
$('#info').onclick = event => { if (event.target === $('#info')) $('#info').close(); };

function initialLanguage() {
  const url = new URL(location.href);
  const explicit = [url.searchParams.get('lang'), url.hash.slice(1)].find(code => languages.includes(code));
  if (explicit) return explicit;
  if (challenge) return challenge[1];
  try {
    const saved = localStorage.getItem('cueproof.duel.locale');
    if (languages.includes(saved)) return saved;
  } catch { /* file: storage is optional. */ }
  return /^ru\b/i.test(navigator.language) ? 'ru' : 'en';
}

function localize(code, explicit = false) {
  if (lang === code) return;
  const direct = $('#fight').classList.contains('direct');
  stopAudio();
  $('#toast').hidden = true;
  lang = code;
  t = copy[lang];
  game = games[lang];
  document.documentElement.lang = lang;
  document.title = 'Cueproof · ' + t.title;
  if (explicit) {
    try { localStorage.setItem('cueproof.duel.locale', lang); } catch { /* Private browsing. */ }
  }
  $$('[data-lang]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.lang === lang)));
  $$('[data-i]').forEach(el => { el.textContent = t[el.dataset.i]; });
  $('.brand').setAttribute('aria-label', 'Cueproof · ' + t.demo);
  $('#fight').setAttribute('aria-label', t.title);
  $('#close').setAttribute('aria-label', t.close);
  $('#endCredit').title = t.endCredit;
  $('#endCredit').setAttribute('aria-label', t.endCredit);
  $('.paths').setAttribute('aria-label', t.task);
  updateLinks();
  $('#apple').href = 'https://support.apple.com/' + (lang === 'ru' ? 'ru-ru' : 'en-us') + '/102445';
  if (game.finished || direct) showFinish(!!game.finished, false);
  else renderGame();
  if (explicit) window.scrollTo(0, 0);
}

$$('[data-lang]').forEach(button => { button.onclick = () => localize(button.dataset.lang, true); });
localize(initialLanguage());
detectSystem();
if (new URL(location.href).searchParams.get('download') === '1') showFinish(false);
