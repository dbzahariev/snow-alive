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


test('spatial tumbling projects both axes smoothly with individual phases and no new paths',()=>{
  const page=tab();page.click();page.update({realisticSnow:true});page.tick(0);
  let previous=page.crystals().projections.map(m=>Array.from(m));
  assert.equal(previous.length,150);
  assert.equal(new Set(previous.map(m=>m.join(','))).size,150,'individual orientations');
  const count=page.pathCount();let edgeOn=false,front=false,back=false;
  for(let frame=1;frame<=120;frame++) {
    page.tick(frame*20);
    const matrices=page.crystals().projections;
    matrices.forEach((m,i)=>{
      assert.ok(m.every(Number.isFinite));
      assert.equal(m[1],0);assert.equal(m[4],0);assert.equal(m[5],0);
      assert.ok(Math.abs(m[0])<=1 && Math.abs(m[3])<=1 && Math.abs(m[2])<=1);
      m.forEach((value,k)=>assert.ok(Math.abs(value-previous[i][k])<0.04,'smooth inter-frame projection'));
      edgeOn ||= Math.abs(m[0]*m[3])<0.03;
      front ||= m[0]*m[3]>0.5;back ||= m[0]*m[3]<-0.5;
    });
    previous=matrices.map(m=>Array.from(m));
  }
  assert.ok(edgeOn && front && back,'flakes expose front, edge and back orientations');
  assert.equal(page.pathCount(),count,'projection reuses cached geometry');
  page.update({realisticSnow:false});page.tick(2500);
  assert.equal(page.crystals().projections.length,0,'classic circles never use spatial transforms');
  page.update({enabled:false});
});
