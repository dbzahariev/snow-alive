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
  const status=page.state().blizzardStatus;
  assert.equal(status.stage,state.blizzard.phase+1);
  assert.equal(status.duration,[2.5,3.5,6,2.5][state.blizzard.phase]);
  assert.ok(Math.abs((status.duration-status.remaining)-state.blizzard.time)<=0.21,'countdown is sourced from Worker animation time');
  assert.ok(status.progress>=0 && status.progress<=1);
  assert.equal(state.blizzard.active,true);assert.ok(state.blizzard.dust<=96);assert.equal(state.particles,150);
  state.floor.forEach((s,i)=>assert.ok(s.target<=targets[i]+1e-8,'no deposits throughout all phases'));
  if(state.blizzard.phase===3)clearedDuringCalm ||= state.floor.every(s=>s.target===0 && s.depth===0);
  if(state.blizzard.phase===2)erosionSeen ||= state.floor.some((s,i)=>s.target<targets[i]);
  targets=state.floor.map(s=>s.target);
  if(frame>26)assert.ok(state.treeState.trees.every(t=>t.snow===0 && t.tipSnow===0),'wind sheds branch snow and blocks new accumulation');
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
 const floor=page.inspect().floor;
 const gaps=floor.map(s=>s.ceiling-s.depth);
 assert.ok(gaps.reduce((a,b)=>a+b,0)/gaps.length<=0.75);
 assert.ok(gaps.filter(g=>g<=1.5).length/gaps.length>=0.9);
 assert.ok(floor.reduce((sum,s)=>sum+s.depth/s.ceiling,0)/floor.length<0.98,'visual threshold triggers before old subpixel criterion');
 const status=page.state().blizzardStatus;assert.equal(status.stage,1);assert.equal(status.duration,2.5);
 page.document.hidden=true;page.emit('document:visibilitychange');const time=page.inspect().blizzard.time;
 page.update({triggerBlizzard:true});assert.equal(page.inspect().blizzard.time,time);
 page.document.hidden=false;page.emit('document:visibilitychange');page.tick(frame*100+10000);
 assert.equal(page.inspect().blizzard.time,time,'resume never fast-forwards storm phases');
 page.update({enabled:false});assert.equal(page.frames.size,0);
});


test('automatic threshold ignores floor hidden behind video protection',()=>{
 const video={tagName:'VIDEO',isConnected:true,visible:true,parentElement:null,
  rect:{left:0,right:500,top:100,bottom:800,width:500,height:700},
  computed:{display:'block',transform:'none',backgroundColor:'black',borderTopWidth:'0px',overflowX:'visible',overflowY:'visible',
   borderTopLeftRadius:'0px',borderTopRightRadius:'0px',borderBottomLeftRadius:'0px',borderBottomRightRadius:'0px'},
  checkVisibility(){return true;},getBoundingClientRect(){return this.rect;},getAttribute(){return null;},matches(){return false;},contains(e){return e===this;}};
 const page=tab({videos:[video]});page.inject();page.update({enabled:true,count:10,autoBlizzard:true,accumulationSpeed:10});
 let frame=0;for(;frame<9000;frame++){page.tick(frame*100);if(page.state().blizzardActive)break;}
 assert.ok(frame<9000,'hidden terrain does not delay a visibly full ground cover');
 const floor=page.inspect().floor;
 assert.ok(floor[32].depth<floor[32].ceiling*0.5,`masked ratio=${floor[32].depth/floor[32].ceiling}, frame=${frame}, clips=${page.clips().length}`);
 assert.ok(floor.reduce((sum,s)=>sum+s.depth/s.ceiling,0)/floor.length<0.98,'old all-sample criterion would still wait');
 page.update({enabled:false});
});
