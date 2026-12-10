import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const code = readFileSync(new URL('../dist/content.js', import.meta.url), 'utf8');

function tab({ hidden = false, contextAvailable = true, seed = 42 } = {}) {
  const math = Object.create(Math);
  math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const frames = new Map();
  const nodes = new Map();
  const events = new Map();
  let nextFrame = 0;
  let arcs = [];
  let cover = [];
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
    setTransform() {}, clearRect() { arcs = []; cover = []; }, beginPath() {},
    fill(path) { if (path) cover = path.points; },
    arc(...args) { arcs.push(args); },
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
        remove() { nodes.delete(this.id); },
      };
    },
    documentElement: { append(node) { nodes.set(node.id, node); } },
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
    pathCount() { return pathCount; },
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
  for (let i = 0; i < 500; i++) {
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
  t.tick(0);
  const before = t.tick(100)[0].slice(0, 2);
  t.document.hidden = true; t.emit('document:visibilitychange');
  assert.equal(t.frames.size, 0);
  t.document.hidden = false; t.emit('document:visibilitychange');
  assert.deepEqual(t.tick(100000)[0].slice(0, 2), before);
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
  assert.ok(arcs.every(([x, y, radius]) => x >= -radius && x <= 500 + radius && y >= -radius && y <= 400 + radius));
});

test('individual sway and shared wind stay smooth and wrap both side edges', () => {
  const t = tab(); t.click();
  t.window.innerWidth = 40;
  t.window.innerHeight = 1e6; // Keep vertical recycling out of this horizontal-motion check.
  t.emit('window:resize');
  let previous = t.tick(0);
  let leftWraps = 0, rightWraps = 0, positive = 0, negative = 0;
  const lastVelocity = new Map();
  for (let frame = 1; frame <= 3600; frame++) {
    const current = t.tick(frame * 1000 / 60);
    const velocities = [];
    for (let i = 0; i < current.length; i++) {
      const [x, , radius] = current[i];
      assert.ok(x >= -radius && x <= 40 + radius);
      // Vertical recycling intentionally chooses a fresh horizontal position.
      if (current[i][1] < previous[i][1]) {
        lastVelocity.delete(i);
        continue;
      }
      let dx = x - previous[i][0];
      const span = 40 + 2 * radius;
      if (dx > span / 2) { leftWraps++; dx -= span; }
      if (dx < -span / 2) { rightWraps++; dx += span; }
      const velocity = dx * 60;
      assert.ok(Math.abs(velocity) <= 42); // Wind <=18 plus sway <=18*1.3 px/s.
      if (lastVelocity.has(i)) assert.ok(Math.abs(velocity - lastVelocity.get(i)) < 0.7);
      lastVelocity.set(i, velocity);
      velocities.push(velocity);
    }
    if (frame === 1) assert.ok(new Set(velocities.map(v => v.toFixed(3))).size > 100);
    const mean = velocities.reduce((sum, v) => sum + v, 0) / velocities.length;
    if (mean > 5) positive++;
    if (mean < -5) negative++;
    previous = current;
  }
  assert.ok(leftWraps > 0 && rightWraps > 0);
  assert.ok(positive > 0 && negative > 0);
});

test('motion is consistent across animation frame rates', () => {
  function simulate(fps) {
    const t = tab(); t.click();
    t.window.innerHeight = 1e6; t.emit('window:resize');
    t.tick(0);
    let arcs;
    for (let i = 1; i <= fps * 5; i++) arcs = t.tick(i * 1000 / fps);
    return arcs;
  }
  const slow = simulate(30), fast = simulate(120);
  for (let i = 0; i < slow.length; i++) {
    assert.ok(Math.abs(slow[i][0] - fast[i][0]) < 1e-8);
    assert.ok(Math.abs(slow[i][1] - fast[i][1]) < 1e-7);
  }
});

test('unavailable Canvas context leaves no resources', () => {
  const t = tab({ contextAvailable: false });
  t.click(); t.click();
  assert.equal(t.nodes.size, 0);
  assert.equal(t.frames.size, 0);
  assert.equal(t.listenerCount(), 0);
});

test('cover grows smoothly and unevenly, stays capped, pauses, resizes and resets', () => {
  const t = tab(); t.click();
  t.window.innerWidth = 240; t.window.innerHeight = 120;
  t.emit('window:resize');
  t.tick(0);
  const depths = () => t.cover().map(([, y]) => t.window.innerHeight - y);
  assert.ok(depths().every(depth => depth === 0));
  let previous = depths();
  for (let frame = 1; frame <= 100; frame++) {
    t.tick(frame * 100);
    const current = depths();
    current.forEach((depth, i) => {
      assert.ok(depth >= previous[i] - 1e-10);
      assert.ok(depth - previous[i] < 2, 'cover must grow gradually');
      assert.ok(depth >= 0 && depth <= 30);
    });
    previous = current;
  }
  const surface = previous.filter(depth => depth > 0);
  assert.ok(surface.length > 0, 'bottom arrivals must deposit snow');
  assert.ok(Math.max(...surface) - Math.min(...surface) > 0.1, 'cover must be uneven');
  t.document.hidden = true; t.emit('document:visibilitychange');
  assert.equal(t.frames.size, 0);
  t.document.hidden = false; t.emit('document:visibilitychange');
  t.tick(100000);
  assert.deepEqual(depths(), previous, 'hidden time must not advance accumulation');
  t.window.innerWidth = 480; t.window.innerHeight = 300; t.window.scrollY = 5000;
  t.emit('window:resize'); t.tick(100000);
  depths().forEach((depth, i) => assert.ok(Math.abs(depth - previous[i]) < 1e-10));
  assert.equal(t.cover().at(-1)[1], 300, 'cover remains anchored to viewport bottom');
  for (let frame = 1; frame <= 3000; frame++) {
    t.tick(100000 + frame * 100);
    assert.ok(depths().every(depth => depth >= 0 && depth <= 30));
  }
  assert.ok(Math.max(...depths()) > 29, 'long accumulation approaches the cap');
  // Inspect the actual surface, excluding the path's bottom closing corners.
  const matureSurface = depths().slice(1, -1);
  assert.ok(Math.min(...matureSurface) < 10, 'mature valleys must remain visibly deep');
  assert.ok(Math.max(...matureSurface) - Math.min(...matureSurface) > 18);
  t.click();
  assert.equal(t.nodes.size, 0); assert.equal(t.listenerCount(), 0);
  t.click(); t.tick(500000);
  assert.ok(depths().every(depth => depth === 0), 'restarting clears accumulated snow');
});

test('mature drifts keep distinct irregular peaks and valleys across random profiles', () => {
  const profiles = [];
  for (const seed of [1, 42, 812]) {
    const t = tab({ seed }); t.click();
    t.window.innerHeight = 60; t.emit('window:resize');
    t.tick(0);
    // Thirty simulated minutes, enough to saturate the previous flat profile.
    for (let frame = 1; frame <= 18000; frame++) t.tick(frame * 100);
    const path = t.cover();
    // Quadratic control points are the profile samples (the last sample is a line).
    const samples = path.slice(2, -2).filter((_, i) => i % 2 === 0)
      .map(([x, y]) => ({ x, depth: 60 - y }));
    const peaks = [], valleys = [];
    for (let i = 1; i < samples.length - 1; i++) {
      const a = samples[i - 1].depth, b = samples[i].depth, c = samples[i + 1].depth;
      if (b > a && b > c) peaks.push(samples[i]);
      if (b < a && b < c) valleys.push(samples[i]);
    }
    assert.ok(peaks.length >= 3 && valleys.length >= 2);
    assert.ok(peaks.every(p => p.depth > 19 && p.depth <= 30));
    assert.ok(valleys.every(p => p.depth < 10));
    assert.ok(Math.max(...peaks.map(p => p.depth)) - Math.min(...peaks.map(p => p.depth)) > 1);
    const gaps = peaks.slice(1).map((p, i) => p.x - peaks[i].x);
    assert.ok(Math.max(...gaps) - Math.min(...gaps) > 10, 'peak spacing must not repeat');
    profiles.push(samples.map(p => p.depth.toFixed(2)).join(','));
    const cachedPaths = t.pathCount();
    for (let frame = 18001; frame <= 18100; frame++) t.tick(frame * 100);
    assert.equal(t.pathCount(), cachedPaths, 'saturated cover must reuse its cached path');
  }
  assert.equal(new Set(profiles).size, 3, 'each activation can create a different silhouette');
});

test('settled cover geometry is reused and invalidated on resize and restart', () => {
  const t = tab(); t.click();
  t.window.innerHeight = 1e6; t.emit('window:resize');
  t.tick(0);
  const initialPaths = t.pathCount();
  for (let i = 0; i < 100; i++) t.tick(0);
  assert.equal(t.pathCount(), initialPaths, 'no path allocation each frame');
  const before = t.cover();
  t.window.innerWidth = 500; t.emit('window:resize'); t.tick(0);
  assert.equal(t.pathCount(), initialPaths + 1);
  assert.notDeepEqual(t.cover(), before);
  t.emit('window:resize'); t.tick(0);
  assert.equal(t.pathCount(), initialPaths + 1, 'unchanged resize must not reset Canvas');
  t.click(); t.click(); t.tick(0);
  assert.ok(t.pathCount() > initialPaths + 1);
});
