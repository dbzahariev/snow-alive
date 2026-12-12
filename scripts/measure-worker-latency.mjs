import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Brief command-to-draw probe during real YouTube scrolling, using a temporary instrumented build.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/measure-worker-latency.mjs output.json');
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'snowtab-worker-smoke-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging',
  '--window-size=1280,800', '--force-device-scale-factor=1', 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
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


  const {cp,rm} = await import('node:fs/promises');
  const extensionDir=await mkdtemp(join(tmpdir(),'snowtab-latency-extension-'));
  try {
    await cp(join(process.cwd(),'dist'),extensionDir,{recursive:true});
    const hostPath=join(extensionDir,'snow-host.js'),workerPath=join(extensionDir,'snow-worker.js');
    await writeFile(hostPath, `window.addEventListener('message',event=>{if(event.data?.command?.probeSeq!==undefined)event.data.command.probeHostAt=performance.timeOrigin+performance.now();});\n` + await readFile(hostPath,'utf8'));
    await writeFile(workerPath, await readFile(workerPath,'utf8') + `
      let pendingProbe;
      const receive=self.onmessage;
      self.onmessage=event=>{
        if(event.data.probeSeq!==undefined){pendingProbe={seq:event.data.probeSeq,sent:event.data.probeSentAt,host:event.data.probeHostAt,received:performance.timeOrigin+performance.now()};}
        receive(event);
        if(event.data.type==='connect'){
          const port=event.data.port,receivePort=port.onmessage;
          port.onmessage=event=>{
            if(event.data.probeSeq!==undefined)pendingProbe={seq:event.data.probeSeq,sent:event.data.probeSentAt,received:performance.timeOrigin+performance.now()};
            receivePort(event);
          };
        }
      };
      const clear=OffscreenCanvasRenderingContext2D.prototype.clearRect;
      OffscreenCanvasRenderingContext2D.prototype.clearRect=function(...args){
        if(pendingProbe){self.postMessage({type:'latency',...pendingProbe,draw:performance.timeOrigin+performance.now()});pendingProbe=undefined;}
        return clear.apply(this,args);
      };
    `);
    const {id:extensionId}=await send('Extensions.loadUnpacked',{path:extensionDir});
    await call('Page.enable');
    await call('Page.navigate',{url:'https://www.youtube.com/watch?v=aqz-KE-bpKQ'});
    await delay(6000);
    const bundle=await readFile(new URL('../dist/content.js',import.meta.url),'utf8');
    await evaluate(`const NativeChannel=MessageChannel;globalThis.MessageChannel=class extends NativeChannel {constructor(){super();globalThis.probePort=this.port1;}};globalThis.chrome={runtime:{id:${JSON.stringify(extensionId)},getURL:path=>'chrome-extension://${extensionId}/'+path},storage:{onChanged:{addListener(){},removeListener(){}}}};`+bundle+`;snowTab.update({enabled:true,count:150});`);
    for(let i=0;i<50;i++){if(await evaluate(`document.getElementById('snowtab-canvas')?.dataset.renderer`))break;await delay(100);}
    const samples=await evaluate(`new Promise(resolve=>{
      const frame=document.getElementById('snowtab-canvas'),token=frame.src.split('#')[1];
      const samples=[];
      const receive=event=>{if(event.source===frame.contentWindow && event.data?.type==='latency')samples.push(event.data);};
      window.addEventListener('message',receive);
      let seq=0;
      function step(){window.scrollBy(0,30);const command={type:'surfaces',probeSeq:seq++,probeSentAt:performance.timeOrigin+performance.now()};if(globalThis.probePort)probePort.postMessage(command);else frame.contentWindow.postMessage({snowtab:token,command},'chrome-extension://${extensionId}');
      if(seq<12)requestAnimationFrame(step);else setTimeout(()=>{window.removeEventListener('message',receive);snowTab.update({enabled:false});resolve(samples);},300);}
      requestAnimationFrame(step);
    })`);
    const result=samples.map(s=>({seq:s.seq,transport:s.received-s.sent,workerToDraw:s.draw-s.received,total:s.draw-s.sent}));
    await writeFile(output,JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result,null,2));
  } finally {if(extensionDir.startsWith(join(tmpdir(),'snowtab-latency-extension-')))await rm(extensionDir,{recursive:true,force:true,maxRetries:3});}
} finally {
  clearInterval(keepAlive);
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ id: ++sequence, method: 'Browser.close' }));
    socket.close();
  }
  await delay(1000);
  chrome.kill();
  // Only the fresh, randomly named benchmark profile is eligible for cleanup.
  if (profile.startsWith(join(tmpdir(), 'snowtab-worker-smoke-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
