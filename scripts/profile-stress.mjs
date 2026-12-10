import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Headed hardware-accelerated Chrome; unchanged local stress site; isolated production content bundle.
// node scripts/profile-stress.mjs before|after [button,video,comment,image] [profile]
await mkdir('.benchmark', { recursive: true });
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'snowtab-bench-'));
const chrome = spawn(chromePath, [
  '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--window-size=1280,800', '--force-device-scale-factor=1', 'about:blank',
], { windowsHide: false, stdio: 'ignore' });
let server;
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



  const sitePath='C:/projects/SnowTab-Stress-Test/index.html';
  const site=await readFile(sitePath);const bundle=await readFile('dist/content.js','utf8');
  const siteHash=createHash('sha256').update(site).digest('hex');
  server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(site)});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}/`;
  const info=await send('SystemInfo.getInfo');
  const gpu={renderer:info.gpu.auxAttributes.glRenderer,features:info.gpu.featureStatus};
  assert.ok(!/SwiftShader|Basic Render/i.test(gpu.renderer),'Hardware GPU renderer required');
  assert.equal(gpu.features.gpu_compositing,'enabled');assert.equal(gpu.features['2d_canvas'],'enabled');
  const meta={gpu,version:await send('Browser.getVersion'),siteHash,bundleHash:createHash('sha256').update(bundle).digest('hex'),url};
  console.log('ENVIRONMENT',JSON.stringify(meta));
  await call('Page.enable');await call('Performance.enable');
  const results=[];
  const scenarios=(process.argv[3]||'button,video,comment,image').split(',');
  for(const scenario of scenarios)for(const enabled of ['profile','snow'].includes(process.argv[4])?[true]:[false,true]){
    await call('Page.navigate',{url});await call('Page.bringToFront');await delay(700);
    const {frameTree}=await call('Page.getFrameTree');
    const {executionContextId}=await call('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'snowtab-stress'});
    const isolated=async expression=>{const r=await call('Runtime.evaluate',{expression,contextId:executionContextId,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    if(enabled&&process.argv[4]!=='profile')await isolated(`(()=>{
      globalThis.paintTimes=[];globalThis.hiddenWrites=0;globalThis.maxPending=0;const pending=new Set();
      const clear=CanvasRenderingContext2D.prototype.clearRect;CanvasRenderingContext2D.prototype.clearRect=function(...args){paintTimes.push(performance.now());return clear.apply(this,args)};
      const raf=requestAnimationFrame,cancel=cancelAnimationFrame;globalThis.requestAnimationFrame=fn=>{let id=raf(t=>{pending.delete(id);fn(t)});pending.add(id);maxPending=Math.max(maxPending,pending.size);return id};globalThis.cancelAnimationFrame=id=>{pending.delete(id);cancel(id)};
      const set=CSSStyleDeclaration.prototype.setProperty;CSSStyleDeclaration.prototype.setProperty=function(k,v,...args){if(k==='visibility'&&v==='hidden')hiddenWrites++;return set.call(this,k,v,...args)};
    })()`);
    if(enabled&&process.argv[4]==='profile')await isolated(`(()=>{
      globalThis.operations={};
      function wrap(proto,key){const old=proto[key];proto[key]=function(...args){const s=operations[key]??={calls:0,ms:0};s.calls++;const t=performance.now();try{return old.apply(this,args)}finally{s.ms+=performance.now()-t}}}
      wrap(Document.prototype,'elementFromPoint');wrap(Element.prototype,'getBoundingClientRect');wrap(Element.prototype,'checkVisibility');wrap(CanvasRenderingContext2D.prototype,'clip');
      wrap(Range.prototype,'getClientRects');wrap(Node.prototype,'contains');
      const style=getComputedStyle;globalThis.getComputedStyle=(...args)=>{const s=operations.getComputedStyle??={calls:0,ms:0};s.calls++;const t=performance.now();try{return style(...args)}finally{s.ms+=performance.now()-t}};
    })()`);
    if(enabled)await isolated(`globalThis.chrome={storage:{onChanged:{addListener(){},removeListener(){}}}};${bundle}\n//# sourceURL=snowtab-stress.js`);
    const state=enabled?await isolated('snowTab.update({enabled:true,count:150,buttonSnow:true,videoProtection:true,fullscreenSnow:true})'):null;
    if(enabled)assert.equal(state.count,150);
    if(enabled)assert.ok(state.buttonSnow&&state.videoProtection&&state.fullscreenSnow);
    const rate=scenario==='video'?2:20;
    await evaluate(`document.getElementById('mode').value=${JSON.stringify(scenario)};document.getElementById('rate').value=${rate};document.getElementById('start').click()`);
    const began=await evaluate('started');
    const before=(await call('Performance.getMetrics')).metrics;
    console.log('START',JSON.stringify({scenario,rate,enabled,state}));
    if(process.argv[4]==='profile'&&enabled){await call('Profiler.enable');await call('Profiler.start');}
    await delay(31000);
    const result=await evaluate('({result,active,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},visibility:document.visibilityState})');
    assert.equal(result.active,false);assert.equal(result.visibility,'visible');assert.ok(result.result.elapsedSeconds>=30);
    const after=(await call('Performance.getMetrics')).metrics;
    const metrics=Object.fromEntries(['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration','LayoutCount','RecalcStyleCount','JSHeapUsedSize'].map(k=>[k,(after.find(m=>m.name===k)?.value||0)-(before.find(m=>m.name===k)?.value||0)]));
    if(process.argv[4]==='profile'&&enabled){const {profile:cpu}=await call('Profiler.stop');await writeFile(`.benchmark/stress-${process.argv[2]}-${scenario}.cpuprofile`,JSON.stringify(cpu));}
    const row={...result.result,enabled,state,viewport:result.viewport,metrics,
      ...(process.argv[4]==='profile'?{operations:await isolated('operations')}: enabled?{snow:await isolated(`(()=>{const a=paintTimes.filter(t=>t>=${began}&&t<${began}+30000),g=a.slice(1).map((t,i)=>t-a[i]).sort((a,b)=>a-b);return {fps:a.length/30,p95ms:g[Math.ceil(g.length*.95)-1],maxGapMs:Math.max(...g),maxPending,hiddenWrites,canvasCount:document.querySelectorAll('#snowtab-canvas').length}})()`)}: {})};results.push(row);
    if(row.snow){assert.ok(row.snow.fps<=60.1);assert.equal(row.snow.maxPending,1);assert.equal(row.snow.hiddenWrites,0);assert.equal(row.snow.canvasCount,1);}
    console.log('RESULT',JSON.stringify(row));
    await writeFile(`.benchmark/stress-${process.argv[2]||'before'}.json`,JSON.stringify({meta,results},null,2));
  }
  assert.equal(createHash('sha256').update(await readFile(sitePath)).digest('hex'),siteHash,'Stress site must remain unchanged');
} finally {try{await send('Browser.close')}catch{}socket?.close();chrome.kill();server?.close();clearInterval(keepAlive)}
