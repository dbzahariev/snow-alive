import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tab} from './helpers/tab.mjs';

test('winter cover grows gradually with a stable winter asphalt road and preserves live switches',()=>{
 const page=tab();page.click();page.tick(0);
 assert.equal(page.state().winterScenery,false);assert.equal(page.gradients().length,0);
 const buffers=page.backingBuffers(),reads=page.domReads();
 page.update({winterScenery:true});
 for(let frame=1;frame<=800;frame++)page.tick(frame*100);
 const gradients=page.gradients();assert.equal(gradients.length,1,'paints cached between frames');
 const [texture,x,y,span,rise]=page.images().at(-1);
 const lane=[x,x+span];assert.ok(lane[0]>=0 && lane[1]<=1000);
 const center=x+span/2;
 const points=page.paths().find(p=>p.length>100 && p[0][0]===0);
 const depthAt=x=>800-points.reduce((a,b)=>Math.abs(b[0]-x)<Math.abs(a[0]-x)?b:a)[1];
 const centerDepth=depthAt(center), left=depthAt(center-110), right=depthAt(center+110);
 assert.ok(centerDepth>0 && centerDepth<4.2);
 assert.ok(left>centerDepth && right>centerDepth,'both drifts rise above the persistent trail');
 assert.ok(Math.max(...points.map(p=>800-p[1]))<=52);
 assert.ok(rise>=30 && rise<=40 && y<=770,'mature road stays at least 30 CSS px tall');
 assert.equal(texture.width,256);assert.equal(texture.height,128);
 assert.equal(page.textures().length,1,'texture is generated once and reused across frames');
 assert.equal(texture.commands.filter(c=>c[0]==='createRadialGradient').length,240,'fine residual snow texture');
 const curves=texture.commands.filter(c=>c[0]==='quadraticCurveTo');
 assert.ok(curves.length>=2,'rounded perspective edges and raised banks');
 assert.equal(texture.commands.filter(c=>c[0]==='stroke').length,0,'banks blend without sharp white stroke outlines');
 assert.ok(texture.commands.some(c=>c[0]==='createLinearGradient' && c.at(-1).some(stop=>stop[1]==='#5e7280')),'blue grey asphalt between shaded banks');
 const commands=texture.commands.length;
 page.emit('document:scroll');page.flushLayout();page.update({count:50});page.tick(80100);
 assert.deepEqual([page.images().at(-1)[1],page.images().at(-1)[1]+page.images().at(-1)[3]],lane,'scroll and intensity never move the trail');
 const cover=page.cover(),work=page.work();page.update({winterScenery:false});
 assert.deepEqual(page.work(),work);assert.deepEqual(page.cover(),cover,'switch does not clear snow');
 page.tick(80200);page.update({winterScenery:true,realisticSnow:true});page.tick(80300);
 assert.equal(page.images().at(-1)[0],texture);assert.equal(texture.commands.length,commands,'no texture painting during animation or switching');assert.ok(page.crystals().shapes.length>0);
 page.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));
 assert.equal(page.nodes.size,1);assert.equal(page.frames.size,1);
 assert.equal(page.domReads().queries,reads.queries);
 page.window.innerWidth=400;page.emit('window:resize');page.tick(80400);
 const image=page.images().at(-1);const resized=[image[1],image[1]+image[3]];assert.ok(resized[0]>=0 && resized[1]<=400);
 assert.ok(Math.abs((resized[0]+resized[1])/800-center/1000)<1e-10,'resize retains normalized placement');
 page.update({enabled:false});page.update({enabled:true});page.tick(0);for(let i=1;i<=40;i++)page.tick(i*100);
 const next=page.images().at(-1);const fresh=[next[1],next[1]+next[3]];
 assert.notDeepEqual(fresh,resized,'a new start chooses a new trail');
 page.update({enabled:false});assert.equal(page.frames.size,0);
});


test('road grows continuously from zero, remains visible at saturation, and erodes with blizzard',()=>{
 const page=tab();page.click();page.update({winterScenery:true,accumulationSpeed:10});page.tick(0);
 assert.equal(page.images().length,0,'no road before any accumulation');
 let previous=0;
 for(let i=1;i<=600;i++){
  page.tick(i*100);const image=page.images().at(-1);if(!image)continue;
  const rise=image[4];assert.ok(rise>=previous-1e-8 && rise-previous<3,'gradual growth without a sudden minimum-height jump');previous=rise;
 }
 assert.ok(previous>=30 && previous<=40);assert.equal(page.textures().length,1);
 page.update({triggerBlizzard:true});let eroded=false;
 for(let i=601;i<=745;i++){
  page.tick(i*100);const image=page.images().at(-1);
  if(image && image[4]<previous-0.1)eroded=true;
 }
 assert.ok(eroded,'road follows the existing storm erosion');assert.equal(page.inspect().blizzard.active,false);
 assert.equal(page.images().length,0,'fully cleared ground has no floating road');page.update({enabled:false});
});


test('button snow uses the road perspective exclusion without clearing accumulation or touching other effects',()=>{
 const page=tab();page.click();page.update({winterScenery:true,accumulationSpeed:3});
 for(let i=0;i<=500;i++)page.tick(i*100);
 const road=page.images().at(-1);const [texture,x,y,span,rise]=road;
 const mask=page.buttonClips().find(c=>c.rule==='evenodd' && c.path.rectangle?.[2]===1000);
 assert.ok(mask,'road mask is applied to the separate button layer');
 assert.ok(mask.path.points.some(([px,py])=>Math.abs(px-(x+span*116/256))<1e-8 && Math.abs(py-y)<1e-8));
 assert.ok(mask.path.points.some(([px,py])=>Math.abs(px-(x+span*51/256))<1e-8 && Math.abs(py-(y+rise))<1e-8));
 const floor=page.inspect().floor.map(s=>s.target),reads=page.domReads();
 page.emit('document:scroll');page.flushLayout();
 assert.equal(page.buttonClips().find(c=>c.path===mask.path)?.path,mask.path,'geometry-only repaint reuses the mask');
 assert.deepEqual(page.inspect().floor.map(s=>s.target),floor);
 assert.deepEqual(page.domReads(),reads);
 assert.equal(texture.commands.filter(c=>c[0]==='clip').length,1,'asphalt and grain share a sharp vector contour');
 assert.ok(!texture.commands.some(c=>c[0]==='createLinearGradient' && c.slice(1,5).join(',')==='0,0,0,128'),'no distant-tip blur mask');
 page.update({winterScenery:false});page.tick(50100);assert.equal(page.buttonClips().length,0,'OFF restores unmasked button rendering');
 page.update({enabled:false});
});
