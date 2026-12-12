import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tab} from './helpers/tab.mjs';

test('one four-phase blizzard suppresses deposits, erodes snow and restores the chosen multiplier',()=>{
 const page=tab();page.click();page.update({interactiveTrees:true,winterScenery:true,accumulationSpeed:10});
 for(let frame=0;frame<=400;frame++)page.tick(frame*100);
 const original=page.inspect(),buffers=page.backingBuffers(),reads=page.domReads();
 assert.ok(original.floor.some(s=>s.depth>1));
 page.update({triggerBlizzard:true});assert.equal(page.state().blizzardActive,true);
 const start=page.inspect().blizzard;assert.equal(start.cycles,1);
 for(let i=0;i<20;i++)page.update({triggerBlizzard:true});
 assert.equal(page.inspect().blizzard.time,0);assert.equal(page.inspect().blizzard.cycles,1);
 const phases=new Set();let targets=page.inspect().floor.map(s=>s.target),erosionSeen=false,clearedDuringCalm=false;
 for(let frame=1;frame<=144;frame++){
  if(frame===80)page.update({accumulationSpeed:2});
  page.tick(40000+frame*100);const state=page.inspect();phases.add(state.blizzard.phase);
  assert.equal(state.blizzard.active,true);assert.ok(state.blizzard.dust<=96);assert.equal(state.particles,150);
  state.floor.forEach((s,i)=>assert.ok(s.target<=targets[i]+1e-8,'no deposits throughout all phases'));
  if(state.blizzard.phase===3)clearedDuringCalm ||= state.floor.every(s=>s.target===0 && s.depth===0);
  if(state.blizzard.phase===2)erosionSeen ||= state.floor.some((s,i)=>s.target<targets[i]);
  targets=state.floor.map(s=>s.target);
  if(frame>26)assert.ok(state.treeState.trees.every(t=>t.snow===0),'wind sheds branch snow and blocks new accumulation');
  if(frame%20===0)page.update({triggerBlizzard:true});
 }
 assert.deepEqual([...phases],[0,1,2,3]);assert.ok(erosionSeen);
 page.tick(54500);assert.equal(page.state().blizzardActive,false);assert.equal(page.inspect().blizzard.cycles,1);
 assert.equal(page.state().accumulationSpeed,2);
 const after=page.inspect();assert.ok(clearedDuringCalm,'ground is cleared before normal accumulation resumes');
 for(let frame=546;frame<=580;frame++)page.tick(frame*100);
 assert.ok(page.inspect().floor.some(s=>s.target>0.1));
 const positions=page.inspect().treeState.trees.map(t=>t.x);
 assert.deepEqual(positions,original.treeState.trees.map(t=>t.x));
 assert.deepEqual(page.domReads(),reads);page.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));
 assert.equal(page.notifications().filter(n=>n.state.blizzardActive===false).length,1,'end notification re-enables popup');
 page.update({enabled:false});assert.equal(page.frames.size,0);
});

test('automatic saturation trigger is single-shot; hidden tabs pause the cycle',()=>{
 const page=tab();page.click();page.update({autoBlizzard:true,accumulationSpeed:10});
 let frame=0;for(;frame<9000;frame++){page.tick(frame*100);if(page.state().blizzardActive)break;}
 assert.ok(frame<9000,'mature cover automatically starts a storm');assert.equal(page.inspect().blizzard.cycles,1);
 page.document.hidden=true;page.emit('document:visibilitychange');const time=page.inspect().blizzard.time;
 page.update({triggerBlizzard:true});assert.equal(page.inspect().blizzard.time,time);
 page.document.hidden=false;page.emit('document:visibilitychange');page.tick(frame*100+10000);
 assert.equal(page.inspect().blizzard.time,time,'resume never fast-forwards storm phases');
 page.update({enabled:false});assert.equal(page.frames.size,0);
});
