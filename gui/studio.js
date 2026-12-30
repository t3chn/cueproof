// Desktop-only decoration. Keep names, captions and model strings out of SVG.
const cueStudio=(()=>{
  const header=document.querySelector('header'),brand=header.querySelector('.signature');
  const mast=document.querySelector('.mast'),heading=mast.querySelector('h1');
  const NS='http://www.w3.org/2000/svg';
  function shape(root,tag,attrs){
    const el=document.createElementNS(NS,tag);
    for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
    root.append(el);
    return el;
  }
  function icon(parent,path,box='0 0 24 24'){
    const svg=shape(parent,'svg',{viewBox:box,'aria-hidden':'true',fill:'none',
      stroke:'currentColor','stroke-width':1.8,'stroke-linejoin':'round','stroke-linecap':'round'});
    shape(svg,'path',{d:path});
    return svg;
  }
  const about=document.querySelector('.credits summary');
  const endCredit=document.createElement('div');
  endCredit.className='endCredit';
  about.after(endCredit);
  const link=add(endCredit,'button','');
  link.type='button';
  link.tabIndex=0;
  link.setAttribute('role','link');
  add(link,'span','00:00:42,000').setAttribute('aria-hidden','true');
  add(link,'span','[heurema.dev]');
  icon(link,'M6 18 18 6M7 6h11v11');
  const hint=add(endCredit,'span','');
  hint.setAttribute('aria-hidden','true');
  // No navigable URL for the browser to preload while working offline.
  link.onclick=event=>{
    if(event.isTrusted)window.open('https://heurema.dev','_blank','noopener,noreferrer');
  };
  $('title').hidden=true;
  add(brand,'strong','Cueproof');
  header.insertBefore($('modes'),$('offline'));
  const deck=$('videoMode').querySelector('.panel');
  const pair=add(deck,'div','','pair');
  pair.append(...deck.querySelectorAll('.drop'));
  deck.prepend(pair);
  $('options').before($('modelOptions'));
  for(const input of document.querySelectorAll('.drop input')){
    const slot=input.parentElement;
    const image=add(slot,'div','','fileArt');
    image.setAttribute('aria-hidden','true');
    if(input.id==='movie'){
      icon(image,'M4 5h16a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V7a2 2 0 012-2ZM10 9l5 3-5 3Z');
    }else if(input.closest('#fileMode')&&slot===slots[0]){
      icon(image,'M6 2h8l5 5v15H5V2Zm7 0v6h6M9 12h6M9 16h4');
    }else{
      icon(image,'M4 5h16a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V7a2 2 0 012-2ZM6 11h3m3 0h6M6 15h7m3 0h2');
    }
    const mark=add(slot,'div','','fileMark');
    mark.setAttribute('aria-hidden','true');
    icon(mark,'M12 5v14M5 12h14');
    icon(mark,'M5 12l4 4L19 6');
  }
  // An audio cut and two subtitle regions, built from a deterministic envelope.
  const plate=mast.querySelector('svg');
  plate.replaceChildren();
  plate.setAttribute('viewBox','0 0 336 140');
  const g=shape(plate,'g',{transform:'translate(8 3)'});
  for(let i=0;i<65;i++){
    const x=5*i;
    const envelope=(mid,w)=>Math.exp(-((i-mid)**2)/(w*w));
    const level=3+Math.round((.43+.57*Math.abs(Math.sin(i*3.72)+.24*Math.sin(i*1.75)))*
      (17*envelope(8,3)+58*envelope(17,5)+20*envelope(25,3)+43*envelope(41,5)+39*envelope(51,3.5)+18*envelope(58,2)));
    shape(g,'rect',{x,y:57-level/2,width:3,height:level,rx:1.5,fill:i<36?'#f35327':'#24231f'});
    if(i%2===0)shape(g,'rect',{x,y:5,width:1,height:i%10?3:8,fill:'#98968e'});
  }
  for(const [x,w,color] of [[6,66,'#e3dfd3'],[77,111,'#ff5a2a'],[210,92,'#e3dfd3']]){
    shape(g,'rect',{x,y:95,width:w,height:21,rx:4,fill:color});
    shape(g,'path',{d:'M'+(x+8)+' 103h'+(w*.64)+'m-'+(w*.64)+' 5h'+(w*.42),
      stroke:color==='#ff5a2a'?'#54200d':'#7d7a71','stroke-width':2.5});
  }
  shape(g,'path',{d:'M174 1h15l-7.5 11zM181.5 2v126',stroke:'#1e1d1b','stroke-width':2,fill:'#1e1d1b'});
  function draw(video,creating){
    cueUsage.draw();
    heading.textContent=!video?t('Compare two versions','Сравните две версии'):
      creating?t('Turn speech into subtitles','Создайте субтитры из записи'):
        t('Check subtitles against speech','Сверьте субтитры с речью');
    $('modes').setAttribute('aria-label',t('Task','Задача'));
    $('create').hidden=false;
    $('create').textContent=t('Create subtitles','Создать субтитры');
    $('listen').textContent=t('Check subtitles','Проверить субтитры');
    $('diff').textContent=t('Compare files','Сравнить файлы');
    $('lang').setAttribute('aria-label',ru?'Switch to English':'Переключить на русский');
    about.textContent=t('About & licenses','О программе и лицензии');
    hint.textContent=t('Post-credits scene · Opens in a new tab','Сцена после титров · Откроется в новой вкладке');
    link.setAttribute('aria-label','heurema.dev. '+hint.textContent);
    cuePickers.sync($('fileMode').querySelector('.panel'));
  }
  $('reset').addEventListener('click',()=>cuePickers.sync($('fileMode').querySelector('.panel')));
  return {draw};
})();
