import { createServer } from 'node:http';
import { transformWithOxc } from 'vite';
import { resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Dedicated headless Chrome: no user profile, extensions, sites, or network requests.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/render-tree-snow.mjs output-prefix');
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
  const transformed=await transformWithOxc(await readFile('src/trees.ts','utf8'),'trees.ts');
  const states=[];
  await call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port});
  await delay(200);
  for(const scale of [1,4]){
    const workerSource=`self.onerror=(message,url,line,column,error)=>self.postMessage({error:String(message),stack:error?.stack,line,column});\n`+transformed.code+`
self.onmessage=({data})=>{
 const ctx=data.canvas.getContext('2d'),scale=data.scale,width=1200/scale,height=560/scale;
 ctx.scale(scale,scale);ctx.fillStyle='#172033';ctx.fillRect(0,0,width,height);
 ctx.fillStyle='#e7f1f8';ctx.fillRect(0,height-30,width,30);
 const trees=createTrees();trees.enable(true);trees.layout(width,height,0.5,()=>30);
 for(const tree of trees.inspect().trees)for(let i=0;i<600;i++){
   trees.land(-1000,height,tree.x+tree.size*0.16,3,10);
   trees.land(-1000,height,tree.x,3,10);
 }
 trees.draw(ctx,0,height,()=>30,()=>{});
 self.postMessage(trees.inspect());
};`;
    const state=await evaluate(`new Promise((resolve,reject)=>{
 document.body.style.cssText='margin:0;background:#172033';document.body.innerHTML='<canvas width="1200" height="560"></canvas>';
 const canvas=document.querySelector('canvas'),offscreen=canvas.transferControlToOffscreen();
 const worker=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}],{type:'text/javascript'})),{type:'module'});
 worker.onerror=e=>reject(Error(JSON.stringify({message:e.message,filename:e.filename,line:e.lineno,column:e.colno})));window.visualWorker=worker;worker.onmessage=e=>{if(e.data.error)reject(Error(JSON.stringify(e.data)));else resolve(e.data);};
 worker.postMessage({canvas:offscreen,scale:${scale}},[offscreen]);
})`);
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const png=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile(output+(scale===1?'-normal.png':'-detail.png'),Buffer.from(png.data,'base64'));
    states.push({scale,...state});
    await evaluate('window.visualWorker.terminate()');
  }
  await writeFile(output+'.json',JSON.stringify(states,null,2));
  console.log(JSON.stringify({screenshots:[output+'-normal.png',output+'-detail.png'],states:states.map(s=>({scale:s.scale,trees:s.trees.length,snow:s.trees.map(t=>[t.snow,t.tipSnow])}))}));
} finally {
  clearInterval(keepAlive);server.close();
  try {if(socket?.readyState===WebSocket.OPEN)await send('Browser.close');}catch{}
  socket?.close();chrome.kill();
  await delay(500);
  if(resolve(profile).startsWith(resolve(tmpdir())+sep))await rm(profile,{recursive:true,force:true,maxRetries:4}).catch(()=>{});
}
