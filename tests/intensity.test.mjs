import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tab } from './helpers/tab.mjs';

function start(count = 20, height = 800) {
  const page = tab();
  page.window.innerHeight = height;
  page.inject();
  page.update({ enabled: true, count });
  return page;
}

test('increasing intensity preserves existing motion and gradually adds only from the top', () => {
  const reference = start(20, 1e6);
  const changed = start(20, 1e6);
  const original = changed.tick(0);
  reference.tick(0);
  const originalOpacities = changed.opacities();
  changed.update({ count: 150 });
  assert.equal(changed.state().count, 150, 'popup reports the selected target');
  assert.deepEqual(changed.tick(0), original);
  for (let frame = 1; frame <= 130; frame++) {
    const time = frame * 100;
    const expected = reference.tick(time);
    const actual = changed.tick(time);
    assert.equal(actual.length, 20 + frame, 'one extra flake every 100 ms');
    assert.deepEqual(actual.slice(0, 20), expected, 'positions, radii, speed and sway remain unchanged');
    assert.deepEqual(changed.opacities().slice(0, 20), originalOpacities);
    const added = actual.at(-1);
    assert.equal(added[1] + added[2], 0, 'new flake starts exactly above the top edge');
  }
  assert.equal(changed.tick(13100).length, 150);
  assert.equal(changed.frames.size, 1);
  assert.equal(changed.listenerCount(), 8);
});

test('decreasing intensity retires only landed flakes and preserves the cover', () => {
  const page = start(150, 300);
  let previous = page.tick(0);
  for (let frame = 1; frame <= 100; frame++) previous = page.tick(frame * 100);
  const canvas = page.nodes.get('snowtab-canvas');
  const cover = page.cover();
  page.update({ count: 10 });
  assert.deepEqual(page.tick(10000), previous, 'no abrupt removal on slider input');
  assert.deepEqual(page.cover(), cover, 'the accumulated cover is retained');
  let removed = 0;
  for (let frame = 1; frame <= 130; frame++) {
    const current = page.tick(10000 + frame * 100);
    assert.ok(current.length <= previous.length);
    assert.ok(current.length >= 10);
    const remaining = new Set(current.map(p => p[2])); // Seeded radii identify the existing flakes.
    for (const [x, y, radius] of previous) {
      if (!remaining.has(radius)) {
        removed++;
        assert.ok(y + radius >= 300 - 30 - 9, 'excess flake must reach the snow surface before retiring');
      }
    }
    previous = current;
  }
  assert.equal(removed, 140);
  assert.equal(previous.length, 10);
  assert.equal(page.nodes.get('snowtab-canvas'), canvas);
  assert.ok(page.cover().some(([, y]) => y < 300));
  for (let frame = 1; frame <= 100; frame++) assert.equal(page.tick(23000 + frame * 100).length, 10);
});

test('rapid target changes cancel obsolete births and retirement decisions without exceeding 150', () => {
  const page = start(20, 120);
  page.tick(0);
  for (const count of [150, 10, 140, 30, 150, 10]) page.update({ count });
  assert.equal(page.tick(0).length, 20);
  assert.equal(page.state().count, 10);
  for (let frame = 1; frame <= 50; frame++) assert.ok(page.tick(frame * 100).length <= 20);
  page.update({ count: 150 });
  for (let frame = 1; frame <= 30; frame++) assert.ok(page.tick(5000 + frame * 100).length <= 10 + frame);
  const before = page.tick(8000);
  // A higher target cancels retirement; there are no per-particle retirement flags.
  page.update({ count: 10 }); page.update({ count: 150 });
  assert.deepEqual(page.tick(8000), before);
  page.update({ count: 40 });
  for (let frame = 1; frame <= 200; frame++) assert.ok(page.tick(8000 + frame * 100).length <= 40);
  assert.equal(page.tick(28100).length, 40);
  page.update({ count: 150 });
  page.document.hidden = true; page.emit('document:visibilitychange');
  assert.equal(page.frames.size, 0);
  page.document.hidden = false; page.emit('document:visibilitychange');
  assert.equal(page.tick(1000000).length, 40, 'hidden time must not create a burst');
  for (let frame = 1; frame <= 120; frame++) {
    const actual = page.tick(1000000 + frame * 100);
    assert.ok(actual.length <= 150);
  }
  assert.equal(page.tick(1012100).length, 150);
  page.update({ enabled: false });
  assert.equal(page.nodes.size, 0); assert.equal(page.frames.size, 0); assert.equal(page.listenerCount(), 0);
});
