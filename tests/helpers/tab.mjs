import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const code = readFileSync(new URL('../../dist/content.js', import.meta.url), 'utf8');

export function tab({ hidden = false, contextAvailable = true, seed = 42, buttons = [], videos = [], layoutShifts = false } = {}) {
  const math = Object.create(Math);
  math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const frames = new Map();
  const nodes = new Map();
  const events = new Map();
  let nextFrame = 0;
  let arcs = [];
  let cover = [];
  let opacities = [];
  let pathCount = 0;
  let paths = [];
  let clips = [];
  let queries = 0;
  let rectReads = 0;
  let renders = 0;
  let sineCalls = 0;
  math.sin = value => { sineCalls++; return Math.sin(value); };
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
    setTransform() {}, clearRect() { renders++; arcs = []; cover = []; opacities = []; paths = []; clips = []; },
    beginPath() { cover = []; },
    fill(path) { if (path) cover = path.points; if (cover.length) paths.push(cover); },
    save() {}, restore() {}, clip(path, rule) { clips.push({ path, rule }); },
    arc(...args) { arcs.push(args); opacities.push(this.globalAlpha); },
    moveTo(x, y) { cover.push([x, y]); },
    lineTo(x, y) { cover.push([x, y]); },
    quadraticCurveTo(cx, cy, x, y) { cover.push([cx, cy], [x, y]); },
    closePath() {},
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
    document, window, Math: math, Path2D, MutationObserver, ResizeObserver, Node: { TEXT_NODE: 3 },
    ...(layoutShifts ? { PerformanceObserver } : {}),
    URL,
    chrome: { storage: { onChanged: { addListener: fn => storageListeners.add(fn), removeListener: fn => storageListeners.delete(fn) } } },
    getComputedStyle: element => element.computed,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  return {
    nodes, frames, document, window,
    drawingContext: context,
    evaluate(source) { return runInContext(source, world); },
    cover() { return cover; },
    opacities() { return opacities; },
    pathCount() { return pathCount; },
    paths() { return paths; },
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
    flushLayout() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
    inject() { runInContext(code, world); },
    execute(fn, args = []) { return runInContext(`(${fn.toString()})(...${JSON.stringify(args)})`, world); },
    state() { return world.snowTab?.getState(); },
    update(update) { return world.snowTab.update(update); },
    click() {
      runInContext(code, world);
      return world.snowTab.update({ enabled: !world.snowTab.getState().enabled, count: 150 });
    },
    emit(key, event) { for (const fn of events.get(key) ?? []) fn({ type: key.split(':')[1], ...event }); },
    listenerCount() { return [...events.values()].reduce((sum, set) => sum + set.size, 0); },
    tick(time) {
      assert.equal(frames.size, 1);
      const [id, fn] = frames.entries().next().value;
      frames.delete(id);
      fn(time);
      return arcs;
    },
  };
}

