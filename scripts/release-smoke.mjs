import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Dedicated headless Chrome: no user profile, extensions, sites, or network requests.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/release-smoke.mjs output.json');
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'snowtab-worker-smoke-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging',
  '--window-size=1280,800', '--force-device-scale-factor=1', 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
let socket;
let sequence = 0;
const network=[],exceptions=[];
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
    if(message.method==='Network.requestWillBeSent')network.push(message.params.request.url);
    if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params.exceptionDetails.text);
    if(message.method==='Target.attachedToTarget'){
      void send('Network.enable',{},message.params.sessionId).catch(()=>{});
      void send('Runtime.enable',{},message.params.sessionId).catch(()=>{});
      void send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true},message.params.sessionId).catch(()=>{});
    }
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
  await call('Network.enable');await call('Runtime.enable');
  await call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true});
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
  await evaluate(`globalThis.chrome = {runtime:{id:${JSON.stringify(extensionId)},sendMessage:async()=>{},getURL:path=>'chrome-extension://${extensionId}/'+path},storage:{onChanged:{addListener(){},removeListener(){}}}};` + bundle + ';snowTab.update({enabled:true,count:150});');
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
  assert.equal(extensionId,'bchlffakhgapadbcncaoggaogboaaghm','approved extension ID unchanged');
  const screen1=(await call('Page.captureScreenshot',{format:'png'})).data;await delay(350);
  const screen2=(await call('Page.captureScreenshot',{format:'png'})).data;assert.notEqual(screen1,screen2,'production snowfall animates');
  const defaults=await evaluate('snowTab.getState()');assert.equal(defaults.accumulationSpeed,1);assert.equal(defaults.snowDust,false);assert.equal(defaults.videoProtection,true);
  const duplicateInspection=await evaluate(`new Promise(resolve=>{
    const frame=document.getElementById('snowtab-canvas'),token=frame.src.split('#')[1];let found=false;
    const receive=event=>{if(event.source===frame.contentWindow && event.data?.type==='stats')found=true;};
    window.addEventListener('message',receive);frame.contentWindow.postMessage({snowtab:token,command:{type:'inspect'}},'chrome-extension://${extensionId}');
    setTimeout(()=>{window.removeEventListener('message',receive);resolve(found);},200);
  })`);assert.equal(duplicateInspection,false,'production has no diagnostic response');
  await evaluate('snowTab.update({count:150,accumulationSpeed:3,realisticSnow:true,winterScenery:true,interactiveTrees:true,dynamicWeather:true,snowDust:true,autoBlizzard:true,fullscreenSnow:true})');
  await delay(200);const chosen=await evaluate('snowTab.getState()');assert.equal(chosen.snowDust,true);assert.equal(chosen.count,150);
  await evaluate('document.body.requestFullscreen()');await delay(100);
  assert.ok((await send('Target.getTargets')).targetInfos.some(t=>t.targetId===worker.targetId),'fullscreen retains Worker');
  await evaluate('document.exitFullscreen()');await evaluate('snowTab.update({triggerBlizzard:true})');await delay(250);
  const blizzard=await evaluate('snowTab.getState()');assert.equal(blizzard.blizzardActive,true);assert.equal(blizzard.blizzardStatus.stage,1);
  await evaluate('snowTab.update({snowDust:false,count:50})');assert.equal((await evaluate('snowTab.getState()')).snowDust,false);
  assert.ok((await send('Target.getTargets')).targetInfos.some(t=>t.targetId===worker.targetId),'live settings retain Worker');

  await evaluate('snowTab.update({enabled:false})');
  await delay(100);
  assert.equal(await evaluate("document.getElementById('snowtab-canvas')"),null);
  assert.ok(!(await send('Target.getTargets')).targetInfos.some(t=>t.targetId===worker.targetId));
  const externalRequests=network.filter(url=>/^https?:/.test(url) && !url.startsWith('http://127.0.0.1:'));
  assert.deepEqual(externalRequests,[]);assert.deepEqual(exceptions,[]);
  const result={extensionId,renderer,chrome:(await send('Browser.getVersion')).product,installedProductionManifest:true,animatedProductionCanvas:true,
    defaultsUnchanged:true,diagnosticResponseAbsent:true,settingsLive:true,blizzardStatusLive:true,fullscreenRetainedWorker:true,terminatedOnStop:true,
    observedRequests:[...new Set(network)],externalRequests,uncaughtExceptions:exceptions};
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
