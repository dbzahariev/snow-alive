import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tab} from './helpers/tab.mjs';

test('zero prevents floor deposits, live multiplier preserves particles and existing cover',()=>{
 const page=tab();page.click();page.update({accumulationSpeed:0});
 for(let i=0;i<=100;i++)page.tick(i*100);
 assert.ok(page.cover().every(([,y])=>y===800));
 const buffers=page.backingBuffers(),work=page.work();page.update({accumulationSpeed:10});assert.deepEqual(page.work(),work);
 for(let i=101;i<=200;i++)page.tick(i*100);
 assert.ok(page.cover().some(([,y])=>y<799));
 assert.ok(page.cover().every(([,y])=>y>=770),'floor height remains capped at 30px');
 assert.equal(page.tick(20100).length,150,'multiplier never spawns virtual particles');
 page.update({accumulationSpeed:0});
 for(let i=202;i<=300;i++)page.tick(i*100);
 const settled=page.cover().map(p=>Array.from(p));
 for(let i=301;i<=310;i++)page.tick(i*100);
 page.cover().forEach((p,i)=>assert.ok(Math.abs(p[1]-settled[i][1])<1e-6));
 page.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));assert.equal(page.frames.size,1);
 page.update({enabled:false});
});
