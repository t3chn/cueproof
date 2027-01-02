// Local delivery rehearsal. The disposable server offers only a link and the
// frozen HTML. The browser never sends a media file to the server. After the
// transfer we close the listener and open the received file in a fresh profile.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {createHash,randomBytes}=require('node:crypto');
const {once}=require('node:events'),{pipeline}=require('node:stream/promises');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const pw=require('../../target/desktop/pw-new/node_modules/playwright-core');

async function digest(file){
  const hash=createHash('sha256');
  for await(const chunk of fs.createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
async function test(){
  const src=path.resolve(process.env.CUEPROOF_WEB);
  const qa=path.resolve(process.env.CUEPROOF_QA_DIR);
  fs.mkdirSync(qa,{recursive:true});
  const proof={digest:await digest(src),size:fs.statSync(src).size,requests:[],external:[]};
  assert.equal(proof.digest,JSON.parse(fs.readFileSync(src.replace(/\.html$/,'.json'))).sha256);
  const dir=fs.mkdtempSync(path.join(qa,'download-'));
  const temp=path.join(dir,'Cueproof Web.html');
  const prefix='/'+randomBytes(20).toString('hex')+'/';
  let host;
  const server=http.createServer((req,res)=>{
    const fail=()=>{res.writeHead(404);res.end()};
    if(req.method!=='GET'||req.headers.host!==host||!req.url.startsWith(prefix))return fail();
    const route=req.url.slice(prefix.length);
    if(!['','file'].includes(route))return fail();
    proof.requests.push(route);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','text/html; charset=utf-8');
    if(!route)return res.end('<!doctype html><link rel="icon" href="data:,"><a href="file">Download</a>');
    res.setHeader('Content-Disposition','attachment; filename="Cueproof Web.html"');
    res.setHeader('Content-Length',proof.size);
    pipeline(fs.createReadStream(src),res).catch(()=>{proof.interrupted=true});
  });
  let browser,received;
  try{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    host='127.0.0.1:'+server.address().port;
    browser=await pw.chromium.launch({channel:'chrome',downloadsPath:dir});
    proof.browser=browser.version();
    const ctx=await browser.newContext({acceptDownloads:true});
    ctx.on('request',r=>{if(!r.url().startsWith('http://'+host+prefix))proof.external.push(r.method())});
    const p=await ctx.newPage();
    await p.goto('http://'+host+prefix);
    const wait=p.waitForEvent('download');
    await p.getByRole('link').click();
    const transfer=await wait;
    assert.equal(transfer.suggestedFilename(),path.basename(temp));
    assert.equal(await transfer.failure(),null);
    const file=await transfer.path();
    // Keep the original inode and any attributes the browser attached.
    assert.equal(path.dirname(file),dir);
    received=file;
    if(file!==temp)fs.linkSync(file,temp);
    await browser.close();
    browser=null;
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    assert.ok(!server.listening);
    proof.serverClosed=true;
    assert.deepEqual(proof.requests,['','file']);
    assert.deepEqual(proof.external,[]);
    assert.ok(!proof.interrupted);
    proof.received=await digest(temp);
    assert.equal(proof.received,proof.digest);
    if(process.platform==='darwin'){
      const names=spawnSync('/usr/bin/xattr',[temp],{encoding:'utf8'});
      proof.macQuarantine=names.status===0?names.stdout.trim().split('\n').includes('com.apple.quarantine'):null;
    }
    process.env.CUEPROOF_WEB=temp;
    const {session}=require('./session.cjs');
    await session(async p=>{
      await p.click('#hearDemo');
      await p.waitForSelector('#notes .finding',{timeout:90000});
      assert.equal(await p.locator('#notes .finding').count(),3);
      const live=await p.evaluate(()=>window.runs.map(r=>r.words.length));
      assert.equal(live.length,1);
      assert.ok(live[0]>0);
      proof.words=live[0];
    });
    assert.equal(proof.digest,await digest(src));
    proof.pass=true;
  }finally{
    if(browser)await browser.close();
    if(server.listening){server.closeAllConnections();server.close()}
    if(received&&received!==temp&&fs.existsSync(received)){
      assert.equal(fs.lstatSync(received).ino,fs.lstatSync(temp).ino);
      fs.unlinkSync(received);
    }
    fs.rmSync(temp,{force:true});
    fs.rmdirSync(dir);
    proof.cleaned=!fs.existsSync(dir);
    fs.writeFileSync(path.join(qa,'delivery.json'),JSON.stringify(proof,null,2)+'\n');
  }
  console.log('Local download and offline audit',proof);
}
test().catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1});
