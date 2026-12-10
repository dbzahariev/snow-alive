import assert from 'node:assert/strict';
import { test } from 'node:test';
import { occlusionCode } from './helpers/surface-module.mjs';
import { tab } from './helpers/tab.mjs';

const box = (left, right, top = 100, bottom = 150) => ({ left, right, top, bottom, width: right - left, height: bottom - top });
function node(rect) {
  return { nodeType: 1, tagName: 'DIV', localName: 'div', isConnected: true, childNodes: [],
    contains(other) { return other === this; }, getBoundingClientRect: () => rect, querySelectorAll: () => [] };
}
function setup() {
  const page = tab(), source = node(box(100, 200)), elements = [source];
  let queries = 0, hits = 0, hit = source;
  page.document.querySelectorAll = () => { queries++; return elements; };
  page.document.styleSheets = [];
  page.document.createRange = () => ({ selectNode(text) { this.text = text; }, getClientRects() { return this.text.rects ?? []; } });
  page.document.elementFromPoint = () => { hits++; return hit; };
  const cache = page.evaluate(`(() => { ${occlusionCode}; return createOcclusionCache(document.createElement('canvas')); })()`);
  return { page, source, elements, cache, counts: () => ({ queries, hits }), hit: value => { hit = value; } };
}

test('all 33 contour samples keep exact geometry without native hit tests when nothing can overlap', () => {
  const { cache, source, counts } = setup();
  const exposed = cache.test(source, box(100, 200, 99.5, 120));
  for (let i = 0; i < 33; i++) assert.equal(exposed(100 + i * 100 / 32, 100.5), true);
  assert.equal(counts().hits, 0); assert.equal(counts().queries, 1);
});

test('a narrow partial occluder preserves every sample and uses exact hit testing only within its bounds', () => {
  const { cache, source, elements, counts, hit } = setup();
  const overlay = node(box(120, 130)); elements.push(overlay); hit(overlay);
  const exposed = cache.test(source, box(100, 200));
  assert.equal(exposed(119, 101), true); assert.equal(exposed(125, 101), false); assert.equal(exposed(131, 101), true);
  assert.equal(counts().hits, 1);
  hit(source); assert.equal(exposed(125, 101), true, 'transparent/non-hit-testable overlapping boxes are resolved natively');
});

test('overflowing text is indexed separately from its parent, including a source ancestor', () => {
  const { cache, source, elements, hit } = setup();
  const parent = node(box(0, 10)); parent.contains = other => other === source || other === parent;
  const text = { nodeType: 3, textContent: 'overflow', contains: () => false, rects: [box(110, 150)] };
  parent.childNodes.push(text); elements.push(parent); hit(parent);
  assert.equal(cache.test(source, box(100, 200))(125, 101), false);
});

test('added and removed occluders update incrementally without another document-wide query', () => {
  const { cache, source, counts, hit } = setup(); cache.test(source, box(100, 200));
  const overlay = node(box(100, 200)); hit(overlay);
  cache.invalidate([{ addedNodes: [overlay] }]);
  assert.equal(cache.test(source, box(100, 200))(125, 101), false);
  overlay.isConnected = false; cache.invalidate([{ addedNodes: [] }]);
  assert.equal(cache.test(source, box(100, 200))(125, 101), true);
  assert.equal(counts().queries, 1); cache.stop();
});

test('generated content, shadow trees, inaccessible stylesheets and pointer-event exceptions use exact fallback', () => {
  for (const kind of ['pseudo', 'import', 'adopted', 'shadow', 'stylesheet', 'pointer']) {
    const { cache, page, source, counts, hit } = setup(); hit(null);
    if (kind === 'pseudo') page.document.styleSheets = [{ cssRules: [{ cssText: '.overlay::before {content:""}' }] }];
    if (kind === 'import') page.document.styleSheets = [{ cssRules: [{ cssText: '@import "theme.css"', styleSheet: { cssRules: [{ cssText: 'dialog::backdrop {background:black}' }] } }] }];
    if (kind === 'adopted') page.document.adoptedStyleSheets = [{ cssRules: [{ cssText: 'dialog::backdrop {background:black}' }] }];
    if (kind === 'shadow') source.shadowRoot = {};
    if (kind === 'stylesheet') page.document.styleSheets = [{ get cssRules() { throw Error('Cross origin'); } }];
    assert.equal(cache.test(source, box(100, 200), kind === 'pointer' ? 'none' : 'auto')(125, 101), false);
    assert.equal(counts().hits, 1, kind);
  }
});
