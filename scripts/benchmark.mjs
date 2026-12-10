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
const profile = await mkdtemp(join(tmpdir(), 'snowtab-bench-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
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
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };
  const bundle = await readFile(process.argv[3] ?? new URL('../dist/content.js', import.meta.url), 'utf8');
  // Keep the historical 150-particle workload when using the v0.0.7 controller.
  const code = bundle + '\n;globalThis.snowTab?.update({ enabled: !globalThis.snowTab.getState().enabled, count: 150 });';
  await call('Performance.enable');
  await call('Page.enable');
  await call('Page.bringToFront');
  await evaluate(`
    document.body.style.background = '#172033';
    globalThis.costs = [];
    globalThis.measuring = false;
    let randomSeed = 42;
    Math.random = () => ((randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const nativeRAF = requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => nativeRAF(time => {
      const start = performance.now();
      callback(time);
      if (measuring) costs.push(performance.now() - start);
    });
  `);
  const stats = async () => {
    const { metrics } = await call('Performance.getMetrics');
    return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  };
  const rendererCPU = async () => (await send('SystemInfo.getProcessInfo')).processInfo
    .filter(p => p.type === 'renderer').reduce((sum, p) => sum + p.cpuTime, 0);
  const heap = async () => {
    await call('HeapProfiler.collectGarbage');
    return { heapBytes: (await stats()).JSHeapUsedSize, ...(await call('Memory.getDOMCounters')) };
  };
  // Warm up the same workload before collecting three independent windows.
  await evaluate(code);
  await delay(2000);
  const samples = [];
  for (let i = 0; i < 3; i++) {
    await evaluate('costs = []; measuring = true');
    const startCPU = await rendererCPU();
    const startStats = await stats();
    const start = performance.now();
    await delay(5000);
    const wallSeconds = (performance.now() - start) / 1000;
    const endCPU = await rendererCPU();
    const endStats = await stats();
    const durations = await evaluate('measuring = false; costs.sort((a,b) => a-b)');
    const percentile = fraction => durations[Math.min(durations.length - 1, Math.floor(durations.length * fraction))];
    samples.push({
      wallSeconds, frames: durations.length,
      frameMeanMs: durations.reduce((sum, n) => sum + n, 0) / durations.length,
      frameP50Ms: percentile(0.5), frameP95Ms: percentile(0.95), frameMaxMs: durations.at(-1),
      rendererCPUPercentOfOneCore: (endCPU - startCPU) / wallSeconds * 100,
      mainThreadBusyPercent: (endStats.TaskDuration - startStats.TaskDuration) / wallSeconds * 100,
      jsHeapBytes: endStats.JSHeapUsedSize,
    });
  }
  await evaluate(code); // Stop.
  await evaluate('costs = []');
  const stopped = await heap();
  const toggleHeap = [];
  for (let batch = 0; batch < 5; batch++) {
    await evaluate(`for (let i=0;i<100;i++) { ${code}\n${code}\n }`);
    toggleHeap.push(await heap());
  }
  await evaluate(code); // Start again for actual tab visibility check.
  const { targetId: otherTab } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: otherSession } = await send('Target.attachToTarget', { targetId: otherTab, flatten: true });
  await send('Page.bringToFront', {}, otherSession);
  await delay(500);
  const hidden = await evaluate('document.hidden');
  await evaluate('costs = []; measuring = true');
  await delay(2000);
  const hiddenFrames = await evaluate('measuring = false; costs.length');
  await call('Page.bringToFront');
  await evaluate('costs = []; measuring = true');
  await delay(1000);
  const resumedFrames = await evaluate('measuring = false; costs.length');
  // Fast-forward one simulated hour and vary the viewport every second.
  // Original RAF is replaced temporarily; only the engine's next frame is queued.
  await evaluate(code); // Stop real RAF.
  const stress = await evaluate(`
    (() => {
      const realRAF = requestAnimationFrame, realCancel = cancelAnimationFrame;
      const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
      let next;
      requestAnimationFrame = fn => { next = fn; return 1; };
      cancelAnimationFrame = () => { next = undefined; };
      ${code}
      for (let i=0;i<=36000;i++) {
        if (i % 10 === 0) {
          Object.defineProperty(window, 'innerWidth', { configurable: true, value: 640 + (i % 3) * 320 });
          dispatchEvent(new Event('resize'));
        }
        const fn = next; next = undefined; fn(i * 100);
      }
      const canvases = document.querySelectorAll('#snowtab-canvas').length;
      ${code}
      requestAnimationFrame = realRAF; cancelAnimationFrame = realCancel;
      Object.defineProperty(window, 'innerWidth', originalWidth);
      return { simulatedSeconds: 3600, resizeEvents: 3601, canvasesWhileRunning: canvases,
        canvasesAfterStop: document.querySelectorAll('#snowtab-canvas').length, pendingFrameAfterStop: !!next };
    })()
  `);
  let visualComparison;
  if (process.argv[4]) {
    const reference = await readFile(process.argv[4], 'utf8');
    visualComparison = await evaluate(`
      (() => {
        const realRAF = requestAnimationFrame, realCancel = cancelAnimationFrame, realRandom = Math.random;
        function render(script) {
          let next, seed = 42;
          Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
          requestAnimationFrame = fn => { next = fn; return 1; };
          cancelAnimationFrame = () => { next = undefined; };
          (0, eval)(script);
          const images = [];
          for (let frame=0;frame<=1200;frame++) {
            const fn = next; fn(frame * 100);
            if (frame === 0 || frame === 50 || frame === 1200) {
              const canvas = document.getElementById('snowtab-canvas');
              images.push(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data);
            }
          }
          (0, eval)(script);
          return images;
        }
        const before = render(${JSON.stringify(reference)});
        const after = render(${JSON.stringify(code)});
        requestAnimationFrame = realRAF; cancelAnimationFrame = realCancel; Math.random = realRandom;
        return before.map((pixels, frame) => {
          let different=0, maxDifference=0, sum=0;
          for(let i=0;i<pixels.length;i++) {
            const difference = Math.abs(pixels[i]-after[frame][i]);
            if (difference) different++;
            maxDifference = Math.max(maxDifference, difference); sum += difference;
          }
          return { simulatedSeconds: [0,5,120][frame], differentChannelPercent: different/pixels.length*100,
            maxChannelDifference: maxDifference, meanChannelDifference: sum/pixels.length };
        });
      })()
    `);
  }
  const result = {
    randomSeed: 42,
    chrome: await send('Browser.getVersion'), node: process.version,
    viewport: await evaluate('({width: innerWidth, height: innerHeight, dpr: devicePixelRatio})'),
    samples, stopped, toggleHeap, visibility: { hidden, hiddenFrames, resumedFrames }, stress, visualComparison,
    afterStress: await heap(),
    limitations: 'Dedicated headless Chrome about:blank. Frame timing covers JS callback and Canvas command submission, not GPU completion. CPU sums renderer process CPU seconds. Heap is JS only, not GPU/total Chrome memory. Stress time is simulated.',
  };
  assert.equal(hidden, true, 'second tab must make the snow tab hidden');
  assert.equal(hiddenFrames, 0, 'hidden tabs must not run animation callbacks');
  assert.ok(resumedFrames > 0);
  for (const snapshot of [stopped, ...toggleHeap, result.afterStress]) {
    assert.equal(snapshot.jsEventListeners, 0);
    assert.equal(snapshot.nodes, stopped.nodes);
    assert.equal(snapshot.documents, 1);
  }
  const retained = toggleHeap.map(snapshot => snapshot.heapBytes);
  assert.ok(Math.max(...retained) - Math.min(...retained) < 64 * 1024,
    '500 toggles must not cause sustained retained-heap growth');
  assert.equal(stress.canvasesWhileRunning, 1);
  assert.equal(stress.canvasesAfterStop, 0);
  assert.equal(stress.pendingFrameAfterStop, false);
  if (visualComparison) {
    for (const image of visualComparison) assert.ok(image.meanChannelDifference < 0.1,
      'rendered appearance must stay within subpixel rounding tolerance');
  }
  await writeFile(output, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  clearInterval(keepAlive);
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ id: ++sequence, method: 'Browser.close' }));
    socket.close();
  }
  await delay(1000);
  chrome.kill();
  // Only the fresh, randomly named benchmark profile is eligible for cleanup.
  if (profile.startsWith(join(tmpdir(), 'snowtab-bench-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
