import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformWithOxc} from 'vite';
import {tab} from './helpers/tab.mjs';
const transformed=await transformWithOxc(readFileSync(new URL('../src/trees.ts',import.meta.url),'utf8'),'trees.ts');
const factory=runInNewContext(transformed.code.replace(/export\s+(?=function)/g,'')+';createTrees;');

test('branches hold 3x snow and tips accumulate independently, respecting zero and live rates',()=>{
 const trees=factory();trees.enable(true);trees.layout(1000,800,0.5,()=>10);
 const t=trees.inspect().trees[0];
 const branch=()=>trees.land(t.y-t.size*0.6,t.y-t.size*0.55,t.x+t.size*0.16,3,10);
 const tip=rate=>trees.land(t.y-t.size*1.2,t.y-t.size*0.95,t.x,3,rate);
 for(let i=0;i<200;i++){assert.equal(branch(),true);assert.equal(tip(10),true);}
 let state=trees.inspect().trees[0];assert.ok(state.snow>2.99 && state.snow<=3);assert.ok(state.tipSnow>0.999 && state.tipSnow<=1);
 for(let i=0;i<10;i++)tip(0);
 assert.equal(trees.inspect().trees[0].tipSnow,state.tipSnow);
 trees.shake(t.id);state=trees.inspect().trees[0];assert.equal(state.snow,0);assert.equal(state.tipSnow,0);
 assert.equal(trees.inspect().powder,14,'both branch and tip snow detach in one bounded batch');
 assert.ok(trees.inspect().powder<=96);trees.stop();
});

test('rounded branch piles and tip caps use a fixed raster cache and regrow after shaking',()=>{
 const page=tab();page.click();page.update({interactiveTrees:true,accumulationSpeed:10});
 for(let i=0;i<=500;i++)page.tick(i*100);
 const state=page.inspect().treeState;assert.ok(state.trees.some(t=>t.snow>1),'branch capacity exceeds old maximum');
 assert.ok(state.trees.some(t=>t.tipSnow>0.01),'snow builds on the top');
 const sprites=page.textures().filter(texture=>texture.width===192);
 assert.ok(sprites.length>4 && sprites.length<=64,'contour growth levels have a bounded raster cache');
 for(const sprite of sprites){assert.ok(sprite.commands.some(c=>c[0]==='createLinearGradient'));assert.ok(sprite.commands.some(c=>c[0]==='fill'));const points=sprite.commands.find(c=>c[0]==='fill')[1].points;assert.ok(points.some(([,y])=>y<0) && points.some(([,y])=>y>0.04),'snow crosses the apex and overlaps its green slopes');}
 page.update({accumulationSpeed:0});
 const counts=sprites.map(s=>s.commands.length);
 for(let i=501;i<=530;i++)page.tick(i*100);
 assert.equal(page.textures().filter(t=>t.width===192).length,sprites.length,'stable growth reuses every existing texture');
 assert.deepEqual(sprites.map(s=>s.commands.length),counts,'no texture painting during animation');
 page.update({accumulationSpeed:10});
 const t=page.inspect().treeState.trees.find(t=>t.tipSnow>0.01);
 page.emit('document:click',{clientX:t.x,clientY:t.y-t.size*0.75,preventDefault(){},stopImmediatePropagation(){}});
 const reset=page.inspect().treeState.trees.find(v=>v.id===t.id);assert.equal(reset.snow,0);assert.equal(reset.tipSnow,0);
 for(let i=531;i<=650;i++)page.tick(i*100);
 const regrown=page.inspect().treeState.trees.find(v=>v.id===t.id);assert.ok(regrown.snow>0);assert.ok(regrown.tipSnow>0);
 page.update({accumulationSpeed:0});const amounts=page.inspect().treeState.trees.map(t=>[t.snow,t.tipSnow]);
 for(let i=651;i<=680;i++)page.tick(i*100);
 assert.deepEqual(page.inspect().treeState.trees.map(t=>[t.snow,t.tipSnow]),amounts);
 page.update({enabled:false});
});


test('ordinary gust releases only part of both snow covers into the bounded existing falling-clump pool',()=>{
 const trees=factory();trees.enable(true);trees.layout(1000,800,0.5,()=>10);
 for(const t of trees.inspect().trees)for(let i=0;i<200;i++){
  trees.land(t.y-t.size*0.6,t.y-t.size*0.55,t.x+t.size*0.16,3,10);
  trees.land(t.y-t.size*1.2,t.y-t.size*0.95,t.x,3,10);
 }
 const before=trees.inspect();trees.shed(0.35,-0.7);const after=trees.inspect();
 for(let i=0;i<before.trees.length;i++){
  assert.ok(Math.abs(after.trees[i].snow-before.trees[i].snow*0.65)<1e-9);
  assert.ok(Math.abs(after.trees[i].tipSnow-before.trees[i].tipSnow*0.65)<1e-9);
 }
 assert.ok(after.powder>0 && after.powder<=96);
 for(let i=0;i<100;i++)trees.shed(0.35,-0.7);assert.equal(trees.inspect().powder,after.powder,'repeated requests cannot flood the pool');
});
