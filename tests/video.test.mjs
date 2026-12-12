import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combinedSurfaceCode as surfaceCode } from './helpers/surface-module.mjs';
import { tab } from './helpers/tab.mjs';

function media({ tagName = 'VIDEO', src = '', top = 120, left = 100, width = 400, height = 240 } = {}) {
  return {
    tagName, src, isConnected: true, visible: true, parentElement: null,
    rect: { left, top, width, height, get right() { return this.left + this.width; }, get bottom() { return this.top + this.height; } },
    get offsetWidth() { return this.rect.width; }, get offsetHeight() { return this.rect.height; },
    computed: { display: 'block', transform: 'none', backgroundColor: 'black', borderTopWidth: '0px', overflowX: 'visible', overflowY: 'visible',
      borderTopLeftRadius: '0px', borderTopRightRadius: '0px', borderBottomLeftRadius: '0px', borderBottomRightRadius: '0px' },
    checkVisibility() { return this.visible; }, getBoundingClientRect() { this.onRead?.(); return this.rect; },
    matches() { return false; }, contains(element) { return element === this; }, getAttribute() { return null; },
  };
}

function setup(videos = [media()]) {
  const page = tab({ videos });
  for (const element of videos) element.onRead = () => page.recordRectRead();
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
  assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), '');
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx); snow.draw(ctx, 0);
  page.paths().at(-1).forEach(([x, y], i) => { assert.equal(x, original[i][0]); assert.ok(Math.abs(y - original[i][1] - 50) < 1e-8); });
  page.document.fullscreenElement = videos[0]; page.emit('document:fullscreenchange'); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.ok(page.clips()[0].path.rounded, 'fullscreen protection must use player bounds; fullscreen visibility is independent');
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
  assert.ok(page.clips()[0].path.rounded, 'motion retains a local video mask');
  page.emit('document:transitionrun', { target: video, propertyName: 'top' });
  page.emit('document:pointerover', { target: video }); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.ok(page.clips()[0].path.rounded, 'hover must not hide the full Canvas');
  video.rect.top = 200;
  page.emit('document:transitionend', { target: video, propertyName: 'left' }); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips()[0].path.rounded[1], 200, 'moving geometry is committed without hiding Canvas');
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


test('real YouTube structure: viewport BODY overflow, hidden inner video, stable player identity and SPA/mode geometry', () => {
  const player = media({ tagName: 'DIV' });
  player.id = 'movie_player';
  player.matches = selector => selector.includes('#movie_player');
  player.closest = () => player;
  const video = media(); video.visible = false; video.closest = () => player;
  player.contains = element => element === player || element === video;
  const { page, snow, ctx } = setup([player, video]);
  const root = page.document.documentElement;
  root.computed = { overflowX: 'visible', overflowY: 'visible' };
  const body = media({ tagName: 'BODY', top: 0, left: 0, width: 1000, height: 0 });
  body.computed.overflowX = 'auto'; body.computed.overflowY = 'scroll'; body.parentElement = root;
  page.document.body = body; player.parentElement = body;
  page.emit('document:scroll'); page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips().length, 1, 'VIDEO and its player must produce one mask');
  assert.deepEqual(Array.from(page.clips()[0].path.rounded.slice(0, 4)), [100, 120, 400, 240]);
  for (let i = 0; i < 10; i++) { snow.land(0, 120, 300, 3); snow.draw(ctx, 0.1); }
  assert.ok(page.paths().length);
  const before = page.paths().at(-1);
  video.isConnected = false; // YouTube replaces VIDEO but retains #movie_player.
  page.emit('document:yt-navigate-finish'); page.flushLayout(); ctx.clearRect(); snow.draw(ctx, 0);
  assert.deepEqual(page.paths().at(-1), before, 'navigation must preserve the player drift');
  for (const rect of [ { left: 0, top: 56, width: 1000, height: 500 }, { left: 650, top: 550, width: 320, height: 180 } ]) {
    Object.assign(player.rect, rect);
    page.emit('document:yt-player-updated'); page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
    assert.deepEqual(Array.from(page.clips()[0].path.rounded.slice(0, 4)), [rect.left, rect.top, rect.width, rect.height]);
  }
  const reads = page.domReads();
  for (let i = 0; i < 20; i++) { snow.protect(ctx); snow.draw(ctx, 0); }
  assert.deepEqual(page.domReads(), reads);
  snow.stop(); assert.equal(page.listenerCount(), 0);
});

test('fullscreen preference pauses by default, bypasses video protection, reuses Canvas and cleans up', () => {
  const player = media({ tagName: 'DIV', top: 0, left: 0, width: 1000, height: 800 });
  player.matches = selector => selector.includes('#movie_player');
  player.append = function(canvas) { canvas.parentElement = this; };
  const page = tab({ videos: [player] }); page.click(); page.tick(0);
  const canvas = page.nodes.get('snowtab-canvas');
  page.document.fullscreenElement = player; page.emit('document:fullscreenchange'); page.flushLayout();
  assert.equal(page.frames.size, 0); assert.equal(canvas.style.getPropertyValue('display'), 'none');
  assert.equal(page.state().enabled, true);
  page.settings({ fullscreenSnow: true }); page.flushLayout(); page.tick(10000);
  assert.equal(canvas.parentElement, player); assert.equal(page.frames.size, 1);
  assert.equal(page.clips().length,0,'fullscreen snow overrides the saved video protection');
  assert.equal(page.state().videoProtection,true);
  page.update({ videoProtection: false }); page.tick(10100);
  assert.equal(page.clips().length, 0);
  page.settings({ fullscreenSnow: false }); assert.equal(page.frames.size, 0);
  page.document.fullscreenElement = null; page.emit('document:fullscreenchange'); page.flushLayout();
  assert.equal(canvas.parentElement, page.document.documentElement); page.tick(20000);
  assert.equal(page.nodes.get('snowtab-canvas'), canvas); assert.equal(page.frames.size, 1);
  page.update({ fullscreenSnow: true });
  player.tagName = 'VIDEO'; page.document.fullscreenElement = player; page.emit('document:fullscreenchange');
  assert.equal(canvas.popoverOpen, true); assert.equal(canvas.parentElement, page.document.documentElement);
  page.document.fullscreenElement = null; page.emit('document:fullscreenchange');
  assert.equal(canvas.popoverOpen, false);
  page.update({ enabled: false });
  assert.equal(page.frames.size, 0); assert.equal(page.listenerCount(), 0);
  assert.equal(page.pendingLayout(), 0); assert.equal(page.storageListenerCount(), 0);
});


test('fractional right-edge collision never reads past the final surface sample', () => {
  const left = 26.208617289769307, right = 502.753160548942, x = 502.75316054894193;
  assert.ok(x < right);
  assert.equal((x - left) / (right - left) * 32, 32, 'rounding can reach the last sample from inside');
  const { snow } = setup([media({ left, width: right - left })]);
  assert.doesNotThrow(() => snow.land(0, 120, x, 3));
  snow.stop();
});

test('unrelated thumbnail hover and mutations do not read video geometry or rebuild masks', () => {
  const { page, snow, ctx } = setup();
  snow.protect(ctx); const mask = page.clips()[0].path;
  const reads = page.domReads(), paths = page.pathCount();
  const thumbnail = { contains: () => false, matches: () => false };
  const text = { nodeType: 3 };
  for (let i = 0; i < 60; i++) {
    page.emit('document:pointerover', { target: thumbnail });
    page.emit('document:pointerout', { target: thumbnail });
    page.emit('document:focusin', { target: thumbnail });
    page.mutate(thumbnail, [
      { type: 'attributes', attributeName: 'class', target: thumbnail },
      { type: 'attributes', attributeName: 'style', target: thumbnail },
      { type: 'childList', target: thumbnail, addedNodes: [text], removedNodes: [text] },
    ]);
    page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
    assert.equal(page.clips()[0].path, mask);
  }
  assert.deepEqual(page.domReads(), reads);
  assert.equal(page.pathCount(), paths); assert.equal(page.pendingLayout(), 0);
  assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), '');
  snow.stop();
});

test('thumbnail image loads and resize notifications retain a stationary video mask and visible Canvas', () => {
  const { page, snow, ctx, videos } = setup();
  for (let i = 0; i < 10; i++) { snow.land(0, 120, 300, 3); snow.draw(ctx, 0.1); }
  const drift = page.paths().at(-1);
  ctx.clearRect(); snow.protect(ctx); const mask = page.clips()[0].path;
  const queries = page.domReads().queries;
  for (let i = 0; i < 20; i++) {
    page.emit('document:load', { target: { tagName: 'IMG' } });
    page.observers().resizes[0].callback();
    page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
    assert.equal(page.clips()[0].path, mask);
    assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), '');
  }
  assert.equal(page.domReads().queries, queries); assert.equal(page.pendingLayout(), 0);
  // An image load which actually shifts the player must still invalidate it.
  videos[0].rect.top += 40;
  page.emit('document:load', { target: { tagName: 'IMG' } });
  assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), '');
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx); snow.draw(ctx, 0);
  assert.notEqual(page.clips()[0].path, mask);
  page.paths().at(-1).forEach(([x, y], i) => { assert.equal(x, drift[i][0]); assert.ok(Math.abs(y - drift[i][1] - 40) < 1e-8); });
  snow.stop(); assert.equal(page.listenerCount(), 0);
});

test('offscreen and clipped videos cache their geometry without repeated absent-surface invalidation', () => {
  const offscreen = media({ top: 1000 });
  const clipped = media({ left: 600 });
  clipped.parentElement = { computed: { overflowX: 'visible', overflowY: 'hidden' }, parentElement: null,
    getBoundingClientRect: () => ({ top: 500, bottom: 800 }) };
  const { page, snow, ctx } = setup([offscreen, clipped]);
  const queries = page.domReads().queries;
  for (let i = 0; i < 20; i++) {
    page.emit('document:pointerover', { target: clipped });
    page.emit('document:load', { target: { tagName: 'IMG' } });
    page.flushLayout(); snow.protect(ctx);
  }
  assert.equal(page.domReads().queries, queries); assert.equal(page.pendingLayout(), 0);
  assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), '');
  clipped.rect.top = 520;
  page.mutate(clipped, [{ type: 'attributes', attributeName: 'style', target: clipped }]);
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips().length, 1); assert.equal(page.clips()[0].path.rounded[1], 520);
  snow.stop();
});

test('video colour, radius and opacity transitions retain the rectangular cached mask', () => {
  const { page, snow, ctx, videos } = setup();
  snow.protect(ctx); const mask = page.clips()[0].path;
  const queries = page.domReads().queries;
  videos[0].computed.borderTopLeftRadius = '30px';
  page.mutate(videos[0], [{ type: 'attributes', attributeName: 'style', target: videos[0] }]);
  for (const propertyName of ['opacity', 'color', 'border-top-left-radius']) {
    page.emit('document:transitionrun', { target: videos[0], propertyName });
    page.emit('document:transitionend', { target: videos[0], propertyName });
    page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
    assert.equal(page.clips()[0].path, mask);
    assert.equal(page.nodes.get('media-test').style.getPropertyValue('visibility'), '');
  }
  assert.equal(page.domReads().queries, queries); snow.stop();
});

test('video discovery, removal and iframe reload retain unchanged masks and protect new media', () => {
  const videos = [media()];
  const { page, snow, ctx } = setup(videos);
  snow.protect(ctx); const original = page.clips()[0].path;
  const added = media({ left: 600 }); added.matches = selector => selector.includes('video'); videos.push(added);
  page.mutate(page.document.documentElement, [{ type: 'childList', target: page.document.documentElement, addedNodes: [added], removedNodes: [] }]);
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips().length, 2); assert.equal(page.clips()[0].path, original);
  added.isConnected = false;
  page.mutate(page.document.documentElement, [{ type: 'childList', target: page.document.documentElement, addedNodes: [], removedNodes: [added] }]);
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips().length, 1); assert.equal(page.clips()[0].path, original);
  const frame = media({ tagName: 'IFRAME', left: 600, src: 'https://www.youtube.com/embed/example' });
  videos.push(frame); frame.matches = selector => selector.includes('iframe'); page.mutate(page.document.documentElement, [{type:'childList',target:page.document.documentElement,addedNodes:[frame],removedNodes:[]}]); page.emit('document:load', { target: frame });
  page.flushLayout(); ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips().length, 2); assert.equal(page.clips()[0].path, original);
  snow.stop(); assert.equal(page.listenerCount(), 0); assert.equal(page.pendingLayout(), 0);
});

test('a same-origin iframe reload with no video keeps discovery alive for a later dynamic video', () => {
  const frame = media({ tagName: 'IFRAME', src: '/player' });
  let present = false;
  frame.contentDocument = { documentElement: {}, querySelector: () => present ? {} : null };
  const { page, snow, ctx } = setup([frame]);
  frame.contentDocument = { documentElement: {}, querySelector: () => present ? {} : null };
  page.emit('document:load', { target: frame }); page.flushLayout();
  const observers = page.observers().mutations;
  assert.equal(observers.length, 3, 'main document, old frame and replacement frame');
  assert.equal(observers[1].connected, false);
  assert.equal(observers[2].connected, true);
  present = true; observers[2].callback([]); page.flushLayout();
  ctx.clearRect(); snow.protect(ctx);
  assert.equal(page.clips().length, 1);
  snow.stop(); assert.ok(observers.every(observer => !observer.connected));
});

test('rounded video corners retain precise native exposure while the complete player stays protected', () => {
  const video = media(); video.computed.borderTopLeftRadius = '20px';
  const page = tab({ videos: [video] });
  const probe = page.evaluate(`(() => { ${surfaceCode};
    const canvas = document.createElement('canvas'), dom = createDomCoordinator(canvas), flags=[];
    dom.exposure = (element,band,flag)=>{flags.push(flag);return ()=>false};
    const snow = createButtonSnow(canvas,true,dom);dom.flush();return {flags,snow}; })()`);
  assert.deepEqual(Array.from(probe.flags), ['none'], 'rounded video top edges cannot use a rectangular visibility shortcut');
  probe.snow.protect(page.drawingContext); assert.equal(page.clips().length, 1);
  assert.equal(probe.snow.land(0, 120, 300, 3), false);
  probe.snow.stop(); assert.equal(page.listenerCount(), 0);
});


test('independent button Canvas uses the existing video mask and updates it without repainting snowfall', () => {
  const video=media();const page=tab({videos:[video]});page.click();page.tick(0);
  assert.equal(page.buttonClips().length,1);
  assert.equal(page.buttonClips()[0].path,page.clips()[0].path,'both layers must share the exact same video protection mask');
  const work=page.work();
  video.rect.top=200;page.emit('document:scroll');page.flushScroll();page.flushLayout();
  assert.equal(page.buttonClips()[0].path.rounded[1],200);
  assert.deepEqual(page.work(),work,'updating the button layer mask must not force a snowfall frame');
  page.update({videoProtection:false});assert.equal(page.buttonClips().length,0);
  page.update({enabled:false});
});


for (const fullscreenSnow of [false,true]) for (const videoProtection of [false,true]) {
  test(`fullscreen priority: fullscreen=${fullscreenSnow}, video protection=${videoProtection}`, () => {
    const player=media({tagName:'DIV',top:0,left:0,width:1000,height:800});
    player.matches=selector=>selector.includes('#movie_player');
    player.append=function(canvas){canvas.parentElement=this;};
    const page=tab({videos:[player]}); page.click();
    page.update({fullscreenSnow,videoProtection}); page.tick(0);
    const canvas=page.nodes.get('snowtab-canvas'), buffers=page.backingBuffers();
    const normal=()=>{
      assert.equal(page.frames.size,1);
      assert.equal(page.clips().some(c=>c.path.rounded),page.state().videoProtection);
      assert.equal(canvas.parentElement,page.document.documentElement);
    };
    normal();
    page.document.fullscreenElement=player; page.emit('document:fullscreenchange');
    assert.equal(page.state().videoProtection,videoProtection,'entry never changes preference');
    assert.equal(page.frames.size,fullscreenSnow?1:0);
    if(fullscreenSnow){page.tick(100);assert.equal(page.clips().length,0);assert.equal(page.buttonClips().length,0);}
    for(const protection of [!videoProtection,videoProtection]) {
      page.settings({videoProtection:protection});
      assert.equal(page.state().videoProtection,protection);
      assert.equal(page.frames.size,fullscreenSnow?1:0);
      if(fullscreenSnow){page.tick(protection?200:300);assert.equal(page.clips().length,0);}
    }
    page.settings({fullscreenSnow:!fullscreenSnow});
    assert.equal(page.frames.size,fullscreenSnow?0:1,'live fullscreen preference applies immediately');
    if(!fullscreenSnow){page.tick(400);assert.equal(page.clips().length,0);}
    page.settings({fullscreenSnow});
    page.document.fullscreenElement=null; page.emit('document:fullscreenchange');page.tick(500);
    normal();
    assert.equal(page.state().videoProtection,videoProtection,'exit restores saved video protection');
    assert.equal(page.nodes.size,1);assert.equal(page.nodes.get('snowtab-canvas'),canvas);
    page.backingBuffers().forEach((buffer,i)=>assert.equal(buffer,buffers[i],'same Worker backing buffers'));
    page.update({enabled:false});assert.equal(page.frames.size,0);assert.equal(page.listenerCount(),0);
  });
}
