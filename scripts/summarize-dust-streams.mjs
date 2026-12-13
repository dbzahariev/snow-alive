import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
const [beforePath,afterPath,out]=process.argv.slice(2);
const range=values=>values.length?{min:Math.min(...values),mean:values.reduce((a,b)=>a+b,0)/values.length,max:Math.max(...values)}:null;
function summarize(data,updated){
 return data.states.filter(s=>!s.name.startsWith('off-')).map(s=>{
  const calls=s.measurement.draws,grains=s.dust.grains??[],probe=s.dust.probe??{},road=s.measurement.road;
  const width=1200,height=560,center=(road[0]+road[2]/2)/width,half=0.065,n=s.floor.length-1,dx=width/n;
  const depths=s.floor.map((v,i)=>{const distance=Math.abs(i/n-center)/half,shoulder=1-Math.exp(-(distance**4));return v.depth*(4+(v.ceiling*1.7-4)*shoulder)/v.ceiling;});
  function contour(x){
   x=Math.max(0,Math.min(width,x));
   if(x<dx/2){const t=Math.sqrt(2*x/dx);return depths[0]*(1-t*t)+((depths[0]+depths[1])/2)*t*t;}
   if(x>(n-.5)*dx){const t=(x-(n-.5)*dx)/(dx/2);return (depths[n-1]+depths[n])/2*(1-t)+depths[n]*t;}
   const i=Math.floor(x/dx+0.5),t=(x-(i-.5)*dx)/dx;
   return (depths[i-1]+depths[i])/2*(1-t)**2+2*depths[i]*t*(1-t)+(depths[i]+depths[i+1])/2*t*t;
  }
  function roadCovers(x,y){
   const u=(x-road[0])/road[2]*256,v=(y-road[1])/road[3]*128;
   if(v<0||v>128)return false;const t=(-114+Math.sqrt(114**2+56*v))/28;
   return u>=116-30*t-35*t*t && u<=140+30*t+35*t*t;
  }
  const lift=calls.map(c=>height-contour(c.x+c.width/2)-(c.y+c.height/2));
  const commands=s.measurement.calls,lastDust=commands.lastIndexOf('dust');
  return {stage:s.name.replace('on-',''),active:s.dust.count,drawCalls:calls.length,desired:probe.desired,wind:probe.wind,snowAvailability:probe.snow,activity:probe.level,
   width:range(calls.map(c=>c.width)),height:range(calls.map(c=>c.height)),canvasAlpha:range(calls.map(c=>c.alpha)),
   speed:range(grains.map(g=>Math.abs(probe.wind)*(updated?280+g.speed*180:220+g.speed*130))),life:range(grains.map(g=>g.life)),
   heightAboveRenderedContour:range(lift),centerMaskedByRoad:calls.filter(c=>roadCovers(c.x+c.width/2,c.y+c.height/2)).length,
   centersBelowGround:lift.filter(y=>y<=0).length,drawsAfterDust:lastDust<0?[]:commands.slice(lastDust+1)};
 });
}
const before=JSON.parse(await readFile(beforePath,'utf8')),after=JSON.parse(await readFile(afterPath,'utf8'));
const enabled=after.states.filter(s=>s.name.startsWith('on-'));
for(let i=0;i<before.states.length;i++)for(const key of ['floor','trees','weather','blizzard'])assert.deepEqual(before.states[i][key],enabled[i][key],`same before/after ${key}`);
const result={before:summarize(before,false),after:summarize(after,true)};
await writeFile(out,JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
