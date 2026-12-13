import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Dedicated headless Chrome: no user profile, extensions, sites, or network requests.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/validate-snow-dust.mjs output-prefix');
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'snowtab-worker-smoke-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging',
  '--window-size=1280,800', '--force-device-scale-factor=1', 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
const server=createServer((request,response)=>{response.setHeader('Content-Type','text/html');response.end('<!doctype html><body></body>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let socket;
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
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture:true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };

  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride',{width:1200,height:560,deviceScaleFactor:1,mobile:false});
  const renderer=await readFile('dist/snow-worker.js','utf8');
  const workerSource=`let callback,time=0;
self.requestAnimationFrame=fn=>{callback=fn;return 1};self.cancelAnimationFrame=()=>{callback=undefined};
let seed=42;Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
`+renderer+`
const receive=self.onmessage,post=self.postMessage.bind(self);
self.onmessage=event=>{
 if(event.data.type==='tick'){for(let i=0;i<event.data.frames;i++){const fn=callback;callback=undefined;fn?.(time);time+=1000/60;}receive({data:{type:'inspect'}});}
 else if(event.data.type==='benchmark-step'){
  const fn=callback;callback=undefined;const before=performance.now();fn?.(time);const cost=performance.now()-before;time+=1000/60;
  post({type:'benchmark-step-result',cost});
 }
 else receive(event);
};`;
  await call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port});await delay(200);
  async function start(dust=true,rate=3){
   await evaluate(`window.visualWorker?.terminate()`);
   await evaluate(`new Promise((resolve,reject)=>{
 document.body.style.cssText='margin:0;background:#172033;overflow:hidden';document.body.innerHTML='<canvas style="display:block" width="1200" height="560"></canvas><canvas id="buttons" style="position:absolute;inset:0" width="1200" height="560"></canvas>';
 const canvas=document.querySelector('canvas'),offscreen=canvas.transferControlToOffscreen(),buttonCanvas=document.querySelector('#buttons').transferControlToOffscreen();
 const worker=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}],{type:'text/javascript'})),{type:'module'});window.visualWorker=worker;
 worker.onerror=e=>reject(Error(e.message));worker.onmessage=e=>{if(e.data.type==='error')reject(Error(e.data.message));if(e.data.type==='started')resolve(true);};
 worker.postMessage({type:'init',canvas:offscreen,buttonCanvas,width:1200,height:560,ratio:1,count:150,accumulationSpeed:${rate},visible:true,realisticSnow:true,winterScenery:true,interactiveTrees:true,autoBlizzard:false,dynamicWeather:false,snowDust:${dust}},[offscreen,buttonCanvas]);
})`);
  }
  const command=async message=>evaluate(`window.visualWorker.postMessage(${JSON.stringify(message)})`);
  const tick=async frames=>evaluate(`new Promise((resolve,reject)=>{window.visualWorker.onmessage=e=>{if(e.data.type==='stats')resolve(e.data);if(e.data.type==='error')reject(Error(e.data.message));};window.visualWorker.postMessage({type:'tick',frames:${frames}});})`);
  const states=[];
  async function capture(name,state){
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const png=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile(output+'-'+name+'.png',Buffer.from(png.data,'base64'));
    states.push({name,weather:state.weather,dust:state.snowDust,trees:state.treeState,floor:state.floor,blizzard:state.blizzard});
  }
  async function until(stage,minTime=2){
    let state;for(let i=0;i<400;i++){state=await tick(15);if(state.weather.stage===stage && state.weather.time>=minTime)return state;}
    throw Error('Weather state not reached');
  }
  if(!process.argv.includes('--performance-only')){
  await start(true,0);await command({type:'weather',enabled:true});
  let state=await until(2);assert.equal(state.snowDust.count,0);await capture('no-snow-gust',state);
  await start(true,3);await tick(60);await command({type:'accumulation',speed:0});await command({type:'weather',enabled:true});
  state=await until(1,3);await capture('low-snow-moderate',state);
  await start(true,3);await tick(3600);await command({type:'accumulation',speed:0});await command({type:'weather',enabled:true});
  state=await tick(180);assert.equal(state.snowDust.count,0);await capture('calm',state);
  state=await until(1,3);assert.ok(state.snowDust.drawn>0);await capture('moderate',state);
  state=await until(2,2.4);assert.ok(state.snowDust.drawn>0);await capture('gust',state);
  await command({type:'dust',enabled:false});state=await tick(130);assert.equal(state.snowDust.count,0);await capture('off',state);
  await command({type:'dust',enabled:true});await command({type:'blizzard'});
  state=await tick(240);await capture('blizzard',state);const peak=state.snowDust.drawn;
  state=await tick(420);await capture('eroded',state);assert.ok(state.snowDust.drawn<peak);
  state=await tick(212);assert.equal(state.snowDust.drawn,0);await capture('cleared',state);
  }
  const previous=process.argv.includes('--performance-only')?JSON.parse(await readFile(output+'.json','utf8')):undefined;
  if(previous)states.push(...previous.states);
  const samples=[];
  for(const order of [[false,true],[true,false]]){
    const pair=await evaluate(`(async()=>{
      window.visualWorker?.terminate();document.body.innerHTML='';
      const source=${JSON.stringify(workerSource)};
      const ask=(worker,message,type='stats')=>new Promise((resolve,reject)=>{worker.onmessage=e=>{if(e.data.type===type)resolve(e.data);if(e.data.type==='error')reject(Error(e.data.message));};worker.postMessage(message);});
      const scenes=[];
      for(const enabled of ${JSON.stringify(order)}){
        const canvas=document.createElement('canvas'),buttons=document.createElement('canvas');canvas.width=buttons.width=1200;canvas.height=buttons.height=560;
        canvas.style.cssText=buttons.style.cssText='position:absolute;inset:0';document.body.append(canvas,buttons);
        const offscreen=canvas.transferControlToOffscreen(),buttonCanvas=buttons.transferControlToOffscreen();
        const worker=new Worker(URL.createObjectURL(new Blob([source],{type:'text/javascript'})),{type:'module'});
        const ready=new Promise((resolve,reject)=>{worker.onmessage=e=>{if(e.data.type==='started')resolve(true);if(e.data.type==='error')reject(Error(e.data.message));};});
        worker.postMessage({type:'init',canvas:offscreen,buttonCanvas,width:1200,height:560,ratio:1,count:150,accumulationSpeed:3,visible:true,realisticSnow:true,winterScenery:true,interactiveTrees:true,autoBlizzard:false,dynamicWeather:false,snowDust:enabled},[offscreen,buttonCanvas]);await ready;
        const surface={id:1,left:620,right:820,top:470,bottom:500,samples:Array.from({length:33},(_,i)=>({x:620+i*200/32,base:470,ceiling:8,target:0,depth:0,exposed:true})),outside:[['rect',[0,0,1200,560]],['rect',[620,470,200,30]]],bounds:[['rect',[620,450,200,20]]],masks:[]};
        const video={...surface,id:2,left:50,right:290,top:100,bottom:260,samples:Array.from({length:33},(_,i)=>({x:50+i*240/32,base:100,ceiling:8,target:0,depth:0,exposed:true})),outside:[['rect',[0,0,1200,560]],['rect',[50,100,240,160]]],bounds:[['rect',[50,80,240,20]]]};
        worker.postMessage({type:'surfaces',buttons:[surface],videos:[video]});await ask(worker,{type:'tick',frames:3600});
        worker.postMessage({type:'weather',enabled:true});worker.postMessage({type:'auto-blizzard',enabled:true});worker.postMessage({type:'blizzard'});
        const initial=await ask(worker,{type:'tick',frames:210});scenes.push({worker,enabled,costs:[],initial});
      }
      const count=132,start=performance.now(),gaps=[];let last=start;
      for(let i=0;i<count;i++){
        const due=start+i*1000/60;await new Promise(resolve=>setTimeout(resolve,Math.max(0,due-performance.now())));
        const now=performance.now();if(i)gaps.push(now-last);last=now;
        const frames=await Promise.all(scenes.map(s=>ask(s.worker,{type:'benchmark-step'},'benchmark-step-result')));
        frames.forEach((f,j)=>scenes[j].costs.push(f.cost));
      }
      const elapsed=last-start;gaps.sort((a,b)=>a-b);const results=[];
      for(const scene of scenes){const stats=await ask(scene.worker,{type:'inspect'});scene.costs.sort((a,b)=>a-b);
        results.push({enabled:scene.enabled,frames:count,elapsed,renderedFPS:(stats.renderedFrames-scene.initial.renderedFrames-1)*1000/elapsed,callbackFPS:(count-1)*1000/elapsed,
          meanMs:scene.costs.reduce((a,b)=>a+b,0)/count,p95Ms:scene.costs[Math.floor(count*.95)],p99Ms:scene.costs[Math.floor(count*.99)],p95GapMs:gaps[Math.floor(gaps.length*.95)],
          dust:stats.snowDust,storm:stats.blizzard,particles:stats.particles});scene.worker.terminate();}
      return results;
    })()`);
    samples.push(...pair);
  }
  const summary=enabled=>{
    const rows=samples.filter(s=>s.enabled===enabled),mean=key=>rows.reduce((sum,s)=>sum+s[key],0)/rows.length;
    return {meanMs:mean('meanMs'),p95Ms:mean('p95Ms'),p99Ms:mean('p99Ms'),renderedFPS:mean('renderedFPS'),callbackFPS:mean('callbackFPS'),p95GapMs:mean('p95GapMs')};
  };
  const off=summary(false),on=summary(true);
  await writeFile(output+'.json',JSON.stringify({states,samples,initialUnpairedSamples:previous?.samples,summary:{off,on,deltaMeanMs:on.meanMs-off.meanMs,deltaFPS:on.renderedFPS-off.renderedFPS}},null,2));
  assert.ok(samples.every(s=>s.particles===150 && s.dust.count<=96));
  assert.ok(samples.filter(s=>s.enabled).every(s=>s.dust.drawn>0),'performance sample exercises active dust');
  assert.ok(on.p95Ms<16.67 && on.renderedFPS>=off.renderedFPS-3,'no material frame-time regression');
  console.log(JSON.stringify({visuals:states.map(({name,dust})=>({name,dust})),performance:{off,on,deltaMeanMs:on.meanMs-off.meanMs,deltaFPS:on.renderedFPS-off.renderedFPS}}));
  await evaluate('window.visualWorker?.terminate()');

} finally {
  clearInterval(keepAlive);server.close();
  try {if(socket?.readyState===WebSocket.OPEN)await send('Browser.close');}catch{}
  socket?.close();chrome.kill();
  await delay(500);
  if(resolve(profile).startsWith(resolve(tmpdir())+sep))await rm(profile,{recursive:true,force:true,maxRetries:4}).catch(()=>{});
}
