import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Brief real-YouTube scroll check in a dedicated headless Chrome with a temporary profile.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/check-button-scroll.mjs output.json');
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


  await call('Page.enable');
  await call('Page.navigate',{url:'https://www.youtube.com/watch?v=aqz-KE-bpKQ'});
  await delay(6000);
  const {surfaceCode} = await import('../tests/helpers/surface-module.mjs');
  await evaluate(`(()=>{${surfaceCode};
    const coordinator=createDomCoordinator(document.createElement('canvas'));
    const work=[];let checks=0;let phase;
    const exposure=coordinator.exposure;
    coordinator.exposure=(...args)=>{const check=exposure(...args);return (...point)=>{checks++;return check(...point);};};
    const subscribe=coordinator.subscribe;
    coordinator.subscribe=consumer=>subscribe({...consumer,
      ...(consumer.scroll ? {scroll(batch){phase='positions';const start=performance.now(),before=checks;const commit=consumer.scroll(batch);work.push({kind:'positions',ms:performance.now()-start,checks:checks-before});return commit;}} : {}),
      read(batch){phase='regular';const start=performance.now(),before=checks;const commit=consumer.read(batch);work.push({kind:'regular',ms:performance.now()-start,checks:checks-before});return commit;}});
    const geometry=createButtonSnow(document.createElement('canvas'),false,coordinator);
    const stale=[];
    coordinator.onFlush(()=>{const currentPhase=phase;phase=undefined;if(currentPhase!=='positions')return;const dom=new Map(Array.from(document.querySelectorAll('button,[role="button"],input[type="button"],input[type="submit"],input[type="reset"],a[href],summary')).map(element=>[identity(element),element.getBoundingClientRect()])); for(const surface of geometry.snapshot()) {const rect=dom.get(surface.id);if(!rect || Math.abs(rect.top-surface.top)>.5 || Math.abs(rect.left-surface.left)>.5)stale.push(surface.id);}});
    globalThis.probe={work,stale,coordinator};coordinator.flush();
  })()`);
  const result=await evaluate(`new Promise(resolve=>{let frame=0;function step(){window.scrollBy(0,40);if(++frame<6)requestAnimationFrame(step);else setTimeout(()=>{probe.coordinator.stop();resolve({work:probe.work,stale:probe.stale});},200);}requestAnimationFrame(step);})`);
  assert.ok(result.work.filter(item=>item.kind==='positions').length>=5);
  assert.ok(result.work.filter(item=>item.kind==='positions').every(item=>item.checks===0));
  assert.deepEqual(result.stale,[]);
  await writeFile(output,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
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
