import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const workerCode = readFileSync(new URL('../../dist/snow-worker.js', import.meta.url), 'utf8');
const code = readFileSync(new URL('../../dist/content.js', import.meta.url), 'utf8');

export function tab({ hidden = false, contextAvailable = true, seed = 42, buttons = [], videos = [], layoutShifts = false } = {}) {
  const math = Object.create(Math);
  math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const frames = new Map();
  const nodes = new Map();
  const events = new Map();
  let nextFrame = 0;
  let workerWorld;
  let workerStats;
  let workerCanvas;
  let workerButtonCanvas;
  let hostMessages=0, portMessages=0;
  class MessageChannel {
    constructor() {
      const port=()=>({onmessage:null,closed:false,close(){this.closed=true;},postMessage(data){portMessages++; if(!this.other.closed)this.other.onmessage?.({data});}});
      this.port1=port();this.port2=port();this.port1.other=this.port2;this.port2.other=this.port1;
    }
  }
  const notifications=[];
  const runtime = {async sendMessage(message){notifications.push(message);},id:'worker-test',getURL:path => 'chrome-extension://worker-test/' + path};
  function command(data) {
   if(data.type === 'init') {
    workerCanvas = {getContext:()=>contextAvailable ? context : null};
    workerButtonCanvas = {getContext:()=>contextAvailable ? buttonContext : null};
    const self = {postMessage(message) { if(message.type==='stats')workerStats=message; const frame = nodes.get('snowtab-canvas'); for(const fn of events.get('window:message') ?? []) fn({source:frame?.contentWindow,origin:'chrome-extension://worker-test',data:{snowtab:'test-token',...message}}); },close(){frames.clear();}};
    workerWorld = createContext({self,Math:math,Path2D,OffscreenCanvas,requestAnimationFrame:fn=>{frames.set(++nextFrame,fn);return nextFrame;},cancelAnimationFrame:id=>frames.delete(id)});
    runInContext(workerCode,workerWorld);
    data = {...data,canvas:workerCanvas,buttonCanvas:workerButtonCanvas};
   }
   workerWorld?.self.onmessage({data});
  }

  let arcs = [];
  let cover = [];
  let opacities = [];
  let pathCount = 0;
  let paths = [];
  let clips = [];
  const gradients = [];
  let images=[];
  const textures=[];
  class OffscreenCanvas {
    constructor(width,height) {
      this.width=width;this.height=height;this.commands=[];textures.push(this);
      this.paint={};
      for(const name of ['setTransform','fill','save','restore','beginPath','moveTo','lineTo','quadraticCurveTo','closePath','clip','fillRect','stroke','arc'])
        this.paint[name]=(...args)=>this.commands.push([name,...args]);
      for(const name of ['createLinearGradient','createRadialGradient']) this.paint[name]=(...args)=>{
        const stops=[];this.commands.push([name,...args,stops]);return {addColorStop(...stop){stops.push(stop);}};
      };
    }
    getContext(){return this.paint;}
  }
  let crystals = [], rotations = [], positions = [], projections = [];
  let buttonPaths = [], buttonClips = [], buttonCover = [], buttonRenders = 0;
  let queries = 0;
  let rectReads = 0;
  let renders = 0;
  let sineCalls = 0;
  math.sin = value => { sineCalls++; return Math.sin(value); };
  const microtasks = [];
  const drainScroll = () => {for(const task of microtasks.splice(0)) task();};
  const timers = new Map();
  let timerId = 0;
  const mutations = [], resizes = [];
  const shifts = [];
  class PerformanceObserver {
    constructor(callback) { this.callback = callback; shifts.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }
  const storageListeners = new Set();
  class MutationObserver {
    constructor(callback) { this.callback = callback; this.connected = false; mutations.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }
  class ResizeObserver {
    targets = new Set();
    constructor(callback) { this.callback = callback; resizes.push(this); }
    observe(element) { this.targets.add(element); }
    unobserve(element) { this.targets.delete(element); }
    disconnect() { this.targets.clear(); }
  }
  class Path2D {
    points = [];
    constructor() { pathCount++; }
    moveTo(x, y) { this.points.push([x, y]); }
    lineTo(x, y) { this.points.push([x, y]); }
    quadraticCurveTo(cx, cy, x, y) { this.points.push([cx, cy], [x, y]); }
    closePath() {}
    rect(...args) { this.rectangle = args; }
    roundRect(...args) { this.rounded = args; }
  }
  const context = {
    fillRect() {},
    drawImage(...args){images.push(args);},
    createLinearGradient(...coordinates) { const stops=[];const gradient={coordinates,stops,addColorStop(...stop){stops.push(stop);}};gradients.push(gradient);return gradient; },
    transform(...matrix) { projections.push(matrix); }, setTransform() {}, translate(x,y) { positions.push([x,y]); }, rotate(angle) { rotations.push(angle); }, scale() {}, stroke(path) { crystals.push(path); }, clearRect() { images=[];crystals=[];rotations=[];positions=[];projections=[]; renders++; arcs = []; cover = []; opacities = []; paths = []; clips = []; },
    beginPath() { cover = []; },
    fill(path) { if (path) cover = path.points; if (cover.length) paths.push(cover); },
    save() {}, restore() {}, clip(path, rule) { clips.push({ path, rule }); },
    arc(...args) { arcs.push(args); opacities.push(this.globalAlpha); },
    moveTo(x, y) { cover.push([x, y]); },
    lineTo(x, y) { cover.push([x, y]); },
    quadraticCurveTo(cx, cy, x, y) { cover.push([cx, cy], [x, y]); },
    closePath() {},
  };
  const buttonContext = {
    setTransform() {}, clearRect() {buttonRenders++;buttonPaths=[];buttonClips=[];buttonCover=[];},
    beginPath() {buttonCover=[];},
    fill(path) {if(path)buttonCover=path.points;if(buttonCover.length)buttonPaths.push(buttonCover);},
    save() {}, restore() {}, clip(path,rule) {buttonClips.push({path,rule});},
    moveTo(x,y) {buttonCover.push([x,y]);}, lineTo(x,y) {buttonCover.push([x,y]);},
    quadraticCurveTo(cx,cy,x,y) {buttonCover.push([cx,cy],[x,y]);}, closePath() {},
  };
  function target(name) {
    return {
      addEventListener(type, fn) {
        const key = `${name}:${type}`;
        if (!events.has(key)) events.set(key, new Set());
        events.get(key).add(fn);
      },
      removeEventListener(type, fn) { events.get(`${name}:${type}`)?.delete(fn); },
    };
  }
  const document = {
    ...target('document'), hidden,
    getElementById: id => nodes.get(id),
    baseURI: 'https://example.com/',
    querySelectorAll(selector) { queries++; return (selector.startsWith('video,iframe') ? videos : buttons).filter(button => button.isConnected); },
    elementFromPoint(x, y) {
      return [...buttons, ...videos].reverse().find(button => {
        const r = button.rect;
        return button.isConnected && button.visible && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      }) ?? null;
    },
    createElement() {
      return {
        style: { values: new Map(), setProperty(key, value) { this.values.set(key, value); },
          removeProperty(key) { this.values.delete(key); }, getPropertyValue(key) { return this.values.get(key) ?? ''; } }, setAttribute() {},
        removeAttribute() {}, showPopover() { this.popoverOpen = true; }, hidePopover() { this.popoverOpen = false; },
        dataset: {},
        contentWindow: {postMessage(message) {hostMessages++;command(message.command);}},
        set src(value) { this._src=value; this.ready = () => { for(const fn of events.get('window:message') ?? []) fn({source:this.contentWindow,origin:'chrome-extension://worker-test',data:{snowtab:value.split('#')[1],type:'ready'}}); }; },
        get width() {return workerCanvas?.width;}, set width(v) {if(workerCanvas) workerCanvas.width=v;},
        get height() {return workerCanvas?.height;}, set height(v) {if(workerCanvas) workerCanvas.height=v;},
        getContext: () => contextAvailable ? context : null,
        isConnected: false,
        contains() { return false; },
        remove() { nodes.delete(this.id); this.isConnected = false; },
      };
    },
    documentElement: { contains(node) { return buttons.includes(node) || videos.includes(node); }, append(node) { nodes.set(node.id, node); node.isConnected = true; node.parentElement = this; } },
  };
  const window = { ...target('window'), innerWidth: 1000, innerHeight: 800, devicePixelRatio: 2 };
  const world = createContext({
    document, window, MessageChannel, Math: math, Path2D, MutationObserver, ResizeObserver, Node: { TEXT_NODE: 3 },
    ...(layoutShifts ? { PerformanceObserver } : {}),
    URL, crypto: {randomUUID:()=> "test-token"}, console,
    chrome: { runtime, storage: { onChanged: { addListener: fn => storageListeners.add(fn), removeListener: fn => storageListeners.delete(fn) } } },
    getComputedStyle: element => element.computed,
    queueMicrotask(fn) { microtasks.push(fn); },
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  return {
    nodes, frames, document, window,
    notifications:()=>notifications,
    inspect(){command({type:'inspect'});return workerStats;},
    transport:()=>({hostMessages,portMessages}),
    drawingContext: context,
    evaluate(source) { return runInContext(source, world); },
    cover() { return cover; },
    gradients:()=>gradients,
    images:()=>images, textures:()=>textures,
    crystals:()=>({shapes:crystals,rotations,positions,projections}),
    opacities() { return opacities; },
    pathCount() { return pathCount; },
    paths() { return [...buttonPaths,...paths]; },
    buttonPaths:()=>buttonPaths,
    buttonClips:()=>buttonClips,
    buttonWork:()=>({renders:buttonRenders}),
    backingBuffers:()=>[workerCanvas,workerButtonCanvas],
    clips() { return clips; },
    domReads() { return { queries, rectReads }; },
    work() { return { renders, sineCalls }; },
    recordRectRead() { rectReads++; },
    pendingLayout() { return timers.size; },
    observers() { return { mutations, resizes }; },
    shiftLayout(areas) { for (const observer of shifts) if (observer.connected) observer.callback(areas ? {getEntries:()=>[{sources:areas.map(rect=>({previousRect:rect,currentRect:rect}))}]} : undefined); },
    settings(values) { const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])); for (const fn of storageListeners) fn(changes, 'local'); },
    storageListenerCount() { return storageListeners.size; },
    mutate(target = document.documentElement, records = [{ type: 'attributes', attributeName: 'style', target }]) { for (const observer of mutations) if (observer.connected) observer.callback(records); },
    flushScroll: drainScroll,
    flushLayout() {
      drainScroll();
      for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
      // Unit surface fixtures wait for independent exposure tasks to settle.
      // flushScroll() intentionally never does this in the continuous-scroll regression.
      for (let count=0;count<250;count++) {
        const task=[...timers].find(([,fn])=>fn.name==='checkExposure');
        if(!task) break;
        timers.delete(task[0]);task[1]();
      }
    },
    inject() { runInContext(code, world); },
    execute(fn, args = []) { const result = runInContext(`(${fn.toString()})(...${JSON.stringify(args)})`, world); for(const node of nodes.values()) {node.ready?.();node.ready=undefined;} return result; },
    state() { return world.snowTab?.getState(); },
    update(update) { const result = world.snowTab.update(update); for(const node of nodes.values()) {node.ready?.();node.ready=undefined;} return result; },
    click() {
      runInContext(code, world);
      const result = world.snowTab.update({ enabled: !world.snowTab.getState().enabled, count: 150 });
      for(const node of nodes.values()) {node.ready?.();node.ready=undefined;} return result;
    },
    emit(key, event) { for (const fn of events.get(key) ?? []) fn({ type: key.split(':')[1], ...event }); },
    listenerCount() { return [...events.values()].reduce((sum, set) => sum + set.size, 0); },
    tick(time) {
      drainScroll();
      for (const [id, fn] of [...timers]) { if (fn.toString().includes("startup timed out")) continue; timers.delete(id); fn(); }
      assert.equal(frames.size, 1);
      const [id, fn] = frames.entries().next().value;
      frames.delete(id);
      fn(time);
      return arcs;
    },
  };
}

