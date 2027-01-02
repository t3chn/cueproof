// Read text tracks independently of speech recognition. Run in the decode
// worker so cancellation can terminate even a long Matroska packet walk.
// The reader caches a few small pages. Seeking across an MP4 must not read
// its entire mdat or re-fetch the same sample tables for every caption.
async function embeddedText(file,selection=null,report=()=>{},readSlice=null){
  if(!/\.(mp4|m4v|mov|mkv)$/i.test(file.name))return {tracks:[]};
  if(!readSlice){
    const reader=new FileReaderSync();
    readSlice=(a,b)=>reader.readAsArrayBuffer(file.slice(a,b));
  }
  const tracks=[],rows=[],utf8=new TextDecoder('utf-8',{fatal:true});
  const probing=selection===null,mkvFile=/\.mkv$/i.test(file.name);
  const pages=[],pageSize=probing?16384:mkvFile?262144:32768;
  let page,base=0,total=0,last=0,fetched=0,unsupported=false,budget=probing?12000:100000000;
  function require(ok){if(!ok)throw Error('embedded')}
  async function bytes(at,length){
    require(Number.isSafeInteger(at)&&Number.isSafeInteger(length)&&at>=0&&length>=0&&
      length<=1024*1024&&at+length<=file.size);
    if(!page||at<base||at+length>base+page.byteLength){
      const hit=pages.findIndex(p=>at>=p.base&&at+length<=p.base+p.page.byteLength);
      if(hit>=0){
        ({base,page}=pages.splice(hit,1)[0]);
      }else{
        const size=Math.min(file.size-at,Math.max(length,pageSize));
        fetched+=size;
        require(!probing||fetched<=2*1024*1024);
        base=at;
        const data=await readSlice(at,at+size);
        if(data.byteLength!==size)throw Error('interrupted');
        page=new DataView(data);
      }
      pages.unshift({base,page});
      if(pages.length>(mkvFile?1:8))pages.pop();
    }
    return new Uint8Array(page.buffer,at-base,length);
  }
  async function uint(at,length=4){
    require(length>0&&length<=8);
    const chunk=await bytes(at,length);
    if(length===4)return page.getUint32(at-base);
    let v=0;
    for(const b of chunk)v=v*256+b;
    require(Number.isSafeInteger(v));
    return v;
  }
  const text=async (at,length)=>utf8.decode(await bytes(at,length));
  function emit(start,end,value){
    const line=value.replace(/\r\n?/g,'\n').replace(/[ \t]*\n(?:[ \t]*\n)+/g,'\n').trim();
    if(!line)return;
    total+=line.length;
    if(total>16*1024*1024||line.length>65536||rows.length>=250000)throw Error('capacity');
    start=Math.round(start);end=Math.round(end);
    require(Number.isSafeInteger(start)&&start>=0&&Number.isSafeInteger(end)&&end>start&&
      end<360000000000&&!line.includes('-->')&&!line.includes('\0'));
    rows.push({index:rows.length+1,text:line,start,end,flags:[]});
  }
  function progress(n,all){
    if(n-last>all/200){report(n,all);last=n}
  }

  // Non-fragmented ISO BMFF with timed UTF-8 or UTF-16 tx3g samples.
  async function *boxes(parent){
    let pos=parent.at;
    while(pos<parent.end){
      require(--budget>=0&&pos+8<=parent.end);
      let size=await uint(pos),header=8;
      const id=String.fromCharCode(...await bytes(pos+4,4));
      if(size===1){size=await uint(pos+8,8);header=16}
      if(!size)size=parent.end-pos;
      require(size>=header&&pos+size<=parent.end);
      yield {id,at:pos+header,end:pos+size};
      pos+=size;
    }
  }
  async function field(b,offset,length=4){
    require(b&&offset>=0&&b.at+offset+length<=b.end);
    return await uint(b.at+offset,length);
  }
  async function table(parent){
    const map=Object.create(null);
    for await(const box of boxes(parent))map[box.id]=box;
    return map;
  }
  async function clockScale(header){
    const ver=await field(header,0,1);require(ver<=1);
    const scale=await field(header,ver?20:12);require(scale>0);return scale;
  }
  async function editOffset(edit,scale,movieScale){
    if(!edit)return 0;
    const list=(await table(edit)).elst;
    if(!list)return 0;
    const width=await field(list,0,1)===1?8:4;
    const n=await field(list,4);require(n===1||n===2);
    let offset=0;
    for(let i=0;i<n;i++){
      const p=8+i*(width*2+4);
      require(await field(list,p+width*2)===65536);
      if(i<n-1){
        require([...await bytes(list.at+p+width,width)].every(b=>b===255));
        offset+=await field(list,p,width)*1000/movieScale;
      }else offset-=await field(list,p+width,width)*1000/scale;
    }
    return offset;
  }
  async function samples(t,scale,offset){
    const {stsz,stts,stsc}=t,locations=t.stco||t.co64;
    require(!t.ctts&&!t.senc&&!!locations);
    const n=await field(stsz,8),fixed=await field(stsz,4),chunks=await field(locations,4);
    const patterns=await field(stsc,4),durations=await field(stts,4);
    require(n<=500001&&chunks<=n&&patterns<=chunks&&durations<=n&&await field(stsc,8)===1);
    let pattern=0,index=0,run=0,left=0,duration=0,pts=0;
    for(let chunk=1;chunk<=chunks;chunk++){
      if(pattern+1<patterns&&await field(stsc,8+12*(pattern+1))===chunk)pattern++;
      const count=await field(stsc,12+12*pattern);
      require(count&&await field(stsc,16+12*pattern)===1&&index+count<=n);
      const stride=t.stco?4:8;
      let pos=await field(locations,8+stride*(chunk-1),stride);
      for(let j=0;j<count;j++,index++){
        if(!left){
          require(run<durations);
          left=await field(stts,8+8*run);duration=await field(stts,12+8*run);run++;
          require(left>0);
        }
        const len=fixed||await field(stsz,12+4*index);
        require(len>=2&&pos+len<=file.size);
        const size=await uint(pos,2);require(size+2<=len);
        if(size){
          const body=await bytes(pos+2,size);
          const word=body[0]===254&&body[1]===255?new TextDecoder('utf-16be',{fatal:true}).decode(body):
            body[0]===255&&body[1]===254?new TextDecoder('utf-16le',{fatal:true}).decode(body):utf8.decode(body);
          const start=pts*1000/scale+offset,end=(pts+duration)*1000/scale+offset;
          if(end>0)emit(Math.max(0,start),end,word);
        }
        pos+=len;pts+=duration;left--;
        progress(index,n);
      }
    }
    require(index===n&&left===0&&run===durations&&pattern+1===patterns);
  }
  async function mp4(){
    for await(const movie of boxes({at:0,end:file.size})){
      if(movie.id!=='moov')continue;
      const parts=await table(movie);
      for await(const track of boxes(movie)){
        if(track.id!=='trak')continue;
        const tk=await table(track);
        if(!tk.mdia)continue;
        const m=await table(tk.mdia);
        if(!m.hdlr||!['text','sbtl','subt','clcp'].includes(await text(m.hdlr.at+8,4)))continue;
        const t=await table((await table(m.minf)).stbl),description=t.stsd;
        if(parts.mvex||await field(description,4)!==1||await text(description.at+12,4)!=='tx3g'||t.ctts){
          unsupported=true;continue;
        }
        const lang=await field(m.mdhd,await field(m.mdhd,0,1)?32:20,2);
        const code=String.fromCharCode(...[10,5,0].map(k=>96+((lang>>k)&31)));
        const index=tracks.length;
        tracks.push({index,lang:/^[a-z]{3}$/.test(code)?code:'und',codec:'tx3g'});
        if(index===selection){
          const scale=await clockScale(m.mdhd);
          await samples(t,scale,await editOffset(tk.edts,scale,await clockScale(parts.mvhd)));
          return;
        }
      }
      return;
    }
  }

  // Matroska stores UTF-8 subtitles in BlockGroups with a duration.
  // Do not infer missing durations or flatten image-based subtitle tracks.
  async function vint(at,id=false){
    const lead=await uint(at,1);
    const n=Math.clz32(lead)-23;
    require(n>=1&&n<=(id?4:8));
    const buf=await bytes(at,n);
    let value=id?lead:lead&(255>>n),unbounded=!id&&value===(255>>n);
    for(let i=1;i<n;i++){
      value=value*256+buf[i];
      unbounded=unbounded&&buf[i]===255;
    }
    require(unbounded||Number.isSafeInteger(value));
    return {value:unbounded?null:value,n};
  }
  async function *elements(container){
    let pos=container.at;
    while(pos<container.end){
      require(--budget>=0);
      const id=await vint(pos,true),len=await vint(pos+id.n);
      const at=pos+id.n+len.n;
      require(len.value!==null||id.value===0x18538067);
      const end=len.value===null?container.end:at+len.value;
      require(end<=container.end&&at<=end);
      yield {id:id.value,at,end};
      pos=end;
    }
  }
  const number=async el=>await uint(el.at,el.end-el.at);
  const string=async el=>(await text(el.at,el.end-el.at)).replace(/\0+$/g,'');
  async function mkv(){
    let segment;
    for await(const section of elements({at:0,end:file.size})){
      if(section.id===0x18538067){segment=section;break}
    }
    if(!segment)return;
    let scale=1,trackNumber=null;
    for await(const root of elements(segment)){
      if(root.id===0x1549a966){
        for await(const info of elements(root))if(info.id===0x2ad7b1)scale=await number(info)/1e6;
      }else if(root.id===0x1654ae6b){
        for await(const entry of elements(root)){
          if(entry.id!==0xae)continue;
          let type,codec,num,lang='und',complex=false;
          for await(const item of elements(entry)){
            if(item.id===0x83)type=await number(item);
            if(item.id===0x86)codec=await string(item);
            if(item.id===0xd7)num=await number(item);
            if(item.id===0x22b59c||item.id===0x22b59d)lang=await string(item);
            if([0x6d80,0x23314f,0x56aa,0x537f].includes(item.id))complex=true;
          }
          if(type!==17)continue;
          if(!num||complex||codec!=='S_TEXT/UTF8'){unsupported=true;continue}
          const index=tracks.length;
          tracks.push({index,lang:lang.slice(0,30),codec:'UTF-8'});
          if(index===selection)trackNumber=num;
        }
        if(selection===null)return;
      }else if(root.id===0x1f43b675){
        if(selection===null)return;
        require(trackNumber!==null);
        let timestamp;
        for await(const group of elements(root)){
          if(group.id===0xe7)timestamp=await number(group);
          if(group.id===0xa3)require((await vint(group.at)).value!==trackNumber);
          if(group.id!==0xa0)continue;
          let block,duration;
          for await(const el of elements(group)){
            if(el.id===0xa1)block=el;
            if(el.id===0x9b)duration=await number(el);
          }
          if(!block)continue;
          const id=await vint(block.at);
          if(id.value!==trackNumber)continue;
          const ptr=block.at+id.n;
          require(duration>0&&timestamp!=null&&ptr+3<=block.end&&!(await uint(ptr+2,1)&6));
          const ticks=timestamp+(await uint(ptr,2)<<16>>16);
          emit(ticks*scale,(ticks+duration)*scale,await text(ptr+3,block.end-ptr-3));
        }
        progress(root.end,file.size);
      }
    }
  }

  if(mkvFile)await mkv();else await mp4();
  if(selection===null)return {tracks,unsupported};
  if(!rows.length)throw Error('emptyTrack');
  for(let i=1;i<rows.length;i++)require(rows[i].start>=rows[i-1].end);
  return {rows};
}
