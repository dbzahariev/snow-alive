import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tab } from './helpers/tab.mjs';

function start(count = 150) {
  const page = tab();
  page.window.innerHeight = 1e6;
  page.inject(); page.update({ enabled: true, count });
  page.tick(0);
  return page;
}

test('high refresh callbacks never update or draw faster than 60 FPS', () => {
  for (const refresh of [60, 120, 144, 165, 240, 360]) {
    const page = start();
    let previousRender = 0;
    let renders = page.work().renders;
    for (let frame = 1; frame <= refresh * 2; frame++) {
      const time = frame * 1000 / refresh;
      const before = page.work();
      page.tick(time);
      const after = page.work();
      if (after.renders !== renders) {
        assert.equal(after.renders, renders + 1, 'one update, never a catch-up loop');
        assert.ok(time - previousRender >= 1000 / 60 - 0.000001);
        previousRender = time;
        renders = after.renders;
      } else assert.equal(after.sineCalls, before.sineCalls, 'skipped callbacks do no particle math');
      assert.equal(page.frames.size, 1);
    }
    assert.ok(renders - 1 <= 120);
    assert.ok(renders > 80, 'the cap must not suppress ordinary animation');
  }
});

test('delta time preserves speed and sway across 20, 30, 60 and high refresh displays', () => {
  const snapshots = [];
  for (const fps of [20, 30, 60, 120, 240]) {
    const page = start();
    let particles;
    for (let frame = 1; frame <= fps * 2; frame++) particles = page.tick(frame * 1000 / fps);
    snapshots.push(particles);
  }
  for (const particles of snapshots.slice(1)) {
    for (let i = 0; i < particles.length; i++) {
      assert.ok(Math.abs(particles[i][0] - snapshots[0][i][0]) < 1e-8);
      assert.ok(Math.abs(particles[i][1] - snapshots[0][i][1]) < 1e-7);
    }
  }
});

test('a long stall discards elapsed time, causes no burst or jump, and resumes normally', () => {
  const page = start(20);
  page.update({ count: 150 });
  const before = page.tick(50);
  const cover = page.cover();
  const work = page.work();
  assert.deepEqual(page.tick(5000), before);
  assert.deepEqual(page.cover(), cover);
  assert.equal(page.work().renders, work.renders + 1);
  assert.deepEqual(page.tick(5001), before);
  assert.equal(page.work().renders, work.renders + 1, 'no accumulated missed frames');
  const next = page.tick(5050);
  assert.equal(next.length, 21, 'birth clock advances only by the two real 50 ms steps');
  assert.ok(next[0][1] > before[0][1] && next[0][1] - before[0][1] <= 4.5);
  page.document.hidden = true; page.emit('document:visibilitychange');
  assert.equal(page.frames.size, 0);
  page.document.hidden = false; page.emit('document:visibilitychange');
  assert.deepEqual(page.tick(100000), next);
  page.update({ enabled: false });
  assert.equal(page.frames.size, 0); assert.equal(page.listenerCount(), 0);
});

test('skipped frames preserve cover and resize redraw waits for the next allowed frame', () => {
  const page = tab(); page.click();
  page.tick(0);
  for (let i = 1; i <= 100; i++) page.tick(i * 100);
  const previous = page.cover();
  const work = page.work();
  page.update({ count: 10 });
  page.tick(10001);
  assert.deepEqual(page.cover(), previous);
  assert.deepEqual(page.work(), work);
  page.window.innerWidth = 500; page.emit('window:resize');
  page.tick(10002);
  assert.deepEqual(page.work(), work);
  page.tick(10017);
  assert.equal(page.work().renders, work.renders + 1);
  assert.equal(page.nodes.get('snowtab-canvas').width, 1000);
});
