const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const original = '<!doctype html>\n' + document.documentElement.outerHTML;
const challengeTag = $('meta[name="cueproof-duel"]');
const challenge = /^(en|ru)-([0-3])$/.exec(challengeTag.content);
const languages = ['en', 'ru'];
const games = {en: {index: -1, answers: []}, ru: {index: -1, answers: []}};
let lang, t, game, playing, toastTimer, mode = 'create';

function say(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4200);
}

function stopAudio() {
  if (!playing) return;
  const {button, audio} = playing;
  playing = null;
  audio.pause();
  button.classList.remove('sound');
  button.setAttribute('aria-pressed', 'false');
  button.querySelector('use').setAttribute('href', '#play');
  $$('#captions .current').forEach(el => el.classList.remove('current'));
}

async function listen(src, button, track) {
  if (playing?.button === button && button.id !== 'replay') {
    stopAudio();
    return;
  }
  stopAudio();
  const audio = new Audio(src);
  playing = {button, audio};
  button.classList.add('sound');
  button.setAttribute('aria-pressed', 'true');
  if (button.id !== 'replay') button.querySelector('use').setAttribute('href', '#pause');
  audio.onended = () => { if (playing?.audio === audio) stopAudio(); };
  if (track) audio.ontimeupdate = () => {
    if (playing?.audio === audio) track(audio.currentTime);
  };
  try {
    await audio.play();
  } catch {
    if (playing?.audio === audio) {
      stopAudio();
      if ($('#info').open) $('#sampleNote').textContent = t.retry;
      else say(t.retry);
    }
  }
}

function score() {
  return game.answers.filter((answer, i) => t.rounds[i].answer === answer).length;
}

function rival() {
  return challenge?.[1] === lang ? Number(challenge[2]) : null;
}

function tally() {
  $$('#tally i').forEach((dot, i) => {
    const selected = game.answers[i];
    dot.className = selected === undefined ? '' : selected === t.rounds[i].answer ? 'won' : 'miss';
  });
  $('#tally').setAttribute('aria-label', t.ear + ' ' + score() + ', ' + t.subs + ' ' + (game.answers.length - score()));
}

function renderGame(focus = false, play = false) {
  stopAudio();
  const active = game.index >= 0;
  $('#fight').className = 'screen fight' + (active ? ' active' : '');
  $('.fightInner').hidden = $('.ringFoot').hidden = $('.why').hidden = false;
  $('#result').hidden = $('#endBar').hidden = $('#goBack').hidden = true;
  $('#lobby').hidden = active;
  $('#roundBody').hidden = !active;
  $('#invite').textContent = rival() === null ? t.invite : t.rival(rival()) + '\n' + t.invite;
  $('#round').textContent = active ? t.round(game.index + 1) : t.warmup;
  tally();
  if (active) {
    const item = t.rounds[game.index];
    $('#question').textContent = item.q;
    $('#choices').replaceChildren();
    $('#verdict').textContent = '';
    $('#next').hidden = true;
    $('#next span').textContent = game.index === 2 ? t.last : t.next;
    item.a.forEach((text, index) => {
      const button = document.createElement('button');
      button.className = 'choice';
      for (const label of [(lang === 'ru' ? 'АБ' : 'AB')[index], text, '']) {
        const part = document.createElement('span');
        part.textContent = label;
        button.append(part);
      }
      button.onclick = () => choose(index);
      $('#choices').append(button);
    });
    if (game.answers.length > game.index) showAnswer(item);
    if (play) listen(sound[item.file], $('#replay'));
  }
  if (focus) {
    $(active ? '#question' : 'h1').focus({preventScroll: true});
    window.scrollTo(0, 0);
  }
}

function showAnswer(item) {
  const answer = game.answers[game.index];
  $$('.choice').forEach((button, i) => {
    button.disabled = true;
    if (i === item.answer) {
      button.classList.add('correct');
      button.lastElementChild.textContent = '✓';
      button.setAttribute('aria-label', item.a[i] + ' ' + t.right);
    } else if (i === answer) {
      button.classList.add('wrong');
      button.lastElementChild.textContent = '×';
    }
  });
  $('#verdict').textContent = (answer === item.answer ? t.hit : t.miss) + ' ' + item.detail;
  $('#next').hidden = false;
  tally();
}

function choose(index) {
  if (game.answers.length !== game.index) return;
  stopAudio();
  game.answers.push(index);
  const boxer = $('#boxer');
  boxer.classList.remove('nudge');
  void boxer.offsetWidth;
  boxer.classList.add('nudge');
  showAnswer(t.rounds[game.index]);
  $('#next').focus({preventScroll: true});
  $('#next').scrollIntoView({block: 'nearest'});
}

function showFinish(scored, focus = true) {
  stopAudio();
  if ($('#info').open) $('#info').close();
  const active = game.index >= 0;
  $('#fight').className = 'screen fight done ' + (scored ? 'scored' : 'direct');
  $('#result').hidden = $('#endBar').hidden = $('#goBack').hidden = false;
  $('.fightInner').hidden = $('.ringFoot').hidden = $('.why').hidden = true;
  $('.ticket').hidden = $('#shareGame').hidden = !scored;
  $('#goBack span').textContent = scored ? t.home : t.back;
  $('#restart span').textContent = scored ? t.rematch : active ? t.resume : t.play;
  const dot = document.createElement('span');
  dot.textContent = '.';
  $('#finishTitle').replaceChildren(scored ? t.finish : t.direct, dot);
  if (scored) {
    const points = score();
    $('#finalScore').textContent = points + ' : ' + (3 - points);
    $('#award').textContent = t.awards[points];
    const other = rival();
    $('#boutCopy').hidden = other === null;
    $('#boutCopy').textContent = other === null ? '' : points === other ? t.tie : points > other ? t.ahead : t.behind;
    $('#finishTitle').setAttribute('aria-label', t.awards[points] + ' ' + $('#finalScore').textContent + '. ' + t.finish);
  } else $('#finishTitle').removeAttribute('aria-label');
  const miss = scored ? game.answers.findIndex((answer, i) => answer !== t.rounds[i].answer) : 0;
  const item = t.rounds[Math.max(0, miss)];
  $('#captionWord').textContent = item.pair[0];
  $('#spokenWord').textContent = item.pair[1];
  $('#rehear').setAttribute('aria-label', [t.replay, t.caption, item.pair[0], t.spoken, item.pair[1]].join('. '));
  $('#rehear').onclick = () => listen(sound[item.file], $('#rehear'));
  $('#winner').src = $('#boxer').src;
  installFor(selected);
  chooseMode(mode);
  if (focus) {
    $('#finishTitle').focus({preventScroll: true});
    window.scrollTo(0, 0);
  }
}

function back(replay) {
  const scored = $('#fight').classList.contains('scored');
  if (scored) {
    game.index = -1;
    game.answers = [];
    game.finished = false;
  }
  const start = replay && game.index < 0;
  if (start) game.index = 0;
  renderGame(true, start);
}

function saveBlob(blob, name) {
  if (!blob) return say(t.error);
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(blob);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function saveChallenge() {
  // Export the pristine page, with just the played language and the score.
  const incoming = challengeTag.outerHTML;
  const tag = challengeTag.cloneNode();
  tag.content = lang + '-' + score();
  const page = original.replace(incoming, () => tag.outerHTML);
  saveBlob(new Blob([page], {type: 'text/html;charset=utf-8'}), 'Cueproof-Duel-' + lang + '.html');
  say(t.saved);
}

async function saveCard() {
  const labels = t, points = score(), language = lang;
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  const ink = '#151417';
  ctx.fillStyle = '#ffdf18';
  ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = '#fff5df';
  ctx.beginPath();
  for (let i = 0; i < 26; ++i) {
    const a = i * Math.PI / 13;
    const r = i % 2 ? 215 : 307;
    ctx.lineTo(314 + r * Math.cos(a), 314 + r * Math.sin(a));
  }
  ctx.fill();
  ctx.drawImage($('#boxer'), 24, 24, 580, 580);
  function line(text, font, y, fill = ink) {
    ctx.font = font;
    ctx.fillStyle = fill;
    ctx.fillText(text, 630, y, 515);
  }
  line('Cueproof', 'bold 37px Arial', 100);
  line(labels.ear + ' vs ' + labels.subs, '900 62px Unbounded', 222);
  line(points + ' : ' + (3 - points), '900 153px Unbounded', 387, '#1934d5');
  line(labels.awards[points], '700 47px Oswald', 487);
  line(labels.cardFooter, '500 33px "Golos Text"', 550);
  canvas.toBlob(blob => saveBlob(blob, 'Cueproof-' + language + '-' + points + '.png'), 'image/png');
}

$('#start').onclick = () => { game.index = 0; renderGame(true, true); };
$('#replay').onclick = () => listen(sound[t.rounds[game.index].file], $('#replay'));
$('#next').onclick = () => {
  if (game.index === 2) {
    game.finished = true;
    showFinish(true);
  } else {
    ++game.index;
    renderGame(true, true);
  }
};
$('#restart').onclick = () => back(true);
$('#goBack').onclick = () => back(false);
$('#challenge').onclick = saveChallenge;
$('#card').onclick = () => saveCard().catch(() => say(t.error));
$$('[data-get]').forEach(button => {
  button.onclick = () => showFinish(game.finished === true);
});
$$('.bars').forEach(bar => {
  [5, 12, 9, 20, 14, 7, 22, 16, 10, 16, 8].forEach((height, i) => {
    const line = document.createElement('i');
    line.style.height = height + 'px';
    line.style.setProperty('--lag', -i / 13 + 's');
    bar.append(line);
  });
});
