import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

await mkdir('.worker-check', { recursive: true });
const profile = resolve('.worker-check/profile-' + Date.now());
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--remote-debugging-port=0', '--enable-unsafe-extension-debugging',
  '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
let socket, server;
let sequence = 0;
const pending = new Map();
const events = [];
const keepAlive = setInterval(() => {}, 1000);
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout ' + method)); }, 15000);
    pending.set(id, { resolve: result => { clearTimeout(timer); resolve(result); },
      reject: error => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
async function evaluate(sessionId, expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function waitFor(fn, label, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) { const result = await fn(); if (result) return result; await delay(100); }
  throw Error('Timed out: ' + label);
}
try {
  const endpoint = await waitFor(async () => {
    try { const [port,path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/); return 'ws://127.0.0.1:' + port + path; } catch { return false; }
  }, 'Chrome start');
  socket = new WebSocket(endpoint);
  await new Promise((resolve,reject) => { socket.onopen=resolve; socket.onerror=reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) events.push(message);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  };
  const id = 'ajajpaofijkpgcjpnhhaephlijcnhiid';
  const loaded = await send('Extensions.loadUnpacked', { path: resolve('dist') });
  assert.equal(loaded.id, id);
  console.log('INSTALLED', JSON.stringify(loaded));
  const html = '<!doctype html><meta charset="utf-8"><style>body{background:#123;margin:0;height:3000px}</style><button id="test" onclick="this.dataset.clicked=1">Click through snowfall</button>';
  server = createServer((req,res) => {
    res.setHeader('Content-Type','text/html');
    // Strict page CSP must not be used by the extension worker.
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; worker-src 'none'; frame-src 'none'");
    res.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const { targetId } = await send('Target.createTarget', { url });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Page.bringToFront', {}, sessionId);
  await waitFor(() => evaluate(sessionId, "document.readyState === 'complete'"), 'page load');
  const allTargets = await send('Target.getTargets', { filter: [{}] });
  const tabTarget = allTargets.targetInfos.find(t => t.type === 'tab' && t.url === url);
  if (!tabTarget) throw Error('No tab target: ' + JSON.stringify(allTargets));
  await send('Extensions.triggerAction', { id, targetId: tabTarget.targetId });
  await waitFor(() => evaluate(sessionId, "document.querySelector('#snowtab-canvas')?.dataset.renderer === 'worker-offscreen-2d'"), 'worker ready');
  const targets = await send('Target.getTargets', { filter: [{}] });
  const host = targets.targetInfos.find(t => t.type === 'iframe' && t.url.startsWith('chrome-extension://' + id + '/snow-host.html'));
  const worker = targets.targetInfos.find(t => t.type === 'worker' && t.parentFrameId === host?.targetId);
  assert.ok(worker, 'Real dedicated worker target');
  console.log('WORKER_TARGET', JSON.stringify(worker));
  const hostSession = (await send('Target.attachToTarget', { targetId: host.targetId, flatten: true })).sessionId;
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, hostSession);
  const attached = await waitFor(() => events.find(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.type === 'worker'), 'auto-attached worker');
  const workerSession = attached.params.sessionId;
  await send('Runtime.enable', {}, workerSession);
  const scope = await evaluate(workerSession, "({scope:self.constructor.name,dom:typeof document,offscreen:typeof OffscreenCanvas,raf:typeof requestAnimationFrame,url:location.href})");
  assert.equal(scope.scope, 'DedicatedWorkerGlobalScope');
  assert.equal(scope.dom, 'undefined');
  assert.equal(scope.url, 'chrome-extension://' + id + '/snow-worker.js');
  console.log('WORKER_SCOPE', JSON.stringify(scope));
  // Instrument actual worker's Canvas methods, never the main-thread drawing APIs.
  await evaluate(workerSession, `globalThis.__draw = { clears:0, arcs:0, fills:0, rows:[] };
    for(const [name,key] of [['clearRect','clears'],['arc','arcs'],['fill','fills']]) {
      const original=OffscreenCanvasRenderingContext2D.prototype[name];
      OffscreenCanvasRenderingContext2D.prototype[name]=function(...args) {
        __draw[key]++;
        if(name==='clearRect') { __draw.size=args; __draw.rows=[]; }
        if(name==='arc') __draw.rows.push(args.slice(0,3));
        return original.apply(this,args);
      };
    }`);
  if (!process.argv.includes('--lifecycle-only')) {
  await delay(250);
  const drawing = await evaluate(workerSession, "({...__draw,rows:__draw.rows.length})");
  assert.equal(drawing.rows, 150);
  assert.ok(drawing.clears > 0 && drawing.fills >= 150);
  console.log('REAL_DRAWING_IN_WORKER', JSON.stringify(drawing));
  await send('Extensions.triggerAction', { id, targetId: tabTarget.targetId });
  assert.equal(await evaluate(sessionId, "document.querySelectorAll('#snowtab-canvas').length"), 1);
  assert.equal((await send('Target.getTargets', { filter: [{}] })).targetInfos.filter(t => t.type==='worker' && t.parentFrameId === host.targetId).length, 1);
  await send('Input.dispatchMouseEvent', {type:'mousePressed',x:30,y:10,button:'left',clickCount:1}, sessionId);
  await send('Input.dispatchMouseEvent', {type:'mouseReleased',x:30,y:10,button:'left',clickCount:1}, sessionId);
  assert.equal(await evaluate(sessionId, "document.querySelector('#test').dataset.clicked"), '1');
  console.log('PASS duplicate prevention and pointer-events');
  const { windowId } = await send('Browser.getWindowForTarget', { targetId });
  await send('Browser.setWindowBounds', { windowId, bounds: { width: 1000, height: 700 } });
  await waitFor(async () => {
    const viewport = await evaluate(sessionId, "({w:innerWidth,h:innerHeight})");
    const size = await evaluate(workerSession, "__draw.size");
    return size?.[2]===viewport.w && size?.[3]===viewport.h;
  }, 'worker resize');
  console.log('PASS resize');
  }
  // DevTools keeps this inspected page visible. Exercise the real isolated-world
  // visibility listener with a controlled document.hidden value instead.
  const sw = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url === 'chrome-extension://' + id + '/background.js');
  const swSession = (await send('Target.attachToTarget', { targetId:sw.targetId,flatten:true })).sessionId;
  const visibility = async hidden => evaluate(swSession, `chrome.tabs.query({}).then(t => chrome.scripting.executeScript({target:{tabId:t.find(x=>x.url===${JSON.stringify(url)}).id},world:'ISOLATED',func:(hidden)=>{Object.defineProperty(document,'hidden',{value:hidden,configurable:true});document.dispatchEvent(new Event('visibilitychange'));},args:[${hidden}]}))`);
  await visibility(true);
  await delay(200);
  const paused = await evaluate(workerSession, '__draw.clears');
  await delay(300);
  assert.equal(await evaluate(workerSession, '__draw.clears'), paused);
  await visibility(false);
  await waitFor(async () => (await evaluate(workerSession, '__draw.clears')) > paused, 'visible resume');
  console.log('PASS controlled visibilitychange -> content -> host -> worker pause/resume (native tab hiding needs manual check without debugger)');
  await send('Page.captureScreenshot', { format:'png' }, sessionId).then(r => writeFile('.worker-check/snow.png',Buffer.from(r.data,'base64')));
  await send('Page.navigate', { url: url + '?next' }, sessionId);
  await waitFor(async () => !(await send('Target.getTargets')).targetInfos.some(t => t.targetId === worker.targetId), 'worker destroyed on navigation');
  console.log('PASS worker teardown on navigation');
  assert.equal(await evaluate(sessionId, "document.querySelectorAll('#snowtab-canvas').length"), 0);
  const errors = events.filter(e => e.method==='Runtime.exceptionThrown').map(e => e.params.exceptionDetails);
  assert.deepEqual(errors, []);
  console.log('PASS actual MV3 install + isolated content script + restrictive page CSP + dedicated Worker + OffscreenCanvas 2D; no fallback');
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    await send('Browser.close').catch(() => {});
    socket.close();
  } else chrome.kill();
  server?.close();
  clearInterval(keepAlive);
}

