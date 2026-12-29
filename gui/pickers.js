// All values live in the original select. Only the custom controls receive focus.
// A popup is mounted inside its modal so it stays in the same focus boundary.
const cuePickers=(()=>{
  const widgets=new WeakMap();
  let shown;
  const keys=['ArrowDown','ArrowUp','Home','End','Enter',' '];
  const aria=(node,key,value)=>node.setAttribute('aria-'+key,String(value));
  const focus=el=>el.focus({preventScroll:true});
  function choose(select,index){
    if(select.disabled||!select.options[index]||select.options[index].disabled)return;
    if(select.selectedIndex===index)return;
    select.selectedIndex=index;
    for(const name of ['input','change'])select.dispatchEvent(new Event(name,{bubbles:true}));
  }
  function hide(restore=false){
    if(!shown)return;
    const {popup,trigger,life}=shown;
    shown=null;
    life.abort();
    popup.remove();
    aria(trigger,'expanded',false);
    trigger.removeAttribute('aria-controls');
    trigger.removeAttribute('aria-activedescendant');
    if(restore&&trigger.isConnected&&!trigger.disabled)focus(trigger);
  }
  function languages(select,field,label){
    const box=add(field,'div','','languageStrip');
    box.setAttribute('role','radiogroup');
    aria(box,'labelledby',label.id);
    const choices=Array.from(select.options,(option,i)=>{
      const button=add(box,'button',option.text);
      button.type='button';
      button.setAttribute('role','radio');
      button.onclick=()=>choose(select,i);
      button.onkeydown=event=>{
        let next;
        if(['ArrowRight','ArrowDown'].includes(event.key))next=(i+1)%choices.length;
        else if(['ArrowLeft','ArrowUp'].includes(event.key))next=(i+choices.length-1)%choices.length;
        else if(event.key==='Home')next=0;
        else if(event.key==='End')next=choices.length-1;
        else return;
        event.preventDefault();
        choose(select,next);
        focus(choices[next]);
      };
      return button;
    });
    return {
      focus:()=>focus(choices[select.selectedIndex]||choices[0]),
      update(){
        choices.forEach((button,i)=>{
          const active=select.selectedIndex===i;
          button.disabled=select.disabled;
          button.tabIndex=active?0:-1;
          aria(button,'checked',active);
        });
      }
    };
  }

  function show(select,trigger,label,initial=''){
    hide();
    if(select.disabled||!select.options.length)return;
    const popup=add(select.closest('dialog')||document.body,'div','','pickPopup');
    const life=new AbortController(),opts={signal:life.signal};
    shown={select,popup,trigger,life};
    const search=select.options.length>8?add(popup,'input','','pickSearch'):null;
    const list=add(popup,'div','','pickList');
    // Clicking a non-focusable option in a modal would otherwise move focus
    // back to the dialog before the click is dispatched.
    list.onmousedown=event=>{if(event.button===0)event.preventDefault()};
    list.id=select.id+'-choices';
    list.setAttribute('role','listbox');
    aria(list,'labelledby',label.id);
    const status=add(popup,'div','','pickEmpty');
    status.setAttribute('role','status');
    if(search){
      search.type='text';
      search.autocomplete='off';
      search.spellcheck=false;
      search.placeholder=select.id==='modelProvider'?t('Find a connection','Найти подключение'):
        select.id==='modelName'?t('Find a model','Найти модель'):t('Search','Поиск');
      aria(search,'label',search.placeholder);
      search.setAttribute('role','combobox');
      aria(search,'autocomplete','list');
      aria(search,'controls',list.id);
      aria(search,'expanded',true);
    }
    aria(trigger,'expanded',true);
    aria(trigger,'controls',list.id);
    const control=search||trigger;
    // The first blank prompt is a caption. A trailing blank can mean
    // “Enter a model ID” and must remain actionable.
    const entries=Array.from(select.options,(option,index)=>({
      index,text:option.label,disabled:option.disabled,value:option.value
    })).filter(e=>e.index||e.value||!['modelProvider','modelName'].includes(select.id));
    const dock=()=>{
      if(!trigger.isConnected||!trigger.getClientRects().length||select.disabled){hide();return}
      const rect=trigger.getBoundingClientRect(),vp=window.visualViewport;
      const height=vp?.height||innerHeight,width=vp?.width||document.documentElement.clientWidth;
      const x=vp?.offsetLeft||0,y=vp?.offsetTop||0;
      const spaceBelow=height+y-rect.bottom-16,spaceAbove=rect.top-y-16;
      const flip=spaceBelow<Math.min(334,entries.length*42+24+(search?52:0))&&spaceAbove>spaceBelow;
      const inset=10,maxWidth=Math.min(width-2*inset,Math.max(search?320:168,rect.width));
      const room=Math.min(height-2*inset,Math.max(160,flip?spaceAbove:spaceBelow));
      popup.style.width=maxWidth+'px';
      popup.style.left=Math.max(x+inset,Math.min(rect.left,x+width-inset-maxWidth))+'px';
      popup.style.maxHeight=room+'px';
      const top=flip?rect.top-popup.offsetHeight-6:rect.bottom+6;
      popup.style.top=Math.max(y+inset,Math.min(top,height+y-inset-popup.offsetHeight))+'px';
    };
    let found=[],active=-1,start=0,typed='',since=0;
    const PAGE=75;
    function render(){
      list.replaceChildren();
      const end=Math.min(start+PAGE,found.length);
      const append=(label,index)=>{
        const line=add(list,'div',label,'pickMore');
        line.setAttribute('role','presentation');
        line.onclick=()=>mark(index);
      };
      if(start)append(t('Previous choices','Предыдущие варианты')+' ↑',start-1);
      for(let j=start;j<end;j++){
        const e=found[j];
        const row=add(list,'div','','pickOption');
        row.id=select.id+'-item-'+e.index;
        row.setAttribute('role','option');
        aria(row,'selected',select.selectedIndex===e.index);
        aria(row,'posinset',j+1);
        aria(row,'setsize',found.length);
        if(e.disabled)aria(row,'disabled',true);
        add(row,'span',e.text);
        if(select.id==='modelProvider'){
          const pill={builtin:t('Offline','Офлайн'),codex:'CLI',chatgpt:'Web',ollama:t('Local','Локально'),
            lmstudio:t('Local','Локально'),custom:'URL'};
          if(e.value)add(row,'small',pill[e.value]||'API');
        }
        if(!e.disabled)row.onclick=()=>commit(j);
      }
      status.textContent=found.length?'':t('No matches. Try a shorter name.','Ничего не найдено. Попробуйте сократить запрос.');
      dock();
    }
    function mark(pos){
      if(!found.length)return;
      pos=Math.max(0,Math.min(found.length-1,pos));
      // Home and End land on the first and last enabled options.
      const step=pos===0?1:pos===found.length-1||pos<active?-1:1;
      while(found[pos]?.disabled)pos+=step;
      if(!found[pos])return;
      active=pos;
      if(pos<start||pos>=start+PAGE){
        start=Math.floor(pos/PAGE)*PAGE;
        render();
      }
      list.querySelector('.isActive')?.classList.remove('isActive');
      const row=$(select.id+'-item-'+found[pos].index);
      row.classList.add('isActive');
      aria(control,'activedescendant',row.id);
      const bounds=list.getBoundingClientRect(),item=row.getBoundingClientRect();
      if(item.top<bounds.top)list.scrollTop-=bounds.top-item.top;
      if(item.bottom>bounds.bottom)list.scrollTop+=item.bottom-bounds.bottom;
    }
    function filter(){
      const parts=(search?.value||'').toLowerCase().trim().split(/\s+/);
      found=entries.filter(e=>parts.every(word=>e.text.toLowerCase().includes(word)));
      active=-1;
      const current=found.findIndex(e=>e.index===select.selectedIndex&&!e.disabled);
      start=current>0?Math.floor(current/PAGE)*PAGE:0;
      control.removeAttribute('aria-activedescendant');
      render();
      mark(current);
    }
    function commit(i){
      const entry=found[i];
      if(!entry||entry.disabled)return;
      hide(true);
      choose(select,entry.index);
    }
    function type(char){
      const now=performance.now();
      typed=(now-since<650?typed:'')+char.toLowerCase();
      since=now;
      const pos=found.findIndex(e=>!e.disabled&&e.text.toLowerCase().startsWith(typed));
      if(pos>=0)mark(pos);
    }
    function navigate(e){
      if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
      const key=e.key;
      if(key==='Tab'){hide(true);return}
      if(key==='Escape')hide(true);
      else if(key==='ArrowUp'||key==='ArrowDown')mark(active+(key==='ArrowUp'?-1:1));
      else if(key==='Home'||key==='End')mark(key==='Home'?0:found.length-1);
      else if(key==='PageUp'||key==='PageDown')mark(active+(key==='PageUp'?-6:6));
      else if(key==='Enter'||key===' '&&!search)commit(active);
      else if(key.length===1&&!search)type(key);
      else return;
      e.preventDefault();
      e.stopPropagation();
    }
    if(search){
      search.oninput=filter;
      if(initial.length===1&&initial!==' ')search.value=initial;
    }
    filter();
    if(initial==='End'||initial==='Home')mark(initial==='Home'?0:found.length-1);
    else if(!search&&initial.length===1&&initial!==' ')type(initial);
    focus(control);
    document.addEventListener('keydown',navigate,{...opts,capture:true});
    const outside=e=>{
      if(!popup.contains(e.target)&&!trigger.contains(e.target))hide();
    };
    document.addEventListener('pointerdown',outside,{...opts,capture:true});
    document.addEventListener('focusin',outside,opts);
    window.addEventListener('resize',dock,opts);
    window.visualViewport?.addEventListener('resize',dock,opts);
    window.visualViewport?.addEventListener('scroll',dock,opts);
    document.addEventListener('scroll',e=>{
      if(!popup.contains(e.target))dock();
    },{...opts,capture:true});
    select.closest('dialog')?.addEventListener('close',()=>hide(),opts);
  }

  function menu(select,field,label){
    const trigger=add(field,'button','','pickButton');
    trigger.id=select.id+'-picker';
    trigger.type='button';
    trigger.setAttribute('role','combobox');
    aria(trigger,'expanded',false);
    aria(trigger,'haspopup','listbox');
    const value=add(trigger,'span','','pickValue');
    value.id=select.id+'-value';
    aria(trigger,'labelledby',label.id+' '+value.id);
    trigger.onclick=()=>shown?.trigger===trigger?hide(true):show(select,trigger,label);
    trigger.onkeydown=e=>{
      if(shown?.trigger===trigger||e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
      if(keys.includes(e.key)||e.key.length===1){
        e.preventDefault();
        show(select,trigger,label,e.key);
      }
    };
    return {
      focus:()=>focus(trigger),
      update(){
        const current=select.selectedOptions[0]?.label||'';
        if(current!==value.textContent)value.textContent=current;
        trigger.title=current;
        trigger.disabled=select.disabled||!select.options.length;
        if(trigger.disabled&&shown?.trigger===trigger)hide();
      }
    };
  }
  function bind(select){
    const field=select.parentElement;
    const label=field.querySelector('span');
    field.classList.add('pickField');
    if(!label.id)label.id=select.id+'-label';
    if(field.tagName==='LABEL'){
      // The original select stays addressable by ID for the app and form tests.
      // Clicking the caption must not activate the platform picker.
      field.htmlFor='';
      field.onclick=e=>{
        if(e.target===field||e.target===label){e.preventDefault();widgets.get(select)?.focus()}
      };
    }
    select.tabIndex=-1;
    select.setAttribute('aria-hidden','true');
    const widget=select.id==='voice'?languages(select,field,label):menu(select,field,label);
    widgets.set(select,widget);
    select.addEventListener('focus',widget.focus);
    select.addEventListener('change',widget.update);
    const observer=new MutationObserver(widget.update);
    observer.observe(select,{childList:true,attributes:true,attributeFilter:['disabled','selected'],subtree:true});
    return widget;
  }
  function sync(root=document){
    if(shown&&!shown.select.isConnected)hide();
    for(const select of root.querySelectorAll('select')){
      (widgets.get(select)||bind(select)).update();
    }
  }
  return {sync};
})();
