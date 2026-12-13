import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tab} from './helpers/tab.mjs';

test('trees accumulate, shake into bounded powder, regrow, preserve outside clicks and clean up',()=>{
 const page=tab();page.click();page.tick(0);
 assert.equal(page.state().interactiveTrees,false);assert.equal(page.inspect().treeState.enabled,false);
 const buffers=page.backingBuffers();page.update({interactiveTrees:true,winterScenery:true,accumulationSpeed:10});
 for(let frame=1;frame<=400;frame++)page.tick(frame*100);
 const state=page.inspect();assert.equal(state.particles,150);assert.ok(state.treeState.trees.length>0);
 const texture=page.images().find(image=>image[0].width===256),center=texture[1]+texture[3]/2,half=texture[3]/2;
 for(const t of state.treeState.trees)assert.ok(Math.abs(t.x-center)>half+t.size*0.38,'branches avoid the trail');
 const tree=state.treeState.trees.find(t=>t.snow>0.01);assert.ok(tree,'real flakes build branch snow');
 let prevented=0,stopped=0;
 const click=(x,y)=>page.emit('document:click',{clientX:x,clientY:y,preventDefault(){prevented++;},stopImmediatePropagation(){stopped++;}});
 click(2,2);assert.equal(prevented,0);assert.equal(stopped,0);
 const reads=page.domReads();click(tree.x,tree.y-tree.size*0.75);
 const shaken=page.inspect().treeState;assert.equal(shaken.trees.find(t=>t.id===tree.id).snow,0);
 assert.ok(shaken.powder>0 && shaken.powder<=96);assert.equal(prevented,1);assert.equal(stopped,1);
 for(let i=0;i<100;i++)click(tree.x,tree.y-tree.size*0.75);
 assert.ok(page.inspect().treeState.powder<=96,'rapid clicking cannot create unlimited particles');
 for(let frame=401;frame<=430;frame++)page.tick(frame*100);
 assert.equal(page.inspect().treeState.powder,0,'released snow lands on the ground');
 const trunk=page.inspect().treeState.trees.find(t=>t.id===tree.id);
 const beforeTrunk=prevented;click(trunk.x,trunk.y-trunk.size*0.1);assert.equal(prevented,beforeTrunk+1,'trunk is interactive too');
 for(let frame=431;frame<=500;frame++)page.tick(frame*100);
 assert.ok(page.inspect().treeState.trees.find(t=>t.id===tree.id).snow>0,'branch snow starts again');
 page.update({accumulationSpeed:0});const amounts=page.inspect().treeState.trees.map(t=>t.snow);
 for(let frame=501;frame<=530;frame++)page.tick(frame*100);
 assert.deepEqual(page.inspect().treeState.trees.map(t=>t.snow),amounts,'zero multiplier stops branch accumulation');
 assert.deepEqual(page.domReads(),reads,'no frame-time or click-time DOM geometry reads');
 page.update({interactiveTrees:false});page.tick(53100);prevented=0;click(tree.x,tree.y-tree.size*0.75);assert.equal(prevented,0);
 assert.equal(page.inspect().treeState.powder,0);
 page.backingBuffers().forEach((b,i)=>assert.equal(b,buffers[i]));assert.equal(page.nodes.size,1);assert.equal(page.frames.size,1);
 page.update({enabled:false});assert.equal(page.listenerCount(),0);assert.equal(page.frames.size,0);
});


test('tree geometry messages stop when ground is stationary; fullscreen pauses keep interactions off',()=>{
 const page=tab();page.click();page.update({interactiveTrees:true,accumulationSpeed:0});page.tick(0);
 const tree=page.inspect().treeState.trees[0];assert.ok(tree);
 const transport=page.transport();
 for(let frame=1;frame<=30;frame++)page.tick(frame*20);
 assert.deepEqual(page.transport(),transport,'no per-frame geometry communication');
 page.document.fullscreenElement={tagName:'VIDEO'};page.emit('document:fullscreenchange');
 let prevented=0;page.emit('document:click',{clientX:tree.x,clientY:tree.y-tree.size*0.75,preventDefault(){prevented++;},stopImmediatePropagation(){}});
 assert.equal(prevented,0,'paused fullscreen never captures page clicks');
 page.document.fullscreenElement=null;page.emit('document:fullscreenchange');page.tick(1000);
 page.window.innerWidth=400;page.emit('window:resize');page.tick(1100);
 assert.ok(page.inspect().treeState.trees.every(t=>t.x-t.size*0.38>=0 && t.x+t.size*0.38<=400));
 page.update({enabled:false});
});
