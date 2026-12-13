import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformWithOxc} from 'vite';
import {tab} from './helpers/tab.mjs';
const code=(await transformWithOxc(readFileSync(new URL('../src/snow-dust.ts',import.meta.url),'utf8'),'snow-dust.ts')).code;
function fixture(){
 let sprites=0,painted=0,images=[];
 const ctx={globalAlpha:1,drawImage(...args){images.push({alpha:this.globalAlpha,args});}};
 class OffscreenCanvas{constructor(){sprites++;}getContext(){return {beginPath(){},arc(){},fill(){painted++;},fillRect(){painted++;},createLinearGradient(){return {addColorStop(){}};}};}}
 const factory=runInNewContext(code.replace(/export\s+(?=function)/g,'')+';createSnowDust;', {OffscreenCanvas});
 return {dust:factory(),ctx,images,resources:()=>({sprites,painted})};
}

test('dust is visual only, absent without snow or calm, bounded, directional, fine and smoothly fading with one cached sprite',()=>{
 const f=fixture(),{dust,ctx}=f;dust.enable(true);
 for(let i=0;i<100;i++)dust.draw(ctx,1/60,1000,800,1.5,()=>0);
 assert.equal(dust.inspect().count,0);assert.equal(f.resources().sprites,0);
 for(let i=0;i<200;i++)dust.draw(ctx,1/60,1000,800,0,()=>30);
 assert.equal(dust.inspect().count,0);
 for(let i=0;i<300;i++)dust.draw(ctx,1/60,1000,800,-0.3,()=>30);
 const moderate=dust.inspect().count;assert.ok(moderate>0 && moderate<50);
 const prior=f.images.length;for(let i=0;i<300;i++)dust.draw(ctx,1/60,1000,800,1.5,()=>30);
 assert.ok(dust.inspect().count>moderate && dust.inspect().count<=96);assert.equal(dust.inspect().allocated,96);
 assert.deepEqual(f.resources(),{sprites:1,painted:3});
 assert.ok(f.images.slice(prior).every(v=>v.alpha<=0.78 && v.args[3]>=18 && v.args[3]<=57 && v.args[4]<=5),'thin translucent streams, not clouds');
 assert.ok(f.images.some(v=>v.alpha>0 && v.alpha<0.03),'birth/death fade');
 const full=dust.inspect().level;dust.enable(false);dust.draw(ctx,1/60,1000,800,1.5,()=>30);
 assert.ok(dust.inspect().level<full && dust.inspect().level>0,'OFF starts a smooth fade immediately');
 for(let i=0;i<180;i++)dust.draw(ctx,1/60,1000,800,1.5,()=>30);
 assert.equal(dust.inspect().count,0);assert.equal(dust.active(),false);
 dust.enable(true);for(let i=0;i<300;i++)dust.draw(ctx,1/60,1000,800,1.5,()=>30);
 f.images.length=0;dust.draw(ctx,1/60,1000,800,1.5,()=>0);assert.equal(dust.inspect().drawn,0,'no visible dust after snow is cleared');
 for(let i=0;i<180;i++)dust.draw(ctx,1/60,1000,800,1.5,()=>30,false);
 assert.equal(dust.inspect().count,0,'calm emits no grains even while wind transitions');dust.stop();assert.equal(dust.inspect().allocated,0);
});

test('dust follows signed wind near the snow surface and density follows actual cover',()=>{
 const f=fixture();f.dust.enable(true);
 for(let i=0;i<120;i++)f.dust.draw(f.ctx,1/60,10000,800,-0.7,()=>30);
 f.images.length=0;f.dust.draw(f.ctx,0.01,10000,800,-0.7,()=>30);const a=f.images.slice();f.images.length=0;
 f.dust.draw(f.ctx,0.01,10000,800,-0.7,()=>30);const b=f.images;
 assert.ok(a.length>0);for(let i=0;i<Math.min(a.length,b.length);i++){
  assert.ok(b[i].args[1]<a[i].args[1],'left wind moves grains left');assert.ok(b[i].args[2]>745 && b[i].args[2]<770,'grains stay just above the local cover');
 }
 const shallow=fixture();shallow.dust.enable(true);for(let i=0;i<300;i++)shallow.dust.draw(shallow.ctx,1/60,10000,800,-0.7,()=>1);
 assert.ok(shallow.dust.inspect().count<f.dust.inspect().count,'less snow produces less dust');
});

test('Worker dust cannot change physics/RNG/count, creates no DOM work, pauses hidden and cleans up',()=>{
 const off=tab(),on=tab();for(const p of [off,on]){p.click();p.update({winterScenery:true,interactiveTrees:true,dynamicWeather:true,accumulationSpeed:3,realisticSnow:true});}
 on.update({snowDust:true});const reads=on.domReads(),buffers=on.backingBuffers();let seen=false;
 for(let i=0;i<=600;i++){
  off.tick(i*100);on.tick(i*100);const a=off.inspect(),b=on.inspect();
  assert.equal(JSON.stringify(b.floor),JSON.stringify(a.floor));assert.equal(JSON.stringify(b.treeState),JSON.stringify(a.treeState));assert.equal(JSON.stringify(b.weather),JSON.stringify(a.weather));
  assert.equal(b.particles,150);assert.ok(b.snowDust.count<=96);seen ||= b.snowDust.drawn>0;
 }
 assert.ok(seen);assert.deepEqual(on.domReads(),reads);on.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));
 on.document.hidden=true;on.emit('document:visibilitychange');const dust=on.inspect().snowDust;
 assert.equal(on.frames.size,0);on.document.hidden=false;on.emit('document:visibilitychange');on.tick(999999);
 assert.deepEqual(on.inspect().snowDust,dust,'resume discards hidden time');
 on.update({snowDust:false});for(let i=1;i<=30;i++)on.tick(999999+i*100);assert.equal(on.inspect().snowDust.count,0);
 for(const p of [off,on])p.update({enabled:false});assert.equal(on.frames.size,0);assert.equal(on.nodes.size,0);
});


test('enabled dust retains video masks and fullscreen pause/override without changing the saved preference',()=>{
 const video={tagName:'VIDEO',isConnected:true,visible:true,parentElement:null,rect:{left:0,right:500,top:100,bottom:800,width:500,height:700},
 computed:{display:'block',transform:'none',backgroundColor:'black',borderTopWidth:'0px',overflowX:'visible',overflowY:'visible',borderTopLeftRadius:'0px',borderTopRightRadius:'0px',borderBottomLeftRadius:'0px',borderBottomRightRadius:'0px'},
 checkVisibility(){return true;},getBoundingClientRect(){return this.rect;},getAttribute(){return null;},matches(){return false;},contains(e){return e===this;}};
 const page=tab({videos:[video]});page.click();page.update({snowDust:true,dynamicWeather:true,accumulationSpeed:3});
 for(let i=0;i<200;i++)page.tick(i*100);assert.ok(page.clips().some(c=>c.rule==='evenodd'),'parent video clip protects all Worker effects');
 page.document.fullscreenElement=video;page.emit('document:fullscreenchange');assert.equal(page.frames.size,0);
 const state=JSON.stringify(page.inspect().snowDust);page.update({fullscreenSnow:true});page.tick(20000);
 assert.equal(page.state().videoProtection,true);assert.equal(JSON.stringify(page.inspect().snowDust),state);assert.equal(page.clips().length,0,'fullscreen priority bypasses video mask');
 page.document.fullscreenElement=null;page.emit('document:fullscreenchange');page.tick(20100);assert.ok(page.clips().some(c=>c.rule==='evenodd'));
 assert.equal(page.state().videoProtection,true);page.update({enabled:false});
});


test('entering calm immediately stops births while existing grains fade naturally',()=>{
 const {dust,ctx}=fixture();dust.enable(true);
 for(let i=0;i<30;i++)dust.draw(ctx,1/60,1000,800,1.5,()=>30);
 let previous=dust.inspect().count;assert.ok(previous>0);
 for(let i=0;i<180;i++){
  dust.draw(ctx,1/60,1000,800,1.5,()=>30,false);
  assert.ok(dust.inspect().count<=previous,'no replacement grains are born during calm fade');previous=dust.inspect().count;
 }
 assert.equal(previous,0);
});


test('horizontal streams have visible density, elongated grain groups and distinct wind levels',()=>{
 const levels=[];
 for(const wind of [0.3,0.7,1.5]){
  const {dust,ctx,images}=fixture();dust.enable(true);
  for(let i=0;i<300;i++)dust.draw(ctx,1/60,10000,800,wind,()=>30);
  images.length=0;dust.draw(ctx,0,10000,800,wind,()=>30);
  const first=images.slice(),alpha=Math.max(...images.map(v=>v.alpha));
  assert.ok(images.every(v=>v.args[3]>=18 && v.args[3]<=57 && v.args[4]>=3 && v.args[4]<=5 && v.args[3]/v.args[4]>5));
  assert.ok(alpha>Math.min(0.42,dust.inspect().level*0.5)*1.8,'visible alpha is approximately doubled, capped below opaque');
  assert.ok(alpha>0.45,'moderate streams are no longer near-transparent');
  levels.push({count:dust.inspect().count,alpha});
  images.length=0;dust.draw(ctx,0.001,10000,800,wind,()=>30);
  assert.ok(images[0].args[1]-first[0].args[1]>=wind*(280+0.7*180)*0.001-1e-8,'horizontal motion uses the strengthened wind speed');
 }
 assert.ok(levels[0].count<levels[1].count && levels[1].count<levels[2].count);
 assert.ok(levels[0].alpha<levels[1].alpha && levels[1].alpha<levels[2].alpha);
});
