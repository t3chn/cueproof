'use strict';
const $ = id => document.getElementById(id);
const slots = Array.from(document.querySelectorAll('.drop'));
let ru = navigator.language.startsWith('ru');
let files = [null,null], worker, workerURL, report, busy = false, error = '';
const t = (en,rus) => ru ? rus : en;

function engine() {
  let wasm, summary;
  function decode(n) {
    return JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer,wasm.result_ptr(),n)));
  }
  onmessage = async ({data}) => {
    try {
      if (data.files) {
        const bytes = Uint8Array.from(atob(data.binary), c => c.charCodeAt(0));
        wasm = (await WebAssembly.instantiate(bytes)).instance.exports;
        const [a,b] = data.files;
        const ptr = wasm.reserve_bytes(a.size+b.size);
        let pos = ptr;
        for (const [index,file] of data.files.entries()) {
          for (let start=0;start<file.size;start+=1048576) {
            const end=Math.min(start+1048576,file.size);
            const buffer=await new Promise(resolve=>{
              data.port.onmessage=e=>resolve(e.data);
              data.port.postMessage({index,start,end});
            });
            if(buffer.byteLength!==end-start)throw Error('interrupted');
            new Uint8Array(wasm.memory.buffer,pos,buffer.byteLength).set(new Uint8Array(buffer));
            pos+=buffer.byteLength;
          }
        }
        data.port.close();
        summary = decode(wasm.compare_files(a.size,/\.json$/i.test(a.name),data.limit));
        if (summary.error) return postMessage(summary);
      }
      const start = data.start || 0;
      postMessage({...summary,start,items:decode(wasm.page(start)),memory:wasm.memory.buffer.byteLength});
    } catch {
      postMessage({error:'failed'});
    }
  };
}

function clearReport() {
  worker?.terminate();
  if(workerURL)URL.revokeObjectURL(workerURL);
  workerURL=null;worker=null;
  busy=false;
  report=null;
  error='';
  $('output').replaceChildren();
}
function choose(i,file) {
  if (!file) return;
  clearReport();
  files[i]=null;
  if (!(i ? /\.srt$/i : /\.(srt|json)$/i).test(file.name)) error=i?'srt':'format';
  else if (!file.size) error='empty';
  else files[i]=file;
  draw();
}
function run() {
  clearReport();
  if (!files.every(Boolean)) return;
  if (files[0].size+files[1].size>256*1024*1024) {
    error='large'; draw(); return;
  }
  busy=true;
  draw();
  try {
    workerURL=URL.createObjectURL(new Blob(['('+engine.toString()+')()'],{type:'text/javascript'}));
    // WebKit loads a worker Blob asynchronously. Keep it alive for the
    // lifetime of the comparison, including later requests for more pages.
    worker=new Worker(workerURL);
    const active=worker;
    worker.onmessage=({data})=>{
      if (active!==worker) return;
      busy=false;
      if (data.error) {
        clearReport();
        error=data.error==='failed'?'failed':data.side==='reference'?'original':'export';
      } else report=data;
      draw();
      if(report) $("output").scrollIntoView({block:"nearest"});
    };
    worker.onerror=()=>{if (active===worker){clearReport();error='failed';draw();}};
    // On file: WebKit can read a File in the tab but not in a worker.
    // Transfer bounded slices and stop serving the old job on reset.
    const {port1,port2}=new MessageChannel();
    port1.onmessage=async({data:{index,start,end}})=>{
      if(active!==worker)return port1.close();
      try{
        const buffer=await files[index].slice(start,end).arrayBuffer();
        if(active===worker)port1.postMessage(buffer,[buffer]);
      }catch{
        port1.close();
        if(active===worker){clearReport();error='failed';draw()}
      }
    };
    worker.postMessage({binary:$('engine').textContent,files:files.map(({name,size})=>({name,size})),
      port:port2,limit:Number($('limit').value)},[port2]);
  } catch { clearReport(); error='failed'; draw(); }
}
slots.forEach((slot,i)=>{
  const input=slot.querySelector('input');
  input.onchange=()=>{choose(i,input.files[0]);input.value='';};
  slot.ondragover=e=>{e.preventDefault();slot.classList.add('over');};
  slot.ondragleave=()=>slot.classList.remove('over');
  slot.ondrop=e=>{
    e.preventDefault();
    slot.classList.remove('over');
    if(e.dataTransfer.files.length!==1){clearReport();error='one';draw();return;}
    choose(i,e.dataTransfer.files[0]);
  };
});
for (const event of ['dragover','drop']) document.addEventListener(event,e=>e.preventDefault());
$('limit').onchange=()=>{clearReport();draw();};
$('lang').onclick=()=>{ru=!ru;draw();};
$('reset').onclick=()=>{if(!busy) files=[null,null];clearReport();draw();};
$('check').onclick=run;
$('demo').onclick=()=>{
  const example='1\n00:00:01,000 --> 00:00:02,000\nFirst light\n\n2\n00:00:03,000 --> 00:00:05,000\nThe ferry leaves.';
  files=[new File([example],'original.srt'),new File([example.replace('03,000','03,450').replace('05,000','05,450')],'export.srt')];
  $('limit').value='250';
  run();
};
function draw() {
  document.documentElement.lang=ru?'ru':'en';
  const labels={
    lang:ru?'EN':'RU',
    offline:t('Works offline','Работает без интернета'),
    title:t('Check your subtitles','Проверка субтитров'),
    intro:t('Find missing lines and timing changes before you publish.','Найдите пропуски и сдвиги во времени перед публикацией.'),
    tol:t('Allow shifts up to (ms)','Допустимый сдвиг (мс)'),
    check:busy?t('Checking…','Проверяем…'):t('Compare files','Сравнить файлы'),
    reset:busy?t('Cancel','Отменить'):t('Clear','Очистить'),
    demo:t('Try a sample','Пример'),
    privacy:t('Files stay on this device.','Файлы остаются на вашем устройстве.')
  };
  for(const [id,label] of Object.entries(labels)) $(id).textContent=label;
  slots.forEach((slot,i)=>{
    const title=i?t('Export','После экспорта'):t('Original','Оригинал');
    slot.querySelector('input').setAttribute('aria-label',title);
    slot.querySelector('b').textContent=title;
    slot.querySelector('span').textContent=files[i]?.name||t('+ Choose or drop a file','+ Выберите или перетащите файл');
    slot.querySelector('small').textContent=files[i]?t('Click to replace','Нажмите, чтобы заменить'):i?'SRT':'SRT · WhisperX JSON';
    slot.classList.toggle('loaded',!!files[i]);
  });
  $('check').disabled=busy||!files.every(Boolean);
  $('reset').hidden=!busy&&!files.some(Boolean)&&!error;
  $('demo').hidden=busy||files.some(Boolean);
  $('error').textContent=({
    format:t('Choose an SRT or WhisperX JSON original.','Выберите оригинал SRT или WhisperX JSON.'),
    srt:t('Choose an exported SRT file.','Для экспорта нужен файл SRT.'),
    original:t('Check the original file format and UTF-8 encoding.','Проверьте формат оригинала и кодировку UTF-8.'),
    export:t('Check the exported SRT and UTF-8 encoding.','Проверьте формат SRT после экспорта и кодировку UTF-8.'),
    empty:t('This file is empty.','Файл пуст.'),
    one:t('Drop one file at a time.','Перетаскивайте по одному файлу.'),
    large:t('Use the CLI for pairs over 256 MiB.','Для пары более 256 МиБ используйте CLI.'),
    failed:t('Could not finish. Check browser memory or try the CLI.','Проверка не завершена. Проверьте доступную память или попробуйте CLI.')
  })[error]||'';
  if(report) results(report);
}
function add(parent,tag,text,cls=''){
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=cls;
  parent.append(el);
  return el;
}
function clock(ms){
  return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':')+'.'+String(ms%1000).padStart(3,'0');
}
function delta(seconds){
  const n=Math.round(seconds*1000);
  return (n>0?'+':'')+n+t(' ms',' мс');
}
function describe(issue){
  const {code,start_delta_s:a,end_delta_s:b}=issue;
  if(a!=null){
    if(a===b) return a>0?t('Late by ','Позже на ')+delta(a).slice(1):t('Early by ','Раньше на ')+delta(-a).slice(1);
    return t('Start ','Начало ')+delta(a)+t(' · End ',' · Конец ')+delta(b);
  }
  return ({
    export_text:issue.cue==null?t('Missing in export','Нет в экспорте'):issue.segment==null?t('Added in export','Добавлено при экспорте'):t('Text mismatch. Timing unchecked.','Текст отличается. Время не проверено.'),
    internal_unchecked:t('Split or merge. Check internal timing.','Реплики объединены или разделены. Проверьте внутренние границы.'),
    ambiguous_unchecked:t('Repeated text. Check timing manually.','Повтор текста. Проверьте время вручную.'),
    overlap_review:t('Overlapping subtitles','Реплики пересекаются'),
    no_words:t('Missing word alignment','Нет разметки слов'),
    word_text:t('Word list differs from text','Слова отличаются от текста'),
    flat_index:t('Word lists disagree','Списки слов расходятся'),
    word_order:t('Words out of order','Нарушен порядок слов'),
    word_bounds:t('Word outside segment','Слово за границей сегмента'),
    word_disjoint:t('Word outside segment','Слово вне сегмента')
  })[code]||t('Check time boundaries','Проверьте границы времени');
}
function timeline(row,issue){
  const a=issue.at_ms, b=issue.until_ms;
  const start=a-Math.round(issue.start_delta_s*1000);
  const end=b-Math.round(issue.end_delta_s*1000);
  const left=Math.min(start,a), width=Math.max(end,b)-left;
  const axis=add(row,'div','','axis');
  for(const [name,from,to] of [['A',start,end],['B',a,b]]){
    add(axis,'div',name);
    const track=add(axis,'div','','track');
    const bar=add(track,'div','','strip');
    bar.style.left=(from-left)*100/width+'%';
    bar.style.width=(to-from)*100/width+'%';
    const label=clock(from)+' – '+clock(to);
    track.title=label;
    track.setAttribute('aria-label',label);
    add(bar,'span',label);
    add(bar,'span',clock(from),'short');
  }
}
function results({count,timing,items,start}){
  const out=$('output');
  out.replaceChildren();
  const box=add(out,'article','');
  add(box,'h2',count?t('Items to review: ','Требуют проверки: ')+count:t('No issues found','Замечаний нет'));
  const shift=timing.track_shift_ms;
  if(shift) add(box,'p',t('Whole track: ','Вся дорожка: ')+delta(shift/1000));
  add(box,'p',t('Timing boundaries checked: ','Проверено границ: ')+timing.checked_edges+t(' · Unchecked: ',' · Не проверено: ')+timing.unchecked_edges,'muted');
  for(const issue of items){
    const row=add(box,'div','','line');
    if(issue.at_ms!=null)add(row,'time',clock(issue.at_ms));
    const info=add(row,'div','');
    add(info,'b',describe(issue));
    const pos=(key)=>issue[key]+(issue[key+'_end']>issue[key]?'–'+issue[key+'_end']:'');
    const parts=[];
    if(issue.segment)parts.push(t('Original ','Оригинал ')+pos('segment'));
    if(issue.cue)parts.push((issue.side==='reference'?t('Original ','Оригинал '):t('Export ','Экспорт '))+pos('cue'));
    if(issue.word)parts.push(t('Word ','Слово ')+issue.word);
    add(info,'p',parts.join(' · '),'muted');
    if (issue.until_ms!=null) timeline(row,issue);
  }
  if(count>40){
    const pager=add(box,'div','','pager');
    function nav(label,index){
      const btn=add(pager,'button',label);
      btn.disabled=index<0||index>=count;
      btn.onclick=()=>{worker.postMessage({start:index});out.scrollIntoView();};
    }
    nav(t('Previous','Назад'),start-40);
    add(pager,'span',(start+1)+'–'+(start+items.length)+' / '+count);
    nav(t('Next','Дальше'),start+40);
  }
}
draw();
