import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const code = readFileSync(new URL('../dist/content.js', import.meta.url), 'utf8');

function tab({ hidden = false, contextAvailable = true } = {}) {
  const frames = new Map();
  const nodes = new Map();
  const events = new Map();
  let nextFrame = 0;
  let arcs = [];
  const context = {
    setTransform() {}, clearRect() { arcs = []; }, beginPath() {}, fill() {},
    arc(...args) { arcs.push(args); },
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
        remove() { nodes.delete(this.id); },
      };
    },
    documentElement: { append(node) { nodes.set(node.id, node); } },
  };
  const window = { ...target('window'), innerWidth: 1000, innerHeight: 800, devicePixelRatio: 2 };
  const world = createContext({
    document, window,
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  return {
    nodes, frames, document, window,
    click() { runInContext(code, world); },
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

test('repeated toggles release frames, listeners, canvas and backing buffer', () => {
  const t = tab();
  for (let i = 0; i < 10; i++) {
    t.click();
    assert.equal(t.nodes.size, 1);
    assert.equal(t.frames.size, 1);
    assert.equal(t.listenerCount(), 2);
    assert.equal(t.tick(0).length, 150);
    const canvas = t.nodes.get('snowtab-canvas');
    t.click();
    assert.equal(t.nodes.size, 0);
    assert.equal(t.frames.size, 0);
    assert.equal(t.listenerCount(), 0);
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
    t.emit('document:visibilitychange');
    t.emit('window:resize');
    assert.equal(t.frames.size, 0);
    assert.equal(canvas.width, 0);
  }
});

test('tabs toggle independently', () => {
  const a = tab(), b = tab();
  a.click(); b.click(); a.click();
  assert.equal(a.frames.size, 0);
  assert.equal(b.frames.size, 1);
  assert.equal(b.nodes.size, 1);
  a.click();
  assert.equal(a.frames.size, 1);
  assert.equal(b.tick(0).length, 150);
});

test('visibility pause, resume without jump, and stopping while hidden', () => {
  const t = tab({ hidden: true });
  t.click(); assert.equal(t.frames.size, 0);
  t.document.hidden = false; t.emit('document:visibilitychange');
  const before = t.tick(0)[0][1];
  t.document.hidden = true; t.emit('document:visibilitychange');
  assert.equal(t.frames.size, 0);
  t.document.hidden = false; t.emit('document:visibilitychange');
  assert.equal(t.tick(100000)[0][1], before);
  t.document.hidden = true; t.emit('document:visibilitychange');
  t.click();
  t.document.hidden = false; t.emit('document:visibilitychange');
  assert.equal(t.frames.size, 0);
  assert.equal(t.listenerCount(), 0);
});

test('visual particle count, motion, recycling and viewport resize remain intact', () => {
  const t = tab(); t.click();
  const first = t.tick(0);
  assert.equal(first.length, 150);
  const next = t.tick(16);
  assert.ok(next[0][1] > first[0][1]);
  t.window.innerWidth = 500; t.window.innerHeight = 400;
  t.emit('window:resize');
  const canvas = t.nodes.get('snowtab-canvas');
  assert.equal(canvas.width, 1000); assert.equal(canvas.height, 800);
  let arcs;
  for (let i = 1; i < 500; i++) arcs = t.tick(16 + i * 100);
  assert.ok(arcs.every(([x, y, radius]) => x >= 0 && x <= 500 && y >= -radius && y <= 400 + radius));
});

test('unavailable Canvas context leaves no resources', () => {
  const t = tab({ contextAvailable: false });
  t.click(); t.click();
  assert.equal(t.nodes.size, 0);
  assert.equal(t.frames.size, 0);
  assert.equal(t.listenerCount(), 0);
});
