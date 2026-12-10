import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tab } from './helpers/tab.mjs';
import { surfaceCode } from './helpers/surface-module.mjs';

function video(left = 100) {
  return {
    tagName: 'VIDEO', nodeType: 1, isConnected: true, parentElement: null,
    rect: { left, right: left + 200, top: 100, bottom: 220, width: 200, height: 120 },
    computed: { display: 'block', transform: 'none', overflowX: 'visible', overflowY: 'visible',
      borderTopLeftRadius: '0px', borderTopRightRadius: '0px', borderBottomLeftRadius: '0px', borderBottomRightRadius: '0px' },
    matches(selector) { return selector !== 'a[href]' && selector.includes('video'); },
    contains(element) { return element === this; }, checkVisibility() { return true; },
    getBoundingClientRect() { this.onRead?.(); return this.rect; }, getAttribute() { return null; },
  };
}

test('coordinator batches callbacks, completes all reads before commits, and drops stopped consumers', () => {
  const page = tab();
  const control = page.evaluate(`(() => { ${surfaceCode};
    const order = [], dom = createDomCoordinator(document.createElement('canvas'));
    const first = dom.subscribe({video:false, targets:()=>[], read:()=>{order.push('read buttons');return ()=>order.push('commit buttons')}});
    const second = dom.subscribe({video:true, targets:()=>[], read:()=>{order.push('read video');return ()=>order.push('commit video')}});
    return {order, dom, first, second}; })()`);
  assert.deepEqual(Array.from(control.order), []);
  page.flushLayout();
  assert.deepEqual(Array.from(control.order), ['read buttons', 'read video', 'commit buttons', 'commit video']);
  control.first(); control.order.length = 0;
  page.mutate(); page.mutate(); assert.deepEqual(Array.from(control.order), []);
  assert.equal(page.pendingLayout(), 1); page.flushLayout();
  assert.deepEqual(Array.from(control.order), ['read video', 'commit video']);
  control.second(); assert.equal(page.listenerCount(), 0); assert.equal(page.pendingLayout(), 0);
});

test('geometry consumers share one native rectangle read per batch and refresh on the next batch', () => {
  const page = tab();
  const control = page.evaluate(`(() => { ${surfaceCode};
    let reads = 0;
    const element = {getBoundingClientRect:()=>{reads++;return {left:reads}}};
    const dom = createDomCoordinator(document.createElement('canvas'));
    const values = [];
    const consumer = {video:false,targets:()=>[],read:()=>{values.push(dom.rect(element).left);return ()=>{}}};
    dom.subscribe(consumer); dom.subscribe({...consumer,video:true});
    return {dom,values,reads:()=>reads}; })()`);
  page.flushLayout(); assert.equal(control.reads(), 1); assert.deepEqual(Array.from(control.values), [1, 1]);
  page.mutate(); page.flushLayout(); assert.equal(control.reads(), 2);
  assert.deepEqual(Array.from(control.values), [1, 1, 2, 2]); control.dom.stop();
});

test('one shared observer set; disabled consumers unsubscribe and fullscreen alone does no DOM work', () => {
  const page = tab({ videos: [video()], layoutShifts: true }); page.click();
  assert.equal(page.observers().mutations.filter(observer => observer.connected).length, 1);
  assert.equal(page.observers().resizes.length, 1);
  page.update({ buttonSnow: false });
  assert.equal(page.observers().mutations.filter(observer => observer.connected).length, 1);
  page.update({ videoProtection: false });
  assert.equal(page.observers().mutations.filter(observer => observer.connected).length, 0);
  assert.equal(page.pendingLayout(), 0);
  const before = page.domReads(), frame = [...page.frames.entries()];
  const canvas = page.nodes.get('snowtab-canvas');
  let writes = 0;
  const setProperty = canvas.style.setProperty.bind(canvas.style);
  canvas.style.setProperty = (...args) => { writes++; setProperty(...args); };
  page.update({ fullscreenSnow: true });
  assert.deepEqual([...page.frames.entries()], frame, 'outside fullscreen even the pending callback stays intact');
  assert.equal(writes, 0);
  page.mutate(); page.emit('document:pointerover', { target: {} }); page.shiftLayout();
  page.tick(0); page.tick(17);
  assert.deepEqual(page.domReads(), before);
  page.update({ enabled: false }); assert.equal(page.listenerCount(), 0);
});

test('new media updates only its cache, before drawing, without hiding Canvas or touching a stationary video', () => {
  const first = video(), second = video(500), videos = [first];
  const page = tab({ videos }); let firstReads = 0, secondReads = 0;
  first.onRead = () => firstReads++; second.onRead = () => secondReads++;
  page.inject(); page.update({ enabled: true, count: 150, buttonSnow: false, videoProtection: true });
  page.tick(0); const original = page.clips()[0].path;
  const reads = firstReads, queries = page.domReads().queries;
  videos.push(second);
  // A local preview container, not the document root, is the mutation target.
  const container = { contains: element => element === second };
  page.mutate(container, [{ type: 'childList', target: container, addedNodes: [second], removedNodes: [] }]);
  assert.equal(firstReads, reads); assert.equal(secondReads, 0, 'observer callbacks perform no layout reads');
  page.tick(17);
  assert.equal(firstReads, reads); assert.equal(secondReads, 1);
  assert.equal(page.domReads().queries, queries, 'no document-wide rediscovery');
  assert.equal(page.clips().length, 2); assert.equal(page.clips()[0].path, original);
  assert.equal(page.nodes.get('snowtab-canvas').style.getPropertyValue('visibility'), '');
  page.update({ enabled: false }); assert.equal(page.pendingLayout(), 0);
});

test('unrelated hover never probes video; actual CSS motion follows the local mask and retains one loop', () => {
  const media = video(); const page = tab({ videos: [media] }); let reads = 0;
  media.onRead = () => reads++;
  page.inject(); page.update({ enabled: true, count: 150, buttonSnow: false, videoProtection: true }); page.tick(0);
  const before = reads;
  for (let i = 0; i < 10; i++) page.emit('document:pointerover', { target: {} });
  page.tick(17); assert.equal(reads, before);
  page.emit('document:transitionrun', { target: media, propertyName: 'transform' });
  media.rect.left = 150; media.rect.right = 350; page.tick(34);
  assert.equal(page.clips()[0].path.rounded[0], 150);
  media.rect.left = 175; media.rect.right = 375; page.tick(51);
  assert.equal(page.clips()[0].path.rounded[0], 175);
  assert.equal(page.frames.size, 1);
  page.emit('document:transitionend', { target: media, propertyName: 'transform' }); page.tick(68);
  const settled = reads; page.tick(85); assert.equal(reads, settled);
  page.update({ enabled: false }); assert.equal(page.listenerCount(), 0);
});
