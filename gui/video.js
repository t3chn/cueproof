(()=>{
  const native=typeof desk!=='undefined';
  const standalone=native&&desk.standalone;
  const secondEngine=native&&!standalone;
  const film=$('film'), inputs=[$('movie'),$('subtitle')];
  const stamp=ms=>clock(ms).replace('.',',');
  const edits=new Map(), dismissed=new Set();
  let video=true, media,sub,link,cached,rows,analysis,preview,probe,active,excerpt,audioContext,source;
  let problem='',progress='',phase='',offset=0,filter='all',durationMs=0;
  let playback=0,pauseAt=0,primary=0,trackCount=0,applied=0,saved=false,editing=false;
  let mediaProblem='',audit=null;
  let creating=false,draft=null,unknownTrack=false;
  function completed(action){
    if(native)cueUsage.record(action,media,!draft&&!creating?sub:null);
  }
  function failed(job,err){
    if(active!==job||job.signal.aborted)return;
    problem=err.message;
    completed('error');
  }
  const drafting=()=>!!draft&&!analysis;
  const limitMs=()=>Math.round((cached?.duration||(Number.isFinite(film.duration)?film.duration:0))*1000);
  const mediaLimit=()=>draft?.embedded?Math.max(limitMs(),rows.at(-1)?.end||0):limitMs();
  const locked=[];
  const textReview=secondEngine?createTextReview(focus=>{
    if(!analysis||editing||active)return;
    paint();
    if(focus){
      const index=analysis.findings.filter(categories().find(([id])=>id===filter)[2]).indexOf(focus)-offset;
      const note=$('notes').querySelectorAll('.finding')[index]?.querySelector('.textNote');
      if(note){note.tabIndex=-1;note.focus({preventScroll:true});note.scrollIntoView({block:'nearest'})}
    }
  },offlineTextReview,showConnection,()=>cached&&!cached.fallback&&media?
    {file:media,track:track(),duration:cached.duration}:null):null;
  function showConnection(){
    if(!textReview)return;
    $('modelOptions').textContent=textReview.connectionName();
  }
  function ask(items,opener){
    if(!textReview||active||editing)return;
    finishPlayback();
    textReview.open(items,$('voice').value,opener);
  }
  if(textReview){
    $('modelOptions').onclick=e=>ask([],e.currentTarget);
    $('askText').onclick=e=>{
      const match=categories().find(([id])=>id===filter)[2];
      ask(analysis.findings.filter(f=>match(f)&&isDispute(f)&&!dismissed.has(f)&&!edits.has(f)),e.currentTarget);
    };
  }
  $('voice').value=ru?'ru':'en';
  const dirty=()=>editing||(!saved&&(edits.size>0||applied!==0||!!draft?.changed));
  const track=()=>Number($('tracks').value||0);
  const isolated=()=>trackCount>1||Number($('channel').value||'-1')>=0||
    $('tracks').selectedOptions[0]?.dataset.bundled==='true';
  function setChannels(){
    const count=Math.min(64,Number($('tracks').selectedOptions[0]?.dataset.channels)||1);
    $('channelRow').hidden=count<2;
    const options=$('channel');
    options.replaceChildren();
    add(options,'option',t('Mix','Все')).value=-1;
    if(count>1)for(let c=0;c<count;c++){
      const name=count===2?(c?t('Right','Правый'):t('Left','Левый')):String(c+1);
      add(options,'option',name).value=c;
    }
    film.muted=isolated();
  }
  const finishPlayback=(keepSequence=false)=>{
    if(!keepSequence)stopSequence();
    playback++;
    excerpt?.abort();excerpt=null;
    if(source){source.onended=null;source.stop();source=null}
    pauseAt=0;
    film.pause();
    $('previewInfo').textContent='';
  };
  function stop(){
    active?.abort();
    active=null;
    phase=progress='';
    $('progress').hidden=true;
    finishPlayback();
  }
  function clearReview(){
    textReview?.reset();
    stop();
    bookmark=null;
    problem='';
    analysis=preview=rows=audit=draft=null;
    edits.clear();dismissed.clear();
    applied=durationMs=offset=0;
    saved=editing=false;
    filter='all';
    $('notes').replaceChildren();
    $('notes').onkeydown=null;
    $('summary').replaceChildren();
    $('caption').textContent='';
    $('progressNote').textContent='';
  }
  function canDiscard(){
    return !dirty()||confirm(t('Discard unsaved changes?','Сбросить несохранённые правки?'));
  }
  function detach(){
    probe?.abort();probe=null;
    if(link)URL.revokeObjectURL(link);
    cached=media=link=null;
    film.removeAttribute('src');
    film.muted=false;
    film.load();
    primary=trackCount=0;mediaProblem='';
    unknownTrack=false;
    $('embeddedTrack').replaceChildren();
    $('trackRow').hidden=true;
    $('tracks').replaceChildren();
    setChannels();
  }
  function mode(next,compose=creating){
    if(next&&creating!==compose){
      if(!canDiscard())return;
      clearReview();
      creating=compose;
    }
    stop();
    video=next;
    $('videoMode').hidden=!video;
    $('fileMode').hidden=video;
    if(video)clearReport();
    draw();paint();
  }
  $('lang').onclick=()=>{
    ru=!ru;
    const channel=$('channel').value;
    if(native&&media){
      setChannels();
      if(channel)$('channel').value=channel;
      film.muted=isolated();
    }
    if(!media&&(!sub||creating))$('voice').value=ru?'ru':'en';
    draw();paint();
  };
  $('hearDemo').onclick=async()=>{
    if(active||media||(sub&&!creating))return;
    const language=$('voice').value;
    const job=begin('demo');
    const stem='satellite-'+language;
    try{
      const blob=await desk.sample(language,job.signal);
      const sample=new File([blob],stem+'.wav',{type:'audio/wav'});
      job.signal.throwIfAborted();
      const text=language==='ru'?
        '1\n00:00:00,030 --> 00:00:01,390\nКогда вы звоните кому-то\n\n2\n00:00:03,960 --> 00:00:05,200\nвы используете компас.':
        '1\n00:00:00,050 --> 00:00:01,410\nWhen you call someone\n\n2\n00:00:04,360 --> 00:00:06,120\nyou are using a radio.';
      const titles=new File([text],stem+'.srt');
      if(native)cueUsage.example(sample,titles);
      const reading=select(0,sample);
      if(!creating)select(1,titles);
      await reading;
      if(media===sample&&(creating||sub===titles))await scan();
    }catch(err){
      if(active===job){stop();problem=err.message;paint()}
    }
  };
  $('create').onclick=()=>mode(true,true);
  $('listen').onclick=()=>mode(true,false);
  $('diff').onclick=()=>mode(false);
  $('options').onclick=()=>{
    $('limits').hidden=!$('limits').hidden;
    $('options').setAttribute('aria-expanded',!$('limits').hidden);
  };
  window.addEventListener('beforeunload',event=>{
    if(dirty()){event.preventDefault();event.returnValue=true}
  });

  function languageLabel(code){
    if(!code||code==='und')return t('Unknown language','Язык не указан');
    if(/^(ru|rus)$/i.test(code))return t('Russian','Русский');
    if(/^(en|eng)$/i.test(code))return t('English','Английский');
    try{return new Intl.DisplayNames([ru?'ru':'en'],{type:'language'}).of(code)||code}
    catch{return code}
  }
  async function inspectTracks(){
    const job=probe=new AbortController();
    try{
      const data=await desk.decode({action:'probe',file:media},job.signal);
      if(probe!==job)return;
      unknownTrack=!!data.embedded?.unsupported;
      for(const info of data.embedded?.tracks||[]){
        const option=add($('embeddedTrack'),'option','');
        option.value=info.index;
        option.dataset.lang=info.lang;
      }
      if(!data.tracks.length)throw Error(data.audioError||'noaudio');
      primary=data.primary;
      trackCount=data.tracks.length;
      for(const info of data.tracks){
        const label=[info.index+1,info.lang!=='und'?info.lang:null,info.name,info.codec].filter(Boolean).join(' · ');
        const option=add($('tracks'),'option',label);
        option.value=info.index;
        option.dataset.channels=info.channels;
        option.dataset.codec=info.codec||'';
        option.dataset.bundled=info.bundled;
        option.disabled=!info.supported;
      }
      const selected=data.tracks[primary]?.supported?primary:data.tracks.findIndex(c=>c.supported);
      if(selected<0)throw Error('codec');
      $('tracks').value=selected;
      $('trackRow').hidden=trackCount<=1;
      setChannels();
    }catch(err){
      if(probe===job){
        mediaProblem=err.message;
        // A silent movie can still have a usable subtitle track.
        if(!$('embeddedTrack').options.length)completed('error');
      }
    }finally{
      if(probe===job){probe=null;paint()}
    }
  }
  function select(i,file){
    if(editing||!file||!canDiscard())return;
    clearReview();
    if(i===0){
      detach();
      if(creating)sub=null;
      if(!file.size||!/\.(mp4|mov|m4v|webm|mkv|mka|wav|mp3|m4a|ogg|flac|aac|opus)$/i.test(file.name))problem='media';
      else{
        media=file;
        link=URL.createObjectURL(media);
        film.src=link;
        film.classList.toggle('soundOnly',/\.(wav|flac|ogg|m4a|mka|aac|mp3|opus)$/i.test(file.name));
      }
    }else{
      creating=false;sub=null;
      if(!file.size||!/\.srt$/i.test(file.name)||file.size>32*1024*1024)problem='subtitle';
      else sub=file;
    }
    if(problem&&native)cueUsage.record('error',file);
    const reading=i===0&&native&&media?inspectTracks():null;
    paint();
    return reading;
  }
  for(const [i,input] of inputs.entries()){
    const target=input.parentElement;
    input.onchange=()=>{select(i,input.files[0]);input.value=''};
    target.ondragover=e=>{e.preventDefault();target.classList.add('over')};
    target.ondragleave=()=>target.classList.remove('over');
    target.ondrop=e=>{
      e.preventDefault();target.classList.remove('over');
      if(editing)return;
      const files=Array.from(e.dataTransfer.files);
      if(files.length===2&&files.filter(f=>/\.srt$/i.test(f.name)).length===1){
        const movie=files.find(f=>!/\.srt$/i.test(f.name));
        select(0,movie);
        if(media===movie)select(1,files.find(f=>f!==movie));
      }else if(files.length===1)select(native&&/\.srt$/i.test(files[0].name)?1:i,files[0]);
      else{problem='one';if(native)cueUsage.record('error');paint()}
    };
  }
  $('wipe').onclick=()=>{
    if(active){stop();paint();return}
    if(!canDiscard())return;
    clearReview();detach();sub=null;
    paint();
  };
  function audioChanged(){
    cached=null;
    if(drafting()&&draft.embedded){
      // A text track is independent of language or channel selection.
      stop();problem='';
    }else clearReview();
    paint();
  }
  $('tracks').onchange=()=>{setChannels();audioChanged()};
  $('channel').onchange=()=>{film.muted=isolated();audioChanged()};
  $('voice').onchange=audioChanged;
  for(const name of ['speed','slack'])$(name).onchange=()=>{
    if(analysis&&cached&&!active&&!edits.size){offset=0;scan(true)}
    else if(drafting()&&!active)paint();
  };
  function begin(kind){
    stop();
    active=new AbortController();
    phase=kind;problem='';
    $('progressNote').textContent='';
    paint();
    return active;
  }
  function elapsedLabel(ms){
    if(ms<100)return t('under 0.1 s','меньше 0,1 с');
    if(ms<59950)return (ms/1000).toFixed(1).replace('.',t('.',','))+t(' s',' с');
    const seconds=Math.round(ms/1000),minutes=Math.floor(seconds/60);
    const hours=Math.floor(minutes/60);
    return (hours?hours+t(' h ',' ч '):'')+minutes%60+t(' min ',' мин ')+seconds%60+t(' s',' с');
  }
  function showProgress(n,total,start,kind,fallback=false){
    const bar=$('progress');
    bar.hidden=false;bar.max=Math.max(1,total);bar.value=Math.min(n,total);
    const elapsed=(performance.now()-start)/1000;
    let detail=Math.min(100,Math.round(n*100/Math.max(.001,total)))+'%';
    if(kind==='extract')detail+=' · '+t('Reading subtitles','Читаю субтитры');
    else if(kind==='verify')detail+=' · '+t('Second listen ','Повторная проверка ')+n+' / '+total;
    else detail+=' · '+clock(Math.floor(n)*1000).split('.')[0]+' / '+clock(Math.floor(total)*1000).split('.')[0];
    if(elapsed>4 && n>0 && n<total){
      const remaining=Math.max(1,Math.round((total-n)*elapsed/n));
      detail+=' · '+t('about ','осталось около ')+(remaining>=90
        ?Math.ceil(remaining/60)+t(' min',' мин'):remaining+t(' s',' с'));
    }
    if(fallback)detail+=' · Whisper';
    progress=detail;
    $('status').textContent=detail;
    if(kind==='verify'||draft)$('progressNote').textContent=detail;
  }
  async function compareRows(job,next){
    const limit=+$('slack').value,cps=+$('speed').value;
    let result;
    if(native){
      const {words,formatted,duration,audioEnd}=cached;
      result=await desk.review({cues:next,speech:{words,formatted,duration,audioEnd},limit,cps},job.signal);
      for(const f of result.findings)if(f.cue)f.cue=next[f.cue-1];
      if(cached.checks?.length){
        cached.checks.sort((a,b)=>a.start-b.start);
        applyChecks(result.findings,cached.checks);
      }
    }else result=inspectSpeech(next,cached,limit,cps);
    job.signal.throwIfAborted();
    if(cached.fallback)result.globalShift=0;
    return result;
  }
  async function analyze(job,next){
    const result=await compareRows(job,next);
    textReview?.reset();
    rows=next;analysis=result;preview=audit=null;
    dismissed.clear();filter=initialFilter(result.findings);offset=0;
  }
  async function listenOnce(job,start){
    if(cached)return;
    const data=await recognize(media,$('voice').value,job.signal,(n,total,meta)=>{
      if(active===job)showProgress(n,total,start,'scan',meta?.fallback);
    });
    job.signal.throwIfAborted();
    cached=data;
  }
  function openDraft(next){
    textReview?.reset();
    draft.changed||=dirty();
    draft.items=next.map((cue,i)=>{
      cue.index=i+1;
      return {cue,length:Array.from(cue.text).length,flags:(cue.flags||[]).filter(key=>key!=='fast')};
    });
    rows=next;
    analysis=preview=audit=bookmark=null;
    edits.clear();dismissed.clear();
    applied=offset=0;filter='all';
    $('notes').onkeydown=null;
    $('caption').textContent='';
  }
  async function makeDraft(embedded){
    if(!native||!media||active||probe||(!embedded&&mediaProblem)||!canDiscard())return;
    const job=begin(embedded?'extract':'compose'),start=performance.now();
    try{
      let next,language=$('voice').value;
      if(embedded){
        const option=$('embeddedTrack').selectedOptions[0];
        if(!option)throw Error('embedded');
        language=option.dataset.lang;
        const data=await desk.decode({action:'extract',file:media,selection:Number(option.value)},job.signal,
          (n,total)=>{if(active===job)showProgress(n,total,start,'extract')});
        next=data.rows;
        if(!next?.length)throw Error('emptyTrack');
      }else{
        await listenOnce(job,start);
        const {words,formatted,duration,audioEnd,fallback}=cached;
        progress=t('Breaking speech into lines…','Разбиваю речь на реплики…');
        $('status').textContent=progress;
        next=await desk.review({action:'compose',speech:{words,formatted,duration,audioEnd,fallback},cps:+$('speed').value},job.signal);
      }
      job.signal.throwIfAborted();
      const suffix=embedded?'track-'+(Number($('embeddedTrack').value)+1):language;
      const filename=media.name.replace(/\.[^.]+$/,'')+'.'+suffix+'.srt';
      // Commit only after decoding and segmentation have both finished.
      saved=false;edits.clear();applied=0;creating=true;
      draft={embedded,language,filename,changed:false,ms:Math.round(performance.now()-start)};
      openDraft(next);
      completed(embedded?'extract':'create');
    }catch(err){failed(job,err)}
    finally{
      if(active===job){
        stop();paint();
        if(draft&&!problem)$('review').scrollIntoView({block:'start'});
      }
    }
  }
  async function reviewDraft(){
    if(!drafting()||active||probe||mediaProblem)return;
    const job=begin('reviewDraft'),start=performance.now();
    try{
      const source=editedRows();
      const next=readCues(draftText());
      for(let i=0;i<next.length;i++){
        next[i].flags=source[i].flags;
        if(source[i].priority)next[i].priority=true;
        if(source[i].clips&&source[i].text===next[i].text)next[i].clips=source[i].clips;
      }
      await listenOnce(job,start);
      await analyze(job,next);
      draft.changed||=dirty();
      draft.undo=null;
      edits.clear();applied=0;
      durationMs=Math.round(performance.now()-start);
      completed(draft.reviewed?'recheck':'check');
      draft.reviewed=true;
    }catch(err){failed(job,err)}
    finally{
      if(active===job){
        stop();paint();
        if(analysis)$('review').scrollIntoView({block:'start'});
      }
    }
  }
  $('draftBack').onclick=()=>{
    if(active||!draft||!analysis)return;
    stop();openDraft(editedRows());paint();
    $('review').scrollIntoView({block:'start'});
  };
  $('extract').onclick=()=>makeDraft(true);
  async function scan(repeat=false,shift=0){
    if(!media||active||probe)return;
    if((analysis||draft)&&!repeat){$('review').scrollIntoView();return}
    if(mediaProblem)return;
    if(native&&!repeat&&(creating||!sub))return makeDraft(false);
    if(!sub&&!draft)return;
    const job=begin('scan'),start=performance.now();
    try{
      let next=rows;
      if(!repeat){
        const raw=await sub.arrayBuffer();
        job.signal.throwIfAborted();
        let text;
        try{text=new TextDecoder('utf-8',{fatal:true}).decode(raw)}catch{throw Error('subtitle')}
        next=readCues(text);
      }
      if(shift){
        next=rows.map(c=>({...c,start:c.start-shift,end:c.end-shift}));
        // Undo must also restore the original out-of-bounds timestamps.
        if(shift!==-applied && next.some(c=>c.start<0||c.end>cached.duration*1000+100))throw Error('bounds');
      }
      await listenOnce(job,start);
      await analyze(job,next);
      if(shift){applied+=shift;saved=false;completed('edit')}
      if(!repeat){
        durationMs=Math.round(performance.now()-start);
        completed('check');
      }
    }catch(err){failed(job,err)}
    finally{
      if(active===job){
        stop();paint();
        if(analysis)$('review').scrollIntoView({block:'start'});
      }
    }
  }
  $('scan').onclick=()=>scan();
  function categories(){
    return [
      ['all',t('All','Все'),()=>true],
      ['first',t('Key differences','Сначала важное'),prioritySpeech],
      ['together',t('Key differences heard twice','Важное по двум моделям'),keyAgreement],
      ['speech',t('Words','Слова'),isDispute],
      ...(textReview?[
        ['suggested',t('Listen again','Послушать ещё раз'),textReview.flagged],
        ['extraText',t('Beyond the short list','Вне основного списка'),f=>textReview.flagged(f)&&!prioritySpeech(f)],
        ['deferred',t('Set aside','Отложено'),textReview.deferred],
        ['answers',t('Model replies','Ответы модели'),textReview.has],
        ['lowText',t('Lower risk','Меньше риска'),textReview.lowerRisk]
      ]:[]),
      ['risk',t('Numbers & negatives','Числа и отрицания'),f=>f.sensitive],
      ['confirmed',t('Both models agree','Обе модели согласны'),f=>f.check?.verdict==='speech'],
      ['time',t('Timing','Время'),f=>f.codes.some(c=>['shift','overlap','past','uncovered'].includes(c))],
      ['fast',t('Reading','Чтение'),f=>f.codes.includes('fast')],
      ['pending',t('To do','Осталось'),f=>!edits.has(f)&&!dismissed.has(f)]
    ];
  }
  function remaining(){
    if(!secondEngine||!analysis||cached?.fallback)return [];
    const match=categories().find(([id])=>id===filter)[2];
    return analysis.findings.filter(f=>match(f)&&!f.check&&!edits.has(f)&&
      !dismissed.has(f)&&verifyWindow(f,cached.duration));
  }
  async function quickWhisper(clips){
    if(active||!analysis||cached?.fallback)return;
    const start=performance.now(),job=begin('verify');
    try{
      await textReview.quick(clips,job.signal,(n,total)=>{
        if(active===job)showProgress(n,total,start,'verify');
      });
    }catch(err){failed(job,err)}
    finally{if(active===job){stop();paint()}}
  }
  async function verify(items){
    if(!secondEngine||!analysis||active||cached?.fallback)return;
    const ranges=verifyRanges(items,cached.duration);
    if(!ranges.length){$('progressNote').textContent=t('Listen to this long passage manually.','Длинный фрагмент лучше проверить на слух.');return}
    const start=performance.now(), job=begin('verify');
    try{
      const clips=ranges.map(({start,end})=>({start,end}));
      const audio=cached;
      audio.checks??=[];
      await desk.decode({action:'verify',file:media,track:track(),language:$('voice').value,ranges:clips},
        job.signal,(i,n,{check})=>{
          if(active!==job)return;
          audio.checks.push(check);
          for(const index of ranges[i-1].members){
            const f=items[index];
            f.check=compareCheck(f,check.words);
            textReview?.update(f);
          }
          showProgress(i,n,start,'verify');
        });
    }catch(err){failed(job,err)}
    finally{
      if(active===job){stop();paint()}
    }
  }
  const secondPass=()=>phase==='verify'||phase==='readLine';
  $('verify').onclick=()=>secondPass()?(stop(),paint()):verify(remaining());

  function paint(){
    if(sequence)finishPlayback();
    if(bookmark&&!analysis?.findings.includes(bookmark.finding))bookmark=null;
    while(locked.length)locked.pop().disabled=false;
    editing=false;
    $('listen').textContent=t('Check against speech','Проверить по речи');
    $('diff').textContent=t('Compare files','Сравнить файлы');
    $('create').setAttribute('aria-pressed',video&&creating);
    $('listen').setAttribute('aria-pressed',video&&!creating);
    $('diff').setAttribute('aria-pressed',!video);
    document.body.classList.toggle('reviewing',video&&!!(analysis||draft));
    document.body.classList.toggle('creating',video&&creating);
    if(native)cueStudio.draw(video,creating);
    if(!video)return;
    const offerCreation=native&&(creating||(!sub&&media&&!problem));
    const captions=$('embeddedTrack').options.length;
    for(const option of $('embeddedTrack').options){
      const label=(option.index+1)+' · '+languageLabel(option.dataset.lang);
      if(option.textContent!==label)option.textContent=label;
    }
    inputs[1].parentElement.hidden=creating;
    const labels={
      intro:creating?t('Choose a recording and its language. Listen to the draft, edit the lines and save an SRT.',
        'Выберите видео или аудио и язык речи. Послушайте фразы, поправьте текст и скачайте SRT.'):
        native?t('Add your recording and SRT to find missing words or timing errors. No subtitles yet? Start with the recording alone.',
          'Добавьте запись и SRT, чтобы найти пропуски, замены и сдвиги по времени. Нет субтитров? Достаточно одной записи.'):
          t('Add a recording and an SRT to find missing lines, changed words and timing errors.',
            'Добавьте запись и файл SRT. Найдите пропущенные слова, замены и сдвиги по времени.'),
      hearDemo:t('Try a sample','Открыть пример'),
      spoken:t('Speech','Язык речи'),delay:t('Timing tolerance, ms','Допуск по времени, мс'),rate:t('Characters per second','Знаков в секунду'),
      options:t('Settings','Настройки'),trackLabel:t('Audio track','Звуковая дорожка'),
      channelName:t('Listen to channel','Канал для проверки'),
      scan:phase==='extract'?t('Reading…','Извлекаю…'):
        phase==='compose'?t('Creating…','Создаю…'):
        drafting()?t('View subtitles','К субтитрам'):
        offerCreation&&!analysis?t('Create subtitles','Создать субтитры'):
        phase==='scan'?t('Listening…','Слушаю…'):analysis?t('View report','К отчёту'):media&&film.classList.contains('soundOnly')?t('Check audio','Проверить звук'):t('Check video','Проверить видео'),
      wipe:active?t('Cancel','Отменить'):t('Clear','Очистить'),
      advice:analysis?t('Listen before editing. Only your changes go into the new file.','Прослушайте фрагмент перед правкой. Оригинал останется без изменений.'):t('The video stays on your device.','Видео остаётся на вашем устройстве.'),
      save:(draft?t('Download SRT','Скачать SRT'):t('Save new SRT','Скачать новый SRT'))+(edits.size?' ('+edits.size+')':''),
      draftBack:t('All subtitles','Все реплики'),
      embeddedLabel:t('Subtitles in this video','Субтитры в видео'),
      extract:t('Extract track','Извлечь дорожку'),
      embeddedNote:captions?t('Opens the existing text. No speech recognition.','Взять готовый текст из видео без распознавания речи.'):
        t('This subtitle track cannot be extracted. Try creating subtitles from speech.',
          'Не получилось прочитать встроенные субтитры. Можно создать их по речи, если есть звук.')
    };
    for(const [id,label] of Object.entries(labels))$(id).textContent=label;
    for(const [i,input] of inputs.entries()){
      const file=i?sub:media;
      const title=i?t('Subtitles','Субтитры'):file&&film.classList.contains('soundOnly')?t('Audio','Аудио'):native&&!file?t('Video or audio','Видео или аудио'):t('Video','Видео');
      const slot=input.parentElement;
      slot.classList.toggle('loaded',!!file);
      input.setAttribute('aria-label',title);
      slot.querySelector('b').textContent=title;
      slot.querySelector('span').textContent=file?.name||t('Choose or drop a file','Выберите или перетащите файл');
      slot.querySelector('small').textContent=i?'SRT':file?(file.size>=1e9?(file.size/1e9).toFixed(2)+' GB':(file.size/1e6).toFixed(1)+' MB'):native?'MP4 · MKV · WebM · MOV · MP3 · WAV':'MP4 · WebM · MOV';
    }
    if(standalone){
      $('offline').textContent=t('Offline · Web preview','Офлайн · В браузере');
      $('privacy').textContent=t('Your files stay on this computer. Local speech recognition with GigaAM.',
        'Файлы остаются на компьютере. Речь распознаёт встроенная модель GigaAM.');
    }
    if(textReview){
      $('modelOptions').hidden=creating&&!analysis;
      $('modelOptions').disabled=!!active;
      showConnection();
      $('askText').hidden=true;
      $('askText').disabled=!!active;
      $('offline').textContent=t('Audio stays local','Звук на устройстве');
      $('privacy').textContent=t('Audio stays here. You choose whether to send text to a model.',
        'Проверка работает без интернета. Только вы решаете, отправлять ли фразы внешней модели.');
    }
    $('hearDemo').hidden=!native||!!media||(!creating&&!!sub)||!!active;
    $('wipe').hidden=!media&&(!sub||creating)&&!problem&&!active;
    $('embedded').hidden=!native||!media||(!captions&&!unknownTrack)||!!analysis||!!draft&&captions<2;
    $('embeddedChoice').hidden=$('extract').hidden=!captions;
    $('extract').disabled=$('embeddedTrack').disabled=!!active||!!probe;
    $('scan').disabled=!!active||!!probe||!media||(!draft&&(!!mediaProblem||(!sub&&!offerCreation)));
    $('audit').hidden=drafting()?!!mediaProblem:!analysis||!edits.size||!!audit;
    $('audit').textContent=drafting()?t('Check against speech','Проверить по речи'):t('Check my edits','Проверить правки');
    $('draftBack').hidden=!draft||!analysis;
    $('draftBack').disabled=$('audit').disabled=!!active;
    $('save').hidden=!analysis&&!draft;
    $('save').disabled=(!draft&&!edits.size&&!applied)||!!active;
    $('player').hidden=!media;
    $('wave').hidden=!cached?.peaks?.length||(!analysis&&!draft);
    for(const name of ['voice','slack','speed','tracks','channel']){
      const independent=drafting()&&(draft.embedded||name==='speed');
      $(name).disabled=!!active||!!probe||(!independent&&(edits.size>0||!!applied||!!draft?.changed));
    }
    $('delay').parentElement.hidden=creating&&!analysis;
    const errors={
      timing:t('Unusable speech timestamps. Try a different audio track.','Не удалось определить время реплик. Попробуйте другую звуковую дорожку.'),
      embedded:t('This track has unsupported text or timing. Try another track.','Не удалось прочитать текст или время этой дорожки. Попробуйте другую.'),
      emptyTrack:t('This track has no subtitle text.','В дорожке нет текста субтитров.'),
      media:t('Choose a supported video or audio file.','Выберите видео или аудиофайл.'),
      one:t('Drop both files together or one per slot.','Перетащите оба файла вместе или по одному в каждое поле.'),
      subtitle:t('Choose a UTF-8 SRT up to 32 MiB.','Выберите SRT в UTF-8 до 32 МиБ.'),
      srt:t('Check numbering, times and blank lines at subtitle ','Проверьте номер, время и пустые строки у реплики ')+problem.split(':')[1],
      noaudio:t('No audio track.','У видео нет звуковой дорожки.'),
      codec:t('Audio unavailable. Try Chrome or Edge, an MP4 with AAC, or a WAV.','Не удалось декодировать звук. Попробуйте Chrome или Edge, MP4 с AAC или WAV.'),
      silent:t('No words recognized. Check the language, audio track and volume.','Слова не распознаны. Проверьте язык, дорожку и громкость.'),
      rate:native?t('Use a constant sample rate between 8 and 192 kHz.','Нужна постоянная частота звука от 8 до 192 кГц.'):t('Use a constant sample rate of at least 16 kHz.','Нужна постоянная частота звука от 16 кГц.'),
      pack:standalone?t('The browser could not start speech recognition. Close unused tabs and try again in a current desktop browser.',
        'Не удалось запустить распознавание. Закройте лишние вкладки и повторите в свежей версии браузера на компьютере.'):t('Check that the entire archive was extracted, including the models.','Проверьте, что архив распакован целиком, включая модели.'),
      gap:t('Unexpected jump in the audio timestamps. Check the source file.','Большой разрыв звуковой дорожки. Проверьте исходный файл.'),
      interrupted:t('Could not finish reading the recording. Reopen the original file and try again.','Не удалось дочитать запись. Откройте исходный файл заново и повторите проверку.'),
      bounds:t('The shift would move subtitles outside the video.','При таком сдвиге часть реплик выйдет за границы видео.'),
      offline:t('Reopen Cueproof to reconnect to the local engine.','Откройте Cueproof заново для подключения к локальному движку.'),
      capacity:t('Too much subtitle text. Check a shorter section.','Слишком много текста субтитров. Разделите субтитры на части.'),
      decode:t('Cannot read the file. Try a local MP4, WebM or WAV in Chrome or Edge.','Не удалось прочитать файл. Попробуйте локальный MP4, WebM или WAV в Chrome или Edge.')
    };
    const reason=problem||(!draft&&phase!=='extract'&&mediaProblem);
    const codec=$('tracks').selectedOptions[0]?.dataset.codec;
    if((reason==='decode'||reason==='codec')&&(codec==='flac'||/\.flac$/i.test(media?.name||''))){
      errors[reason]=t('Could not read this FLAC. Update the browser, or try Chrome, Firefox or a WAV copy.',
        'Не удалось прочитать FLAC. Обновите браузер или попробуйте Chrome, Firefox либо копию в WAV.');
    }
    const error=reason?(errors[reason.split(':')[0]]||t('Check failed. Reopen the app and try again.','Не удалось закончить проверку. Откройте приложение заново.')):'';
    $('status').textContent=error||(probe?t('Reading tracks…','Читаю дорожки…'):active?(progress||(
      phase==='readLine'?t('Whisper is listening to this line…','Whisper слушает выбранную реплику…'):
      phase==='extract'?t('Extracting subtitles…','Извлекаю субтитры…'):
      phase==='reviewDraft'&&cached?t('Checking the draft…','Проверяю реплики…'):
      phase==='audit'?t('Checking your edits…','Сверяю правки с речью…'):
      phase==='verify'?t('Checking disputed passages with Whisper…','Перепроверяю спорные фразы с Whisper…'):t('Opening audio and local model…','Открываю звук и локальную модель…'))):'');
    const disputed=remaining();
    $('verify').hidden=!secondEngine||!!cached?.fallback||(!disputed.length&&!secondPass());
    $('verify').disabled=!!active&&!secondPass();
    $('verify').textContent=secondPass()?t('Cancel second listen','Остановить перепроверку'):t('Check again with Whisper','Перепроверить с Whisper')+' ('+disputed.length+')';
    $('progressNote').textContent=analysis||draft?(error||(active?$('status').textContent:saved?t('New SRT prepared.','Новый SRT подготовлен.') :'')):'';
    if(native)cuePickers.sync($('videoMode').querySelector('.panel'));
    if(analysis){
      renderFindings();drawWave();
      if(draft&&!draft.embedded)add($('summary'),'p',sameSpeechNote(),'draftNotice');
    }else if(draft){renderDraft();drawWave()}
  }

  // A listening pass never changes a review decision. Keep only the current
  // position when a user pauses to edit or switches to manual playback.
  let sequence=null,bookmark=null;
  function syncSequence(ended=false){
    const bar=$('sequence');
    if(!bar)return;
    const playing=!!sequence;
    bar.classList.toggle('pinned',playing||!!bookmark||ended);
    bar.classList.toggle('playing',playing);
    const main=$('sequencePlay');
    main.textContent=playing?t('Pause','Пауза'):bookmark?t('▶ Resume','▶ Продолжить'):t('▶ Play in order','▶ Слушать подряд');
    main.setAttribute('aria-pressed',playing?'true':'false');
    main.title=playing?t('Pause the listening pass (Esc)','Пауза в прослушивании (Esc)'):
      t('Plays unreviewed clips. No edits are applied.','Включает неразобранные отрывки. Ничего не исправляет.');
    const count=$('sequenceCount');
    count.textContent=playing?t('Clip ','Фрагмент ')+(sequence.at+1)+' / '+sequence.items.length:
      ended?t('Listening complete. No edits applied.','Прослушивание закончено. Текст без изменений.'):
      bookmark?t('Replay the paused clip','Повтор с начала отрывка'):bar.dataset.total;
    $('sequenceBack').hidden=$('sequenceNext').hidden=!playing;
    if(playing){
      $('sequenceBack').disabled=sequence.at===0;
      $('sequenceNext').disabled=sequence.at===sequence.items.length-1;
    }
  }
  function stopSequence(ended=false){
    if(!sequence)return;
    clearTimeout(sequence.timer);
    sequence=null;
    if(ended)bookmark=null;
    $('notes').querySelector('.playingClip')?.classList.remove('playingClip');
    $('notes').querySelector('.playingRow')?.classList.remove('playingRow');
    syncSequence(ended);
  }
  function playStep(index){
    const run=sequence;
    if(!run)return;
    clearTimeout(run.timer);
    if(index<0||index>=run.items.length){stopSequence(true);return}
    run.at=index;
    const item=run.items[index];
    bookmark={finding:item.finding,part:item.part};
    const page=item.index-item.index%30;
    if(page!==offset){
      offset=page;
      renderFindings();
      $('sequencePlay').focus({preventScroll:true});
    }
    const out=$('notes');
    out.querySelector('.playingClip')?.classList.remove('playingClip');
    out.querySelector('.playingRow')?.classList.remove('playingRow');
    const row=out.querySelectorAll('.finding')[item.index-offset];
    row.classList.add('playingRow');
    const control=row.querySelectorAll('.focusClip')[item.part]||row.querySelector('.seek');
    control.classList.add('playingClip');
    syncSequence();
    // Keep the controls and the relevant subtitle in view together.
    const y=row.getBoundingClientRect().top-$('sequence').offsetHeight-10;
    window.scrollBy({top:y,behavior:'instant'});
    playFrom(item.finding,item.clip,run);
  }
  const modelList=()=>filter==='extraText'||filter==='suggested'||filter==='deferred';
  const clipsFor=f=>modelList()?textReview.clips(f,cached.duration):focusClips(f,cached.duration);
  function toggleSequence(list){
    if(active||editing)return;
    if(sequence){finishPlayback();return}
    const items=[];
    const resume=bookmark?list.indexOf(bookmark.finding):-1;
    for(const [index,finding] of list.entries()){
      if(edits.has(finding)||dismissed.has(finding))continue;
      const parts=clipsFor(finding);
      const clips=parts.length?parts:[playbackWindow(finding,cached.duration)];
      for(const [part,clip] of clips.entries()){
        if(clip.end>clip.start)items.push({index,finding,part,clip});
      }
    }
    if(!items.length)return;
    const at=resume<0?0:items.findIndex(x=>x.index>resume||x.index===resume&&x.part>=bookmark.part);
    sequence={items,at:Math.max(0,at)};
    playStep(sequence.at);
  }
  function clipEnded(){
    pauseAt=0;
    film.pause();
    const run=sequence;
    if(!run)return;
    // A new seek, edit or pause cancels this transition, including on the
    // last page. Allow a short audible break between unrelated sentences.
    run.timer=setTimeout(()=>{if(run===sequence)playStep(run.at+1)},180);
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&sequence)finishPlayback();
  });
  document.addEventListener('keydown',event=>{
    if(!sequence||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||event.target.closest?.('dialog'))return;
    if(event.key==='Escape'||event.code==='Space'&&event.target===document.body){
      event.preventDefault();
      finishPlayback();
    }
  });

  const playFrom=async (f,clip,run=null)=>{
    finishPlayback(!!run);
    const ticket=playback;
    const {start,end}=clip||playbackWindow(f,cached.duration);
    if(!run&&bookmark&&analysis?.findings.includes(f)){
      const parts=clipsFor(f);
      const part=clip?parts.findIndex(c=>c.start===clip.start):0;
      bookmark={finding:f,part:Math.max(0,part)};
    }
    if(!run&&innerWidth<=800)$('player').scrollIntoView();
    if(native&&(isolated()||film.error)){
      const job=excerpt=new AbortController();
      try{
        audioContext??=new AudioContext();
        await audioContext.resume();
        const clip=await desk.decode({action:'excerpt',file:media,track:track(),start,end},job.signal);
        job.signal.throwIfAborted();
        const buffer=audioContext.createBuffer(1,clip.pcm.length,clip.rate);
        buffer.copyToChannel(clip.pcm,0);
        source=audioContext.createBufferSource();
        source.buffer=buffer;
        source.connect(audioContext.destination);
        source.onended=()=>{
          if(ticket!==playback)return;
          source=null;
          $('previewInfo').textContent='';
          clipEnded();
        };
        film.muted=true;
        source.start();
        $('previewInfo').textContent=t('Playing the selected audio track…','Звучит выбранная дорожка…');
        if(film.error)return;
      }catch{
        if(excerpt===job){
          stopSequence();
          $('previewInfo').textContent=t('Audio playback unavailable.','Не удалось прослушать дорожку.');
        }
        return;
      }
    }
    pauseAt=end;
    try{
      film.currentTime=start;
      await film.play();
    }catch(err){
      if(!source&&ticket===playback){
        pauseAt=0;
        stopSequence();
        if(err.name!=='AbortError')$('previewInfo').textContent=t('Preview unavailable.','Не удалось воспроизвести файл.');
      }
    }
  };
  function button(row,label,handler,cls=''){
    const btn=add(row,'button',label,cls);
    btn.onclick=handler;
    if(active)btn.disabled=true;
    return btn;
  }
  function timing(row,f){
    const a=f.cue.start-f.from,b=f.cue.end-f.to;
    const delay=n=>n===0?t('on time','вовремя'):(n>0?t('late by ','позже на '):t('early by ','раньше на '))+
      Math.abs(n)+t(' ms',' мс');
    add(row,'p',t('Start ','Начало ')+delay(a)+' · '+t('end ','конец ')+delay(b),'warn');
    const left=Math.min(f.cue.start,f.from),size=Math.max(f.to,f.cue.end)-left;
    for(const [name,start,end] of [[t('Speech','Речь'),f.from,f.to],[t('Text','Текст'),f.cue.start,f.cue.end]]){
      const line=add(row,'div',name,'timing');
      const span=add(add(line,'div',''),'span','');
      span.style.marginLeft=((start-left)*100/size)+'%';
      span.style.width=((end-start)*100/size)+'%';
    }
  }
  async function secondReading(item){
    if(!drafting()||draft.embedded||active||editing||cached.fallback)return;
    const cue=edits.get(item)||item.cue;
    const start=Math.max(0,cue.start/1000-.45),end=Math.min(cached.duration,cue.end/1000+.45);
    if(end<=start||end-start>26)return;
    const job=begin('readLine');
    try{
      await desk.decode({action:'verify',file:media,track:track(),language:$('voice').value,ranges:[{start,end}]},
        job.signal,(n,total,{check})=>{
          if(active!==job||!check)return;
          item.reading=check.words.map(w=>w.word).join(' ').trim();
        });
    }catch(err){failed(job,err)}
    finally{if(active===job){stop();paint()}}
  }
  function lineCount(n){
    if(!ru)return n===1?'line':'lines';
    if(n%100>=11&&n%100<=14)return 'реплик';
    if(n%10===1)return 'реплика';
    return n%10>=2&&n%10<=4?'реплики':'реплик';
  }
  const sameSpeechNote=()=>t('This check uses the same transcript. Listen for misheard words, especially names and numbers.',
    'Проверка использует ту же расшифровку. Ошибки распознавания могут остаться. Послушайте имена и числа.');
  function renderDraft(){
    const out=$('notes'),summary=$('summary');
    summary.replaceChildren();
    const warnings={
      confidence:t('Uncertain words','Слова под вопросом'),
      approximate:t('Check the timing','Уточните время'),
      fast:t('Hard to read in time','Быстрая реплика')
    };
    const all=draft.items,cps=Number($('speed').value);
    const listen=[],fast=[];
    for(const f of all){
      const current=edits.get(f),cue=current||f.cue;
      if(!current&&f.flags.length)listen.push(f);
      const length=cue===f.cue?f.length:Array.from(cue.text).length;
      f.fast=length*1000>(cue.end-cue.start)*cps;
      if(f.fast)fast.push(f);
    }
    const priority=listen.length>60?listen.filter(f=>f.cue.priority):[];
    const choices={all,priority,listen,fast};
    if(!choices[filter]?.length)filter='all';
    const total=add(summary,'div','','totals');
    add(total,'strong',String(all.length));
    add(total,'span',lineCount(all.length)+(draft.embedded?t(' from the video',' из дорожки'):t(' from speech',' по речи')));
    const source=draft.embedded?t('Embedded text','Текст из видео'):cached.fallback?'Whisper':'GigaAM';
    const elapsed=elapsedLabel(draft.ms);
    const detail=add(summary,'small',source+' · '+languageLabel(draft.language)+' · '+elapsed);
    detail.dataset.language=draft.language;
    if(draft.undo){
      const {index,count,removed}=draft.undo;
      button(summary,t('Undo last change','Вернуть как было'),()=>restructure(index,count,removed,true),'restoreDraft');
    }
    if(draft.embedded&&mediaProblem)add(summary,'p',t('Audio unavailable. You can still edit and save the SRT.',
      'Звук недоступен. Текст можно исправить и скачать.'),'muted');
    if(!draft.embedded&&cached.fallback)add(summary,'p',t('Whisper fallback. Check approximate timing.',
      'Работает резервная модель Whisper. Время реплик приблизительное.'),'muted');
    if(listen.length||fast.length){
      const filters=add(summary,'div','','filters');
      for(const [id,title] of [['all',t('All','Все')],['priority',t('Start here','Сначала')],['listen',t('Listen again','Переслушать')],['fast',t('Fast','Быстрые')]]){
        if(!choices[id].length)continue;
        const item=button(filters,title+' '+choices[id].length,()=>{filter=id;offset=0;paint()});
        item.dataset.queue=id;
        item.setAttribute('aria-pressed',id===filter);
      }
    }
    if(all.length>30){
      const field=add(summary,'input','','draftSearch');
      field.type='search';field.value=draft.query||'';
      field.placeholder=t('Find a phrase','Найти фразу');
      field.setAttribute('aria-label',field.placeholder);
      field.disabled=!!active;
      field.oninput=event=>{
        if(editing||active||event.isComposing)return;
        draft.query=field.value;
        offset=0;renderDraftLines(out,choices,warnings);
      };
    }
    renderDraftLines(out,choices,warnings);
  }
  function draftLineText(row,f,cue){
    const p=add(row,'p','','lineText');
    p.dir='auto';
    if(!cue.clips?.length){p.textContent=cue.text;return}
    const tokens=Array.from(cue.text.matchAll(/\S+/gu));
    let offset=0;
    for(const {i,start,end} of cue.clips){
      const word=tokens[i];
      if(!word||word.index<offset)continue;
      const a=Math.max(0,start/1000-.45),b=Math.min(cached.duration,end/1000+.45);
      p.append(cue.text.slice(offset,word.index));
      const mark=add(p,'mark','');
      const audio=button(mark,word[0],()=>playFrom(f,{start:a,end:b}),'wordAudio');
      audio.title=t('Hear this word in context','Прослушать слово в контексте');
      audio.setAttribute('aria-label',t('Listen to ','Прослушать ')+word[0]);
      offset=word.index+word[0].length;
    }
    p.append(cue.text.slice(offset));
  }
  function renderDraftLines(out,choices,warnings){
    $('advice').textContent=draft.embedded?
      t('Text and timing came from the selected track. Speech has not been checked.',
        'Текст и время взяты из выбранной дорожки. Звук с ними ещё не сверяли.'):
      t('Play a line by clicking its time. Check names and numbers by ear. The draft may miss words.',
        'Нажмите на время, чтобы послушать фразу. Проверьте имена и числа на слух. Распознавание может пропускать слова.');
    out.replaceChildren();
    const {priority}=choices;
    add(out,'h2',draft.embedded?t('Subtitles from the video','Субтитры из видео'):t('Your subtitle draft','Черновик субтитров'),'draftTitle');
    if(priority.length&&filter==='priority')add(out,'p',t(
      'These lines have uncertain numbers, negation, several weak words or conflicting readings. All lines stay in the SRT.',
      'Здесь есть сомнения в числах, отрицаниях или нескольких словах либо расходятся варианты распознавания. В SRT попадут все реплики.'),'muted');
    const query=s=>s.trim().toLocaleLowerCase().replace(/ё/g,'е').replace(/\s+/gu,' ');
    const needle=query(draft.query||'');
    let list=choices[filter];
    if(needle)list=list.filter(f=>query((edits.get(f)||f.cue).text).includes(needle));
    if(!list.length){
      add(out,'p',t('No matching lines in this list.','В этом списке такой фразы нет.'),'muted');
      return;
    }
    offset=Math.min(offset,Math.floor((list.length-1)/30)*30);
    const pager=()=>{
      if(list.length<=30)return;
      const nav=add(out,'nav','','pager');
      add(nav,'span',(offset+1)+'–'+Math.min(offset+30,list.length)+' / '+list.length);
      for(const [step,title] of [[-30,t('Previous','Назад')],[30,t('Next','Дальше')]]){
        const next=offset+step;
        const b=button(nav,title,()=>{
          offset=next;paint();
          out.scrollIntoView({block:'start'});
        });
        if(next<0||next>=list.length)b.disabled=true;
      }
    };
    pager();
    for(const f of list.slice(offset,offset+30)){
      const current=edits.get(f),cue=current||f.cue;
      const row=add(out,'article','','finding draftLine');
      const head=add(row,'div','','reviewHead');
      const clip={start:Math.max(0,cue.start/1000-.25),end:cue.end/1000+.25};
      button(head,'▶ '+clock(cue.start),()=>playFrom(f,clip),'seek');
      add(head,'span','→ '+clock(cue.end),'endTime');
      add(head,'span','#'+f.cue.index,'cueNumber');
      draftLineText(row,f,cue);
      const alerts=current?[]:f.flags.slice();
      if(f.fast)alerts.push('fast');
      if(alerts.length)add(row,'p',alerts.map(k=>warnings[k]).join(' · '),'warn');
      if(f.cue.priority&&!current&&priority.length)row.classList.add('priorityLine');
      if(f.reading!==undefined)add(row,'p',f.reading?
        t('Whisper with context — ','Whisper с контекстом — ')+f.reading:
        t('Whisper could not make out this passage.','Whisper не разобрал этот фрагмент.'),'conclusion draftReading');
      const edit=button(row,t('Edit','Исправить'),()=>editor(row,f,edit),'editLine');
      if(secondEngine&&!draft.embedded&&!cached.fallback&&f.reading===undefined&&cue.end-cue.start<=25000)
        button(row,t('Ask Whisper','Перепроверить с Whisper'),()=>secondReading(f),'again lineWhisper');
      if(current)button(row,t('Undo','Отменить правку'),()=>{
        edits.delete(f);delete f.reading;preview=null;saved=false;paint();
      },'undoLine');
    }
    pager();
    if(out.querySelector('.wordAudio'))$('advice').textContent=t(
      'Click an underlined word to hear it in context. Click the time for the full line.',
      'Нажмите на подчёркнутое слово, чтобы услышать его в контексте. Нажмите на время, чтобы послушать всю фразу.');
  }
  function restructure(index,count,replacements,undo=false){
    const next=editedRows().slice();
    if(next.length-count+replacements.length>250000)throw Error('capacity');
    const removed=next.splice(index,count,...replacements);
    const prior=draft.undo;
    const pending=!saved&&(draft.changed||!!applied||edits.size>0);
    stop();
    openDraft(next);
    draft.query='';
    draft.undo=undo?null:{index,count:replacements.length,removed,pending};
    draft.changed=undo?prior.pending:true;
    if(!undo)completed('edit');
    saved=false;
    const focus=Math.min(index,next.length-1);
    offset=focus-focus%30;
    paint();
    const target=$('notes').querySelectorAll('.draftLine')[focus-offset];
    target?.querySelector('.seek')?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  }
  function editor(row,f,edit){
    if(editing)return;
    if(sequence)finishPlayback();
    editing=true;
    // Keep the draft intact until Apply or Cancel, even when changing filters.
    for(const el of document.querySelectorAll('#videoMode button:not(.seek):not(.wordAudio):not(.focusClip),#videoMode select,#videoMode input,#modes button,#lang')){
      if(!el.disabled){locked.push(el);el.disabled=true}
    }
    edit.remove();
    row.classList.remove('compact');
    row.querySelector('.showLine')?.remove();
    const cue=edits.get(f)||f.cue;
    if(drafting())row.querySelector('.lineText')?.remove();
    const text=add(row,'textarea','');
    text.value=cue?.text??f.speech;
    text.setAttribute('aria-label',t('Subtitle text','Текст субтитра'));
    const bind=key=>{
      const field=add(row,'input','');
      field.value=stamp(cue?.[key]??(key==='start'?f.from:f.to));
      field.setAttribute('aria-label',key==='start'?t('Start','Начало'):t('End','Конец'));
      field.size=13;
      return field;
    };
    const start=bind('start'),end=bind('end');
    const hints=add(row,'div','','editTools');
    if(f.speech){
      if(cue)button(hints,t('Use heard text','Подставить слова'),()=>text.value=f.speech);
      if(cue)button(hints,t('Use speech times','По времени речи'),()=>{start.value=stamp(f.from);end.value=stamp(f.to)});
    }
    if(f.check?.exact)button(hints,t('Use Whisper text','Слова Whisper'),()=>text.value=f.check.text);
    const warning=add(row,'p','','warn');
    const commit=operation=>{
      try{
        const parsed=readCues('1\n'+start.value+' --> '+end.value+'\n'+text.value.trim());
        if(parsed.length!==1||parsed[0].end>mediaLimit()+(draft?0:100))throw Error('timing');
        const next=parsed[0],list=editedRows();
        const moved=next.start!==cue?.start||next.end!==cue?.end;
        if(moved&&list.some(c=>c!==cue&&next.start<c.end&&next.end>c.start))throw Error('timing');
        if(drafting()){
          const at=list.indexOf(cue);
          if(operation==='split'){
            const cursor=text.selectionStart-(text.value.length-text.value.trimStart().length);
            if(at<0||next.start<list[at-1]?.end||next.end>list[at+1]?.start)throw Error('timing');
            return restructure(at,1,draftEdit.split(next,cursor));
          }
          if(operation==='merge'){
            if(at<0||next.start<list[at-1]?.end)throw Error('timing');
            if(next.text===cue.text){next.flags=cue.flags;next.priority=cue.priority}
            return restructure(at,2,[draftEdit.merge(next,list[at+1])]);
          }
          if(moved)delete f.reading;
        }
        if(draft){next.flags=[];draft.undo=null}
        edits.set(f,next);preview=audit=null;saved=false;
        if(moved||next.text!==cue?.text)completed('edit');
        paint();
      }catch(err){
        warning.textContent=err.message==='cursor'?t('Place the cursor between two words.','Поставьте курсор между словами.'):
          err.message==='fit'?t('Use up to two lines of 42 characters and 6.5 seconds.','В реплике должно быть до двух строк по 42 знака и до 6,5 секунды.'):
          err.message==='capacity'?t('Too many lines for one file.','Слишком много реплик для одного файла.'):
          t('Check timing, overlap and text.','Проверьте время, пересечения и текст.');
      }
    };
    if(drafting()){
      const list=editedRows(),index=list.indexOf(cue);
      button(hints,t('Split at cursor','Разделить по курсору'),()=>commit('split'),'splitLine');
      if(index+1<list.length)button(hints,t('Merge with next','Объединить со следующей'),()=>commit('merge'),'mergeLine');
      if(list.length>1)button(hints,t('Remove line','Убрать реплику'),()=>restructure(index,1,[]),'removeLine');
    }
    button(row,t('Apply','Применить'),()=>commit('edit'),'apply');
    button(row,t('Cancel','Закрыть'),paint);
    text.focus();
  }
  function editedRows(){
    if(preview)return preview;
    const result=rows.slice();
    for(const [finding,edit] of edits){
      if(finding.cue)result[finding.cue.index-1]=edit;
      else result.push(edit);
    }
    preview=result.sort((a,b)=>a.start-b.start);return preview;
  }
  function draftText(){
    return editedRows().map((c,i)=>(i+1)+'\n'+stamp(c.start)+' --> '+stamp(c.end)+'\n'+c.text+'\n').join('\n');
  }
  $('audit').onclick=async()=>{
    if(drafting())return reviewDraft();
    if(active||!analysis||!edits.size)return;
    const job=begin('audit');
    try{
      // Read the same bytes that go into the export. Never re-run ASR or
      // mutate the draft, the review queue or its undo history.
      const next=readCues(draftText());
      const result=await compareRows(job,next);
      if(active===job){
        audit={matched:result.matched,total:next.length,count:result.findings.length,
          first:result.findings.slice(0,3)};
        completed('recheck');
      }
    }catch(err){failed(job,err)}
    finally{if(active===job){stop();paint()}}
  };
  $('save').onclick=()=>{
    if(active||editing||(!draft&&!analysis))return;
    const body=draftText();
    const blob=new Blob([body],{type:'application/x-subrip;charset=utf-8'});
    if(blob.size>32*1024*1024){problem='capacity';completed('error');paint();return}
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=draft?draft.filename:sub.name.slice(0,-4)+'.reviewed.srt';a.click();
    completed('export');
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    saved=true;
    if(draft){draft.changed=false;draft.undo=null}
    paint();
  };
  const peaks=$('peaks');
  function markPosition(){
    if(!cached?.duration||$('wave').hidden)return;
    const t=film.currentTime||0;
    $('playhead').style.left=Math.min(100,100*t/cached.duration)+'%';
    peaks.setAttribute('aria-valuenow',Math.round(t*10)/10);
    peaks.setAttribute('aria-valuetext',clock(Math.round(t*1000)));
  }
  function drawWave(){
    if($('wave').hidden||!cached?.peaks?.length||(!analysis&&!draft))return;
    const w=peaks.clientWidth,h=peaks.clientHeight;
    if(!w||!h)return;
    const pixel=Math.min(devicePixelRatio,2);
    peaks.width=w*pixel;peaks.height=h*pixel;
    const ctx=peaks.getContext('2d');
    if(!ctx)return;
    ctx.scale(pixel,pixel);
    const envelope=cached.peaks;
    let max=1;
    for(const v of envelope)max=Math.max(max,v);
    ctx.fillStyle='#bebfb7';
    for(let x=0;x<w;x+=3){
      let v=0;
      for(let j=Math.floor(x*envelope.length/w);j<Math.min(envelope.length,Math.ceil((x+3)*envelope.length/w));j++)
        v=Math.max(v,envelope[j]);
      const amplitude=Math.max(1,Math.round(Math.sqrt(v/max)*(h*.33)));
      ctx.fillRect(x,Math.round(h/2)-amplitude,2,amplitude*2);
    }
    ctx.fillStyle='#ff653d';
    const match=analysis?categories().find(([id])=>id===filter)[2]:f=>f.cue.priority;
    for(const f of analysis?analysis.findings:draft.items){
      if(edits.has(f)||dismissed.has(f)||!match(f))continue;
      const x=Math.round((f.from??f.at??f.cue.start)*w/(1000*cached.duration));
      if(drafting())ctx.fillRect(x,h-4,2,4);
      else{
        ctx.fillRect(x-1,0,2,h);
        ctx.fillRect(x-3,0,6,5);
      }
    }
    const name=drafting()?t('Click to see the nearest subtitle. Arrow keys seek and Enter jumps to the line.',
      'Нажмите, чтобы увидеть ближайшую реплику. Стрелки перематывают, Enter открывает реплику.'):
      t('Click to jump to the closest orange mark. Arrow keys seek. Enter opens the closest finding.',
      'Нажмите, чтобы перейти к ближайшей оранжевой отметке. Стрелки перематывают, Enter открывает замечание.');
    peaks.setAttribute('aria-label',name);
    peaks.title=name;
    peaks.setAttribute('aria-valuemax',Math.ceil(cached.duration));
    markPosition();
  }
  new ResizeObserver(drawWave).observe(peaks);
  function seek(t){
    if(!cached||film.error)return;
    finishPlayback();
    film.currentTime=Math.min(cached.duration,Math.max(0,t));markPosition();
  }
  function locate(seconds){
    if(active||editing)return;
    if(drafting()){
      const ms=seconds*1000;
      let index=0,best=Infinity;
      for(const [i,f] of draft.items.entries()){
        const cue=edits.get(f)||f.cue;
        const distance=Math.max(0,cue.start-ms,ms-cue.end);
        if(distance<best){best=distance;index=i}
      }
      filter='all';draft.query='';offset=index-index%30;
      renderDraft();
      const row=$('notes').querySelectorAll('.draftLine')[index-offset];
      row?.querySelector('.seek')?.focus({preventScroll:true});
      row?.scrollIntoView({block:'nearest'});
      return;
    }
    if(!analysis)return;
    if(sequence)finishPlayback();
    const match=categories().find(([id])=>id===filter)[2];
    let index=-1,distance=Infinity,i=0;
    for(const f of analysis.findings){
      if(!match(f))continue;
      const d=Math.abs((f.from??f.at)/1000-seconds);
      if(!edits.has(f)&&!dismissed.has(f)&&d<distance){index=i;distance=d}
      i++;
    }
    if(index<0)return;
    const page=index-index%30;
    if(page!==offset){offset=page;renderFindings()}
    const row=$('notes').querySelectorAll('.finding')[index-offset];
    row?.querySelector('.seek')?.focus({preventScroll:true});
    row?.scrollIntoView({block:'nearest'});
  }
  peaks.onclick=e=>{
    const seconds=(e.offsetX/peaks.clientWidth)*cached.duration;
    seek(seconds);
    locate(seconds);
  };
  peaks.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();locate(film.currentTime);return}
    const choices={ArrowLeft:film.currentTime-1,ArrowRight:film.currentTime+1,Home:0,End:cached?.duration};
    if(Object.hasOwn(choices,e.key)){e.preventDefault();seek(choices[e.key])}
  };
  film.onpause=()=>{
    if(sequence&&pauseAt&&film.paused&&!source&&!film.ended&&film.currentTime<pauseAt)finishPlayback();
  };
  film.onended=()=>{if(pauseAt&&!source)clipEnded()};
  film.addEventListener('error',()=>{if(sequence&&pauseAt&&!source)finishPlayback()});
  film.ontimeupdate=()=>{
    markPosition();
    if(pauseAt&&film.currentTime>=pauseAt){
      if(source)film.pause();
      else clipEnded();
    }
    const ms=film.currentTime*1000;
    const cues=edits.size?editedRows():rows;
    let low=0,high=cues?.length||0;
    while(low<high){
      const mid=(low+high)>>>1;
      if(cues[mid].start<=ms)low=mid+1;
      else high=mid;
    }
    $('caption').textContent=low&&ms<cues[low-1].end?cues[low-1].text:'';
  };
  // Navigation never accepts a change. Skip reviewed rows, preserve
  // the current filter and keep going across the 30-row page boundary.
  function stepClip(event,list){
    if(active||editing||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||
       !event.target.matches('.focusClip,.seek')||!['ArrowUp','ArrowDown'].includes(event.key))return;
    event.preventDefault();
    if(event.repeat)return;
    const row=event.target.closest('.finding');
    const rows=()=>$('notes').querySelectorAll('.finding');
    const direction=event.key==='ArrowDown'?1:-1;
    let position=offset+Array.from(rows()).indexOf(row);
    let target;
    if(!row.classList.contains('done')){
      const clips=Array.from(row.querySelectorAll('.focusClip'));
      target=clips[clips.indexOf(event.target)+direction];
    }
    if(!target){
      do{
        position+=direction;
        if(position<0||position>=list.length)return;
      }while(edits.has(list[position])||dismissed.has(list[position]));
      const page=position-position%30;
      if(page!==offset){offset=page;renderFindings()}
      const next=rows()[position-offset];
      const clips=next.querySelectorAll('.focusClip');
      target=clips[direction>0?0:clips.length-1]||next.querySelector('.seek');
    }
    target.focus({preventScroll:true});
    target.closest('.finding').scrollIntoView({block:'nearest'});
    target.click();
  }
  function renderFindings(){
    const out=$('notes'),summary=$('summary');
    out.replaceChildren();summary.replaceChildren();
    const all=analysis.findings;
    const done=edits.size+dismissed.size;
    const checked=all.filter(f=>f.check);
    const left=all.length-done;
    const count=add(summary,'div','','totals');
    add(count,'strong',analysis.matched+' / '+rows.length);
    add(count,'span',t('matching lines','совпадений по тексту'));
    if(durationMs)add(summary,'small',t('Checked in ','Проверено за ')+elapsedLabel(durationMs));
    if(cached.fallback)add(summary,'p',t('Whisper only. The fast engine could not load. Expect a longer check and approximate timing.','Работает только Whisper. Быстрый движок не загрузился. Проверка займёт больше времени, таймкоды приблизительные.'),'warn');
    if(done)add(summary,'p',t('Reviewed ','Разобрано ')+done+t(' of ',' из ')+all.length,'muted');
    if(checked.length){
      const supported=checked.filter(f=>f.check.verdict==='subtitle').length;
      add(summary,'p',t('Second checks: ','Перепроверено: ')+checked.length+t('. Subtitle supported: ','. В пользу субтитра: ')+supported,'muted');
    }
    const filters=categories();
    const list=all.filter(filters.find(x=>x[0]===filter)[2]);
    const focused=filter==='first'||modelList();
    const canListen=focused||filter==='all'&&list.length>3&&list.every(prioritySpeech);
    let shortList=false;
    out.onkeydown=canListen?event=>stepClip(event,list):null;
    if(textReview){
      $('askText').hidden=!list.some(f=>isDispute(f)&&!edits.has(f)&&!dismissed.has(f));
      $('askText').textContent=t('Review text…','Проверить текст…');
      const reviewed=all.filter(textReview.has);
      if(reviewed.length){
        const count=reviewed.filter(textReview.flagged).length;
        const info=add(summary,'div','','muted');
        info.id='modelResult';
        info.setAttribute('role','status');
        add(info,'span',t('Text reviewed · ','Проверено фраз · ')+reviewed.length);
        const label=t('Listen again · ','Послушать ещё раз · ')+count;
        if(count&&filter!=='suggested'){
          const jump=button(info,label,()=>{
            filter='suggested';offset=0;bookmark=null;paint();
            const target=$('sequencePlay')||$('notes').querySelector('h2');
            if(target){
              if(target.tagName==='H2')target.tabIndex=-1;
              target.focus({preventScroll:true});
              target.scrollIntoView({block:'nearest'});
            }
          });
          jump.id='modelJump';jump.setAttribute('aria-controls','notes');
        }else add(info,'strong',label);
        if(!cached.fallback&&!active&&!['deferred','lowText'].includes(filter)){
          const clips=textReview.quickPlan(list.filter(f=>!edits.has(f)&&!dismissed.has(f)),cached.duration);
          if(clips.length){
            const shortcut=button(info,t('Check short clips','Уточнить по звуку')+' · '+clips.length,()=>quickWhisper(clips));
            shortcut.id='quickWhisper';
            shortcut.title=t('Whisper checks these clips on your device. Nothing is sent.',
              'Whisper ещё раз прослушает эти отрывки на устройстве. Ничего не отправляется.');
          }
        }
        const detail=textReview.results(reviewed);
        if(detail)add(summary,'p',detail,'reviewBreakdown');
        shortList=initialFilter(all)==='first';
        if(shortList&&textReview.offline()&&(filter==='first'||filter==='suggested')){
          const rest=all.filter(f=>!textReview.has(f)&&!edits.has(f)&&!dismissed.has(f)&&isDispute(f));
          if(rest.length&&!rest.some(prioritySpeech)){
            const more=button(summary,t('Check remaining phrases offline','Проверить остальные фразы на устройстве')+
              ' · '+rest.length,e=>ask(rest,e.currentTarget));
            more.id='reviewOthers';
          }
        }
      }
    }
    const visible=list.filter(f=>!edits.has(f)&&!dismissed.has(f)).length;
    const amount=visible===left?left:visible+t(' of ',' из ')+left;
    const heading=filter==='first'?t('Key differences: ','Сначала важное: '):
      filter==='deferred'?t('Set aside · ','Отложено · '):t('Review: ','Проверить: ');
    add(out,'h2',left?heading+amount:done?t('Review complete','Всё разобрано'):t('No issues detected','Замечаний не найдено'));
    if(cached.duration-cached.audioEnd>1){
      const end=clock(Math.round(cached.audioEnd*1000));
      const n=all.filter(f=>f.codes.includes('uncovered')).length;
      const detail=n?t(' Lines outside the audio track: '+n+'.',' Строк после окончания звука: '+n+'.'):'';
      add(out,'p',t('Audio ends at '+end+'. Check the ending manually.','Звук заканчивается в '+end+'. Проверьте конец вручную.')+detail,'warn');
    }
    if(isolated())add(out,'p',t('Use a time button to hear the selected audio.','Нажмите время в отчёте, чтобы прослушать выбранный звук.'),'muted');
    if(analysis.globalShift||applied){
      const box=add(out,'div','','bulk');
      const move=applied?-applied:analysis.globalShift;
      const seconds=(Math.abs(move)/1000).toFixed(3).replace(/0{1,2}$/,'').replace('.',t('.',','));
      const label=applied?t('Undo track shift','Отменить сдвиг'):
        t('Move all ','Сдвинуть все на ')+seconds+
        (move>0?t(' s earlier',' с раньше'):t(' s later',' с позже'));
      add(box,'p',applied?t('Track shift applied. Save to keep your copy.','Время изменено. Сохраните новую копию.'):
        t('Similar offset in ','Похожий сдвиг у ')+analysis.consistent+t(' of ',' из ')+rows.length+
        t(' lines. Check the beginning and end.',' реплик. Проверьте начало и конец.'));
      if(!edits.size)button(box,label,()=>scan(true,move));
    }
    if(all.length>3||done||all.some(f=>f.sensitive||f.check||textReview?.has(f))){
      const nav=add(out,'div','','filters');
      const together=checked.filter(keyAgreement).length;
      for(const [id,label,match] of filters){
        const total=id==='together'?together:all.filter(match).length;
        if(id==='confirmed'&&total===together&&filter!==id)continue;
        if(id==='extraText'&&!shortList&&filter!==id)continue;
        if(id==='pending'&&!done || !total&&id!==filter)continue;
        if(id==='first'&&filter!==id&&(all.length<=3||total===all.length))continue;
        const item=button(nav,label+' '+total,()=>{filter=id;offset=0;bookmark=null;paint()});
        item.setAttribute('aria-pressed',filter===id);
      }
    }
    if(canListen){
      let seconds=0;
      for(const f of list){
        if(edits.has(f)||dismissed.has(f))continue;
        const parts=clipsFor(f);
        for(const {start,end} of parts.length?parts:[playbackWindow(f,cached.duration)])seconds+=end-start;
      }
      if(visible&&seconds>0){
        const length=seconds<90?Math.ceil(seconds)+t(' s',' с'):Math.round(seconds/60)+t(' min',' мин');
        const bar=add(out,'div','','clipTotal');
        bar.id='sequence';
        bar.dataset.total=t('About '+length+' of audio','Около '+length+' звука');
        button(bar,'',()=>toggleSequence(list)).id='sequencePlay';
        for(const [id,label,title,step] of [
          ['sequenceBack','←',t('Previous clip','Предыдущий фрагмент'),-1],
          ['sequenceNext','→',t('Next clip','Следующий фрагмент'),1]
        ]){
          const move=button(bar,label,()=>{if(sequence)playStep(sequence.at+step)});
          move.id=id;
          move.title=title;
          move.setAttribute('aria-label',title);
        }
        add(bar,'span','').id='sequenceCount';
        syncSequence();
      }
      if(filter==='extraText')add(out,'p',t(
        'The text review flagged these additional phrases. Listen before editing.',
        'При проверке текста модель отметила ещё эти фразы. Сверьте их на слух перед правкой.'),'muted');
      else if(filter==='suggested')add(out,'p',all.some(textReview.deferred)?t(
        'Listen before making edits. See Set aside for possible recognition noise and All for the full report.',
        'Сначала послушайте спорные места. Возможные ошибки распознавания — в «Отложено». Полный отчёт — в «Все».'):t(
        'Listen before making edits. Open All for the full report.',
        'Послушайте спорные места перед правкой. Полный отчёт — в «Все».'),'muted');
      else if(filter==='deferred')add(out,'p',t(
        'These differences may come from recognition or spelling. Check the explanation and listen. Nothing is accepted automatically.',
        'Здесь возможны ошибки распознавания или разница в написании. У каждой фразы есть объяснение. Ничего не исправлено автоматически.'),'muted');
      else add(out,'p',t('Check amounts, negations, omissions and changes in meaning first. Open All for other wording and timing.',
        'Здесь числа, отрицания, пропуски и возможные изменения смысла. Остальные отличия и таймкоды — в разделе «Все».'),'muted');
    }
    if(filter==='lowText')add(out,'p',t(
      'Both text reviews suggest a match or recognition noise. No edits have been applied.',
      'Обе проверки предполагают совпадение или ошибку распознавания. Эти реплики остаются в отчёте.'),'muted');
    if(filter==='together')add(out,'p',t(
      'Two models can make the same mistake. Listen before editing. See All for the remaining findings.',
      'Обе модели могут ошибаться. Сверьте фразу на слух. Остальные замечания в разделе «Все».'
    ),'muted');
    if(offset>=list.length)offset=Math.max(0,Math.floor((list.length-1)/30)*30);
    const reasons={
      fast:t('Too fast to read','Быстрое чтение'),
      past:t('Past the end','За пределами видео'),
      overlap:t('Overlap','Пересечение'),
      shift:t('Check sync','Проверьте синхронизацию'),
      text:t('Different words','Слова отличаются'),
      missing:t('Speech without subtitles?','Речь без субтитров?'),
      uncovered:t('After the end of the audio','После окончания звука'),
      unheard:t('No matching speech','Совпадений с речью нет')
    };
    if(audit){
      const draft=add(summary,'div','');
      draft.id='draft';
      draft.setAttribute('role','status');
      add(draft,'b',t('After edits · ','После правок · ')+audit.matched+' / '+audit.total);
      add(draft,'p',audit.count?t('Passages to review in the new SRT: ','Мест для проверки в новом SRT: ')+audit.count:
        t('No remaining warnings in the new SRT.','В новом SRT замечаний не найдено.'));
      for(const f of audit.first){
        const action=add(draft,'div','');
        button(action,'▶ '+clock(f.at)+' · '+f.codes.map(c=>reasons[c]).join(' · '),()=>playFrom(f));
      }
    }
    function pager(){
      if(list.length<=30)return;
      const nav=add(out,'div','','pager');
      add(nav,'span',(offset+1)+'–'+Math.min(offset+30,list.length)+' / '+list.length);
      const last=Math.floor((list.length-1)/30)*30;
      const items=[[offset-30,t('Back','Назад')],[offset+30,t('Next','Дальше')]];
      if(last>=60){
        items.unshift([0,t('First','Начало')]);
        items.push([last,t('Last','Конец')]);
      }
      for(const [page,label] of items){
        const btn=button(nav,label,()=>{
          if(sequence)finishPlayback();
          bookmark=null;
          offset=page;
          renderFindings();
          out.scrollIntoView();
        });
        btn.disabled=!!active||page<0||page===offset||page>last;
      }
    }
    pager();
    for(const f of list.slice(offset,offset+30)){
      const row=add(out,'div','','finding');
      const cue=f.cue;
      const current=edits.get(f);
      const ignored=dismissed.has(f);
      const head=add(row,'div','','reviewHead');
      button(head,'▶ '+clock(f.at),()=>playFrom(f),'seek');
      add(head,'b',(cue?'#'+cue.index+' · ':'')+f.codes.map(c=>reasons[c]).join(' · '));
      if(current||ignored){
        row.classList.add('done');
        add(row,'p',current?stamp(current.start)+' → '+stamp(current.end)+'\n'+current.text:t('Kept as written','Оставлено как есть'));
        button(row,ignored?t('Reopen','Вернуть'):t('Undo','Отменить правку'),()=>{
          dismissed.delete(f);
          if(edits.delete(f)){preview=audit=null;saved=false}
          paint();
        });
        continue;
      }
      if(f.spans?.length||modelList()){
        const clips=clipsFor(f);
        if(clips.length){
          const panel=add(head,'div','','fragments');
          for(const [index,clip] of clips.entries()){
            const number=clips.length>1?' '+(index+1):'';
            const label='▶ '+t('Clip','Фрагмент')+number+' · '+Math.round(clip.end-clip.start)+t(' s',' с');
            const btn=button(panel,label,()=>playFrom(f,clip),'focusClip');
            btn.title=t('Hear the difference at ','Прослушать отличие с ')+clock(Math.round(clip.start*1000));
          }
        }
      }
      if(cue&&f.speech&&f.codes.includes('text')){
        const compact=focused&&Math.max(cue.text.length,f.speech.length)>=105;
        const left=highlight(row,t('Subtitle: ','Субтитр: '),cue.text,f.speech,null,null,compact);
        const right=highlight(row,t('Heard: ','Распознано: '),f.speech,cue.text,f.clocks,
          active?null:([start,end])=>playFrom({from:start-550,to:end+350}),compact);
        if(left||right){
          const label=t('Show full line','Показать целиком');
          row.classList.add('compact');
          const toggle=button(row,label,()=>{
            const expanded=!row.classList.toggle('compact');
            toggle.textContent=expanded?t('Show differences','Свернуть'):label;
            toggle.setAttribute('aria-expanded',expanded);
          },'showLine');
          toggle.setAttribute('aria-expanded','false');
        }
      }else{
        if(cue)add(row,'p',cue.text);
        if(f.speech&&!cue)add(row,'p',t('Heard: ','Распознано: ')+f.speech);
      }
      if(f.alternative&&!f.check)add(row,'p',t('Another reading: ','Другой вариант: ')+f.alternative,'muted alternate');
      const deferred=filter==='deferred';
      if(f.sensitive&&!deferred)add(row,'p',t('Check the number, unit, sign or negation.','Проверьте число, единицу измерения, знак или отрицание.'),'warn');
      if(f.completion&&!f.check)add(row,'p',t('Listen to the ending. The subtitle may be missing a word.',
        'Послушайте конец фразы. В субтитре могло потеряться слово.'),'warn');
      else if(f.uncertain&&!f.check&&!deferred)add(row,'p',t('Uncertain recognition. Listen before editing.','Распознавание неуверенное. Сверьте на слух.'),'warn');
      if(f.check){
        const verdict={
          subtitle:t('Whisper supports the disputed wording in the subtitle.','В спорном месте Whisper услышал слова из субтитра.'),
          speech:t('Both models agree on the disputed words.','В спорном месте обе модели услышали одинаковые слова.'),
          unclear:t('Models disagree. Listen to the clip.','Модели разошлись. Прослушайте фрагмент.'),
          none:t('Whisper could not confirm the words.','Whisper не подтвердил слова.')
        };
        add(row,'p',verdict[f.check.verdict],'conclusion');
        if(f.check.text)add(row,'p',t('Whisper with context — ','Whisper с контекстом — ')+f.check.text,'muted');
      }
      textReview?.render(f,row);
      if(f.codes.includes('fast'))add(row,'p',Math.ceil(f.speed)+t(' characters/s. Shorten or extend.',' знаков/с. Сократите текст или продлите показ.'),'warn');
      if(f.codes.includes('shift'))timing(row,f);
      if(f.codes.includes('overlap'))add(row,'p',t('Check for simultaneous speakers.','Проверьте, не говорят ли двое одновременно.'),'muted');
      const edit=button(row,cue?t('Edit','Исправить'):t('Add subtitle','Добавить реплику'),()=>editor(row,f,edit));
      if(secondEngine&&!cached.fallback&&!f.check&&isDispute(f)){
        if(verifyWindow(f,cached.duration))button(row,t('Check again','Перепроверить'),()=>verify([f]),'again');
        else add(row,'p',t('Check this passage manually.','Проверьте фрагмент вручную.'),'muted');
      }
      if(textReview&&isDispute(f))button(row,t('Ask a model','Спросить модель'),e=>ask([f],e.currentTarget),'textQuery');
      button(row,t('Keep','Оставить'),()=>{dismissed.add(f);paint()},'keep');
    }
    pager();
    if(canListen&&out.querySelector('.focusClip'))$('advice').textContent=t(
      'Press Esc to pause the queue. For individual clips, ↑ and ↓ move between clips and Enter repeats one.',
      'Пауза в очереди — Esc. Если включили один фрагмент, ↑ и ↓ переключают отрывки, Enter повторяет текущий.');
    else if(out.querySelector('.wordAudio'))$('advice').textContent=t(
      'Click an underlined word to hear it in context. Click the time to play from the start of the line.',
      'Нажмите на подчёркнутое слово, чтобы услышать его в контексте. Нажмите на время, чтобы послушать фразу с начала.');
  }
  mode(true);
})();
