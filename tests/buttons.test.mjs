import assert from 'node:assert/strict';
import { test } from 'node:test';
import { surfaceCode as moduleCode } from './helpers/surface-module.mjs';
import { tab } from './helpers/tab.mjs';

function button({ left = 100, top = 120, width = 160, height = 36, radius = '18px', tag = 'button' } = {}) {
  return {
    isConnected: true, visible: true, parentElement: null, tag,
    rect: { left, top, width, height, get right() { return this.left + this.width; }, get bottom() { return this.top + this.height; } },
    get offsetWidth() { return this.rect.width; }, get offsetHeight() { return this.rect.height; },
    computed: { display: 'inline-flex', transform: 'none', backgroundColor: 'rgb(30, 60, 90)', borderTopWidth: '1px',
      overflowX: 'visible', overflowY: 'visible', borderTopLeftRadius: radius, borderTopRightRadius: radius,
      borderBottomLeftRadius: radius, borderBottomRightRadius: radius },
    checkVisibility() { return this.visible; },
    getBoundingClientRect() { this.onRead?.(); return this.rect; },
    getAttribute() { return null; }, matches() { return this.tag === 'a'; },
    contains(element) { return element === this; },
  };
}

function setup(buttons = [button()]) {
  const page = tab({ buttons });
  for (const control of buttons) control.onRead = () => page.recordRectRead();
  const snow = page.evaluate(`(() => { ${moduleCode}; return createButtonSnow(document.createElement('canvas')); })()`);
  return { page, snow, buttons, ctx: page.drawingContext };
}

test('rounded top collisions grow small irregular drifts and clip out button bodies', () => {
  const { page, snow, ctx } = setup();
  assert.equal(snow.land(0, 120, 110, 3), false, 'rounded corner is below the flat top');
  assert.equal(snow.land(130, 140, 180, 3), false, 'flakes already below a top must not teleport onto it');
  assert.equal(snow.land(0, 120, 180, 3), true);
  for (let i = 0; i < 80; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); }
  const path = page.paths().at(-1);
  assert.ok(path.length > 33);
  const base = path.slice(-33).reverse();
  const top = path.slice(1, 65).filter((_, i) => i % 2 === 0);
  const depths = top.map(([x, y], i) => base[i][1] - y);
  assert.ok(Math.max(...depths) > 1);
  assert.ok(Math.max(...depths) <= 6);
  assert.ok(Math.max(...depths) - Math.min(...depths) > 1);
  const exterior = page.clips().find(clip => clip.rule === 'evenodd');
  assert.deepEqual(Array.from(exterior.path.rounded.slice(0, 4)), [100, 120, 160, 36]);
  assert.equal(exterior.path.rounded[4][0].x, 18);
  assert.equal(exterior.path.rounded[4][0].y, 18);
  const reads = page.domReads();
  for (let i = 0; i < 50; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.016); }
  assert.deepEqual(page.domReads(), reads, 'animation must not read DOM or bounding rectangles');
});

test('scroll, resize, mutations and removal update only the coalesced geometry cache', () => {
  const { page, snow, ctx, buttons } = setup();
  snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1);
  const original = page.paths().at(-1);
  const reads = page.domReads();
  buttons[0].rect.top += 80;
  for (let i = 0; i < 30; i++) page.emit('document:scroll');
  assert.equal(page.pendingLayout(), 1);
  assert.deepEqual(page.domReads(), reads);
  assert.equal(snow.land(0, 200, 180, 3), false, 'stale coordinates must not be used');
  page.flushLayout();
  assert.equal(page.domReads().queries, reads.queries + 1);
  ctx.clearRect(); snow.draw(ctx, 0);
  const moved = page.paths().at(-1);
  assert.equal(moved.length, original.length);
  moved.forEach(([x, y], i) => { assert.equal(x, original[i][0]); assert.ok(Math.abs(y - original[i][1] - 80) < 1e-8); });
  buttons[0].rect.width = 200;
  page.emit('window:resize'); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(page.clips().find(clip => clip.rule === 'evenodd').path.rounded[2], 200);
  buttons[0].isConnected = false;
  page.mutate(); page.flushLayout();
  assert.equal(snow.land(0, 300, 180, 3), false);
  assert.equal(page.observers().resizes[0].targets.size, 1, 'removed controls must be unobserved');
  const added = button({ left: 400 }); buttons.push(added);
  page.mutate(); page.flushLayout();
  assert.equal(snow.land(0, 120, 480, 3), true);
  page.emit('document:scroll');
  snow.stop();
  assert.equal(page.pendingLayout(), 0); assert.equal(page.listenerCount(), 0);
  assert.ok(page.observers().mutations.every(observer => !observer.connected));
  assert.ok(page.observers().resizes.every(observer => observer.targets.size === 0));
  const after = page.domReads(); page.mutate(); page.flushLayout();
  assert.deepEqual(page.domReads(), after);
});

test('hidden, offscreen, occluded and clipped controls are excluded; pill radii use CSS percentages', () => {
  const hidden = button(); hidden.visible = false;
  const offscreen = button({ top: -100 });
  const plainLink = button({ tag: 'a', top: 220 }); plainLink.computed.display = 'inline';
  const clipped = button({ top: 300 });
  clipped.parentElement = { computed: { overflowX: 'visible', overflowY: 'hidden' },
    getBoundingClientRect: () => ({ top: 310, bottom: 400 }) };
  const { snow, page } = setup([hidden, offscreen, plainLink, clipped]);
  assert.equal(snow.land(-200, 700, 180, 3), false);
  const pill = button({ left: 400, width: 80, height: 40, radius: '50%' });
  const second = setup([pill]);
  assert.equal(second.snow.land(0, 120, 440, 3), true);
  second.snow.draw(second.ctx, 0.1);
  const radii = second.page.clips().find(clip => clip.rule === 'evenodd').path.rounded[4];
  assert.equal(radii[0].x, 40); assert.equal(radii[0].y, 20);
  second.page.document.elementFromPoint = () => ({});
  second.page.mutate(); second.page.flushLayout();
  assert.equal(second.snow.land(0, 200, 440, 3), false);
  page.document.hidden = true; page.emit('document:visibilitychange');
  page.mutate(); assert.equal(page.pendingLayout(), 0);
});

test('engine integration lands flakes on controls in the existing Canvas and cleans up', () => {
  const control = button({ left: 0, top: 180, width: 1000, radius: '12px' });
  const page = tab({ buttons: [control] });
  page.click();
  const initialReads = page.domReads();
  let accumulated = false;
  for (let i = 0; i <= 80; i++) {
    page.tick(i * 100);
    accumulated ||= page.paths().length > 1;
  }
  assert.ok(accumulated, 'collisions must feed visible button drifts');
  assert.equal(page.nodes.size, 1);
  assert.deepEqual(page.domReads(), initialReads);
  page.click();
  assert.equal(page.nodes.size, 0); assert.equal(page.frames.size, 0); assert.equal(page.pendingLayout(), 0);
  assert.equal(page.listenerCount(), 0);
});

test('scrolling a connected button offscreen and back retains its accumulated snow', () => {
  const { page, snow, ctx, buttons } = setup();
  for (let i = 0; i < 10; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); }
  const original = page.paths().at(-1);
  buttons[0].rect.top = -200;
  page.emit('document:scroll'); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(page.paths().length, 0);
  buttons[0].rect.top = 120;
  page.emit('document:scroll'); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.deepEqual(page.paths().at(-1), original);
  snow.stop();
});

test('hover/focus style changes keep snow visible and avoid full DOM scans or history resets', () => {
  const { page, snow, ctx, buttons } = setup();
  for (let i = 0; i < 12; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); }
  const original = page.paths().at(-1);
  const reads = page.domReads();
  buttons[0].closest = () => buttons[0];
  page.emit('document:pointerover', { target: buttons[0] });
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.deepEqual(page.paths().at(-1), original, 'pending hover checks must not hide snow');
  page.flushLayout();
  assert.equal(page.domReads().queries, reads.queries);
  page.emit('document:focusin', { target: buttons[0] }); page.flushLayout();
  assert.equal(page.domReads().queries, reads.queries);
  // A transient occlusion used to clamp all depths and targets to zero.
  const hit = page.document.elementFromPoint;
  page.document.elementFromPoint = () => ({});
  page.mutate(); page.flushLayout();
  page.document.elementFromPoint = hit;
  page.mutate(); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.deepEqual(page.paths().at(-1), original, 'temporary hit-testing failures must not erase the drift');
  buttons[0].computed.borderTopLeftRadius = '17px';
  page.emit('document:transitionend', { target: buttons[0] }); page.flushLayout(); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.ok(page.paths().at(-1).some(([, y]) => y < 119), 'radius changes must retain accumulated depth');
});
