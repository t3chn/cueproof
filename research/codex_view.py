"""Render the offline comparison from the recorded aggregates. No model calls."""
import json
from pathlib import Path

RESEARCH = Path(__file__).resolve().parent
BASENAME = "2026-12-29-codex"


def render(data):
    queues = data["queues"]
    runs = data["runs"]
    sample, film, doubts = (runs[key] for key in ("sample", "film", "doubts"))
    compact = {}
    for name, timing in (
        ("offline", {"ms": 0, "requests": 0}),
        ("focused", doubts["timing"]["all"]),
        ("combined", film["timing"]["primary"]),
        ("unfiltered", {"ms": 0, "requests": 0}),
    ):
        queue = queues[name]
        counts = queue["groups"]
        compact[name] = [
            queue["items"], counts["D"], counts["A"] + counts["N"],
            queue["audioMs"], timing["ms"], timing["requests"],
        ]
    for name in ("real", "ru", "en"):
        counts = sample["metrics"][name]
        elapsed = sample["timing"]
        compact[name] = [
            elapsed[name]["lines"], counts["total"]["D"], counts["total"]["AN"],
            counts["check"]["D"], counts["low"]["AN"], elapsed[name]["ms"],
            counts["qwenCheck"]["D"], counts["qwenLow"]["AN"], elapsed[name + "Qwen"]["ms"],
            counts["low"]["D"], counts["qwenLow"]["D"],
        ]
    return PAGE.replace("__DATA__", json.dumps(compact, ensure_ascii=True, separators=(",", ":")))


PAGE = """<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Cueproof · Что даёт проверка через Codex</title>
<style>
*{box-sizing:border-box}
:root{--ink:#201f1b;--orange:#fb5824;--paper:#f8f7f2;--dim:#615f57;--rule:#d4d1c7}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.48 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1080px,92%);margin:auto;padding-bottom:58px}
header,footer,.legend,.rail,.brand{display:flex;align-items:center}
header,footer,.rail{justify-content:space-between;gap:16px}
header{padding:22px 0;border-bottom:1px solid var(--rule)}
.brand{font-weight:820;font-size:23px;line-height:1;letter-spacing:-1px;gap:10px}
.brand i{display:block;width:21px;border-top:7px solid var(--orange);border-bottom:6px solid var(--orange);height:16px;transform:skew(-16deg)}
small,time,.caption{font-size:14px;color:var(--dim)}
h1,h2,p,fieldset{margin:0}
h1{font-size:clamp(36px,5.6vw,64px);line-height:1.04;letter-spacing:-.055em;max-width:15em;margin:40px 0 12px}
h2{font-size:clamp(24px,3vw,34px);letter-spacing:-.04em;line-height:1.13}
.deck{font-size:19px;max-width:740px;text-wrap:pretty;color:var(--dim)}
.rail{margin:32px 0 18px;flex-wrap:wrap}
fieldset{display:flex;padding:4px;gap:2px;background:#e9e7df;border:0;border-radius:12px;min-inline-size:0;max-width:100%;flex-wrap:wrap}
label{position:relative;display:flex;flex:1 0 auto;cursor:pointer}
input{opacity:0;width:1px;height:1px;position:absolute}
label span{flex:1;border-radius:8px;font-size:15px;line-height:1.3;font-weight:620;padding:10px 14px;text-align:center;transition:background .12s;color:#48463f}
label:hover span{background:#f6f5f0}
input:checked+span{background:var(--ink);color:var(--paper)}
input:focus-visible+span{outline:3px solid #1165c3;outline-offset:2px}
.dark{background:#24231f;color:#faf9f4;border-radius:18px;padding:26px 32px 24px}
.top{display:flex;gap:20px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.top strong{font-weight:740;font-size:21px;letter-spacing:-.03em}
.top span,.stats span,.legend{color:#d5d2c9}
.stats{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:16px;margin:22px 0}
.stats b{font-size:clamp(29px,4vw,45px);font-weight:670;letter-spacing:-.055em;display:block;line-height:1.15}
.stats em{font-style:normal;font-weight:500;color:#bdbab2;font-size:.58em;letter-spacing:-.04em}
.stats span{font-size:15px}
#strip{display:flex;height:20px;background:#414039;border-radius:5px;overflow:hidden}
#listen{background:repeating-linear-gradient(90deg,#e7e4d8 0 3px,#24231f 3px 5px)}
#wait{background:var(--orange)}
.legend{font-size:15px;flex-wrap:wrap;gap:5px 22px;margin-top:12px}
.legend span::before{display:inline-block;content:"";height:10px;width:10px;background:var(--paper);margin-right:8px;border-radius:2px}
.legend span+span::before{background:var(--orange)}
#why{margin-top:17px;max-width:850px;min-height:48px}
.caption{margin-top:12px}
section+section{margin-top:36px;border-top:1px solid var(--rule)}
#sample{max-width:885px}
.table{margin:24px 0 14px}
.row{display:grid;grid-template-columns:1.25fr 1.5fr 1.5fr .7fr;column-gap:28px;padding:16px 0;border-bottom:1px solid var(--rule);align-items:center}
.row:first-child{padding:0 0 10px;font-size:14px;color:var(--dim)}
.row>*:last-child{text-align:right}
.row b{display:block;font-size:18px;line-height:1.2;letter-spacing:-.02em}
.val{font-size:18px}
.bar{margin-top:6px;height:6px;background:#e1ded4;border-radius:4px;overflow:hidden}
.bar i{display:block;height:100%;background:var(--ink)}
#cx .bar i{background:#eb4c1b}
#caution{font-weight:630;margin:15px 0 8px}
footer{font-size:14px;color:var(--dim);border-top:1px solid var(--rule);padding-top:18px;margin-top:32px;flex-wrap:wrap}
@media(max-width:760px){
  .rail{gap:12px}.stats{grid-template-columns:1fr 1fr}.dark{padding:20px}.top{gap:4px}.row{gap:14px}
  label span{font-size:14px;padding:10px}.deck{font-size:17px}
}
@media(max-width:610px){
  fieldset{width:100%}#actions label{flex-basis:45%}.row:first-child{display:none}
  .row{grid-template-columns:1fr 1fr}.row>div:first-child{grid-column:1;grid-row:1}
  .row>*:last-child{grid-row:1;grid-column:2}.val:before{content:attr(data-col);display:block;color:var(--dim);font-size:14px}
  .table{margin-top:6px}h1{margin-top:28px}.stats{gap:16px 9px}#why{min-height:0}
  .stats span,.legend,.top span{font-size:14px}.stats span{display:block;margin-top:4px}.stats b{font-size:32px}
  .rail{margin-top:27px}section+section{margin-top:28px}.top strong{font-size:18px}
}
@media(max-width:375px){.dark{padding:15px}.stats b{font-size:28px}.brand{font-size:20px}.row b{font-size:16px}}
@media print{.dark{background:white;color:#111;border:1px solid}.dark span,.dark em,.legend{color:#333}.dark,section{break-inside:avoid}}
</style>
<main>
<header><div class="brand"><i aria-hidden="true"></i>Cueproof</div><time datetime="2026-12-29">29 декабря 2026</time></header>
<h1>Когда звать Codex?</h1>
<p class="deck">Сначала проверьте текст на устройстве. Второе мнение полезно, когда важнее заметить возможный пропуск, чем быстрее закончить просмотр.</p>
<section aria-label="Проверка пятичасовой записи">
<div class="rail"><h2>Пять часов речи</h2>
<fieldset id="actions" aria-label="Что проверить">
<label><input type="radio" name="mode" value="unfiltered"><span>Исходный список</span></label>
<label><input type="radio" name="mode" value="offline"><span>На устройстве</span></label>
<label><input type="radio" name="mode" value="focused" checked><span>Codex · 47 фраз</span></label>
<label><input type="radio" name="mode" value="combined"><span>Codex · 337 фраз</span></label>
</fieldset></div>
<div class="dark" aria-live="polite">
<div class="top"><strong id="title"></strong><span id="req"></span></div>
<div class="stats">
<div><b id="flag"></b><span>важных мест</span></div>
<div><b id="false"></b><span>ложных тревог осталось</span></div>
<div><b id="total"></b><span>фраз в подборке</span></div>
<div><b id="audio"></b><span>звука для проверки</span></div>
</div>
<div id="strip" aria-hidden="true"><div id="listen"></div><div id="wait"></div></div>
<div class="legend"><span id="listening"></span><span id="waiting"></span></div>
<p id="why"></p>
</div>
<p class="caption">Минуты и секунды. VoxPopuli · английский · 5 ч 8 мин. Длина отрывков рассчитана по таймкодам Cueproof. Время запросов к Codex измерено отдельно. Распознавание, переходы, повторы и правки сюда не входят.</p>
</section>
<section aria-label="Выборка для сравнения моделей">
<div class="rail"><h2>Как модели оценивают текст</h2>
<fieldset id="lang" aria-label="Язык пар">
<label><input type="radio" name="lang" value="real" checked><span>Оба языка</span></label>
<label><input type="radio" name="lang" value="ru"><span>Русский</span></label>
<label><input type="radio" name="lang" value="en"><span>Английский</span></label>
</fieldset></div>
<div aria-live="polite">
<p id="sample"></p>
<div class="table">
<div class="row"><div>Модель</div><div>Отмечено важных мест</div><div>Распознано ложных тревог</div><div>Время</div></div>
<div class="row" id="cx"><div><b>Codex</b><small>gpt-6.2-sol</small></div><div class="val" data-col="Отмечено важных мест"></div><div class="val" data-col="Распознано ложных тревог"></div><div class="val"></div></div>
<div class="row" id="qw"><div><b>Qwen3</b><small>1.7B · на Mac</small></div><div class="val" data-col="Отмечено важных мест"></div><div class="val" data-col="Распознано ложных тревог"></div><div class="val"></div></div>
</div>
<p id="caution"></p></div>
<p>Обе модели видели только текст. Ложной тревогой считали ошибку распознавания или равнозначную запись. Важным считали возможное изменение смысла или пропуск. До теста один ИИ прослушал отрывки и разметил их. Независимой проверки редактором не было.</p>
<p class="caption">Время указано в минутах и секундах. Часть примеров взята из записи выше. Итоги двух разделов складывать нельзя. В приложении все строки остаются доступны, а правки вносит только редактор.</p>
</section>
<footer><span>Cueproof Desktop 0.4.0-dev · Apple M1 Pro</span><span>Сохранённые результаты · без обращений к моделям</span></footer>
</main>
<script>
const data=__DATA__;
const el=id=>document.getElementById(id);
const put=(id,value)=>{el(id).textContent=value};
const clock=ms=>{
  const s=Math.round(ms/1000);
  return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
};
const words={
  unfiltered:['Сначала важное','Все 337 фраз из основного списка. В нём есть 166 редакторских различий и ещё 29 мест, где на слух трудно решить, что сказано.'],
  offline:['Только встроенные подсказки','Самая быстрая проверка текста. За пределами рекомендаций осталось пять важных мест. Их можно найти в основном списке.'],
  focused:['Где Cueproof сомневается','Codex предложил послушать ещё 22 фразы. Среди них четыре важных места, пять ложных тревог, 12 редакторских различий и один неясный случай.'],
  combined:['Встроенная проверка и весь список через Codex','В общую подборку вошло всё, что отметила хотя бы одна модель. На восьми фразах Codex менял мнение между прогонами. Разница в одно важное место может быть случайной.']
};
function choose(){
  const mode=document.querySelector('[name=mode]:checked').value;
  const [total,important,fp,audio,time,calls]=data[mode];
  const span=data.combined[3]+data.combined[4];
  put('title',words[mode][0]);
  put('why',words[mode][1]);
  put('req',calls?calls+(calls===43?' запроса к Codex':' запросов к Codex'):'Без внешних запросов');
  el('flag').innerHTML=important+' <em>/ 100</em>';
  el('false').innerHTML=fp+' <em>/ 42</em>';
  put('total',total);
  put('audio',clock(audio));
  put('listening','Слушать '+clock(audio));
  put('waiting',time?'Ждать Codex '+clock(time):'Без ожидания Codex');
  el('listen').style.width=audio/span*100+'%';
  el('wait').style.width=time/span*100+'%';
}
function compare(){
  const lang=document.querySelector('[name=lang]:checked').value;
  const [n,important,falseAlarms,hit,low,s,other,quiet,q,loss,miss]=data[lang];
  put('sample','Те же пары субтитров и расшифровок для обеих моделей. Всего '+n+', из них '+important+' с возможной смысловой ошибкой. Второй столбец с результатами показывает, сколько ложных тревог каждая модель сочла безобидными. Ещё '+(n-important-falseAlarms)+' относятся к редактуре или остались неясными.');
  for(const [id,good,cleared,time] of [['cx',hit,low,s],['qw',other,quiet,q]]){
    const [a,b,c]=el(id).querySelectorAll('.val');
    for(const [item,value,base] of [[a,good,important],[b,cleared,falseAlarms]]){
      item.innerHTML=value+' из '+base+'<div aria-hidden="true" class="bar"><i style="width:'+value/base*100+'%"></i></div>';
    }
    c.textContent=clock(time);
  }
  put('caution','Если убрать всё, что модель сочла безобидным, можно потерять важные места. У Codex под угрозой '+loss+' из '+important+', у Qwen3 — '+miss+' из '+important+'.');
}
el('actions').onchange=choose;
el('lang').onchange=compare;
choose();
compare();
</script>
</html>
"""


if __name__ == "__main__":
    receipt = json.loads((RESEARCH / (BASENAME + ".json")).read_bytes())
    (RESEARCH / (BASENAME + ".html")).write_text(render(receipt), encoding="utf8")
