import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const code = readFileSync(new URL('../../dist/content.js', import.meta.url), 'utf8');

export function tab({ hidden = false, contextAvailable = true, seed = 42 } = {}) {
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
  class Path2D {
    points = [];
    constructor() { pathCount++; }
    moveTo(x, y) { this.points.push([x, y]); }
    lineTo(x, y) { this.points.push([x, y]); }
    quadraticCurveTo(cx, cy, x, y) { this.points.push([cx, cy], [x, y]); }
    closePath() {}
  }
  const context = {
    setTransform() {}, clearRect() { arcs = []; cover = []; opacities = []; }, beginPath() {},
    fill(path) { if (path) cover = path.points; },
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
    createElement() {
      return {
        style: { setProperty() {} }, setAttribute() {},
        getContext: () => contextAvailable ? context : null,
        isConnected: false,
        remove() { nodes.delete(this.id); this.isConnected = false; },
      };
    },
    documentElement: { append(node) { nodes.set(node.id, node); node.isConnected = true; } },
  };
  const window = { ...target('window'), innerWidth: 1000, innerHeight: 800, devicePixelRatio: 2 };
  const world = createContext({
    document, window, Math: math, Path2D,
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  return {
    nodes, frames, document, window,
    cover() { return cover; },
    opacities() { return opacities; },
    pathCount() { return pathCount; },
    inject() { runInContext(code, world); },
    execute(fn, args = []) { return runInContext(`(${fn.toString()})(...${JSON.stringify(args)})`, world); },
    state() { return world.snowTab?.getState(); },
    update(update) { return world.snowTab.update(update); },
    click() {
      runInContext(code, world);
      return world.snowTab.update({ enabled: !world.snowTab.getState().enabled, count: 150 });
    },
    emit(key) { for (const fn of events.get(key) ?? []) fn(); },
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

