import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { tab } from './helpers/tab.mjs';

const backgroundCode = readFileSync(new URL('../dist/background.js', import.meta.url), 'utf8');
const popupCode = readFileSync(new URL('../dist/popup.js', import.meta.url), 'utf8');

function extension(initial = {}) {
  const tabs = new Map([[1, tab()], [2, tab()]]);
  const storage = { ...initial };
  let listener;
  const chrome = {
    runtime: { id: 'snowtab', onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: {
      async get(defaults) { return { ...defaults, ...storage }; },
      async set(values) { Object.assign(storage, values); for (const page of tabs.values()) page.settings(values); },
    } },
    scripting: {
      async executeScript({ target, files, func, args }) {
        const page = tabs.get(target.tabId);
        if (!page) throw new Error('Cannot access this page');
        if (files) { page.inject(); return [{ result: undefined }]; }
        return [{ result: page.execute(func, args) }];
      },
    },
  };
  runInContext(backgroundCode, createContext({ chrome, console: { warn() {} } }));
  function send(message) {
    return new Promise(resolve => {
      const accepted = listener(message, { id: chrome.runtime.id }, resolve);
      if (!accepted) resolve(undefined);
    });
  }
  return { tabs, storage, send };
}

test('default 20, storage preference, actual per-tab state, live count without resetting cover', async () => {
  const app = extension();
  let response = await app.send({ type: 'snowtab:get', tabId: 1 });
  assert.equal(response.state.enabled, false); assert.equal(response.state.count, 20);
  const page = app.tabs.get(1);
  assert.equal(page.nodes.size, 0); // Opening the popup does not start snowfall.
  await app.send({ type: 'snowtab:update', tabId: 1, enabled: true, count: 20 });
  assert.equal(page.tick(0).length, 20);
  page.window.innerHeight = 120; page.emit('window:resize');
  for (let i = 1; i <= 100; i++) page.tick(i * 100);
  const canvas = page.nodes.get('snowtab-canvas');
  const cover = page.cover();
  assert.ok(cover.some(([, y]) => y < 120));
  for (const count of [150, 10, 70]) {
    response = await app.send({ type: 'snowtab:update', tabId: 1, count });
    assert.equal(response.state.count, count);
    assert.equal(response.state.enabled, true);
    assert.equal(page.nodes.get('snowtab-canvas'), canvas);
    assert.equal(page.tick(10000).length, 20, 'a target update must not add or remove particles instantly');
    assert.deepEqual(page.cover(), cover, 'changing count must preserve accumulated snow');
    assert.equal(page.frames.size, 1); assert.ok(page.listenerCount() > 0);
  }
  assert.equal(app.storage.particleCount, 70);
  response = await app.send({ type: 'snowtab:get', tabId: 2 });
  assert.equal(response.state.enabled, false); assert.equal(response.state.count, 70);
  await app.send({ type: 'snowtab:update', tabId: 2, count: 30, enabled: true });
  response = await app.send({ type: 'snowtab:get', tabId: 1 });
  assert.equal(response.state.count, 70, 'popup must show the running tab, not another tab preference');
  await app.send({ type: 'snowtab:update', tabId: 1, enabled: false });
  assert.equal(page.nodes.size, 0); assert.equal(page.frames.size, 0); assert.equal(page.listenerCount(), 0);
  assert.equal(app.tabs.get(2).state().enabled, true);
  const reopened = extension({ particleCount: app.storage.particleCount });
  assert.equal((await reopened.send({ type: 'snowtab:get', tabId: 1 })).state.count, 30);
});

test('ordered rapid updates, re-injection, missing Canvas, validation and protected tabs', async () => {
  const app = extension({ particleCount: 'invalid' });
  assert.equal((await app.send({ type: 'snowtab:get', tabId: 1 })).state.count, 20);
  await app.send({ type: 'snowtab:update', tabId: 1, enabled: true, count: 20 });
  const page = app.tabs.get(1);
  page.inject(); page.inject();
  assert.equal(page.nodes.size, 1); assert.equal(page.frames.size, 1);
  await Promise.all([10, 150, 40, 100].map(count => app.send({ type: 'snowtab:update', tabId: 1, count })));
  assert.equal(page.tick(0).length, 20);
  assert.equal(page.state().count, 100); assert.equal(app.storage.particleCount, 100);
  assert.equal(await app.send({ type: 'snowtab:update', tabId: 1, count: 25 }), undefined);
  assert.equal(app.storage.particleCount, 100);
  page.nodes.get('snowtab-canvas').remove();
  assert.equal((await app.send({ type: 'snowtab:get', tabId: 1 })).state.enabled, false);
  assert.equal(page.frames.size, 0); assert.equal(page.listenerCount(), 0);
  const protectedPage = await app.send({ type: 'snowtab:get', tabId: 999 });
  assert.equal(protectedPage.ok, false);
});

test('popup displays actual state, updates on input, and keeps latest response', async () => {
  const handlers = {};
  const elements = Object.fromEntries(['enabled', 'count', 'count-value', 'accumulation-speed', 'accumulation-value', 'status', 'blizzard-info', 'blizzard-stage', 'blizzard-time', 'blizzard-progress', 'blizzard', 'snow-dust', 'dynamic-weather', 'auto-blizzard', 'interactive-trees', 'winter-scenery', 'realistic-snow', 'button-snow', 'video-snow', 'fullscreen-snow'].map(id => [id, {
    disabled: true, checked: false, value: '20', textContent: '',
    get valueAsNumber() { return Number(this.value); },
    addEventListener(event, fn) { handlers[`${id}:${event}`] = fn; },
  }]));
  const messages = [];
  const responses = [];
  const popupListeners=[];
  const chrome = {
    tabs: { async query() { return [{ id: 1 }]; } },
    runtime: { onMessage:{addListener:fn=>popupListeners.push(fn)}, async sendMessage(message) {
      messages.push(message);
      if (message.type === 'snowtab:get') return { ok: true, state: { enabled: true, count: 60, buttonSnow: true, videoProtection: true, fullscreenSnow: false, realisticSnow: false, winterScenery: false, interactiveTrees:false, autoBlizzard:false, dynamicWeather:false, snowDust:false, blizzardActive:false, accumulationSpeed:1 } };
      return new Promise(resolve => responses.push(response => resolve(response.ok ? { ...response, state: { accumulationSpeed:1, buttonSnow: true, videoProtection: true, fullscreenSnow: false, realisticSnow: false, winterScenery: false, interactiveTrees:false, autoBlizzard:false, dynamicWeather:false, snowDust:false, blizzardActive:false, accumulationSpeed:1, ...response.state } } : response)));
    } },
  };
  const document = {
    createElement() { return { relList: { supports: () => true } }; },
    querySelector(selector) { return elements[selector.slice(1)]; },
  };
  runInContext(popupCode, createContext({ document, chrome }));
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(elements.enabled.checked, true); assert.equal(elements.count.value, '60');
  assert.equal(elements.enabled.disabled, false);
  assert.equal(elements['realistic-snow'].checked, false);
  assert.equal(elements['video-snow'].checked, false, 'saved protection ON displays snowfall OFF');
  elements.count.value = '10'; handlers['count:input']();
  assert.equal(elements['count-value'].value, '10');
  elements.count.value = '150'; handlers['count:input']();
  responses[1]({ ok: true, state: { enabled: true, count: 150 } }); await flush();
  responses[0]({ ok: true, state: { enabled: true, count: 10 } }); await flush();
  assert.equal(elements.count.value, '150');
  elements.enabled.checked = false; handlers['enabled:change']();
  assert.equal(messages.at(-1).enabled, false); assert.equal(messages.at(-1).count, 150);
  responses[2]({ ok: false, error: 'Test failure' }); await flush();
  assert.equal(elements.enabled.checked, true);
  assert.equal(elements.count.value, '150');
  assert.equal(elements.status.textContent, 'Test failure');
  elements.enabled.checked = false; handlers['enabled:change']();
  responses[3]({ ok: true, state: { enabled: false, count: 150 } }); await flush();
  assert.equal(elements.enabled.checked, false);
  assert.match(elements.status.textContent, /Изключен/);
  elements['button-snow'].checked = false; handlers['button-snow:change']();
  assert.equal(messages.at(-1).buttonSnow, false);
  assert.equal(messages.at(-1).videoProtection, true);
  responses[4]({ ok: true, state: { enabled: false, count: 150, buttonSnow: false, videoProtection: true, fullscreenSnow: false } }); await flush();
  elements['video-snow'].checked = true; handlers['video-snow:change']();
  assert.equal(messages.at(-1).buttonSnow, false);
  assert.equal(messages.at(-1).videoProtection, false);
  responses[5]({ ok: true, state: { enabled: false, count: 150, buttonSnow: false, videoProtection: false } }); await flush();
  assert.equal(elements['button-snow'].checked, false);
  assert.equal(elements['video-snow'].checked, true);
  assert.equal(elements['fullscreen-snow'].checked, false);
  assert.equal(elements['fullscreen-snow'].disabled, false);
  elements['fullscreen-snow'].checked = true; handlers['fullscreen-snow:change']();
  assert.equal(messages.at(-1).fullscreenSnow, true);
  assert.equal(messages.at(-1).videoProtection, false);
  responses[6]({ ok: true, state: { enabled: false, count: 150, buttonSnow: false, videoProtection: false, fullscreenSnow: true } }); await flush();
  assert.equal(elements['fullscreen-snow'].checked, true);
  elements['video-snow'].checked = false; handlers['video-snow:change']();
  assert.equal(messages.at(-1).videoProtection, true, 'snowfall OFF enables protection');
  assert.equal(messages.at(-1).fullscreenSnow, true, 'video toggle preserves fullscreen priority');
  responses[7]({ ok: true, state: { enabled:false, count:150, videoProtection:true, fullscreenSnow:true } }); await flush();
  assert.equal(elements['video-snow'].checked,false);
  elements['realistic-snow'].checked=true; handlers['realistic-snow:change']();
  assert.equal(messages.at(-1).realisticSnow,true);
  responses[8]({ok:true,state:{enabled:false,count:150,realisticSnow:true}}); await flush();
  assert.equal(elements['realistic-snow'].checked,true);
  elements['winter-scenery'].checked=true; handlers['winter-scenery:change']();
  assert.equal(messages.at(-1).winterScenery,true);
  responses[9]({ok:true,state:{enabled:false,count:150,winterScenery:true}}); await flush();
  assert.equal(elements['winter-scenery'].checked,true);
  elements['accumulation-speed'].value='1.5';handlers['accumulation-speed:input']();
  assert.equal(messages.at(-1).accumulationSpeed,1.5);
  assert.equal(elements['accumulation-value'].value,'1.5\u00d7');
  responses[10]({ok:true,state:{enabled:false,count:150,accumulationSpeed:1.5}});await flush();
  elements['interactive-trees'].checked=true;handlers['interactive-trees:change']();
  assert.equal(messages.at(-1).interactiveTrees,true);
  responses[11]({ok:true,state:{enabled:false,count:150,accumulationSpeed:1.5,interactiveTrees:true}});await flush();
  assert.equal(elements['interactive-trees'].checked,true);
  elements['auto-blizzard'].checked=true;handlers['auto-blizzard:change']();
  assert.equal(messages.at(-1).autoBlizzard,true);
  responses[12]({ok:true,state:{enabled:true,count:150,accumulationSpeed:1.5,autoBlizzard:true,blizzardActive:false}});await flush();
  assert.equal(elements.blizzard.disabled,false);
  handlers['blizzard:click']();handlers['blizzard:click']();
  assert.equal(messages.filter(m=>m.triggerBlizzard).length,1);
  assert.equal(elements.blizzard.disabled,true);
  responses[13]({ok:true,state:{enabled:true,count:150,accumulationSpeed:1.5,autoBlizzard:true,blizzardActive:true}});await flush();
  assert.equal(elements.blizzard.disabled,true);
  for(const listener of popupListeners)listener({type:'snowtab:blizzard-state',state:{enabled:true,blizzardActive:false}},{tab:{id:1}});
  assert.equal(elements.blizzard.disabled,false,'completion notification immediately restores the button');
  assert.equal(elements['dynamic-weather'].checked,false);assert.equal(elements['dynamic-weather'].disabled,false);
  elements['dynamic-weather'].checked=true;handlers['dynamic-weather:change']();
  assert.equal(messages.at(-1).dynamicWeather,true);
  responses[14]({ok:true,state:{enabled:true,count:150,dynamicWeather:true}});await flush();
  assert.equal(elements['dynamic-weather'].checked,true);
  assert.equal(elements['snow-dust'].checked,false);assert.equal(elements['snow-dust'].disabled,false);
  elements['snow-dust'].checked=true;handlers['snow-dust:change']();assert.equal(messages.at(-1).snowDust,true);
  responses[15]({ok:true,state:{enabled:true,count:150,snowDust:true}});await flush();assert.equal(elements['snow-dust'].checked,true);
});

test('manifest and popup declare only requested permissions and accessible slider bounds', () => {
  const manifest = JSON.parse(readFileSync(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, '1.0.0');
  assert.equal(manifest.name, 'SnowAlive');
  const icons = Object.fromEntries([16,32,48,128].map(n => [String(n), `icons/icon${n}.png`]));
  assert.deepEqual(manifest.icons, icons);
  assert.deepEqual(manifest.action.default_icon, icons);
  assert.equal(manifest.action.default_title, 'SnowAlive v1.0.0');
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.action.default_popup, 'popup.html');
  const html = readFileSync(new URL('../dist/popup.html', import.meta.url), 'utf8');
  assert.match(html, /min="10" max="150" step="10" value="20"/);
  assert.match(html, /role="switch"/);
  assert.ok(html.includes('Снеговалеж при видео'));
  assert.match(html, /id="video-snow"/);
  assert.match(html, /id="accumulation-speed"[^>]*min="0" max="10" step="0.1" value="1"/);
  assert.match(html, /<h1>SnowAlive<\/h1>/);
  assert.match(html, /<footer class="version">v1\.0\.0<\/footer>/);
});

test('independent default-on preferences persist, apply globally to running tabs, and survive re-open', async () => {
  const app = extension();
  let state = (await app.send({ type: 'snowtab:get', tabId: 1 })).state;
  assert.equal(state.buttonSnow, true); assert.equal(state.videoProtection, true);
  assert.equal(state.fullscreenSnow, false);
  await app.send({ type: 'snowtab:update', tabId: 1, enabled: true });
  await app.send({ type: 'snowtab:update', tabId: 2, enabled: true });
  await app.send({ type: 'snowtab:update', tabId: 1, buttonSnow: false });
  assert.equal(app.storage.buttonSnow, false); assert.equal(app.storage.videoProtection, true);
  assert.equal(app.tabs.get(2).state().buttonSnow, false);
  await app.send({ type: 'snowtab:update', tabId: 1, videoProtection: false });
  assert.equal(app.tabs.get(2).state().videoProtection, false);
  await app.send({ type: 'snowtab:update', tabId: 1, fullscreenSnow: true });
  assert.equal(app.storage.fullscreenSnow, true);
  assert.equal(app.tabs.get(2).state().fullscreenSnow, true);
  const reopened = extension({ ...app.storage });
  state = (await reopened.send({ type: 'snowtab:get', tabId: 1 })).state;
  assert.equal(state.buttonSnow, false); assert.equal(state.videoProtection, false);
  assert.equal(state.enabled, false);
  assert.equal(state.fullscreenSnow, true);
  assert.equal(await app.send({ type: 'snowtab:update', tabId: 1, fullscreenSnow: 'yes' }), undefined);
  assert.equal(await app.send({ type: 'snowtab:update', tabId: 1, videoProtection: 'yes' }), undefined);
});


test('running tab sends commands straight to the Worker port after one iframe bootstrap', () => {
  const page=tab();page.click();page.tick(0);
  assert.equal(page.transport().hostMessages,2,'only init and channel transfer pass through the iframe');
  const before=page.transport();
  page.update({count:70});
  for(let i=0;i<5;i++){page.emit('document:scroll');page.flushScroll();page.tick((i+1)*17);}
  page.update({buttonSnow:false});
  page.document.hidden=true;page.emit('document:visibilitychange');
  assert.equal(page.frames.size,0);
  assert.equal(page.transport().hostMessages,before.hostMessages,'updates must bypass the iframe message queue');
  assert.ok(page.transport().portMessages>before.portMessages);
  page.update({enabled:false});
  assert.equal(page.nodes.size,0);assert.equal(page.frames.size,0);assert.equal(page.listenerCount(),0);
});


test('realistic preference defaults OFF, persists and propagates to running tabs', async () => {
  const app=extension();
  assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.realisticSnow,false);
  await app.send({type:'snowtab:update',tabId:1,enabled:true});
  await app.send({type:'snowtab:update',tabId:2,enabled:true});
  await app.send({type:'snowtab:update',tabId:1,realisticSnow:true});
  assert.equal(app.storage.realisticSnow,true);
  assert.equal(app.tabs.get(2).state().realisticSnow,true);
  assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.realisticSnow,true);
  assert.equal(await app.send({type:'snowtab:update',tabId:1,realisticSnow:'yes'}),undefined);
});


test('winter scenery defaults OFF, persists and propagates without replacing existing preferences', async()=>{
 const app=extension();assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.winterScenery,false);
 await app.send({type:'snowtab:update',tabId:1,enabled:true,realisticSnow:true});
 await app.send({type:'snowtab:update',tabId:2,enabled:true});
 await app.send({type:'snowtab:update',tabId:1,winterScenery:true});
 assert.equal(app.storage.winterScenery,true);assert.equal(app.storage.realisticSnow,true);
 assert.equal(app.tabs.get(2).state().winterScenery,true);
 assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.winterScenery,true);
 assert.equal(await app.send({type:'snowtab:update',tabId:1,winterScenery:'yes'}),undefined);
});


test('accumulation speed defaults to one, persists live across tabs and validates tenths',async()=>{
 const app=extension();assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.accumulationSpeed,1);
 await app.send({type:'snowtab:update',tabId:1,enabled:true});await app.send({type:'snowtab:update',tabId:2,enabled:true});
 for(const speed of [0,1.5,3,3.1,10]){
  await app.send({type:'snowtab:update',tabId:1,accumulationSpeed:speed});
  assert.equal(app.storage.accumulationSpeed,speed);assert.equal(app.tabs.get(2).state().accumulationSpeed,speed);
  assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.accumulationSpeed,speed);
 }
 for(const speed of [-0.1,10.1,0.15,'1',NaN]) assert.equal(await app.send({type:'snowtab:update',tabId:1,accumulationSpeed:speed}),undefined);
});


test('interactive trees default OFF, persist and propagate without resetting other options',async()=>{
 const app=extension();assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.interactiveTrees,false);
 await app.send({type:'snowtab:update',tabId:1,enabled:true,winterScenery:true,accumulationSpeed:2});
 await app.send({type:'snowtab:update',tabId:2,enabled:true});
 await app.send({type:'snowtab:update',tabId:1,interactiveTrees:true});
 assert.equal(app.storage.interactiveTrees,true);assert.equal(app.storage.accumulationSpeed,2);
 assert.equal(app.tabs.get(2).state().interactiveTrees,true);
 assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.interactiveTrees,true);
 assert.equal(await app.send({type:'snowtab:update',tabId:1,interactiveTrees:'yes'}),undefined);
});


test('automatic blizzard defaults OFF, persists and live-propagates',async()=>{
 const app=extension();assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.autoBlizzard,false);
 await app.send({type:'snowtab:update',tabId:1,enabled:true});await app.send({type:'snowtab:update',tabId:2,enabled:true});
 await app.send({type:'snowtab:update',tabId:1,autoBlizzard:true});
 assert.equal(app.storage.autoBlizzard,true);assert.equal(app.tabs.get(2).state().autoBlizzard,true);
 assert.equal(await app.send({type:'snowtab:update',tabId:1,autoBlizzard:'yes'}),undefined);
});


test('reopened popup displays Worker phase, countdown and progress then follows live status',async()=>{
 for(const snapshot of [{stage:2,remaining:2.1,duration:3.5,progress:0.4},{stage:4,remaining:0.5,duration:2.5,progress:0.8}]){
  const elements={},listeners=[];
  const document={createElement(){return {relList:{supports:()=>true}};},querySelector(selector){return elements[selector]??={disabled:true,checked:false,value:'20',textContent:'',addEventListener(){}};}};
  const state={enabled:true,count:150,accumulationSpeed:2,autoBlizzard:true,blizzardActive:true,blizzardStatus:snapshot};
  const chrome={tabs:{async query(){return [{id:1}];}},runtime:{onMessage:{addListener:fn=>listeners.push(fn)},async sendMessage(){return {ok:true,state};}}};
  runInContext(popupCode,createContext({document,chrome}));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(elements['#blizzard-info'].hidden,false);assert.equal(elements['#blizzard'].disabled,true);
  assert.ok(elements['#blizzard-stage'].textContent.includes(`${snapshot.stage}/4`));
  assert.ok(elements['#blizzard-time'].textContent.includes(String(snapshot.remaining)));
  assert.equal(elements['#blizzard-progress'].value,snapshot.progress);
  listeners[0]({type:'snowtab:blizzard-state',state:{enabled:true,blizzardActive:false}},{tab:{id:1}});
  assert.equal(elements['#blizzard-info'].hidden,true);assert.equal(elements['#blizzard'].disabled,false);
 }
});


test('dynamic weather persists independently of particle count and accumulation preference',async()=>{
 const app=extension({particleCount:50,accumulationSpeed:2});
 assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.dynamicWeather,false);
 let result=await app.send({type:'snowtab:update',tabId:1,enabled:true,count:50,dynamicWeather:true});
 assert.equal(result.state.dynamicWeather,true);assert.equal(app.storage.dynamicWeather,true);
 assert.equal(result.state.count,50);assert.equal(result.state.accumulationSpeed,2);
 const reopened=extension(app.storage);
 assert.equal((await reopened.send({type:'snowtab:get',tabId:2})).state.dynamicWeather,true);
 result=await app.send({type:'snowtab:update',tabId:1,dynamicWeather:'invalid'});
 assert.equal(result,undefined);
 await app.send({type:'snowtab:update',tabId:1,enabled:false});
});


test('snow dust defaults OFF, persists and propagates live without resetting snow or preferences',async()=>{
 const app=extension({particleCount:150,accumulationSpeed:3,winterScenery:true,dynamicWeather:true});
 assert.equal((await app.send({type:'snowtab:get',tabId:1})).state.snowDust,false);
 await app.send({type:'snowtab:update',tabId:1,enabled:true,count:150});const page=app.tabs.get(1);
 for(let i=0;i<100;i++)page.tick(i*100);
 const floor=page.inspect().floor.map(s=>s.target),buffers=page.backingBuffers();
 await app.send({type:'snowtab:update',tabId:1,snowDust:true});
 assert.equal(app.storage.snowDust,true);assert.equal(page.inspect().snowDust.enabled,true);
 assert.deepEqual(page.inspect().floor.map(s=>s.target),floor);assert.equal(page.state().accumulationSpeed,3);assert.equal(page.state().count,150);
 page.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));
 assert.equal((await extension(app.storage).send({type:'snowtab:get',tabId:2})).state.snowDust,true);
 assert.equal(await app.send({type:'snowtab:update',tabId:1,snowDust:'invalid'}),undefined);
 await app.send({type:'snowtab:update',tabId:1,enabled:false});
});
