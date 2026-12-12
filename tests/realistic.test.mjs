import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tab} from './helpers/tab.mjs';

test('cached six-arm crystals switch live without resetting particles, cover, buffers or loops',()=>{
  const page=tab();page.click();page.tick(0);
  assert.equal(page.state().realisticSnow,false);
  const original=page.tick(100).map(p=>Array.from(p));
  const cover=page.cover(), buffers=page.backingBuffers(), reads=page.domReads();
  const work=page.work();page.update({realisticSnow:true});
  assert.deepEqual(page.work(),work,'switch does not advance physics or redraw snowfall');
  assert.deepEqual(page.cover(),cover);
  page.tick(100+1000/60);
  const first=page.crystals();
  assert.equal(first.shapes.length,150);assert.equal(new Set(first.shapes).size,6);
  first.positions.forEach(([x,y],i)=>{assert.ok(Math.abs(x-original[i][0])<2);assert.ok(Math.abs(y-original[i][1])<2);});
  const cache=page.pathCount();page.tick(100+2000/60);
  const second=page.crystals();assert.equal(page.pathCount(),cache,'no per-frame shape construction');
  assert.ok(second.rotations.some((angle,i)=>angle>first.rotations[i]));
  assert.ok(second.rotations.some((angle,i)=>angle<first.rotations[i]));
  second.shapes.forEach((shape,i)=>assert.equal(shape,first.shapes[i]));
  for(const shape of new Set(first.shapes)) assert.ok(shape.points.length>=60,'six branched arms');
  page.update({realisticSnow:false});const circles=page.tick(150);
  assert.equal(circles.length,150);assert.equal(page.crystals().shapes.length,0);
  page.update({realisticSnow:true});page.tick(150+1000/60);
  assert.equal(page.pathCount(),cache,'switching back reuses cached shapes');
  assert.deepEqual(page.domReads(),reads);
  page.backingBuffers().forEach((buffer,i)=>assert.equal(buffer,buffers[i]));
  assert.equal(page.nodes.size,1);assert.equal(page.frames.size,1);
  page.update({enabled:false});assert.equal(page.frames.size,0);
});

test('original mode preserves the v0.1.0 circle motion when realistic mode stays OFF',()=>{
  const a=tab(), b=tab();a.click();b.click();b.update({realisticSnow:false});
  for(let i=0;i<20;i++) assert.deepEqual(a.tick(i*20),b.tick(i*20));
  a.update({enabled:false});b.update({enabled:false});
});
