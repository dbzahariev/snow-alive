import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformWithOxc} from 'vite';
const transformed=await transformWithOxc(readFileSync(new URL('../src/blizzard.ts',import.meta.url),'utf8'),'blizzard.ts');
const factory=runInNewContext(transformed.code.replace(/export\s+(?=function)/g,'')+';createBlizzard;');

test('phases retain durations but have distinct wind and flake profiles, with authoritative status',()=>{
 const storm=factory();assert.equal(storm.start(),true);
 assert.equal(storm.status().remaining,2.5);
 const winds=[[],[],[],[]],falls=[[],[],[],[]];
 let ended=false;
 for(let frame=1;frame<=145;frame++){
  const result=storm.step(0.1);
  if(result.active){const status=storm.status();
   assert.equal(status.duration,[2.5,3.5,6,2.5][result.phase]);
   assert.ok(status.remaining>=0);assert.ok(status.progress>=0 && status.progress<=1);
   winds[result.phase].push(result.strength);falls[result.phase].push(result.fallScale);
   const time=storm.inspect().time;assert.equal(storm.start(),false);assert.equal(storm.inspect().time,time);
  }else ended=true;
 }
 assert.ok(ended);assert.equal(storm.status(),undefined);
 assert.ok(Math.max(...winds[0])<=0.65);
 assert.ok(Math.max(...winds[1])>1.65,'strong phase has clear gusts');
 assert.ok(falls[1].some(v=>v<0.15));assert.ok(falls[2].every(v=>v===0.38));
 assert.ok(winds[3].at(-1)<0.02,'calm restores normal wind');
 assert.equal(storm.inspect().cycles,1);
});
