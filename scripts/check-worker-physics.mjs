import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

function harness(worker, noContext = false) {
  let seed = 123456789, nextId = 0, closed = false;
  const frames = new Map(), messages = [];
  const math = Object.create(Math);
  math.random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const ctx = {
    arcs: [], transform: [],
    clearRect() { this.arcs = []; }, beginPath() {}, fill() {},
    arc(x,y,r,start,end) { this.arcs.push([x,y,r,start,end,this.fillStyle]); },
    setTransform(...args) { this.transform = args; },
  };
  const canvas = { width:0, height:0, style:{ setProperty(){} }, remove(){},
    getContext(type) { assert.equal(type,'2d'); return noContext ? null : ctx; } };
  const listeners = new Map();
  const window = { innerWidth:800, innerHeight:600, devicePixelRatio:1,
    addEventListener(name,fn){ listeners.set(name,fn); } };
  const document = { hidden:false, addEventListener(name,fn){ listeners.set(name,fn); } };
  const requestAnimationFrame = fn => { const id=++nextId; frames.set(id,fn); return id; };
  const cancelAnimationFrame = id => frames.delete(id);
  const self = { requestAnimationFrame, cancelAnimationFrame,
    postMessage: value => messages.push(value), close(){ closed=true; } };
  const sandbox = vm.createContext({ Math:math, window, document, self, requestAnimationFrame, cancelAnimationFrame });
  const source = worker ? readFileSync('src/snow-engine.ts','utf8')
    : execFileSync('git',['show','7f39803:src/snow-engine.ts'],{encoding:'utf8'}).replace('export function','function');
  vm.runInContext(stripTypeScriptTypes(source), sandbox);
  if(worker) self.onmessage({data:{type:'init',canvas,width:800,height:600,ratio:1,visible:true}});
  else { sandbox.canvas=canvas; vm.runInContext('startSnow(canvas)',sandbox); }
  return {
    ctx,canvas,messages,frames,
    get closed(){return closed;},
    tick(time){ const jobs=[...frames.values()]; frames.clear(); for(const fn of jobs) fn(time); },
    resize(width,height,ratio){
      if(worker) self.onmessage({data:{type:'resize',width,height,ratio}});
      else { Object.assign(window,{innerWidth:width,innerHeight:height,devicePixelRatio:ratio});listeners.get('resize')(); }
    },
    visibility(visible){
      if(worker) self.onmessage({data:{type:'visibility',visible}});
      else { document.hidden=!visible;listeners.get('visibilitychange')(); }
    },
    dispose(){self.onmessage({data:{type:'dispose'}});},
    initAgain(){self.onmessage({data:{type:'init',canvas,width:800,height:600,ratio:1,visible:true}});},
  };
}
const original=harness(false), worker=harness(true);
function compare(time) {
  original.tick(time);worker.tick(time);
  assert.deepEqual(worker.ctx.arcs,original.ctx.arcs);
  assert.equal(worker.ctx.arcs.length,150);
  assert.deepEqual(worker.ctx.transform,original.ctx.transform);
  assert.equal(worker.canvas.width,original.canvas.width);
  assert.equal(worker.canvas.height,original.canvas.height);
  assert.equal(worker.frames.size,1);
}
for(const time of [0,7,14,21,28,40,100,1000]) compare(time);
assert.ok(worker.ctx.arcs.every(a=>a[2]>=1 && a[2]<4));
worker.initAgain();
assert.equal(worker.frames.size,1,'Duplicate init must not create another loop');
original.visibility(false);worker.visibility(false);
assert.equal(worker.frames.size,0);
original.visibility(true);worker.visibility(true);
compare(100000); // First resumed frame must not advance positions.
original.resize(1200,500,2);worker.resize(1200,500,2);
for(let i=1;i<=320;i++) compare(100000+i*100);
worker.dispose();
assert.equal(worker.closed,true);
assert.equal(worker.frames.size,0);
assert.equal(worker.canvas.width,0);
assert.equal(worker.canvas.height,0);
assert.throws(()=>harness(true,true),/no main-thread fallback/);
console.log('PASS exact drawing/physics parity with 7f39803 at identical RNG seed: 150 particles, size, alpha, velocity, delta clamp, bottom respawn, resize/DPR, pause/resume.');
console.log('PASS original unrestricted rAF scheduling (7ms ticks rendered), duplicate init, cleanup and explicit no-fallback failure.');
