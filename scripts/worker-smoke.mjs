import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Dedicated headless Chrome: no user profile, extensions, sites, or network requests.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/benchmark.mjs output.json');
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

  await send('Target.setDiscoverTargets',{discover:true});
  const {id:extensionId} = await send('Extensions.loadUnpacked', {path: process.cwd() + '/dist'});
  assert.equal(extensionId, 'bchlffakhgapadbcncaoggaogboaaghm');
  const {createServer} = await import('node:http');
  const server = createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<body style="background:#172033"><button style="position:absolute;top:200px;left:100px;width:200px;height:40px;border-radius:20px">Button</button><video style="position:absolute;top:300px;left:450px;width:300px;height:180px"></video></body>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
  await call('Page.enable');
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  await delay(300);
  const bundle = await readFile(new URL('../dist/content.js', import.meta.url),'utf8');
  await evaluate(`globalThis.chrome = {runtime:{id:${JSON.stringify(extensionId)},getURL:path=>'chrome-extension://${extensionId}/'+path},storage:{onChanged:{addListener(){},removeListener(){}}}};` + bundle + ';snowTab.update({enabled:true,count:150});');
  let renderer;
  for(let i=0;i<50;i++) {
    renderer = await evaluate(`document.getElementById('snowtab-canvas')?.dataset.renderer`);
    if(renderer) break;
    await delay(100);
  }
  assert.equal(renderer,'worker-offscreen-2d');
  const targets = (await send('Target.getTargets')).targetInfos;
  const host = targets.find(t=>t.type==='iframe' && t.url.startsWith(`chrome-extension://${extensionId}/snow-host.html`));
  const worker = targets.find(t=>t.type==='worker' && t.parentId===host?.targetId);
  assert.ok(worker, 'Dedicated extension Worker must exist: ' + JSON.stringify(targets));
  const inspect = () => evaluate(`new Promise(resolve=>{
   const frame = document.getElementById('snowtab-canvas');
   const token = frame.src.split('#')[1];
   const receive = event=>{if(event.source===frame.contentWindow && event.data?.snowtab===token && event.data.type==='stats') {window.removeEventListener('message',receive);resolve(event.data);}};
   window.addEventListener('message',receive);
   frame.contentWindow.postMessage({snowtab:token,command:{type:'inspect'}}, 'chrome-extension://${extensionId}');
  })`);
  await delay(150);
  const first = await inspect();
  await delay(150);
  const drawing = await inspect();
  assert.equal(drawing.thread,'DedicatedWorkerGlobalScope');
  assert.equal(drawing.context,'OffscreenCanvasRenderingContext2D');
  assert.equal(drawing.buttonContext,'OffscreenCanvasRenderingContext2D');
  assert.ok(drawing.buttonLayerFrames > first.buttonLayerFrames);
  assert.ok(drawing.renderedFrames > first.renderedFrames);
  assert.ok(drawing.elapsed > first.elapsed);
  await evaluate('snowTab.update({count:10,buttonSnow:false,videoProtection:false,fullscreenSnow:true})');
  assert.equal((await evaluate('snowTab.getState()')).count,10);
  const beforeFullscreen = await inspect();
  await evaluate(`document.body.requestFullscreen()`);
  await evaluate(`snowTab.update({fullscreenSnow:true})`);
  await delay(100);
  const inFullscreen = await inspect();
  assert.ok(inFullscreen.renderedFrames >= beforeFullscreen.renderedFrames);
  assert.ok((await send('Target.getTargets')).targetInfos.some(t=>t.targetId===worker.targetId), 'Fullscreen must retain the same Worker');
  await evaluate('document.exitFullscreen()');
  await delay(100);
  const afterFullscreen = await inspect();
  assert.ok(afterFullscreen.elapsed >= inFullscreen.elapsed);
  assert.ok((await send('Target.getTargets')).targetInfos.some(t=>t.targetId===worker.targetId));

  await evaluate('snowTab.update({enabled:false})');
  await delay(100);
  assert.equal(await evaluate("document.getElementById('snowtab-canvas')"),null);
  assert.ok(!(await send('Target.getTargets')).targetInfos.some(t=>t.targetId===worker.targetId));
  const result={extensionId,renderer,dedicatedWorker:true,workerHasDOM:false,...drawing,terminatedOnStop:true,fullscreenRetainedWorker:true};
  await writeFile(output,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
  } finally {server.close();}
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
