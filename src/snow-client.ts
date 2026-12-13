import { createButtonSnow } from './button-snow';
import { createDomCoordinator } from './dom-coordinator';
import type { SnowOptions, BlizzardStatus } from './contracts';
export interface SnowEngine { stop():void; setParticleCount(count:number):void; getTargetParticleCount():number; setOptions(options:SnowOptions):void; triggerBlizzard():void; isBlizzardActive():boolean; getBlizzardStatus():BlizzardStatus|undefined; }
export function startSnow(canvas: HTMLIFrameElement, count:number, options:SnowOptions, onBlizzardChange:()=>void = ()=>{}):SnowEngine {
 const token = crypto.randomUUID();
 const origin = `chrome-extension://${chrome.runtime.id}`;
 let ready = false, stopped = false;
 let controlPort: MessagePort | undefined;
 let blizzardStatus:BlizzardStatus|undefined;
 let blizzardActive=false, autoBlizzard=options.autoBlizzard, dynamicWeather=options.dynamicWeather, snowDust=options.snowDust;
 function setBlizzard(active:boolean,status?:BlizzardStatus){if(active!==blizzardActive || status){blizzardActive=active;blizzardStatus=status;onBlizzardChange();}}
 let interactiveTrees = options.interactiveTrees;
 let treeHits: {id:number; x:number; y:number; size:number}[] = [];
 function clickTree(event:MouseEvent) {
   if (!interactiveTrees || document.hidden || fullscreenPaused) return;
   if (video && !document.fullscreenElement && video.snapshot().some(s=>event.clientX>=s.left && event.clientX<=s.right && event.clientY>=s.top && event.clientY<=s.bottom)) return;
   const hit=treeHits.find(tree=>{
     const x=event.clientX-tree.x, y=event.clientY-tree.y;
     // Match cached foliage triangles and trunk, not the surrounding rectangle.
     return (Math.abs(x)<=tree.size*0.035 && y>=-tree.size*0.25 && y<=0) || [0,1,2].some(tier=>{
       const top=(-1+tier*0.23)*tree.size, bottom=top+tree.size*0.42;
       return y>=top && y<=bottom && Math.abs(x)<=((y-top)/(bottom-top))*(0.2+tier*0.09)*tree.size;
     });
   });
   if(hit) { event.preventDefault(); event.stopImmediatePropagation(); send({type:'shake-tree',id:hit.id}); }
 }
 let accumulationSpeed = options.accumulationSpeed;
 let winterScenery = options.winterScenery;
 let realisticSnow = options.realisticSnow;
 let fullscreenSnow = options.fullscreenSnow, fullscreenPaused = false, popover = false;
 const dom = createDomCoordinator(canvas as unknown as HTMLCanvasElement);
 let buttons = options.buttonSnow ? createButtonSnow(canvas as unknown as HTMLCanvasElement, false, dom) : undefined;
 let video = options.videoProtection ? createButtonSnow(canvas as unknown as HTMLCanvasElement, true, dom) : undefined;
 const viewport = () => ({width:window.innerWidth,height:window.innerHeight,ratio:window.devicePixelRatio || 1});
 function send(command:unknown) {
 if (!ready) return;
 if (controlPort) controlPort.postMessage(command);
 else canvas.contentWindow?.postMessage({snowtab:token,command}, origin);
 }
 let lastButtons: unknown, lastVideo: unknown;
 function geometry() {
 // Fullscreen owns visibility; temporarily bypass video masks without changing
 // the saved preference or the cached video geometry/history.
 const fullscreen = !!document.fullscreenElement;
 const b = buttons ? `${buttons.revision()}` : 'off', v = fullscreen ? 'fullscreen' : video ? `${video.revision()}` : 'off';
 if (!ready || (b === lastButtons && v === lastVideo)) return;
 const buttonChanged = b !== lastButtons, videoChanged = v !== lastVideo;
 lastButtons=b; lastVideo=v;
 send({type:'surfaces',...(buttonChanged ? {buttons:buttons?.snapshot() ?? [],clearButtons:!buttons} : {}),
 ...(videoChanged ? {videos:fullscreen ? [] : video?.snapshot() ?? [],clearVideos:!video} : {})}); }
 const unsubscribe = dom.onFlush(geometry);
 function resize() {
 canvas.style.setProperty('width', `${window.innerWidth}px`, 'important');
 canvas.style.setProperty('height', `${window.innerHeight}px`, 'important');
 send({type:'resize',...viewport()});
 }
 function updateVisibility() { if (!document.hidden) dom.flush(); send({type:'visibility',visible:!document.hidden && !fullscreenPaused}); }
  function placeCanvas(): void {
    const fullscreen = document.fullscreenElement;
    fullscreenPaused = !!fullscreen && !fullscreenSnow;
    canvas.style.setProperty('display', fullscreenPaused ? 'none' : 'block', 'important');
    if (popover) { canvas.hidePopover(); canvas.removeAttribute('popover'); popover = false; }
    // Container fullscreen paints children in its top layer; reuse this Canvas.
    const container = fullscreen && fullscreenSnow && !['VIDEO', 'IFRAME'].includes(fullscreen.tagName)
      ? fullscreen : document.documentElement;
    if (canvas.parentElement !== container) {
      // Moving a connected iframe with append would reload it and kill its Worker.
      if (canvas.isConnected && typeof container.moveBefore === 'function') container.moveBefore(canvas, null);
      else container.append(canvas);
    }
    // Replaced native VIDEO/IFRAME elements cannot paint children. A manual,
    // non-modal popover puts this same pointer-transparent Canvas above them.
    if (fullscreen && fullscreenSnow && ['VIDEO', 'IFRAME'].includes(fullscreen.tagName)) {
      canvas.setAttribute('popover', 'manual');
      canvas.showPopover();
      popover = true;
    }
    geometry();
    resize();
    updateVisibility();
  }


 function receive(event:MessageEvent) {
 if (event.source !== canvas.contentWindow || event.origin !== origin || event.data?.snowtab !== token) return;
 if (event.data.type === 'ready' && !ready) {
 ready = true; send({type:'init',...viewport(),count,accumulationSpeed,realisticSnow,winterScenery,interactiveTrees,autoBlizzard,dynamicWeather,snowDust,visible:!document.hidden && !fullscreenPaused});
 // Bootstrap once through the extension document; subsequent commands bypass its event queue.
 const channel = new MessageChannel();
 canvas.contentWindow?.postMessage({snowtab:token,command:{type:'connect',port:channel.port2}}, origin, [channel.port2]);
 controlPort = channel.port1;
 controlPort.onmessage=({data})=>{ if(data.type==='tree-hits') treeHits=data.trees; if(data.type==='blizzard-state')setBlizzard(data.active,data.status); };
 lastButtons=undefined; lastVideo=undefined; dom.flush(); geometry();
 } else if (event.data.type === 'started') {
 clearTimeout(timeout); canvas.dataset.renderer = 'worker-offscreen-2d';
 } else if (event.data.type === 'error') { console.error('SnowTab stopped; no main-thread fallback:',event.data.message); stop(); }
 }
 function stop() {
 if(stopped) return; stopped=true;
 clearTimeout(timeout); send({type:'dispose'}); ready=false;
 controlPort?.close(); controlPort=undefined;
 unsubscribe(); buttons?.stop(); video?.stop(); dom.stop();
 window.removeEventListener('message',receive); window.removeEventListener('resize',resize); window.removeEventListener('pagehide',stop);
 document.removeEventListener('click',clickTree,true); treeHits=[];
 document.removeEventListener('visibilitychange',updateVisibility); document.removeEventListener('fullscreenchange',placeCanvas);
 if(popover) canvas.hidePopover(); canvas.remove();
 }
 window.addEventListener('message',receive); window.addEventListener('resize',resize); window.addEventListener('pagehide',stop);
 document.addEventListener('click',clickTree,true);
 document.addEventListener('visibilitychange',updateVisibility); document.addEventListener('fullscreenchange',placeCanvas);
 canvas.src = chrome.runtime.getURL('snow-host.html') + '#' + token;
 const timeout = setTimeout(() => { console.error('SnowTab startup timed out; no fallback'); stop(); },10000);
 placeCanvas();
 return {stop, isBlizzardActive:()=>blizzardActive, getBlizzardStatus:()=>blizzardStatus,
 triggerBlizzard(){if(!ready||stopped||blizzardActive)return;setBlizzard(true);send({type:'blizzard'});}, getTargetParticleCount:()=>count,
 setParticleCount(value) { count=value; send({type:'count',count}); },
 setOptions(next) {
 if(snowDust!==next.snowDust){snowDust=next.snowDust;send({type:'dust',enabled:snowDust});}
 if(dynamicWeather!==next.dynamicWeather){dynamicWeather=next.dynamicWeather;send({type:'weather',enabled:dynamicWeather});}
 if(autoBlizzard!==next.autoBlizzard){autoBlizzard=next.autoBlizzard;send({type:'auto-blizzard',enabled:autoBlizzard});}
 if(interactiveTrees !== next.interactiveTrees) { interactiveTrees=next.interactiveTrees; treeHits=[]; send({type:'trees',enabled:interactiveTrees}); }
 if(accumulationSpeed !== next.accumulationSpeed) { accumulationSpeed=next.accumulationSpeed; send({type:'accumulation',speed:accumulationSpeed}); }
 if(winterScenery !== next.winterScenery) { winterScenery=next.winterScenery; send({type:'scenery',winterScenery}); }
 if(realisticSnow !== next.realisticSnow) { realisticSnow=next.realisticSnow; send({type:'mode',realisticSnow}); }
 const surfacesChanged = next.buttonSnow !== !!buttons || next.videoProtection !== !!video;
 if(fullscreenSnow !== next.fullscreenSnow) { fullscreenSnow=next.fullscreenSnow; if(document.fullscreenElement) placeCanvas(); }
 if(!next.buttonSnow && buttons) {buttons.stop();buttons=undefined;}
 else if(next.buttonSnow && !buttons) buttons=createButtonSnow(canvas as unknown as HTMLCanvasElement,false,dom);
 if(!next.videoProtection && video) {video.stop();video=undefined;}
 else if(next.videoProtection && !video) video=createButtonSnow(canvas as unknown as HTMLCanvasElement,true,dom);
 if(surfacesChanged) {lastButtons=undefined; lastVideo=undefined;} dom.flush(); geometry();
 }
 };
}
