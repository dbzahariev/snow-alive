import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Short end-to-end scroll diagnosis: real wheel input, actual commands, worker frames, composited screenshots.
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/diagnose-scroll-presentation.mjs output.json [url]');
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'snowtab-worker-smoke-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging',
  '--window-size=1280,800', '--force-device-scale-factor=1', 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
let socket;
let sequence = 0;
const pending = new Map();
const keepAlive = setInterval(() => {}, 1000);
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), 30000);
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); },
      reject: error => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
try {
  let endpoint;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      endpoint = `ws://127.0.0.1:${port}${path}`;
      break;
    } catch { await delay(100); }
  }
  if (!endpoint) throw new Error('Chrome debug endpoint unavailable');
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  };
  socket.onclose = () => {
    for (const request of pending.values()) request.reject(new Error('Chrome debug connection closed'));
    pending.clear();
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture:true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };



  const {cp,rm} = await import('node:fs/promises');
  const {createServer} = await import('node:http');
  const extensionDir=await mkdtemp(join(tmpdir(),'snowtab-e2e-extension-'));
  const server=createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(`<!doctype html><style>html{background:#050505}body{margin:0;height:2400px}button{position:absolute;left:100px;top:380px;width:200px;height:30px;background:#ff0000;color:#ff0000;border:0;border-radius:0;padding:0}</style><button id="target" aria-label="Target">Target</button>`);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    await cp(join(process.cwd(),'dist'),extensionDir,{recursive:true});
    const workerPath=join(extensionDir,'snow-worker.js');
    const original=await readFile(workerPath,'utf8');
    const seeded=original.replace(/\.\.\.(\w+),target:([^,]+),depth:([^}]+)/, '...$1,target:($2)||$1.ceiling*.85,depth:($3)||$1.ceiling*.85');
    assert.notEqual(seeded,original,'Diagnostic seed must target the original surface renderer');
    await writeFile(workerPath, seeded + `
      const trace=[];let latest,frame=0,depth=0,drawStart,targetCanvas;
      const stamp=()=>performance.timeOrigin+performance.now();
      const rafTrace=[];const nativeRAF=self.requestAnimationFrame.bind(self);let lastAccepted;
      self.requestAnimationFrame=callback=>nativeRAF(time=>{
        const before=frame,at=stamp(),gap=lastAccepted===undefined?undefined:time-lastAccepted;
        callback(time);const rendered=frame!==before;if(rendered)lastAccepted=time;
        rafTrace.push({at,time,gap,rendered});
      });
      function wrap(receiver){return event=>{
        if(event.data.type==='probe-report'){self.postMessage({type:'probe-report',trace,rafTrace});return;}
        if(event.data.type==='init')targetCanvas=event.data.buttonCanvas??event.data.canvas;
        const probe=event.data.probe;
        if(probe)latest={...probe,received:stamp()};
        receiver(event);
        if(probe)latest.updated=stamp();
        if(event.data.type==='connect')event.data.port.onmessage=wrap(event.data.port.onmessage);
      };}
      self.onmessage=wrap(self.onmessage);
      const proto=OffscreenCanvasRenderingContext2D.prototype;
      const clear=proto.clearRect,save=proto.save,restore=proto.restore;
      proto.clearRect=function(...args){if(this.canvas===targetCanvas)drawStart=stamp();return clear.apply(this,args);};
      proto.save=function(){if(this.canvas===targetCanvas)depth++;return save.call(this);};
      proto.restore=function(){const result=restore.call(this);if(this.canvas!==targetCanvas)return result;depth--;
        if(depth===0 && latest){
          frame++;const style=this.fillStyle,alpha=this.globalAlpha;this.globalAlpha=1;
          this.fillStyle='#000';this.fillRect(8,8,64,8);
          this.fillStyle='#00ff00';
          for(let bit=0;bit<8;bit++)if(frame&(1<<bit))this.fillRect(8+bit*8,8,6,6);
          this.fillRect(320,latest.top,8,4);
          this.fillStyle=style;this.globalAlpha=alpha;
          trace.push({...latest,frame,drawStart,drawEnd:stamp()});
        }
        return result;
      };
    `);
    const {id:extensionId}=await send('Extensions.loadUnpacked',{path:extensionDir});
    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride',{width:800,height:600,deviceScaleFactor:1,mobile:false});
    await call('Page.navigate',{url:process.argv[3] ?? `http://127.0.0.1:${server.address().port}/`});
    await delay(process.argv[3] ? 6000 : 150);
    if(process.argv[3]) {
      await evaluate(`document.addEventListener('scroll',event=>globalThis.diagScroller=event.target,{once:true,capture:true,passive:true})`);
      await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:700,y:500,deltaY:12,deltaX:0});
      await delay(150);
      await evaluate(`(()=>{
        const scroller=globalThis.diagScroller===document ? document.scrollingElement : globalThis.diagScroller;
        if(!scroller)throw Error('No actual scrolling container detected');
        if(getComputedStyle(scroller).position==='static')scroller.style.position='relative';
        const rect=scroller.getBoundingClientRect();
        const target=document.createElement('button');target.id='target';target.textContent='Diagnostic anchor';
        target.style.cssText='position:absolute;width:200px;height:30px;background:#ff0000;color:#ff0000;border:0;border-radius:0;padding:0;z-index:100000';
        target.style.left=(100-rect.left)+'px';target.style.top=(scroller.scrollTop+380-rect.top)+'px';
        scroller.append(target);
      })()`);
    }
    const rawBundle=await readFile(new URL('../dist/content.js',import.meta.url),'utf8');
    const bundle=rawBundle.replace(/subscribe\((\w+)\)\{return/, (_,argument)=>`subscribe(${argument}){const originalConsumer=${argument};${argument}={...originalConsumer};for(const method of ['read','scroll']){if(originalConsumer[method])${argument}[method]=function(...args){const start=performance.timeOrigin+performance.now(),hits=globalThis.diag.hitTests.length;try{return originalConsumer[method](...args);}finally{globalThis.diag.consumers.push({start,duration:performance.timeOrigin+performance.now()-start,video:originalConsumer.video,method,hits:globalThis.diag.hitTests.length-hits,events:args[0].events.map(event=>event.type),mutations:args[0].mutations.length,all:args[0].all});}};}return`);
    assert.notEqual(bundle,rawBundle,'Consumer timing instrumentation must match the coordinator');
    await evaluate(`globalThis.diag={inputs:[],scrolls:[],measures:[],sends:[],reports:[],rafReports:[],longTasks:[],longFrames:[],hitTests:[],timers:[],consumers:[],sequence:0};
      const stamp=()=>performance.timeOrigin+performance.now();
      for(const type of ['longtask','long-animation-frame'])if(PerformanceObserver.supportedEntryTypes.includes(type))new PerformanceObserver(list=>{
        for(const entry of list.getEntries()){
          const item={start:performance.timeOrigin+entry.startTime,duration:entry.duration};
          if(type==='long-animation-frame')item.scripts=entry.scripts.map(script=>({source:script.sourceURL,invoker:script.invoker,duration:script.duration,forcedLayout:script.forcedStyleAndLayoutDuration}));
          diag[type==='longtask'?'longTasks':'longFrames'].push(item);
        }
      }).observe({type,buffered:false});
      window.addEventListener('wheel',event=>diag.inputs.push({at:stamp(),eventAt:performance.timeOrigin+event.timeStamp,delta:event.deltaY}),{passive:true,capture:true});
      document.addEventListener('scroll',event=>diag.scrolls.push({at:stamp(),eventAt:performance.timeOrigin+event.timeStamp,y:scrollY,container:event.target.tagName??'document',id:event.target.id,scrollTop:event.target.scrollTop}),{passive:true,capture:true});
      const target=document.getElementById('target'),rect=target.getBoundingClientRect.bind(target);
      target.getBoundingClientRect=()=>{const result=rect();diag.measures.push({at:stamp(),top:result.top});return result;};
      const nativeHit=document.elementFromPoint.bind(document);
      document.elementFromPoint=(...args)=>{const start=stamp();try{return nativeHit(...args);}finally{diag.hitTests.push({start,duration:stamp()-start});}};
      const nativeTimer=window.setTimeout.bind(window);
      window.setTimeout=(callback,delay,...args)=>{
        if(typeof callback!=='function')return nativeTimer(callback,delay,...args);
        const source=callback.toString();const kind=source.includes('elementFromPoint')?'button-exposure':source.includes('geometry-motion')?'DOM-flush':'other';
        return nativeTimer(function(...values){const start=stamp(),hits=diag.hitTests.length;try{return callback.apply(this,values);}finally{diag.timers.push({start,duration:stamp()-start,kind,hits:diag.hitTests.length-hits});}},delay,...args);
      };
      const NativeChannel=MessageChannel;
      globalThis.MessageChannel=class extends NativeChannel{constructor(){super();globalThis.probePort=this.port1;const post=this.port1.postMessage.bind(this.port1);
        this.port1.postMessage=(command,...args)=>{if(command.buttons?.length){const surface=command.buttons.find(surface=>Math.abs(surface.left-100)<.1&&Math.abs(surface.right-300)<.1);if(surface){command.probe={seq:diag.sequence++,sent:stamp(),top:surface.top,scroll:diag.scrolls.at(-1),measure:diag.measures.at(-1)};diag.sends.push(command.probe);}}return post(command,...args);};}};
      window.addEventListener('message',event=>{if(event.data?.type==='probe-report'){diag.reports.push(event.data.trace);diag.rafReports.push(event.data.rafTrace);}});
      globalThis.chrome={runtime:{id:${JSON.stringify(extensionId)},getURL:path=>'chrome-extension://${extensionId}/'+path},storage:{onChanged:{addListener(){},removeListener(){}}}};`+bundle+`;snowTab.update({enabled:true,count:20});\n//# sourceURL=SnowTab-0.0.11.1-diagnostic.js`);
    for(let i=0;i<50;i++){if(await evaluate(`document.getElementById('snowtab-canvas')?.dataset.renderer`))break;await delay(50);}
    await delay(150);
    const frames=[];
    const requestHandler=socket.onmessage;
    socket.onmessage=event=>{
      const message=JSON.parse(event.data);
      if(message.method==='Page.screencastFrame'){
        frames.push(message.params);
        call('Page.screencastFrameAck',{sessionId:message.params.sessionId}).catch(()=>{});
      }
      requestHandler(event);
    };
    if(!process.argv.includes('--timing-only'))await call('Page.startScreencast',{format:'png',everyNthFrame:1});
    const dispatched=[];
    for(let i=0;i<12;i++){
      dispatched.push({at:Date.now(),delta:12});
      await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:700,y:500,deltaY:12,deltaX:0});
      await delay(16);
    }
    await delay(200);
    if(!process.argv.includes('--timing-only'))await call('Page.stopScreencast');
    await evaluate(`probePort.postMessage({type:'probe-report'})`);
    for(let i=0;i<30;i++){if(await evaluate('diag.reports.length'))break;await delay(20);}
    const trace=await evaluate(`({...diag,reports:undefined,rafReports:undefined,worker:diag.reports.at(-1),workerRaf:diag.rafReports.at(-1)})`);
    await evaluate(`snowTab.update({enabled:false})`);
    const {inflateSync}=await import('node:zlib');
    function decode(data){
      const png=Buffer.from(data,'base64');let offset=8,width,height,bpp;const chunks=[];
      while(offset<png.length){const size=png.readUInt32BE(offset),type=png.toString('ascii',offset+4,offset+8),payload=png.subarray(offset+8,offset+8+size);offset+=size+12;
        if(type==='IHDR'){width=payload.readUInt32BE(0);height=payload.readUInt32BE(4);assert.equal(payload[8],8);bpp=payload[9]===6?4:payload[9]===2?3:0;assert.ok(bpp);}
        if(type==='IDAT')chunks.push(payload);
      }
      const raw=inflateSync(Buffer.concat(chunks)),stride=width*bpp,pixels=Buffer.alloc(height*stride);let src=0;
      const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
      for(let y=0;y<height;y++){const filter=raw[src++];for(let x=0;x<stride;x++){const left=x>=bpp?pixels[y*stride+x-bpp]:0,up=y?pixels[(y-1)*stride+x]:0,ul=y&&x>=bpp?pixels[(y-1)*stride+x-bpp]:0;const predictor=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):paeth(left,up,ul);pixels[y*stride+x]=(raw[src++]+predictor)&255;}}
      return {width,height,pixel:(x,y)=>pixels.subarray(y*stride+x*bpp,y*stride+x*bpp+3)};
    }
    const visible=[];
    for(const frame of frames){
      const image=decode(frame.data),green=(x,y)=>{const p=image.pixel(x,y);return p[1]>200&&p[0]<50&&p[2]<50;};
      let code=0;for(let bit=0;bit<8;bit++)if(green(10+bit*8,10))code|=1<<bit;
      let buttonTop,anchorTop;
      for(let y=20;y<image.height-20;y++){
        if(buttonTop===undefined){let red=0;for(let x=120;x<280;x++){const p=image.pixel(x,y);if(p[0]>200&&p[1]<50&&p[2]<50)red++;}if(red>100)buttonTop=y;}
        if(anchorTop===undefined&&green(323,y))anchorTop=y;
      }
      if(buttonTop===undefined||anchorTop===undefined)continue;
      const drawn=trace.worker?.find(item=>(item.frame&255)===code);
      visible.push({at:frame.metadata.timestamp*1000,frame:code,buttonTop,anchorTop,offsetPixels:anchorTop-buttonTop,worker:drawn});
    }
    if(!process.argv.includes('--timing-only'))assert.ok(new Set(visible.map(frame=>frame.buttonTop)).size>=5,'The measured button must actually move in the scrolling container');
    if(!process.argv.includes('--timing-only'))assert.ok(visible.length>=5,'Need composited screenshots containing both the actual button and the worker anchor');
    assert.ok(trace.worker?.length);
    const result={captureEnabled:!process.argv.includes('--timing-only'),method:'Real wheel input + instrumented actual surface commands + Worker draw completion + composited PNG screencast; seeded native snow and diagnostic barcode/anchor exist only in the temporary extension copy.',limitations:'Headless compositor screenshot timestamps are a presentation proxy, not a physical display measurement. Diagnostic capture adds overhead.',dispatched,trace,visible};
    await writeFile(output,JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({inputs:trace.inputs.length,scrolls:trace.scrolls.length,sends:trace.sends.length,workerFrames:trace.worker.length,visibleFrames:visible.length,offsets:visible.map(v=>v.offsetPixels),longTasks:trace.longTasks,timerCosts:trace.timers.filter(timer=>timer.duration>8),consumerCosts:trace.consumers.filter(consumer=>consumer.duration>10),rafSkipped:trace.workerRaf.filter(item=>!item.rendered).length,rafCallbacks:trace.workerRaf.length},null,2));
  } finally {
    server.close();
    if(extensionDir.startsWith(join(tmpdir(),'snowtab-e2e-extension-')))await rm(extensionDir,{recursive:true,force:true,maxRetries:3});
  }
} finally {
  clearInterval(keepAlive);
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ id: ++sequence, method: 'Browser.close' }));
    socket.close();
  }
  await delay(1000);
  chrome.kill();
  // Only the fresh, randomly named benchmark profile is eligible for cleanup.
  if (profile.startsWith(join(tmpdir(), 'snowtab-worker-smoke-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
