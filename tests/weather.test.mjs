import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformWithOxc} from 'vite';
import {tab} from './helpers/tab.mjs';
const code=(await transformWithOxc(readFileSync(new URL('../src/weather.ts',import.meta.url),'utf8'),'weather.ts')).code;
const factory=runInNewContext(code.replace(/export\s+(?=function)/g,'')+';createWeather;');

test('weather cycles use randomized bounded durations, both directions, smooth transitions and one partial shed per gust',()=>{
 let seed=42,calls=0;const random=()=>{calls++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 const weather=factory(random);for(let i=0;i<100;i++)weather.step(0.1);assert.equal(calls,0,'OFF consumes no random draws');
 weather.enable(true);const ranges=[[20,40],[10,25],[3,6]],directions=new Set(),lengths=new Set();let releases=0,gusts=0,previous=0,cycle=0;
 for(let i=0;i<30000;i++){
  const frame=weather.step(0.05),state=weather.inspect();
  assert.ok(Math.abs(frame.wind-previous)<0.075,'no jump at state boundaries');previous=frame.wind;
  if(state.cycles!==cycle){cycle=state.cycles;const [min,max]=ranges[state.stage];assert.ok(state.duration>=min && state.duration<=max);lengths.add(state.duration);if(state.stage===2)gusts++;}
  if(Math.abs(frame.wind)>0.2)directions.add(Math.sign(frame.wind));
  if(frame.shed){assert.equal(state.stage,2);releases++;assert.ok(state.time>=1.8);}
  assert.ok(frame.fallScale>=0.65 && frame.fallScale<=1);
 }
 assert.equal(directions.size,2);assert.ok(lengths.size>15);assert.ok(releases>=gusts-1 && releases<=gusts);
 weather.reset();assert.equal(weather.inspect().stage,0);assert.equal(weather.inspect().time,0);assert.equal(weather.inspect().wind,0);
 weather.enable(false);assert.equal(weather.step(1).wind,0);
});

test('live Worker weather keeps ground, count, multiplier, buffers and DOM work; blizzard suspends and resets it',()=>{
 const page=tab();page.click();page.update({interactiveTrees:true,winterScenery:true,accumulationSpeed:10});
 for(let i=0;i<=400;i++)page.tick(i*100);
 const buffers=page.backingBuffers(),reads=page.domReads();
 page.update({dynamicWeather:true,accumulationSpeed:0});let previous=page.inspect().floor.map(s=>s.target);const stages=new Set();
 for(let i=401;i<=1300;i++){
  page.tick(i*100);const state=page.inspect();stages.add(state.weather.stage);
  state.floor.forEach((s,j)=>assert.ok(s.target>=previous[j]-1e-8,'ordinary gusts never erode the ground'));previous=state.floor.map(s=>s.target);
  assert.equal(state.particles,150);assert.ok(state.treeState.powder<=96);assert.equal(state.blizzard.dust,0,'weather emits no dust');
 }
 assert.deepEqual([...stages],[0,1,2]);assert.equal(page.state().accumulationSpeed,0);
 const paused=page.inspect().weather;page.update({triggerBlizzard:true});
 for(let i=1301;i<=1444;i++)page.tick(i*100);
 assert.equal(page.inspect().weather.time,paused.time,'all weather phases pause under blizzard priority');
 page.tick(144500);assert.equal(page.inspect().blizzard.active,false);assert.equal(page.inspect().weather.stage,0);assert.equal(page.inspect().weather.time,0);
 page.update({dynamicWeather:false});assert.equal(page.inspect().weather.wind,0);
 assert.deepEqual(page.domReads(),reads);page.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));page.update({enabled:false});
});
