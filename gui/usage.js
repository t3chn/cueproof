// Window-local flags only. Keep the file comparer and the offline game standalone.
const cueUsage=(()=>{
  const dialog=$('usageDialog'),source=$('usageSource'),again=$('usageReturn');
  const body=$('usagePayload'),consent=$('usageConsent'),go=$('usageContinue');
  const platforms={'macos-arm64':'macOS · Apple Silicon','linux-x64':'Linux · x64',
    'linux-arm64':'Linux · ARM64','windows-x64':'Windows · x64',unknown:''};
  const sources={
    unknown:['Skip this question','Не указывать'],direct:['Direct link','Прямая ссылка'],
    videohelp:['VideoHelp'],librearts:['Libre Arts'],github:['GitHub'],telegram:['Telegram'],
    reddit:['Reddit'],youtube:['YouTube'],search:['Web search','Поиск'],
    editorial:['Article or newsletter','Статья или рассылка'],directory:['App directory','Каталог приложений'],
    community:['Community','Сообщество'],friend:['Personal recommendation','Знакомые'],
    other:['Other','Другое'],qa:['QA']
  };
  const labels={
    launch:['Opened Cueproof','Запуск'],sample:['Tried an example','Пример'],
    create:['Created subtitles','Создание субтитров'],extract:['Extracted a track','Извлечение дорожки'],
    check:['Checked against speech','Сверка с речью'],compare:['Compared files','Сравнение файлов'],
    edit:['Edited subtitles','Правки'],recheck:['Checked again','Повторная сверка'],
    export:['Requested a save','Запрос на сохранение'],error:['Encountered an error','Ошибка']
  };
  const flags=new Set(['launch']),examples=new WeakSet();
  let id,preview,offered;
  function example(...inputs){
    for(const file of inputs)if(file)examples.add(file);
  }
  function record(action,...inputs){
    if(offered||history.state?.usageOffered||!Object.hasOwn(labels,action))return;
    if(inputs.some(file=>examples.has(file))){
      if(['create','extract','check','compare'].includes(action))flags.add('sample');
    }else flags.add(action);
  }
  // The standalone comparer owns its own worker. Observe its completed output,
  // including failures, without sending file names or contents across the boundary.
  $('demo').addEventListener('click',()=>example(...files));
  const result=new MutationObserver(()=>{
    if(!busy&&report)record('compare',...files);
    else if(error)record('error',...files);
  });
  for(const name of ['output','error'])result.observe($(name),{childList:true});

  function draw(){
    $('feedback').textContent=t('Talk to us ↗','Написать нам ↗');
    $('feedback').title=t('Suggest an improvement, report a bug or leave feedback','Предложить улучшение, сообщить об ошибке или оставить отзыв');
    $('usage').textContent=t('Share usage summary…','Поделиться сводкой…');
  }
  function visit(fragment){
    window.open('https://cueproof.heurema.dev/?lang='+(ru?'ru':'en')+'#'+fragment,
      '_blank','noopener,noreferrer');
  }
  $('feedback').onclick=e=>{if(e.isTrusted)visit('feedback')};
  function data(){
    if(!preview||!Object.hasOwn(sources,source.value))return '';
    const actions=again.checked?[...preview.actions,'return']:preview.actions;
    const {v,id,version,platform}=preview;
    return JSON.stringify({v,id,version,platform,source:source.value,actions});
  }
  function refresh(){
    consent.checked=false;
    go.disabled=true;
    body.textContent=offered||data();
  }
  function show(){
    const {platform,version}=desk.build||{};
    const retry=!!offered;
    const previous=history.state?.usageOffered&&!retry;
    const unavailable=!Object.hasOwn(platforms,platform)||!/^\d+\.\d+\.\d+$/.test(version)||!globalThis.crypto?.getRandomValues;
    $('usageTitle').textContent=t('Usage summary','Сводка о работе');
    dialog.querySelector('.usageData').open=false;
    $('usageClose').ariaLabel=t('Close','Закрыть');
    $('usageForm').hidden=!!previous||unavailable;
    $('usageNote').textContent=previous?
      t('You already opened this summary. Continue in the website tab.','Вы уже открывали сводку. Продолжите во вкладке сайта.'):
      unavailable?t('Summary unavailable. Try opening it again later.','Сводка пока недоступна. Попробуйте открыть её позже.'):
      retry?t('Confirm on the website to send. If the tab did not open, retry with this same summary.',
        'Подтвердите отправку на сайте. Если вкладка не открылась, откройте ту же сводку ещё раз.'):
      t('Only actions from this window. No files, names or subtitles. You’ll confirm on the website before sending.',
        'Здесь только действия в этом окне. Без файлов, имён и субтитров. Отправку нужно подтвердить на сайте.');
    if(!previous&&!unavailable){
      if(!retry){
        id??=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
        preview={v:1,id,version,platform,actions:Object.keys(labels).filter(a=>flags.has(a))};
      }
      $('usageBuild').textContent='Desktop '+version+' · '+(platforms[platform]||t('Unknown platform','Платформа неизвестна'));
      $('usageActions').replaceChildren();
      for(const action of preview.actions)add($('usageActions'),'li',t(...labels[action]));
      $('usageSourceLabel').textContent=t('Where did you hear about Cueproof? (optional)','Как вы узнали о Cueproof? (необязательно)');
      const original=retry?JSON.parse(offered):null;
      const selected=original?.source||source.value||'unknown';
      source.replaceChildren();
      for(const [code,[en,russian]] of Object.entries(sources)){
        if(code==='qa'&&selected!==code)continue;
        add(source,'option',t(en,russian||en)).value=code;
      }
      source.value=Object.hasOwn(sources,selected)?selected:'unknown';
      if(retry)again.checked=original.actions.includes('return');
      source.disabled=again.disabled=retry;
      again.nextElementSibling.textContent=t('I’ve used Cueproof before','Пользуюсь Cueproof не в первый раз');
      $('usageDataLabel').textContent=t('Exact data and one-time report ID','Точные данные и разовый номер сводки');
      consent.nextElementSibling.textContent=t('I agree to open cueproof.heurema.dev with this summary.',
        'Разрешаю открыть cueproof.heurema.dev с этой сводкой.');
      $('usageCancel').textContent=t('Close','Закрыть');
      go.textContent=retry?t('Reopen website ↗','Открыть снова ↗'):t('Continue on website ↗','Перейти на сайт ↗');
      cuePickers.sync(dialog);
      refresh();
    }
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
  }
  source.onchange=again.onchange=refresh;
  consent.onchange=()=>{go.disabled=!consent.checked||!body.textContent};
  go.onclick=e=>{
    if(!e.isTrusted||!dialog.open||!consent.checked||!body.textContent||body.textContent!==(offered||data()))return;
    offered=body.textContent;
    history.replaceState({...history.state,usageOffered:true},'',location.pathname);
    const encoded=btoa(offered).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    visit('usage='+encoded);
    show();
    $('usageClose').focus({preventScroll:true});
  };
  $('usage').onclick=show;
  $('usageClose').onclick=$('usageCancel').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if(dialog.open)return;
    consent.checked=false;
    go.disabled=true;
    // WebKit can leave focus on the body. A delayed close event must not
    // override a deliberate focus change made since the dialog disappeared.
    const active=document.activeElement;
    if(!active||active===document.body||dialog.contains(active))$('usage').focus({preventScroll:true});
  };
  cuePickers.sync(dialog);
  return {draw,example,record};
})();
