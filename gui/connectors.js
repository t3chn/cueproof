// Text-only review. The browser talks only to the authenticated loopback app.
// Keep keys in this tab, per provider AND endpoint. Never put credentials in a
// URL, a report, a worker, a browser storage API, or an application log.
function connectorIssue(code){
  const messages={
    codexMissing:t('Could not find the Codex CLI. Install it or choose ChatGPT in the browser.',
      'Не найден Codex CLI. Установите его или выберите вход в ChatGPT через браузер.'),
    codexVersion:t('Update the Codex CLI to use this connection.',
      'Обновите Codex CLI, чтобы использовать это подключение.'),
    codexSignIn:t('Sign in to Codex with ChatGPT on this computer. API keys are not accepted here.',
      'Войдите в Codex на этом компьютере через ChatGPT. Вход по ключу API здесь не поддерживается.'),
    codexFailed:t('Codex could not complete the request. Check the connection and your ChatGPT plan.',
      'Codex не завершил запрос. Проверьте подключение к сети и доступ по тарифу ChatGPT.'),
    address:t('Use an HTTPS base URL, or HTTP on localhost. Leave out credentials, queries and fragments.',
      'Укажите адрес API без ключа и параметров. Для внешних сервисов нужен HTTPS, для localhost подойдёт HTTP.'),
    network:t('No connection. Check the address and make sure the service is running.',
      'Нет связи. Проверьте адрес и убедитесь, что сервис запущен.'),
    busy:t('A request is already running. Try again when it finishes.','Дождитесь окончания предыдущего запроса.'),
    timeout:t('No answer in time. Check usage before retrying.','Ответ не пришёл вовремя. Перед повтором проверьте расход.'),
    key:t('Check the API key for this service.','Проверьте ключ API для этого сервиса.'),
    template:t('The installed model has no chat template. Select a chat model in Ollama.',
      'У этой модели нет шаблона диалога. Выберите в Ollama модель для чата.'),
    model:t('Select a model available on this connection.','Выберите доступную модель на этом подключении.'),
    quota:t('Usage limit reached. Check your plan or balance.','Лимит исчерпан. Проверьте тариф или баланс.'),
    denied:t('Access was declined or restricted.','Доступ отклонён или ограничен.'),
    unavailable:t('The service is temporarily unavailable.','Сервис временно недоступен.'),
    format:t('Incomplete or unexpected reply. Try fewer lines or a different model.',
      'Ответ неполный или не подошёл по формату. Попробуйте меньше фраз или другую модель.'),
    large:t('The reply was too large.','Слишком большой ответ от сервиса.'),
    long:t('Too much text. Deselect the longest passage.','Слишком много текста. Снимите отметку с самой длинной фразы.'),
    redirect:t('The server redirected the request. Check the exact API URL.','Сервер предложил другой адрес. Проверьте точный адрес API.'),
    storage:t('Cannot open the local account settings.','Не удалось открыть настройки аккаунта на этом устройстве.'),
    identity:t('Could not confirm this account. Sign in again.','Не удалось подтвердить аккаунт. Войдите заново.'),
    signIn:t('Sign in to ChatGPT again.','Войдите в ChatGPT заново.'),
    permission:t('Your account has not enabled ChatGPT plan usage.','Аккаунт не разрешил использовать тариф ChatGPT.'),
    revoke:t('Signed out locally. Check access in ChatGPT settings. Remote sign-out was not confirmed.',
      'На устройстве вы вышли. Проверьте доступ в настройках ChatGPT, сервис не подтвердил отключение.'),
    unsupported:t('The service does not support this request. Check its API format and model.',
      'Сервис не поддерживает этот запрос. Проверьте формат API и модель.'),
    session:t('Reopen Cueproof to start a new session.','Откройте Cueproof заново.'),
    invalid:t('Check the model and connection details.','Проверьте настройки подключения и модель.')
  };
  return Object.hasOwn(messages,code)?messages[code]:messages.network;
}

// Stable request-local IDs, independent of cue numbers, timestamps and filenames.
function reviewLine(f,id){
  const item={id,subtitle:f.cue?.text||'',heard:f.speech||''};
  if(f.alternative&&f.alternative!==item.heard)item.alternative=f.alternative;
  return item;
}
function groupTextReviews(chosen,limit,bytes){
  const encoder=new TextEncoder(),groups=[];
  let length=0;
  for(const f of chosen){
    const item=reviewLine(f,0);
    const size=encoder.encode(item.subtitle+item.heard+(item.alternative||'')).byteLength;
    if(size>bytes)throw Error('long');
    if(!groups.length||groups.at(-1).length>=limit||length+size>bytes){
      groups.push([]);
      length=0;
    }
    groups.at(-1).push(f);
    length+=size;
  }
  return groups;
}
// Text-only suggestions have no acoustic spans of their own. Use raw word
// timings for every changed stretch, including insertions and deletions.
// Keep the caption in the same category and the full recording one click away.
function textReviewClips(f,duration){
  if(f.spans?.length||prioritySpeech(f)||!f.cue||!f.speech||!f.clocks?.length)
    return focusClips(f,duration);
  const times=f.clocks;
  if(!Number.isFinite(duration)||duration<=0||times.length>256||f.cue.text.length+f.speech.length>8192)return [];
  const a=tokens(f.cue.text),b=tokens(f.speech);
  if(!a.length||b.length!==times.length)return [];
  const edits=textEdits(a,b);
  if(!edits?.length)return [];
  let previous=-1,lastEnd=-1;
  for(const [start,stop] of times){
    if(!Number.isFinite(start)||!Number.isFinite(stop)||start<previous||stop<start||stop<lastEnd||
        start<0||stop>duration*1000+100)return [];
    previous=start;lastEnd=stop;
  }
  const start=times[0][0],end=times.at(-1)[1];
  if(end-start>120000)return [];
  // A subtitle can extend far beyond the actual speech. Bound the extra
  // context at both ends even for a broken timestamp.
  const first=Math.max(start-2500,Math.min(f.cue.start,start));
  const last=Math.min(duration*1000,end+2500,Math.max(f.cue.end,end));
  // Repeated words can have several equally good alignments. Highlighting
  // walks backwards from the spoken line. Cover that reading as well.
  for(const {x,end} of textEdits(b.slice().reverse(),a.slice().reverse())){
    edits.push({y:b.length-end,stop:b.length-x});
  }
  const spans=[];
  for(const {y,stop} of edits){
    const left=y===0?first:y===stop?times[y-1][1]:times[y][0];
    const right=stop===b.length?last:y===stop?times[y][0]:times[stop-1][1];
    // Formatted tokens can share one word clock.
    spans.push({from:Math.min(left,right),to:Math.max(left,right)});
  }
  spans.sort((a,b)=>a.from-b.from||a.to-b.to);
  const merged=[];
  for(const span of spans){
    const prior=merged.at(-1);
    if(prior&&span.from<=prior.to)prior.to=Math.max(prior.to,span.to);
    else merged.push(span);
  }
  return focusClips({...f,to:Math.max(f.to??0,merged.at(-1).to),spans:merged},duration);
}

function textVerdict(key){
  return {
    check:t('Listen closely','Сверить на слух'),
    asr:t('Possible recognition error','Возможно, ошибся распознаватель'),
    match:t('Likely the same meaning','Смысл, похоже, совпадает'),
    uncertain:t('Not enough context','Мало контекста')
  }[key];
}

function genericReview(note){
  return /^(?:check|match|asr|uncertain|unclear|same|same meaning|different|different meaning|likely recognition noise|unknown|n\/a|совпадает|различается|проверить|неясно)[.!?]?$/i.test(note.reason.trim());
}

// This is an optional reading aid. It never accepts a line or changes the queue.
function lowTextRisk(f,review,local){
  const low=v=>v==='match'||v==='asr';
  return low(review)&&low(local)&&!f.sensitive&&!f.completion&&!!f.cue?.text&&!!f.speech&&
    f.codes.length===1&&f.codes[0]==='text';
}

function createTextReview(repaint,local=null,onChange=()=>{}){
  const cfg={id:local?'builtin':'',base:'',auth:'none',wire:'chat',structured:false,model:'',key:'',catalog:[],account:''};
  let notes=new WeakMap(),dialog=null,close=null,config,lastRun;
  function seconds(ms){
    const value=(ms/1000).toFixed(1);
    return ru?value.replace('.',',')+' с':value+' s';
  }
  function lowerRisk(f){
    const note=notes.get(f);
    return !!note?.local&&lowTextRisk(f,note.verdict,note.local.verdict);
  }
  function render(f,row){
    const note=notes.get(f);
    if(!note)return;
    const el=add(row,'div','','textNote');
    const other=note.offline?null:note.local;
    const weak=other&&genericReview(note);
    const conflict=other&&(other.verdict==='check'&&['asr','match'].includes(note.verdict)||
      ['match','asr'].includes(other.verdict)&&note.verdict==='check');
    if(conflict){
      el.classList.add('disagreement');
      add(el,'b',t('The models disagree. Listen to this passage.','Модели не согласны. Сверьте на слух.'));
    }
    add(el,conflict?'p':'b',textVerdict(note.verdict));
    if(!weak)add(el,'p',note.reason);
    add(el,'small',note.source+(weak?t(' · No explanation given',' · Без объяснения'):''));
    if(lowerRisk(f))add(el,'p',t('Both reviews suggest a low risk of a text error.',
      'Обе проверки считают ошибку в тексте маловероятной.'),'lowRisk');
    if(conflict||weak||other?.verdict==='check'&&note.verdict==='uncertain'){
      const local=add(el,'div','','localHint');
      add(local,'b',t('Cueproof on this device','Cueproof на устройстве'));
      add(local,'p',other.reason);
    }
  }
  function reset(){
    close?.(false);
    notes=new WeakMap();lastRun=null;
  }
  window.addEventListener('pagehide',()=>{
    close?.(false);
    cfg.key='';cfg.account='';
  });
  async function open(items,language,opener=document.activeElement){
    if(dialog)return;
    const wasOffline=cfg.id==='builtin';
    const root=dialog=add(document.body,'dialog','','modelDialog');
    root.id='modelDialog';
    root.setAttribute('aria-labelledby','modelHeading');
    const head=add(root,'div','','modelHead');
    const title=add(head,'h2',items.length?t('Check the wording','Проверка текста'):t('Text review','Модель для текста'));
    title.id='modelHeading';
    const action=(parent,label,run,cls='')=>{
      const el=add(parent,'button',label,cls);
      el.type='button';
      el.onclick=run;
      return el;
    };
    const cross=action(head,'×',()=>close(),'modelClose');
    cross.setAttribute('aria-label',t('Close','Закрыть'));
    const panel=add(root,'div','','modelScroll');
    const hint=add(panel,'p',t('Compare the subtitle with the words Cueproof heard. Only you can change the SRT.',
      'Модель сравнит субтитр с распознанной речью. В файл попадут только ваши правки.'),'modelIntro');
    const footer=add(root,'div','','modelFoot');
    const msg=add(footer,'p','','modelStatus');
    msg.setAttribute('role','status');
    const actions=add(footer,'div','','modelActions');
    let abort=null,dirty=false,poll,working=false,pending=false,mode='normal';
    let account=null,activeRequest=0;
    const current=()=>dialog===root&&root.open;
    const report=(message='',error=false)=>{
      msg.textContent=message;
      msg.classList.toggle('modelError',error);
    };
    function stop(){
      activeRequest++;
      abort?.abort();
      abort=null;
      clearTimeout(poll);
      working=false;
      panel.inert=false;
      mode='normal';
    }
    close=(paint=true)=>{
      if(dialog!==root)return;
      stop();
      if(pending)desk.connector('cancel').catch(()=>{});
      dialog=close=null;
      root.close();
      root.replaceChildren();
      root.remove();
      if(paint&&opener?.isConnected)opener.focus({preventScroll:true});
      onChange();
      if(paint&&(dirty||wasOffline!==(cfg.id==='builtin')))repaint(dirty&&items.length===1?items[0]:null);
    };
    root.oncancel=event=>{event.preventDefault();close()};
    root.showModal();
    try{
      config??=await desk.connector('providers');
    }catch(e){
      if(current())report(connectorIssue(e.message),true);
      return;
    }
    if(!current())return;
    const available=local?[{id:'builtin',name:t('Built in · offline','Встроенная · без интернета'),base:'',local:true},...config.providers]:config.providers;
    const chosen=new Set();
    // A long queue must never lead to an accidental whole-film request.
    const limit=()=>cfg.id==='ollama'||cfg.id==='custom'&&cfg.wire==='ollama'?2:config.batch;
    function defaults(){
      chosen.clear();
      for(const f of items){
        if(!notes.has(f)||items.length===1)chosen.add(f);
        if(cfg.id!=='builtin'&&chosen.size>=limit())break;
      }
    }
    defaults();
    const section=add(panel,'div','','modelConfig');
    const settings=add(section,'div','','modelPick');
    const control=(parent,tag,label,id)=>{
      const l=add(parent,'label','','modelField');
      add(l,'span',label);
      const field=add(l,tag,'');
      field.id=id;
      return field;
    };
    const option=(el,name,id)=>{add(el,'option',name).value=id};
    const provider=control(settings,'select',t('Connection','Подключение'),'modelProvider');
    option(provider,t('Choose a service','Выберите сервис'),'');
    for(const p of available){
      const names={custom:t('Other server','Другой сервер'),codex:t('ChatGPT via Codex','ChatGPT через Codex'),
        chatgpt:t('ChatGPT in browser','ChatGPT в браузере')};
      option(provider,names[p.id]||p.name,p.id);
    }
    provider.value=cfg.id;
    const disconnect=action(settings,t('Reset','Сбросить'),()=>{
      setProvider('');
      report(t('Local connection details cleared.','Настройки подключения в этой вкладке сброшены.'));
    },'modelLink');
    const compact=add(section,'div','','modelBrief');
    const description=add(compact,'b','');
    const edit=action(compact,t('Change','Изменить'),()=>{
      configuring=true;
      refresh();
      panel.scrollTop=0;
    },'modelLink');
    const details=add(section,'div','','modelDetails');
    const plan=add(section,'div','','modelPlan');
    const model=add(section,'div','','modelChoice');
    const format=add(section,'label','','modelFormat');
    const structured=add(format,'input','');
    structured.id='structuredReply';
    structured.type='checkbox';
    add(format,'span',t('Use a JSON schema if the server supports it',
      'Запросить ответ по схеме JSON, если сервер её поддерживает'));
    structured.onchange=()=>{cfg.structured=structured.checked;report()};
    const explain=add(section,'p','','modelCost');
    const trial=add(section,'div','','modelTrial');
    const test=action(trial,t('Test the model','Проверить модель'),trySample,'modelLink');
    test.id='testModel';
    add(trial,'p',t('One request with two made-up examples. The service may charge for it.',
      'Один запрос с двумя вымышленными примерами. По тарифу возможна оплата.'));
    const selection=add(panel,'section','','modelSelection');
    const summary=add(selection,'div','','modelSummary');
    summary.tabIndex=-1;
    const caption=add(summary,'b','');
    caption.setAttribute('aria-live','polite');
    const switches=add(summary,'div','','modelSwitches');
    const preview=add(selection,'div','','modelPreview');
    const pages=add(selection,'div','','modelPager');
    const usage=add(footer,'div','','modelUsage');
    footer.prepend(usage);
    const cancel=action(actions,t('Close','Закрыть'),()=>{
      if(!working){close();return}
      stop();
      if(pending){pending=false;runAccount('cancel');return}
      page();selected();
      if(builtIn()){
        report(t('Stopped. Completed replies are kept.','Остановлено. Готовые ответы сохранены.'));
        return;
      }
      report(t('Stopped. Completed replies are kept. A sent request may still count towards usage.',
        'Остановлено. Готовые ответы сохранены. Отправленный запрос может учитываться в расходе.'));
      refresh();
    },'modelBack');
    const send=action(actions,'',event=>{
      // The button changes from preview navigation to explicit consent.
      // A double click or held Enter on the former must not send any text.
      if(event.detail>1)return;
      if(configuring){
        configuring=false;
        report();
        refresh();
        panel.scrollTop=0;
        summary.focus({preventScroll:true});
        return;
      }
      sendSelection();
    },'modelSend');
    let index=0,groups=[],entries=[],configuring=false,displayed=items;
    let unreviewed,unresolved;
    const doubts=()=>items.filter(f=>{
      const note=notes.get(f);
      return note?.offline&&note.verdict==='uncertain';
    });
    const PAGE=12;
    const preset=()=>available.find(p=>p.id===cfg.id);
    const builtIn=()=>cfg.id==='builtin';
    const signed=()=>cfg.id==='chatgpt';
    const cli=()=>cfg.id==='codex';
    const custom=()=>cfg.id==='custom';
    const editable=()=>custom()||preset()?.local&&!builtIn();
    const base=()=>editable()?cfg.base.trim():preset()?.base||'';
    const validAddress=()=>!editable()||/^https?:\/\/[^\\?#@\s]+$/.test(base());
    const connection=()=>{
      const data={provider:cfg.id};
      if(editable())data.base=base();
      if(custom()){data.wire=cfg.wire;data.auth=cfg.auth}
      if(cfg.structured&&!signed()&&!cli())data.structured=true;
      if(cfg.key)data.key=cfg.key.trim();
      if(signed())data.account=account?.active?.id||'';
      return data;
    };
    function accessible(){
      if(builtIn()||cli())return true;
      if(signed())return account?.active?.enabled&&!account.active.welcome&&account.active.id===cfg.account;
      return !!cfg.id&&!!base()&&validAddress()&&(cfg.id==='lmstudio'||(custom()?cfg.auth:preset().auth)==='none'||!!cfg.key.trim());
    }
    function refresh(){
      if(!current())return;
      const total=chosen.size;
      caption.textContent=t('Selected ','Выбрано ')+total+t(' of ',' из ')+items.length;
      const unlocked=accessible();
      const ready=unlocked&&(builtIn()||cfg.model.trim()&&(!(signed()||cli())||cfg.catalog.some(m=>m.id===cfg.model)));
      const list=$('listModels');
      if(list)list.disabled=!unlocked||working;
      format.hidden=!cfg.id||builtIn()||signed()||cli()||cfg.id==='ollama'||cfg.wire==='ollama'||items.length>0&&!configuring;
      structured.checked=cfg.structured;
      trial.hidden=!cfg.id||builtIn()||!ready||items.length>0&&!configuring;
      test.disabled=working||!ready;
      const summaryMode=!!items.length&&!!cfg.id&&!builtIn()&&!!ready&&!configuring;
      compact.hidden=!summaryMode;
      if(summaryMode){
        description.textContent=cfg.model;
      }
      details.hidden=model.hidden=summaryMode;
      plan.hidden=summaryMode&&!signed();
      disconnect.hidden=summaryMode||!cfg.id||signed()||builtIn();
      selection.hidden=!items.length||configuring;
      if(unreviewed)unreviewed.hidden=displayed!==items;
      if(unresolved){
        const total=doubts().length;
        unresolved.hidden=!summaryMode||!total&&displayed===items;
        unresolved.textContent=displayed===items?t('Where Cueproof is unsure','Где Cueproof сомневается')+' · '+total:
          t('Show all lines','Показать все фразы');
      }
      if(items.length)hint.textContent=configuring?
        t('Choose the service first. You can see the exact text before sending.',
          'Выберите сервис и модель. На следующем шаге вы увидите весь текст для отправки.'):
        t('Compare the selected lines with the transcription. Audio stays here. Only you can change the SRT.',
          'Модель сравнит выбранные фразы с расшифровкой. Звук останется на устройстве. Решение о правках за вами.');
      cancel.textContent=working?t('Stop','Остановить'):!items.length&&ready&&!builtIn()?t('Done','Готово'):t('Close','Закрыть');
      send.hidden=!items.length;
      send.disabled=working||!ready||!configuring&&(!total||!groups.length);
      send.textContent=configuring?t('Choose lines →','К выбору фраз →'):working&&mode==='review'?t('Checking…','Проверяю…'):
        (builtIn()?t('Check offline','Проверить на устройстве'):t('Send text','Отправить текст'))+(total?' · '+total:'');
      usage.hidden=!items.length||!cfg.id||builtIn()||configuring;
      const count=groups.length;
      usage.textContent=(cli()?'Codex · ChatGPT':validAddress()?base():'')+
        (count?t(' · Model requests: ',' · Запросов к модели: ')+count:'');
      usage.dir='ltr';
      cuePickers.sync(section);
    }
    function page(){
      entries=[];
      preview.replaceChildren();
      pages.replaceChildren();
      for(const f of displayed.slice(index,index+PAGE)){
        const item=reviewLine(f,1);
        const label=add(preview,'label','','modelItem');
        const check=add(label,'input','');
        check.type='checkbox';check.checked=chosen.has(f);
        check.onchange=()=>{if(check.checked)chosen.add(f);else chosen.delete(f);selected()};
        const body=add(label,'div','');
        const note=notes.get(f);
        const status=note?.offline&&note.verdict==='uncertain'?t(' · Cueproof is unsure',' · Cueproof сомневается'):
          note?.offline?t(' · Reviewed offline',' · Проверено на устройстве'):
          note?t(' · Already reviewed',' · Уже проверено'):'';
        const line=add(body,'b',clock(f.at)+(f.cue?' · #'+f.cue.index:'')+status);
        check.setAttribute('aria-label',line.textContent);
        for(const [tag,text] of [[t('Subtitle','Субтитр'),item.subtitle],[t('Heard','Речь'),item.heard],
          [t('Alternative','Ещё вариант'),item.alternative]]){
          if(text===undefined)continue;
          const row=add(body,'p','');
          add(row,'span',tag);
          add(row,'span',text||'—').dir='auto';
        }
        entries.push([check,f]);
      }
      if(displayed.length>PAGE){
        const move=step=>{index+=step;page();summary.scrollIntoView({block:'nearest'})};
        action(pages,'← '+t('Back','Назад'),()=>move(-PAGE)).disabled=index===0;
        add(pages,'span',(index+1)+'–'+Math.min(displayed.length,index+PAGE)+' / '+displayed.length);
        action(pages,t('Next','Далее')+' →',()=>move(PAGE)).disabled=index+PAGE>=displayed.length;
      }
    }
    function selected(){
      for(const [check,f] of entries)check.checked=chosen.has(f);
      try{
        const selection=displayed.filter(f=>chosen.has(f));
        if(builtIn()){
          groups=[];
          for(let i=0;i<selection.length;i+=8)groups.push(selection.slice(i,i+8));
        }else groups=groupTextReviews(selection,limit(),config.maxText);
        if(!working)report();
      }catch(e){groups=[];report(connectorIssue(e.message),true)}
      refresh();
    }
    selection.hidden=!items.length;
    if(items.length>1){
      action(switches,t('Select all','Выбрать все'),()=>{for(const f of displayed)chosen.add(f);selected()},'modelLink');
      action(switches,t('Clear','Снять все'),()=>{chosen.clear();selected()},'modelLink');
    }
    if(items.length>1&&items.some(f=>notes.has(f))&&items.some(f=>!notes.has(f))){
      unreviewed=action(switches,t('Unreviewed','Без ответа'),()=>{
        chosen.clear();for(const f of items)if(!notes.has(f))chosen.add(f);
        selected();
      },'modelLink');
    }
    if(items.length>1&&doubts().length){
      // Preview only the chosen group. Going back to all lines must not
      // silently expand a request, even after a partial response.
      unresolved=action(switches,'',()=>{
        if(displayed===items){
          displayed=doubts();
          chosen.clear();
          for(const f of displayed)chosen.add(f);
        }else displayed=items;
        index=0;page();selected();
        summary.scrollIntoView({block:'nearest'});
      },'modelLink');
      unresolved.id='modelDoubts';
    }
    if(items.length)page();

    function begin(operation,message){
      stop();
      mode=operation;
      working=true;
      abort=new AbortController();
      panel.inert=true;
      report(message);
      refresh();
      return {signal:abort.signal,valid:((id)=>()=>current()&&id===activeRequest)(activeRequest)};
    }
    function finish(){
      working=false;
      abort=null;
      panel.inert=false;
      mode='normal';
      refresh();
    }
    function clearCatalog(){
      cfg.catalog=[];cfg.model='';
    }
    async function listModels(){
      if(working||!accessible())return;
      const job=begin('catalog',t('Loading models…','Получаю список моделей…'));
      try{
        const result=await desk.connector('models',connection(),job.signal);
        if(!job.valid())return;
        cfg.catalog=result.models;
        if(!cfg.catalog.some(m=>m.id===cfg.model))cfg.model='';
        if(cfg.catalog.length===1)cfg.model=cfg.catalog[0].id;
        drawModel();
        report(cli()&&cfg.catalog.length?t('Signed in with ChatGPT. Your plan determines access.',
          'Вход через ChatGPT подтверждён. Доступ к моделям зависит от тарифа.'):
          cfg.catalog.length?t('Available models · ','Доступно моделей · ')+cfg.catalog.length:
          t('No models listed. Check the service and access.','Нет доступных моделей. Проверьте сервис и доступ.'));
      }catch(e){if(job.valid())await failed(e)}
      finally{if(job.valid())finish()}
    }
    function drawModel(){
      model.replaceChildren();
      if(!cfg.id||builtIn()||signed()&&(!account?.active?.enabled||account.active.welcome))return;
      const catalog=cfg.catalog;
      const allowedOnly=signed()||cli();
      const row=add(model,'div','','modelPicker');
      const field=control(row,catalog.length||allowedOnly?'select':'input',t('Model','Модель'),'modelName');
      const manual=()=>{
        const input=control(model,'input',t('Exact model ID','Идентификатор модели'),'modelManual');
        input.autocomplete='off';input.spellcheck=false;
        input.value=cfg.model;
        input.oninput=()=>{cfg.model=input.value;report();refresh()};
      };
      if(field.tagName==='SELECT'){
        option(field,catalog.length?t('Choose a model','Выберите модель'):t('Load the model list','Получите список моделей'),'');
        for(const m of catalog)option(field,m.name===m.id||cli()?m.id:m.name+' · '+m.id,m.id);
        if(!allowedOnly)option(field,t('Enter a model ID…','Ввести название…'),'');
        field.value=cfg.model;
        field.disabled=!catalog.length;
        field.onchange=()=>{
          cfg.model=field.value;
          report();
          $('modelManual')?.parentElement.remove();
          if(!allowedOnly&&field.selectedIndex===field.options.length-1)manual();
          refresh();
        };
      }else{
        field.value=cfg.model;
        field.autocomplete='off';field.spellcheck=false;
        field.placeholder=t('Model ID or use the list','Название или список справа');
        field.oninput=()=>{cfg.model=field.value;report();refresh()};
      }
      const button=action(row,catalog.length?t('Refresh','Обновить'):cli()?t('Find Codex','Найти Codex'):t('List models','Список моделей'),listModels,'modelOutline');
      button.id='listModels';
      if(!allowedOnly&&catalog.length&&cfg.model&&!catalog.some(m=>m.id===cfg.model)){
        field.selectedIndex=field.options.length-1;
        manual();
      }
    }
    async function failed(e,detail=''){
      let code=e.message;
      if(signed()&&['key','signIn','permission','revoke'].includes(code)){
        configuring=!!items.length;
        if(code==='key')code='signIn';
        clearCatalog();
        try{
          const status=await desk.connector('status');
          if(!current()||!signed())return;
          account=status;
          drawAccount();
          drawModel();
        }catch{}
      }
      report(detail+connectorIssue(code),true);
    }
    async function runAccount(name,data={}){
      if(working||!signed())return;
      if(name==='begin')pending=true;
      const job=begin('account',name==='logout'?t('Signing out…','Отключаю аккаунт…'):t('Checking connection…','Проверяю подключение…'));
      try{
        const status=await desk.connector(name,data,job.signal);
        if(!job.valid())return;
        if(cfg.account!==(status.active?.id||''))clearCatalog();
        if(!status.active?.enabled||status.active?.welcome||!cfg.model)configuring=!!items.length;
        cfg.account=status.active?.id||'';
        account=status;
        pending=status.pending;
        drawAccount();
        drawModel();
        if(pending){
          report(t('Finish signing in on the ChatGPT page.','Завершите вход на странице ChatGPT.'));
          poll=setTimeout(()=>{if(job.valid()){finish();runAccount('status')}},1500);
          return;
        }
        report(status.error?connectorIssue(status.error):'',!!status.error);
      }catch(e){
        if(!job.valid())return;
        pending=false;
        await failed(e);
      }
      if(job.valid())finish();
    }
    function drawAccount(){
      plan.replaceChildren();
      if(!signed()||!account)return;
      const active=account.active;
      const links=add(plan,'div','','modelAuth');
      if(active){
        add(links,'b',(active.email||'ChatGPT')+' · '+t('Account ','Аккаунт ')+active.slot);
        action(links,t('Sign out','Выйти'),()=>runAccount('logout',{account:active.id}),'modelLink');
      }
      if(!active||!active.enabled){
        let selected=active?.slot||(account.profiles?1:0);
        if(!active&&account.profiles){
          const slots=control(plan,'select',t('Account on this device','Аккаунт на устройстве'),'modelAccount');
          for(let i=1;i<=account.profiles;i++)option(slots,t('Account ','Аккаунт ')+i,i);
          option(slots,t('Use another account','Другой аккаунт'),0);
          slots.onchange=()=>{selected=+slots.value};
        }
        if(active)add(plan,'p',connectorIssue('permission'));
        const signIn=action(plan,t('Continue with ChatGPT','Продолжить с ChatGPT'),()=>runAccount('begin',{slot:selected}),'planSignIn');
        signIn.setAttribute('data-oai-siwc-button','');
        add(plan,'p',t('Your browser will ask for permission. Codex models appear only if your account offers them.',
          'Подтвердите доступ в браузере. Модели Codex появятся в списке, если они доступны аккаунту.'));
      }
      if(active?.welcome){
        const box=add(plan,'div','','modelWelcome');
        box.setAttribute('role','alert');
        add(box,'b',t("You're using your ChatGPT plan",'Подключён тариф ChatGPT'));
        add(box,'p',t('Eligible requests use your ChatGPT plan or credits. Manage access and usage in ChatGPT settings.',
          'Запросы используют лимиты тарифа или кредиты. Управлять доступом и расходом можно в настройках ChatGPT.'));
        action(box,t('Got it','Понятно'),()=>runAccount('acknowledge',{account:active.id}),'planSignIn');
      }
      const billing=add(plan,'div','','modelAuth');
      if(active?.enabled)add(billing,'b',t('Using ChatGPT plan','Используется тариф ChatGPT'));
      const usageLink=add(billing,'a',t('Manage usage ↗','Лимиты и расход ↗'));
      usageLink.href='https://chatgpt.com/settings/usage';
      usageLink.target='_blank';usageLink.rel='noreferrer noopener';
    }
    function setProvider(id,restore=false){
      stop();
      account=null;
      pending=false;
      if(!restore){
        if(displayed!==items){displayed=items;index=0;page()}
        Object.assign(cfg,{id,base:'',key:'',auth:'none',wire:'chat',account:'',
          structured:['openai','gemini','lmstudio'].includes(id)});
        clearCatalog();
      }
      provider.value=id;
      details.replaceChildren();plan.replaceChildren();model.replaceChildren();
      explain.textContent='';
      report();
      const service=preset();
      if(!restore){
        if(builtIn())defaults();
        else if(chosen.size>limit())for(const f of Array.from(chosen).slice(limit()))chosen.delete(f);
        selected();
      }
      configuring=!!items.length&&!!id&&!builtIn()&&(!restore||!cfg.model||!signed()&&!accessible());
      if(!service){refresh();return}
      if(builtIn()){
        explain.textContent=t('Two small models for English and Russian run on this computer. No sign-in or download.',
          'Для русского и английского есть своя модель. Обе работают на устройстве без входа и загрузок.');
        refresh();return;
      }
      if(signed()){
        explain.textContent=t('Uses your ChatGPT plan or credits. OpenAI API billing is separate. No automatic fallback.',
          'Используются лимиты тарифа или кредиты ChatGPT. У OpenAI API отдельная оплата. Автоматического переключения нет.');
        runAccount('status');return;
      }
      if(cli()){
        explain.textContent=t('Uses the installed Codex CLI signed in with ChatGPT. Only text you send goes to OpenAI. Your plan limits or credits apply.',
          'Нужен Codex CLI с входом через ChatGPT. В OpenAI уйдёт только выбранный вами текст. Расходуются лимиты тарифа или кредиты.');
        drawModel();refresh();return;
      }
      const invalidate=(key=true)=>{
        if(key){cfg.key='';if($('modelKey'))$('modelKey').value=''}
        clearCatalog();drawModel();report();refresh();
      };
      if(custom()){
        const adapters=add(details,'div','','modelAdapters');
        const wire=control(adapters,'select',t('API format','Формат API'),'modelWire');
        for(const [k,name] of [['chat','Chat Completions'],['responses','Responses'],['messages','Anthropic Messages'],['ollama','Ollama']])option(wire,name,k);
        const auth=control(adapters,'select',t('Authentication','Доступ'),'modelAuth');
        for(const [k,name] of [['none',t('No key','Без ключа')],['bearer','Bearer'],['x-api-key','x-api-key'],['api-key','api-key']])option(auth,name,k);
        wire.value=cfg.wire;auth.value=cfg.auth;
        wire.onchange=()=>{
          cfg.wire=wire.value;
          if(chosen.size>limit())for(const f of Array.from(chosen).slice(limit()))chosen.delete(f);
          invalidate();selected();
        };
        auth.onchange=()=>{cfg.auth=auth.value;invalidate();$('modelKey').parentElement.hidden=cfg.auth==='none'};
      }
      if(editable()){
        const address=control(details,'input',t('API base URL','Адрес API'),'modelBase');
        address.autocomplete='off';address.spellcheck=false;address.type='url';
        if(!restore)cfg.base=service.base;
        address.value=cfg.base;
        address.placeholder='https://example.org/v1';
        address.oninput=()=>{
          cfg.base=address.value;
          invalidate();
          if(cfg.base.trim()&&!validAddress())report(connectorIssue('address'),true);
        };
      }
      if(custom()||service.auth!=='none'){
        const key=control(details,'input',cfg.id==='lmstudio'?t('API key if required','Ключ API, если нужен'):t('API key','Ключ API'),'modelKey');
        key.type='password';key.autocomplete='off';key.spellcheck=false;key.value=cfg.key;
        key.parentElement.hidden=custom()&&cfg.auth==='none';
        key.placeholder=t('Only in this tab','Только в этой вкладке');
        key.oninput=()=>{cfg.key=key.value;invalidate(false)};
      }
      explain.textContent=service.local?
        t('Use a locally loaded model. A server on your computer can still forward text to the cloud.',
          'Выберите загруженную модель. Локальный сервер может сам пересылать текст в облако.'):
        t('Use a trusted server. Selected text goes to this provider. Its API can cost money.',
          'Выбранный текст получит указанный сервис. Проверьте адрес и тариф, запросы могут быть платными.');
      drawModel();refresh();
    }
    provider.onchange=()=>setProvider(provider.value);


    // This intentionally has no reference to any selected text or filenames.
    async function trySample(){
      if(!current()||working||trial.hidden||test.disabled||builtIn())return;
      const started=performance.now();
      const job=begin('trial',t('Checking the model on two examples…','Проверяю модель на двух примерах…'));
      try{
        const sample=language==='ru'?
          [['Дверь не закрыта.','Дверь закрыта.'],['Поезд прибыл.','поезд прибыл']]:
          [['The door is not closed.','The door is closed.'],['The train arrived.','the train arrived']];
        const {reviews}=await desk.connector('review',{model:cfg.model.trim(),connection:connection(),
          language,answer:ru?'ru':'en',items:sample.map(([subtitle,heard],i)=>({id:i+1,subtitle,heard}))},job.signal);
        if(!job.valid())return;
        const negation=reviews[0].verdict==='check',same=reviews[1].verdict==='match';
        const brief=reviews.some(genericReview);
        report(t('Reply in ','Ответ за ')+seconds(performance.now()-started)+'. '+
          (negation?t('Noticed the missing negation. ','Пропуск отрицания замечен. '):
            t('Missed the negation. ','Модель пропустила отрицание. '))+
          (same?t('Recognized the equivalent pair.','Вторая пара признана равнозначной.'):
            t('Did not recognize the equivalent pair.','Во второй паре смысл один, модель в этом не уверена.'))+
          (brief?t(' Some answers have no explanation.',' Часть ответов без объяснения.'):''),
          !(negation&&same));
      }catch(e){if(job.valid())await failed(e)}
      finally{if(job.valid())finish()}
    }

    async function sendSelection(){
      if(!current()||working||send.disabled||!groups.length)return;
      const data=connection(),modelId=cfg.model.trim();
      const source=builtIn()?t('Cueproof · offline','Cueproof · на устройстве')+' · '+language.toUpperCase():
        (custom()?base():preset().name)+' · '+modelId;
      const started=performance.now();
      const job=begin('review',t('Checking text…','Проверяю текст…'));
      // Hold an immutable selection for the whole operation. Completed groups
      // are removed from the next selection, including on a partial failure.
      const plan=groups;
      const total=chosen.size;
      let completed=0,yieldAt=performance.now()+10;
      try{
        for(let i=0;i<plan.length;i++){
          const group=plan[i];
          if(!job.valid())return;
          report(t('Reviewed ','Проверено ')+completed+t(' of ',' из ')+total+
            (builtIn()?'':t(' · Request ',' · Запрос ')+(i+1)+' / '+plan.length));
          const {reviews}=builtIn()?await local(group,language,job.signal):
            await desk.connector('review',{model:modelId,connection:data,language,answer:ru?'ru':'en',
              items:group.map((f,j)=>reviewLine(f,j+1))},job.signal);
          if(!job.valid())return;
          if(!Array.isArray(reviews)||reviews.length!==group.length||
             reviews.some((r,k)=>r.id!==k+1||!textVerdict(r.verdict)||!r.reason))throw Error('format');
          for(const [j,f] of group.entries()){
            // An external verdict must not erase a high-stakes local
            // disagreement. This never sends a second request.
            const fallback=!builtIn()&&local?localTextNote(f,language):null;
            notes.set(f,{...reviews[j],source,offline:builtIn(),language,local:fallback});
            chosen.delete(f);
          }
          completed+=group.length;
          lastRun={ms:performance.now()-started,external:!builtIn()};
          dirty=true;
          if(builtIn()&&performance.now()>yieldAt){
            await new Promise(resolve=>setTimeout(resolve,0));
            yieldAt=performance.now()+10;
          }
        }
        if(job.valid())close();
      }catch(e){
        if(!job.valid())return;
        finish();
        page();selected();
        await failed(e,completed?t('Kept ','Сохранено ответов · ')+completed+t(' of ',' из ')+total+'. ':'');
      }
    }
    if(!items.length){
      hint.textContent=t('Set up a model now. After checking a video, select the lines you want it to review.',
        'После проверки видео выберите фразы в отчёте. Текст уйдёт только по вашей команде.');
    }
    setProvider(cfg.id,true);
    selected();
    $('modelProvider-picker').focus({preventScroll:true});
  }
  function update(f){
    const note=notes.get(f);
    if(note)delete note.clips;
    if(note?.offline)Object.assign(note,localTextNote(f,note.language));
    else if(note?.local)note.local=localTextNote(f,note.language);
  }
  function flagged(f){
    const note=notes.get(f);
    return note?.verdict==='check'||note?.local?.verdict==='check';
  }
  function clips(f,duration){
    const note=notes.get(f);
    if(!note||!flagged(f))return focusClips(f,duration);
    // Notes are tied to one analysis and invalidated after a second listen.
    return note.clips??=textReviewClips(f,duration);
  }
  function connectionName(){
    if(cfg.id==='builtin')return t('Text model','Модель текста');
    if(!cfg.model.trim())return cfg.id==='codex'?t('Set up Codex','Настроить Codex'):t('Choose a model','Выбрать модель');
    const name=cfg.id==='codex'?'Codex':cfg.id==='custom'?t('Other server','Другой сервер'):
      config?.providers.find(p=>p.id===cfg.id)?.name||t('External','Внешняя');
    return t('Model · ','Модель · ')+name;
  }
  function results(reviewed){
    const replies=reviewed.map(f=>notes.get(f)).filter(n=>n.local);
    if(!replies.length)return '';
    const check=replies.filter(r=>r.verdict==='check').length;
    // Include local-only flags when a provider reviewed a subset.
    const extra=reviewed.filter(flagged).length-check;
    const added=extra?t(' Cueproof added '+extra+' more.',' Cueproof добавил ещё '+extra+'.'):'';
    const spent=lastRun?.external?t(' Last run took ',' Последняя проверка заняла ')+seconds(lastRun.ms)+'.':'';
    return t('Connected models flagged '+check+' of '+replies.length+'.',
      'Внешняя проверка отметила '+check+' из '+replies.length+'.')+added+spent;
  }
  return {open,render,reset,update,clips,connectionName,results,lowerRisk,has:f=>notes.has(f),flagged,offline:()=>cfg.id==='builtin'};
}

