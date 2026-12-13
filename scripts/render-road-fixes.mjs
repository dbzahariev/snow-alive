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
if (!output) throw new Error('Usage: node scripts/render-road-fixes.mjs output-prefix');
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
  const workerSource=`let callback,time=0;self.requestAnimationFrame=fn=>{callback=fn;return 1};self.cancelAnimationFrame=()=>{callback=undefined};
let seed=42;Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
`+renderer+`
const receive=self.onmessage;self.onmessage=event=>{
 if(event.data.type==='tick'){for(let i=0;i<event.data.frames;i++){const fn=callback;callback=undefined;fn?.(time);time+=1000/60;}receive({data:{type:'inspect'}});}
 else receive(event);
};`;
  await call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port});await delay(200);
  await evaluate(`new Promise((resolve,reject)=>{
 document.body.style.cssText='margin:0;background:#172033;overflow:hidden';document.body.innerHTML='<canvas style="display:block" width="1200" height="560"></canvas><canvas id="buttons" style="position:absolute;inset:0" width="1200" height="560"></canvas>';
 const canvas=document.querySelector('canvas'),offscreen=canvas.transferControlToOffscreen(),buttonCanvas=document.querySelector('#buttons').transferControlToOffscreen();
 const worker=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}],{type:'text/javascript'})),{type:'module'});window.visualWorker=worker;
 worker.onerror=e=>reject(Error(e.message));worker.onmessage=e=>{if(e.data.type==='error')reject(Error(e.data.message));if(e.data.type==='started')resolve(true);};
 worker.postMessage({type:'init',canvas:offscreen,buttonCanvas,width:1200,height:560,ratio:1,count:150,accumulationSpeed:3,visible:true,realisticSnow:true,winterScenery:true,interactiveTrees:true,autoBlizzard:false,dynamicWeather:false},[offscreen,buttonCanvas]);
})`);
  const command=async message=>evaluate(`window.visualWorker.postMessage(${JSON.stringify(message)})`);
  const tick=async frames=>evaluate(`new Promise((resolve,reject)=>{window.visualWorker.onmessage=e=>{if(e.data.type==='stats')resolve(e.data);if(e.data.type==='error')reject(Error(e.data.message));};window.visualWorker.postMessage({type:'tick',frames:${frames}});})`);
  const states=[];
  async function capture(name,state){
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const png=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile(output+'-'+name+'.png',Buffer.from(png.data,'base64'));states.push({name,weather:state.weather,trees:state.treeState,floor:state.floor,blizzard:state.blizzard});
  }
  await capture('empty',await tick(1));
  await capture('initial',await tick(60));
  await capture('partial',await tick(240));
  await capture('mature',await tick(5700));
  const surface={id:1,left:0,right:1200,top:548,bottom:560,
    samples:Array.from({length:33},(_,i)=>({x:i*1200/32,base:548,ceiling:12,target:0,depth:0,exposed:true})),
    outside:[['rect',[0,0,1200,560]],['rect',[0,548,1200,12]]],bounds:[['rect',[0,500,1200,48]]],masks:[]};
  await command({type:'surfaces',buttons:[surface]});await tick(3600);
  await command({type:'accumulation',speed:0});
  await capture('button-snow-masked',await tick(1));
  const detail=await call('Page.captureScreenshot',{format:'png',clip:{x:850,y:510,width:200,height:50,scale:3}});
  await writeFile(output+'-boundary-detail.png',Buffer.from(detail.data,'base64'));
  await command({type:'scenery',winterScenery:false});await capture('unmasked-comparison',await tick(1));
  await writeFile(output+'.json',JSON.stringify(states,null,2));
  console.log(JSON.stringify(states.map(({name,weather,trees,blizzard})=>({name,weather,trees:trees.trees.length,clumps:trees.powder,blizzard:blizzard.active}))));
  await evaluate('window.visualWorker.terminate()');

} finally {
  clearInterval(keepAlive);server.close();
  try {if(socket?.readyState===WebSocket.OPEN)await send('Browser.close');}catch{}
  socket?.close();chrome.kill();
  await delay(500);
  if(resolve(profile).startsWith(resolve(tmpdir())+sep))await rm(profile,{recursive:true,force:true,maxRetries:4}).catch(()=>{});
}
