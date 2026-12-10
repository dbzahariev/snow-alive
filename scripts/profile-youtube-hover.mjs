import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Public YouTube hover profiler. Uses a fresh headless profile, never a personal browser.
// node scripts/profile-youtube-hover.mjs label [content.js] [on|off] [buttons]
await mkdir('.benchmark', { recursive: true });
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'snowtab-bench-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--window-size=1280,800', '--force-device-scale-factor=1', 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
let socket;
let traceDone;
let sequence = 0;
const pending = new Map();
const keepAlive = setInterval(() => {}, 1000);
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), 30000);
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); },
      reject: error => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
try {
  let endpoint;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      endpoint = `ws://127.0.0.1:${port}${path}`;
      break;
    } catch { await delay(100); }
  }
  if (!endpoint) throw new Error('Chrome debug endpoint unavailable');
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if(message.method==='Tracing.tracingComplete'){traceDone?.(message.params);return;}
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  };
  socket.onclose = () => {
    for (const request of pending.values()) request.reject(new Error('Chrome debug connection closed'));
    pending.clear();
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };


  await call('Page.enable');
  await call('Page.navigate', {url:'https://www.youtube.com/watch?v=aqz-KE-bpKQ'});
  await delay(11000);
  await call('Page.bringToFront');
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Reject all')?.click()`);
  await delay(1500);
  await call('Runtime.evaluate',{expression:`document.querySelector('.ytp-play-button')?.click()`,userGesture:true});
  await delay(1500);
  const {frameTree} = await call('Page.getFrameTree');
  const {executionContextId} = await call('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'snowtab-test'});
  const isolated = async expression => {
    const r=await call('Runtime.evaluate',{expression,contextId:executionContextId,returnByValue:true,awaitPromise:true,userGesture:true});
    if(r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value;
  };
  const bundle=await readFile(process.argv[3]||'dist/content.js','utf8');


  const counters=String.raw`(()=>{
    globalThis.__snowStats={};globalThis.__snowPending=new Set();globalThis.__snowMaxPending=0;
    globalThis.__snowReset=()=>{__snowStats={queries:{},rects:0,styles:0,hits:0,clears:0,clips:0,writes:{},removes:{},maskBuilds:0,observers:[],resize:[],raf:0,rafCosts:[],gaps:[],last:0,maxPending:__snowPending.size};};__snowReset();
    const q=Document.prototype.querySelectorAll;Document.prototype.querySelectorAll=function(s){__snowStats.queries[s]=(__snowStats.queries[s]||0)+1;return q.call(this,s)};
    for(const [proto,key,counter] of [[Element.prototype,'getBoundingClientRect','rects'],[Document.prototype,'elementFromPoint','hits'],[CanvasRenderingContext2D.prototype,'clearRect','clears'],[CanvasRenderingContext2D.prototype,'clip','clips']]){const old=proto[key];proto[key]=function(...args){__snowStats[counter]++;if(counter==='clears'){const now=performance.now();if(__snowStats.last)__snowStats.gaps.push(now-__snowStats.last);__snowStats.last=now;}return old.apply(this,args)}}
    const style=getComputedStyle;globalThis.getComputedStyle=(...args)=>{__snowStats.styles++;return style(...args)};
    const round=Path2D.prototype.roundRect;Path2D.prototype.roundRect=function(...args){__snowStats.maskBuilds++;return round.apply(this,args)};
    const remove=CSSStyleDeclaration.prototype.removeProperty;CSSStyleDeclaration.prototype.removeProperty=function(k){__snowStats.removes[k]=(__snowStats.removes[k]||0)+1;return remove.call(this,k)};
    const prop=CSSStyleDeclaration.prototype.setProperty;CSSStyleDeclaration.prototype.setProperty=function(k,...args){__snowStats.writes[k]=(__snowStats.writes[k]||0)+1;return prop.call(this,k,...args)};
    const Native=MutationObserver;let index=0;globalThis.MutationObserver=class extends Native{constructor(cb){const id=index++;super((rs,o)=>{const a=__snowStats.observers[id]??={calls:0,records:0,ms:0,types:{}};a.calls++;a.records+=rs.length;for(const r of rs){const key=r.type+':'+r.attributeName+':'+(r.target.tagName||'text')+'.'+String(r.target.className||'').slice(0,100);a.types[key]=(a.types[key]||0)+1}const t=performance.now();try{cb(rs,o)}finally{a.ms+=performance.now()-t}})}};
    const Resize=ResizeObserver;let ri=0;globalThis.ResizeObserver=class extends Resize{constructor(cb){const id=ri++;super((rs,o)=>{__snowStats.resize[id]=(__snowStats.resize[id]||0)+1;cb(rs,o)})}};
    const raf=requestAnimationFrame,cancel=cancelAnimationFrame;globalThis.requestAnimationFrame=fn=>{let id=raf(t=>{__snowPending.delete(id);__snowStats.raf++;const start=performance.now();fn(t);__snowStats.rafCosts.push(performance.now()-start)});__snowPending.add(id);__snowStats.maxPending=Math.max(__snowStats.maxPending,__snowPending.size);return id};globalThis.cancelAnimationFrame=id=>{__snowPending.delete(id);cancel(id)};
  })();`;
  await isolated(counters+`globalThis.chrome={storage:{onChanged:{addListener(){},removeListener(){}}}};${bundle}\n//# sourceURL=snowtab-profile.js`);
  await call('Performance.enable');
  const results=[];
  const metric=async()=>Object.fromEntries((await call('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  for(const [label,options] of [['snow',{enabled:true,count:150,buttonSnow:process.argv[5]==='buttons',videoProtection:process.argv[4]!=='off'}]]){
    await isolated(`snowTab.update(${JSON.stringify(options)})`);await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:400,y:400});
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:450,y:500});
    await delay(1000);
    const targets=await evaluate(`(()=>{const sel=['#secondary a#thumbnail,#secondary a.ytLockupViewModelContentImage','ytd-watch-metadata button','ytd-menu-renderer button'];const a=[];for(const s of sel)for(const e of document.querySelectorAll(s)){const r=e.getBoundingClientRect();if(e.checkVisibility()&&r.width>20&&r.height>20&&r.top>60&&r.bottom<innerHeight&&r.left>=0&&r.right<innerWidth){a.push({selector:s,card:e.closest('yt-lockup-view-model,ytd-compact-video-renderer')?.tagName,x:r.x+r.width/2,y:r.y+r.height/2});if(a.filter(t=>t.selector===s).length>=3)break}}return a})()`);
    if(targets.filter(t=>t.selector==='#secondary a#thumbnail,#secondary a.ytLockupViewModelContentImage').length<2||targets.length<4){console.log('INVENTORY',JSON.stringify(await evaluate(`({links:[...document.querySelectorAll('a')].filter(e=>e.querySelector('img')&&e.checkVisibility()).map(e=>({html:e.outerHTML.slice(0,600),rect:e.getBoundingClientRect().toJSON()})).slice(0,20),text:document.body.innerText.slice(0,500)})`)));await writeFile('.benchmark/hover-inventory.png',Buffer.from((await call('Page.captureScreenshot')).data,'base64'));throw Error('Insufficient real hover targets '+JSON.stringify(targets));}
    console.log('TARGETS',JSON.stringify(targets));await isolated('__snowReset()');
    const before=await metric();const began=performance.now();
    await send('Tracing.start',{categories:'devtools.timeline,toplevel,blink.user_timing',transferMode:'ReturnAsStream'});
    for(let i=0;i<72;i++){const t=targets[Math.floor(i/6)%targets.length];await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:t.x+(i%3-1)*8,y:t.y+(i%2)*4});await delay(100);}
    const media=await evaluate(`({time:document.querySelector('video').currentTime,paused:document.querySelector('video').paused,ready:document.querySelector('video').readyState})`);
    assert.equal(media.paused, false, 'The main video must actually be playing');
    assert.ok(media.ready >= 2, 'The main video must have decoded media');
    const sampleMs=performance.now()-began;const after=await metric();const stats=await isolated('({...__snowStats,pending:__snowPending.size,hidden:document.hidden})');
    assert.equal(stats.maxPending, 1, 'Expected one animation loop');
    assert.ok(stats.clears / sampleMs * 1000 <= 60.1, 'Snow updates exceeded the 60 FPS cap');
    const finished=new Promise(resolve=>traceDone=resolve);await send('Tracing.end');const {stream}=await finished;let trace='';
    while(true){const part=await send('IO.read',{handle:stream});trace+=part.data;if(part.eof)break}await send('IO.close',{handle:stream});
    const events=JSON.parse(trace).traceEvents;const threads=events.filter(e=>e.name==='thread_name'&&e.args?.name==='CrRendererMain').map(e=>e.pid+':'+e.tid);const summary={};
    for(const e of events){if(e.ph!=='X'||!threads.includes(e.pid+':'+e.tid))continue;const a=summary[e.name]??={count:0,ms:0,long:0};a.count++;a.ms+=(e.dur||0)/1000;a.long+=(e.dur||0)>=50000}
    const result={label,targets,wallMs:sampleMs,stats,media,metrics:Object.fromEntries(['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration','LayoutCount','RecalcStyleCount'].map(k=>[k,after[k]-before[k]])),trace:summary};results.push(result);console.log(JSON.stringify({label,wallMs:sampleMs,stats:{...stats,rafCosts:undefined,gaps:undefined},media,trace:Object.fromEntries(['PrePaint','Layerize','Paint','UpdateLayoutTree','Layout','FireAnimationFrame','FunctionCall','ThreadControllerImpl::RunTask'].map(k=>[k,summary[k]]))}));
    await writeFile(`.benchmark/perf-${process.argv[2]||'youtube-hover'}-${label}.trace.json`,trace);
  }
  const protection=await isolated(`(()=>{const c=document.querySelector('#snowtab-canvas'),r=document.querySelector('#movie_player').getBoundingClientRect(),ctx=c.getContext('2d'),a=ctx.getImageData(Math.ceil(r.left+2),Math.ceil(r.top+2),Math.floor(r.width-4),Math.floor(r.height-4)).data;let pixels=0;for(let i=3;i<a.length;i+=4)pixels+=a[i]>0;return {pixels,state:snowTab.getState(),canvases:document.querySelectorAll('#snowtab-canvas').length,visibility:getComputedStyle(c).visibility}})()`);assert.equal(protection.canvases,1);assert.equal(protection.state.count,150);assert.equal(protection.visibility,'visible');if(process.argv[4]!=='off')assert.equal(protection.pixels,0,'Snow must not cover the main player');console.log('PROTECTION',JSON.stringify(protection));
  await writeFile(`.benchmark/perf-${process.argv[2]||'youtube-hover'}.json`,JSON.stringify({results,protection},null,2));
} finally { try { await send('Browser.close'); } catch {} socket?.close(); chrome.kill(); clearInterval(keepAlive); }
