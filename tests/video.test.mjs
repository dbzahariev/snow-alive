import assert from 'node:assert/strict';
import { test } from 'node:test';
import { surfaceCode } from './helpers/surface-module.mjs';
import { tab } from './helpers/tab.mjs';

function media({ tagName = 'VIDEO', src = '', top = 120, left = 100, width = 400, height = 240 } = {}) {
  return {
    tagName, src, isConnected: true, visible: true, parentElement: null,
    rect: { left, top, width, height, get right() { return this.left + this.width; }, get bottom() { return this.top + this.height; } },
    get offsetWidth() { return this.rect.width; }, get offsetHeight() { return this.rect.height; },
    computed: { display: 'block', transform: 'none', backgroundColor: 'black', borderTopWidth: '0px', overflowX: 'visible', overflowY: 'visible',
      borderTopLeftRadius: '0px', borderTopRightRadius: '0px', borderBottomLeftRadius: '0px', borderBottomRightRadius: '0px' },
    checkVisibility() { return this.visible; }, getBoundingClientRect() { return this.rect; },
    matches() { return false; }, contains(element) { return element === this; }, getAttribute() { return null; },
  };
}

function setup(videos = [media()]) {
  const page = tab({ videos });
  const snow = page.evaluate(`(() => { ${surfaceCode}; const canvas = document.createElement('canvas'); canvas.id='media-test';
    document.documentElement.append(canvas); return createButtonSnow(canvas, true); })()`);
  return { page, snow, ctx: page.drawingContext, videos };
}

test('video masks cover the complete player including controls and preserve top-edge drifts', () => {
  const { page, snow, ctx, videos } = setup();
  snow.protect(ctx);
  assert.deepEqual(Array.from(page.clips()[0].path.rounded.slice(0, 4)), [100, 120, 400, 240]);
  assert.equal(page.clips()[0].rule, 'evenodd');
  for (let i = 0; i < 20; i++) { assert.equal(snow.land(0, 120, 300, 3), true); snow.draw(ctx, 0.1); }
  assert.ok(page.paths().length > 0);
  const original = page.paths().at(-1);
  const reads = page.domReads();
  for (let i = 0; i < 50; i++) { snow.protect(ctx); snow.draw(ctx, 0); }
  assert.deepEqual(page.domReads(), reads);
  videos[0].rect.top += 50;
  page.emit('document:scroll');
  assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), 'hidden');
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx); snow.draw(ctx, 0);
  page.paths().at(-1).forEach(([x, y], i) => { assert.equal(x, original[i][0]); assert.ok(Math.abs(y - original[i][1] - 50) < 1e-8); });
  page.document.fullscreenElement = videos[0]; page.emit('document:fullscreenchange'); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded, undefined, 'fullscreen must leave an empty clip');
  page.document.fullscreenElement = null; page.emit('document:fullscreenchange'); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.ok(page.clips()[0].path.rounded);
  snow.stop();
  assert.equal(page.listenerCount(), 0); assert.equal(page.pendingLayout(), 0);
});

test('partially scrolled video remains masked; CSS motion stays protected until its end', () => {
  const video = media({ top: -100 });
  const { page, snow, ctx } = setup([video]);
  snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded[1], -100);
  page.emit('document:transitionrun', { target: video, propertyName: 'left' }); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded, undefined);
  page.emit('document:transitionrun', { target: video, propertyName: 'top' });
  page.emit('document:pointerover', { target: video }); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded, undefined, 'hover must not prematurely finish video motion');
  video.rect.top = 200;
  page.emit('document:transitionend', { target: video, propertyName: 'left' }); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded, undefined, 'other active transitions must stay protected');
  page.emit('document:transitioncancel', { target: video, propertyName: 'top' }); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded[1], 200);
});

test('YouTube and same-origin embeds use outer bounds without requiring cross-origin access', () => {
  const youtube = media({ tagName: 'IFRAME', src: 'https://www.youtube-nocookie.com/embed/example' });
  Object.defineProperty(youtube, 'contentDocument', { get() { throw new Error('Cross origin'); } });
  const unknown = media({ tagName: 'IFRAME', src: 'https://other.invalid/app', left: 600 });
  const same = media({ tagName: 'IFRAME', src: '/player', top: 400 });
  same.contentDocument = { documentElement: {}, querySelector: () => ({ tagName: 'VIDEO' }) };
  const { page, snow, ctx } = setup([youtube, unknown, same]);
  snow.protect(ctx);
  assert.equal(page.clips().length, 2);
  assert.equal(page.clips()[0].path.rounded[0], 100);
  assert.ok(page.observers().mutations.length > 1, 'same-origin frames must be observed for dynamic videos');
  snow.stop();
  assert.ok(page.observers().mutations.every(observer => !observer.connected));
});

test('live independent settings preserve floor snow and clean up cross-tab preference listeners', () => {
  const page = tab({ videos: [media()] }); page.click();
  page.tick(0);
  for (let i = 1; i <= 80; i++) page.tick(i * 100);
  const canvas = page.nodes.get('snowtab-canvas');
  const floor = page.cover();
  assert.equal(page.storageListenerCount(), 1);
  page.update({ buttonSnow: false });
  assert.equal(page.state().buttonSnow, false); assert.equal(page.state().videoProtection, true);
  page.update({ videoProtection: false });
  assert.equal(page.nodes.get('snowtab-canvas'), canvas);
  assert.deepEqual(page.tick(8000), page.tick(8000));
  assert.deepEqual(page.cover(), floor);
  page.tick(8100);
  assert.equal(page.clips().length, 0);
  page.settings({ buttonSnow: true, videoProtection: true });
  assert.equal(page.state().buttonSnow, true); assert.equal(page.state().videoProtection, true);
  page.tick(8200); assert.ok(page.clips().length > 0);
  page.update({ enabled: false });
  assert.equal(page.storageListenerCount(), 0); assert.equal(page.listenerCount(), 0);
  assert.equal(page.pendingLayout(), 0);
});
