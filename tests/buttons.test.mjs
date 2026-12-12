import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combinedSurfaceCode as moduleCode } from './helpers/surface-module.mjs';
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
    getAttribute() { return null; }, matches(selector) { return selector === 'a[href]' ? this.tag === 'a' : selector.includes(this.tag); },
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
  // The engine flushes queued geometry before the next Canvas draw.
  page.flushLayout();
  assert.equal(page.domReads().queries, reads.queries);
  ctx.clearRect(); snow.draw(ctx, 0);
  const moved = page.paths().at(-1);
  assert.equal(moved.length, original.length);
  moved.forEach(([x, y], i) => { assert.equal(x, original[i][0]); assert.ok(Math.abs(y - original[i][1]) < 1e-8); });
  buttons[0].rect.width = 200;
  page.emit('window:resize'); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(snow.snapshot()[0].right - snow.snapshot()[0].left, 200);
  buttons[0].isConnected = false;
  page.mutate(); page.flushLayout();
  assert.equal(snow.land(0, 300, 180, 3), false);
  assert.equal(page.observers().resizes[0].targets.size, 1, 'removed controls must be unobserved');
  const added = button({ left: 400 }); buttons.push(added);
  page.mutate(page.document.documentElement, [{type:'childList',target:page.document.documentElement,addedNodes:[added],removedNodes:[]}]); page.flushLayout();
  page.flushLayout(); // Newly discovered contours get their independent exposure task.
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

test('scrolling a button offscreen detaches its snow and returns with an empty cap', () => {
  const { page, snow, ctx, buttons } = setup();
  for (let i = 0; i < 10; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); }
  const original = page.paths().at(-1);
  buttons[0].rect.top = -200;
  page.emit('document:scroll'); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.deepEqual(page.paths().at(-1), original, 'detached snow stays at its last viewport position');
  snow.draw(ctx, 3);
  buttons[0].rect.top = 120;
  page.emit('document:scroll'); page.flushLayout();
  ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(page.paths().length, 0, 'returning control starts empty');
  snow.stop();
});

test('hover/focus style changes keep snow visible and avoid full DOM scans or history resets', () => {
  const { page, snow, ctx, buttons } = setup();
  for (let i = 0; i < 12; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); }
  const original = page.paths().at(-1);
  const reads = page.domReads();
  buttons[0].closest = selector => selector.includes('[role="button"]') ? buttons[0] : null;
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

test('player progress and time mutations do not rescan or hit-test button drifts', () => {
  const control = button();
  const plainLink = button({ tag: 'a', top: 200 }); plainLink.computed.display = 'inline';
  const { page, snow, ctx } = setup([control, plainLink]);
  for (let i = 0; i < 10; i++) { snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); }
  const drift = page.paths().at(-1);
  const reads = page.domReads();
  const player = { contains: element => element === control || element === plainLink };
  player.closest = () => player;
  const progress = { closest: () => player, contains: () => false };
  const text = { nodeType: 3 };
  for (let i = 0; i < 60; i++) {
    page.mutate(progress, [
      { type: 'attributes', attributeName: 'style', target: progress },
      { type: 'attributes', attributeName: 'class', target: progress },
      { type: 'childList', target: progress, addedNodes: [text], removedNodes: [text] },
    ]);
    page.flushLayout();
    snow.draw(ctx, 0);
  }
  assert.deepEqual(page.domReads(), reads, 'paint-only player updates must perform no geometry work');
  assert.deepEqual(page.paths().at(-1), drift);
  assert.equal(page.pendingLayout(), 0);
  // A mode class change checks cached outlines without rescanning plain links.
  page.mutate(player, [{ type: 'attributes', attributeName: 'class', target: player }]);
  page.flushLayout(); page.flushLayout();
  assert.equal(page.domReads().queries, reads.queries);
  // A real position change still refreshes the cap and retains accumulated snow.
  control.rect.top += 40;
  page.mutate(player, [{ type: 'attributes', attributeName: 'style', target: player }]);
  page.flushLayout(); page.flushLayout(); ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(page.domReads().queries, reads.queries);
  page.paths().at(-1).forEach(([x, y], i) => { assert.equal(x, drift[i][0]); assert.ok(Math.abs(y - drift[i][1]) < 1e-8); });
  snow.stop(); assert.equal(page.listenerCount(), 0); assert.equal(page.pendingLayout(), 0);
});

test('player structural changes and page overlays still invalidate button exposure', () => {
  const { page, snow, ctx, buttons } = setup();
  const player = { contains: element => buttons.includes(element) };
  player.closest = selector => selector.includes('#movie_player') ? player : null;
  const added = button({ left: 400 }); added.nodeType = 1; buttons.push(added);
  page.mutate(player, [{ type: 'childList', target: player, addedNodes: [added], removedNodes: [] }]);
  page.flushLayout();
  assert.equal(snow.land(0, 120, 480, 3), true, 'new player controls must still be discovered');
  snow.draw(ctx, 0.1);
  const reads = page.domReads().queries;
  const overlay = { closest: () => null };
  page.document.elementFromPoint = () => overlay;
  page.mutate(overlay, [{ type: 'attributes', attributeName: 'style', target: overlay }]);
  page.flushLayout(); ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(page.domReads().queries, reads);
  assert.equal(page.paths().length, 0, 'page overlays must still occlude button snow');
  snow.stop();
});

test('real layout shifts detach player button drifts when text or siblings change', () => {
  const control = button();
  const page = tab({ buttons: [control], layoutShifts: true });
  const snow = page.evaluate(`(() => { ${moduleCode}; return createButtonSnow(document.createElement('canvas')); })()`);
  snow.land(0, 120, 180, 3); snow.draw(page.drawingContext, 0.1);
  const original = page.paths().at(-1);
  const reads = page.domReads().queries;
  page.shiftLayout(); page.shiftLayout(); page.flushLayout();
  assert.equal(page.domReads().queries, reads, 'unchanged outlines do not rebuild caps');
  control.rect.top += 20;
  page.shiftLayout(); page.shiftLayout();
  assert.equal(page.pendingLayout(), 1, 'layout checks must coalesce');
  page.flushLayout(); page.flushLayout(); page.drawingContext.clearRect(); snow.draw(page.drawingContext, 0);
  assert.equal(page.domReads().queries, reads);
  page.paths().at(-1).forEach(([x, y], i) => { assert.equal(x, original[i][0]); assert.ok(Math.abs(y - original[i][1]) < 1e-8); });
  snow.stop(); page.shiftLayout();
  assert.equal(page.pendingLayout(), 0); assert.equal(page.listenerCount(), 0);
});

test('YouTube thumbnail image replacement and loads check cached controls without full scans', () => {
  const { page, snow, ctx, buttons } = setup();
  snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1);
  const drift = page.paths().at(-1), queries = page.domReads().queries;
  const card = { contains: element => buttons.includes(element) };
  const closest = selector => selector.includes('yt-lockup-view-model') ? card : null;
  const thumbnail = { closest, contains: () => false };
  const image = { closest, contains: () => false, tagName: 'IMG', nodeType: 1,
    matches: () => false, querySelector: () => null };
  for (let i = 0; i < 30; i++) {
    page.mutate(thumbnail, [
      { type: 'attributes', attributeName: 'style', target: image },
      { type: 'attributes', attributeName: 'src', target: image },
      { type: 'childList', target: thumbnail, addedNodes: [image], removedNodes: [image] },
    ]);
    page.emit('document:load', { target: image }); page.flushLayout();
    ctx.clearRect(); snow.draw(ctx, 0);
    assert.deepEqual(page.paths().at(-1), drift);
  }
  assert.equal(page.domReads().queries, queries);
  buttons[0].rect.top += 20;
  page.emit('document:load', { target: image }); page.flushLayout(); page.flushLayout();
  assert.equal(page.domReads().queries, queries, 'real thumbnail-induced geometry shifts must refresh');
  const added = button({ left: 400 }); added.nodeType = 1;
  added.matches = selector => selector.includes('button'); buttons.push(added);
  page.mutate(thumbnail, [{ type: 'childList', target: thumbnail, addedNodes: [added], removedNodes: [] }]);
  page.flushLayout();
  assert.equal(snow.land(0, 120, 480, 3), true, 'new thumbnail controls must still be discovered');
  snow.stop(); assert.equal(page.pendingLayout(), 0); assert.equal(page.listenerCount(), 0);
});

test('decorative bounds cache retains overlay occlusion and restores caps after hide or stacking changes', () => {
  const { page, snow, ctx, buttons } = setup();
  snow.land(0, 120, 180, 3); snow.draw(ctx, 0.1); const drift = page.paths().at(-1);
  const hit = page.document.elementFromPoint;
  const overlay = { nodeType: 1, visible: true, isConnected: true, closest: () => null, contains: () => false,
    computed: { pointerEvents: 'auto', zIndex: '1' },
    rect: { left: 100, right: 260, top: 100, bottom: 160 },
    getBoundingClientRect() { return this.rect; }, checkVisibility() { return this.visible; } };
  page.document.elementFromPoint = () => overlay;
  const update = () => page.mutate(overlay, [{ type: 'attributes', attributeName: 'style', target: overlay }]);
  update(); page.flushLayout(); ctx.clearRect(); snow.draw(ctx, 0);
  assert.equal(page.paths().length, 0);
  const queries = page.domReads().queries;
  for (let i = 0; i < 20; i++) {
    update();
    page.mutate(overlay, [{ type: 'characterData', target: { nodeType: 3, parentElement: overlay } }]);
    page.flushLayout();
  }
  assert.equal(page.domReads().queries, queries, 'unchanged tooltip graphics do not repeat hit testing');
  page.document.elementFromPoint = hit; overlay.computed.pointerEvents = 'none';
  update(); page.flushLayout(); ctx.clearRect(); snow.draw(ctx, 0);
  assert.deepEqual(page.paths().at(-1), drift, 'stacking/hit-test style changes must restore exposure');
  overlay.visible = false; update(); page.flushLayout();
  assert.equal(page.domReads().queries, queries);
  snow.stop(); assert.equal(page.pendingLayout(), 0);
});

test('local exposure refresh resamples overlapping caps after a control hides and reuses distant caps', () => {
  for (const throughAncestor of [false, true]) {
    const first = button({ radius: '0px' });
    const overlap = button({ left: 180, top: 110, width: 60, height: 30, radius: '0px' });
    const distant = button({ left: 600, top: 300, radius: '0px' });
    const { page, snow } = setup([first, overlap, distant]);
    let hits = 0;
    const hit = page.document.elementFromPoint;
    page.document.elementFromPoint = (...args) => { hits++; return hit(...args); };
    overlap.visible = false;
    const target = throughAncestor ? { contains: element => element === overlap,
      getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0 }) } : overlap;
    page.mutate(target, [{ type: 'attributes', attributeName: 'style', target }]);
    page.flushLayout(); page.flushLayout();
    assert.equal(hits, 33, 'refresh only the exposed overlapping cap, without lowering its sample count');
    assert.equal(snow.land(0, 120, 220, 3), true, 'the formerly occluded cap becomes available');
    snow.stop();
  }
});

test('new role/type/href eligibility still discovers controls outside existing snow regions', () => {
  for (const attributeName of ['role', 'type', 'href']) {
    const buttons = [];
    const { page, snow } = setup(buttons);
    const control = button(); control.matches = selector => selector.includes('button'); buttons.push(control);
    page.mutate(control, [{ type: 'attributes', attributeName, target: control }]); page.flushLayout();
    assert.equal(snow.land(0, 120, 180, 3), true, attributeName);
    snow.stop();
  }
});

test('attributed layout shifts below a stationary header do not resample its button exposure', () => {
  const control = button({ top: 20 });
  const page = tab({ buttons: [control], layoutShifts: true });
  const snow = page.evaluate(`(() => { ${moduleCode}; return createButtonSnow(document.createElement('canvas')); })()`);
  let hits = 0;
  const native = page.document.elementFromPoint;
  page.document.elementFromPoint = (...args) => { hits++; return native(...args); };
  page.shiftLayout([{left:0,right:1000,top:200,bottom:600}]); page.flushLayout();
  assert.equal(hits, 0);
  page.shiftLayout([{left:100,right:260,top:15,bottom:50}]); page.flushLayout();
  assert.equal(hits, 33, 'an actual overlap still checks every contour sample');
  snow.stop();
});


test('continuous document and nested scrolling detaches snow while fixed buttons stay anchored', () => {
  const controls = [button({left:100,top:350}), button({left:400,top:550}), button({left:700,top:80})];
  const scroller = {
    computed:{overflowX:'hidden',overflowY:'auto'}, parentElement:null,
    rect:{left:380,right:600,top:200,bottom:650,width:220,height:450},
    getBoundingClientRect(){return this.rect;}, contains(element){return element===controls[1];},
  };
  controls[1].parentElement=scroller;
  controls[2].computed.position='fixed';
  const {page,snow,ctx}=setup(controls);
  let hits=0;
  const hit=page.document.elementFromPoint;
  page.document.elementFromPoint=(...args)=>{hits++;return hit(...args);};
  for(const control of controls) for(let i=0;i<80;i++) snow.land(control.rect.top-20,control.rect.top,control.rect.left+80,3);
  snow.draw(ctx,20);
  const render=()=>{ctx.clearRect();snow.draw(ctx,0);return page.paths().map(path=>path.map(point=>Array.from(point)));};
  const original=render(); assert.equal(original.length,3);
  // Match paths by their button's x position: the fixed button is sorted first.
  const byX=paths=>new Map(paths.map(path=>[path[0][0],path]));
  const initial=byX(original), queries=page.domReads().queries, beforeHits=hits;
  for(let frame=1;frame<=20;frame++) {
    const documentOffset=frame<=10 ? frame*5 : (20-frame)*5;
    const innerOffset=frame*2;
    controls[0].rect.top=350-documentOffset;
    scroller.rect.top=200-documentOffset;scroller.rect.bottom=650-documentOffset;
    controls[1].rect.top=550-documentOffset-innerOffset;
    page.emit('document:scroll',{target:page.document});
    page.emit('document:scroll',{target:scroller});
    page.flushScroll(); // Deliberately do NOT run timers or finish scrolling.
    const current=byX(render()); assert.equal(current.size,3);
    for(const [x,offset] of [[100,-documentOffset],[400,-documentOffset-innerOffset],[700,0]]) {
      current.get(x).forEach(([px,py],i)=>{
        assert.equal(px,initial.get(x)[i][0]);
        assert.ok(Math.abs(py-initial.get(x)[i][1])<1e-8, 'detached caps retain their release coordinates between physics frames');
      });
    }
    assert.equal(hits,beforeHits,'native occlusion checks must never run on the positioning path');
    assert.equal(page.domReads().queries,queries,'scrolling must use cached candidates');
  }
  // Visibility/occlusion changes are handled independently without resetting depth history.
  page.flushLayout();
  assert.ok(hits>beforeHits,'deferred work still performs exact native occlusion checks');
  snow.draw(ctx, 3);
  controls[0].visible=false;page.mutate(controls[0]);page.flushLayout();
  assert.ok(!byX(render()).has(100));
  const removed=controls[1];removed.isConnected=false;
  const added=button({left:100,top:350});controls.push(added);
  page.mutate(page.document.documentElement,[{type:'childList',target:page.document.documentElement,addedNodes:[added],removedNodes:[removed]}]);page.flushLayout();
  const remaining=byX(render());assert.ok(!remaining.has(100));assert.ok(!remaining.has(400));assert.ok(remaining.has(700));
  snow.stop();assert.equal(page.pendingLayout(),0);
});


test('Worker redraws only the button layer during continuous scrolling between capped snowfall frames', () => {
  const control=button({left:0,top:180,width:1000,radius:'12px'});
  const page=tab({buttons:[control]});page.click();
  for(let frame=0;frame<=80;frame++)page.tick(frame*100);
  assert.ok(page.buttonPaths().length>0,'real particle collisions must accumulate visible button snow');
  const original=page.buttonPaths().map(path=>path.map(point=>Array.from(point)));
  const before=page.work(),cover=page.cover(),buttonRenders=page.buttonWork().renders;
  for(let step=1;step<=20;step++) {
    const offset=step<=10 ? step*4 : (20-step)*4;
    control.rect.top=180+offset;
    page.emit('document:scroll');page.flushScroll();
    assert.deepEqual(page.work(),before,'position messages must never redraw or integrate falling flakes');
    assert.deepEqual(page.cover(),cover,'bottom accumulation must not be redrawn by scroll messages');
    assert.equal(page.frames.size,1,'scroll must not schedule extra animation loops');
    const moved=page.buttonPaths();assert.equal(moved.length,original.length);
    moved.forEach((path,j)=>path.forEach(([x,y],i)=>{
      assert.equal(x,original[j][i][0]);assert.ok(Math.abs(y-original[j][i][1])<1e-8);
    }));
  }
  assert.equal(page.buttonWork().renders,buttonRenders+20);
  page.tick(8001);assert.deepEqual(page.work(),before,'a geometry redraw must not bypass the snowfall FPS limiter');
  page.window.innerWidth=500;page.emit('window:resize');
  assert.equal(page.backingBuffers()[1].width,1000);
  control.isConnected=false;page.mutate();page.flushLayout();
  assert.ok(page.buttonPaths().length>0,'removal must not erase already detached snow');
  const paints=page.buttonWork().renders;
  page.document.hidden=true;page.emit('document:visibilitychange');
  page.update({buttonSnow:false});
  assert.equal(page.buttonWork().renders,paints,'hidden tabs must not repaint the independent layer');
  page.update({enabled:false});
  for(const canvas of page.backingBuffers()){assert.equal(canvas.width,0);assert.equal(canvas.height,0);}
  assert.equal(page.frames.size,0);assert.equal(page.pendingLayout(),0);
});


test('moving controls shed once, accelerate downwards and resume accumulation from zero after settling', () => {
  const {page,snow,ctx,buttons} = setup([button({radius:'0px'}),button({left:500, radius:'0px'})]);
  for (let i=0;i<80;i++) { snow.land(0,120,180,3); snow.land(0,120,580,3); snow.draw(ctx,0.1); }
  const render = seconds => { ctx.clearRect(); snow.draw(ctx,seconds); return page.paths().map(p=>p.map(v=>Array.from(v))); };
  const original=render(0), reads=page.domReads();
  buttons[0].rect.top += 20; page.emit('document:scroll'); page.flushScroll();
  const released=render(0);
  assert.deepEqual(released,original,'no visual jump at release; fixed cap is unchanged');
  assert.equal(snow.land(0,140,180,3),false,'moving control cannot catch flakes');
  const falling=render(0.05);
  assert.ok(falling[0][0][1]>original[0][0][1]);
  assert.ok(falling[1].some(([,y])=>y<115),'stationary control retains its accumulated cap');
  buttons[0].rect.top += 20; page.emit('document:scroll'); page.flushScroll();
  assert.equal(render(0).length,2,'continued motion must not duplicate the falling cap');
  render(0.1); assert.equal(snow.land(0,160,180,3),false);
  render(0.1); assert.equal(snow.land(0,160,180,3),true,'quiet control starts a fresh accumulation');
  const fresh=render(0.1); assert.equal(fresh.length,3);
  assert.ok(fresh[1].some(([,y])=>y<159.5),'fresh snow grows at the new position');
  render(4); assert.equal(render(0).length,2,'offscreen detached cap is retired');
  const after=page.domReads(); for(let i=0;i<30;i++) render(0.016);
  assert.deepEqual(page.domReads(),after,'falling snow performs no DOM work');
  snow.stop();
});


test('rapid repeated shedding has a bounded budget without erasing airborne snow', () => {
  const {page,snow,ctx,buttons} = setup([button({radius:'0px'})]);
  page.window.innerHeight=1e9; page.emit('window:resize'); page.flushLayout();
  for(let i=0;i<230;i++) {
    snow.draw(ctx,0.2);
    snow.land(0,200,180,3);
    snow.draw(ctx,0.1);
    buttons[0].rect.top = 120 + (i+1) % 2;
    page.emit('document:scroll'); page.flushScroll();
  }
  ctx.clearRect(); snow.draw(ctx,0);
  assert.equal(page.paths().length,200,'all budgeted caps remain visible until they leave the viewport');
  snow.draw(ctx,0.2);
  assert.equal(snow.land(0,200,180,3),false,'deposit budget prevents unbounded cap births');
  snow.draw(ctx,10000);
  ctx.clearRect(); snow.draw(ctx,0); assert.equal(page.paths().length,0);
  assert.equal(snow.land(0,200,180,3),true,'released budget becomes available again');
  snow.stop();
});


test('player controls and timeline sliders never accumulate in normal or fullscreen mode', () => {
  const controls=[button(),button({left:300}),button({left:500}),button({left:700})];
  const roots=['#movie_player','.html5-video-player','.plyr__controls'];
  controls.slice(0,3).forEach((control,i)=>{
    control.closest=selector=>selector.split(',').includes(roots[i]) ? {} : null;
  });
  controls[1].getAttribute=name=>name==='role'?'slider':null;
  const {page,snow,ctx}=setup(controls);
  assert.equal(snow.snapshot().length,1,'only the external control enters the geometry cache');
  for(const fullscreen of [null,{tagName:'DIV'}]) {
    page.document.fullscreenElement=fullscreen;page.emit('document:fullscreenchange');page.flushLayout();
    const reads=page.domReads();
    for(let i=0;i<20;i++) {
      for(const control of controls.slice(0,3)) assert.equal(snow.land(0,120,control.rect.left+80,3),false);
      assert.equal(snow.land(0,120,780,3),true);
      snow.draw(ctx,0.1);
    }
    assert.deepEqual(page.domReads(),reads,'no frame-time DOM checks');
  }
  assert.ok(page.paths().length>0,'external control still accumulates');
  // Reparenting an existing control into a player removes it from the next cache.
  controls[3].closest=selector=>selector.includes('#movie_player')?{}:null;
  page.mutate(controls[3]);page.flushLayout();
  assert.equal(snow.snapshot().length,0);
  assert.equal(snow.land(0,120,780,3),false);
  snow.stop();
});


test('button multiplier supports zero, capped virtual deposits and equivalent count-times-speed rates',()=>{
 const paths=[];
 for(const [count,speed] of [[100,1.5],[150,1],[50,2],[100,1],[150,3],[450,1],[150,10],[1500,1]]){
  const {snow,ctx,page}=setup([button({radius:'0px'})]);
  for(let i=0;i<count;i++)assert.equal(snow.land(0,120,180,3,speed),true);
  snow.draw(ctx,10);paths.push(page.paths().at(-1).map(p=>Array.from(p)));snow.stop();
 }
 for(const [a,b] of [[0,1],[2,3],[4,5],[6,7]]) paths[a].forEach((p,i)=>assert.ok(Math.abs(p[1]-paths[b][i][1])<0.000002));
 const {snow,ctx,page}=setup([button({radius:'0px'})]);
 for(let i=0;i<100;i++)snow.land(0,120,180,3,0);
 snow.draw(ctx,10);assert.equal(page.paths().length,0);
 for(let i=0;i<100;i++)snow.land(0,120,180,3,3);
 snow.draw(ctx,10);const prior=page.paths().at(-1);
 for(let i=0;i<100;i++)snow.land(0,120,180,3,0);
 ctx.clearRect();snow.draw(ctx,0);assert.deepEqual(page.paths().at(-1),prior,'zero preserves existing snow');snow.stop();
});


test('storm freeze and erosion gradually remove button history without new deposits',()=>{
 const {page,snow,ctx}=setup([button({radius:'0px'})]);
 for(let i=0;i<80;i++)snow.land(0,120,180,3);
 snow.draw(ctx,10);
 const depth=()=>Math.max(...page.paths().at(-1).map(([,y])=>119.5-y));
 const before=depth();assert.ok(before>1);
 snow.freeze();snow.land(0,120,180,3,0);ctx.clearRect();snow.draw(ctx,0.1);
 assert.ok(Math.abs(depth()-before)<1e-8,'storm ramp freezes visible accumulation');
 const emitted=[];snow.erode(0.5,(...point)=>emitted.push(point));ctx.clearRect();snow.draw(ctx,0.1);
 assert.ok(Math.abs(depth()-before*0.5)<1e-8);assert.ok(emitted.length>0);
 snow.erode(1,()=>{});ctx.clearRect();snow.draw(ctx,0.1);assert.equal(page.paths().length,0);
 snow.land(0,120,180,3,2);snow.draw(ctx,0.1);assert.ok(page.paths().length>0,'normal accumulation resumes');
 snow.stop();
});
