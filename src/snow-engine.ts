interface Snowflake {
  x: number;
  y: number;
  radius: number;
  opacity: number;
  speed: number;
  swayAmplitude: number;
  swayFrequency: number;
  swayPhase: number;
  swayOffset: number;
}

import { createSnowDust } from './snow-dust';
import { createWeather } from './weather';
import { createBlizzard } from './blizzard';
import { createTrees } from './trees';
import { createSurfaceRenderer } from './surface-renderer';
import type { Command } from './worker-protocol';



function startSnow(canvas: OffscreenCanvas, initial: Extract<Command, {type:'init'}>) {
  const count = initial.count;
  const normalizeAccumulation = (speed:number) => Number.isFinite(speed) ? Math.max(0,Math.min(10,Math.round(speed*10)/10)) : 1;
  let accumulationSpeed = normalizeAccumulation(initial.accumulationSpeed);
  let viewport = {width:initial.width, height:initial.height, ratio:initial.ratio};
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error("OffscreenCanvas 2D unavailable");
    return;
  }
  const ctx = context;
  const buttonCanvas = initial.buttonCanvas;
  const buttonContext = buttonCanvas.getContext('2d');
  if (!buttonContext) throw new Error('Button OffscreenCanvas 2D unavailable');
  const buttonCtx = buttonContext;
  let visible = initial.visible;
  let realisticSnow = initial.realisticSnow;
  let winterScenery = initial.winterScenery;
  let winterCover: Path2D | undefined;
  let trailTexture: OffscreenCanvas | undefined;
  function winterRoadTexture(): OffscreenCanvas {
    const texture=new OffscreenCanvas(256,128),paint=texture.getContext('2d')!;
    // Rasterize the perspective, asphalt and rounded banks once per session.
    // Transparent outer shoulders blend into the existing asymmetric drifts.
    for(let y=0;y<128;y++) {
      const t=y/127,half=22+94*Math.pow(t,1.35),left=128-half;
      const row=paint.createLinearGradient(left,0,128+half,0);
      row.addColorStop(0,'rgba(239,247,252,0)');
      row.addColorStop(0.06,'rgba(239,247,252,0.5)');
      row.addColorStop(0.13,'#f4f9fc');row.addColorStop(0.19,'#d7e5ee');
      row.addColorStop(0.27,'#91a7b5');row.addColorStop(0.35,'#667b89');
      row.addColorStop(0.5,'#5e7280');row.addColorStop(0.65,'#6b7e8a');
      row.addColorStop(0.73,'#96acb9');row.addColorStop(0.81,'#dce9f0');
      row.addColorStop(0.87,'#f6fafc');row.addColorStop(0.94,'rgba(239,247,252,0.5)');
      row.addColorStop(1,'rgba(239,247,252,0)');
      paint.fillStyle=row;paint.fillRect(left,y,half*2,1);
    }
    // A filled vector contour gives the asphalt/bank boundary normal Canvas AA,
    // without blurring the rounded snow volume on the outside of either bank.
    let seed=731;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    paint.save();paint.beginPath();paint.moveTo(116,0);
    paint.quadraticCurveTo(101,57,51,128);paint.lineTo(205,128);
    paint.quadraticCurveTo(155,57,140,0);paint.closePath();paint.clip();
    const asphalt=paint.createLinearGradient(0,0,256,0);
    asphalt.addColorStop(0,'#667b89');asphalt.addColorStop(0.5,'#5e7280');asphalt.addColorStop(1,'#6b7e8a');
    paint.fillStyle=asphalt;paint.fillRect(0,0,256,128);
    // Fine, irregular residual snow and aggregate; no markings or tyre tracks.
    for(let i=0;i<240;i++) {
      const x=random()*256,y=random()*128,r=0.4+random()*3;
      const grain=paint.createRadialGradient(x,y,0,x,y,r);
      grain.addColorStop(0,i%4?'rgba(234,243,249,0.24)':'rgba(34,53,66,0.16)');
      grain.addColorStop(1,'rgba(215,230,242,0)');
      paint.fillStyle=grain;paint.fillRect(x-r,y-r,r*2,r*2);
    }
    paint.restore();return texture;
  }
  let roadMask:Path2D|undefined,roadMaskKey='';
  function roadGeometry(){
    const center=trailCenter*width,half=trailHalfWidth*width;
    const left=Math.max(0,Math.round((trailCenter-trailHalfWidth)*128));
    const right=Math.min(128,Math.round((trailCenter+trailHalfWidth)*128));
    // Preserve the approved v0.7.2 rise exactly, including its initial growth.
    const maturity=(snow[left].depth/snow[left].ceiling+snow[right].depth/snow[right].ceiling)/2;
    return {center,half,rise:40*maturity};
  }
  function protectRoad(target=buttonCtx){
    if(!winterScenery)return;
    const {center,half,rise}=roadGeometry();if(rise<=0.05)return;
    const key=`${width},${height},${rise}`;
    if(key!==roadMaskKey){
      roadMaskKey=key;roadMask=new Path2D();roadMask.rect(0,0,width,height);
      // Same perspective contour as the cached asphalt, in CSS coordinates.
      const x=(u:number)=>center-half+u*half/128,y=(v:number)=>height-rise+v*rise/128;
      roadMask.moveTo(x(116),y(0));roadMask.quadraticCurveTo(x(101),y(57),x(51),y(128));
      roadMask.lineTo(x(205),y(128));roadMask.quadraticCurveTo(x(155),y(57),x(140),y(0));roadMask.closePath();
    }
    target.clip(roadMask!,'evenodd');
  }

  let volumePaint: CanvasGradient | undefined;
  let crystals: Path2D[] | undefined;
  function crystalShapes(): Path2D[] {
    // Six reusable normalized silhouettes. No geometry construction on frames.
    return Array.from({length:6}, (_, variant) => {
      const path = new Path2D();
      const segment = (x1:number,y1:number,x2:number,y2:number, angle:number) => {
        const c=Math.cos(angle), s=Math.sin(angle);
        path.moveTo(x1*c-y1*s,x1*s+y1*c);
        path.lineTo(x2*c-y2*s,x2*s+y2*c);
      };
      for(let arm=0;arm<6;arm++) {
        const angle=arm*Math.PI/3;
        segment(0,0,1,0,angle);
        for(let branch=0;branch<2+(variant%2);branch++) {
          const x=0.32+branch*0.22, length=0.16+(variant%3)*0.045;
          segment(x,0,x-length,length,angle);
          segment(x,0,x-length,-length,angle);
        }
      }
      return path;
    });
  }
  let buttonLayerFrames = 0;
  function drawButtons(seconds = 0): void {
    if (!visible) return;
    // Repaint only accumulated button snow. Geometry messages never advance physics
    // or clear/redraw the snowfall Canvas, and do not wait for its 60 FPS gate.
    buttonCtx.clearRect(0, 0, width, height);
    buttonCtx.save();
    video.protect(buttonCtx);
    protectRoad();
    buttonCtx.fillStyle = '#fff';
    buttons.draw(buttonCtx, seconds);
    buttonCtx.restore();
    buttonLayerFrames++;
  }
  const snowDust=createSnowDust();snowDust.enable(initial.snowDust);
  const weather=createWeather();weather.enable(initial.dynamicWeather);
  const blizzard=createBlizzard();
  let autoBlizzard=initial.autoBlizzard, autoCheck=0, statusElapsed=0, lastPhase=-1;
  function publishBlizzard(){statusElapsed=0;controlPort?.postMessage({type:'blizzard-state',active:blizzard.active(),status:blizzard.status()});}
  function visuallySaturated(){
    let count=0,totalGap=0,nearFull=0;
    for(let i=0;i<snow.length;i++){
      const s=snow[i];if(video.covers(s.x,height-1))continue;
      const gap=(s.ceiling-s.depth)*(winterScenery?winterScale[i]:1);
      count++;totalGap+=gap;if(gap<=1.5)nearFull++;
    }
    return count>0 && totalGap/count<=0.75 && nearFull/count>=0.9;
  }
  function startBlizzard(){if(blizzard.start()){for(const s of snow)s.target=s.depth;buttons.freeze();video.freeze();lastPhase=0;publishBlizzard();}}
  const trees=createTrees(); trees.enable(initial.interactiveTrees);
  const buttons = createSurfaceRenderer();
  const video = createSurfaceRenderer(true);
  let width = viewport.width;
  let height = viewport.height;
  let pixelRatio = 0;
  let frameId: number | undefined;
  let previousTime: number | undefined;
  const frameInterval = 1000 / 60;
  const timingTolerance = 0.000001; // Floating-point noise in rAF timestamps only.
  const maximumGap = 100; // Keep the existing 100 ms boundary for normal delta time.
  let elapsed = 0;
  let renderedFrames = 0;
  let windCosSlow = 1;
  let windCosFast = 1;
  let settledCover: Path2D | undefined;
  const maxDepth = 30; // CSS pixels, independent of devicePixelRatio.

  function deposit(x: number, radius: number, rate=accumulationSpeed): void {
    if (rate === 0 || blizzard.active()) return;
    const spread = 24 + radius * 8;
    for (let i = 0; i < snow.length; i++) {
      const sample = snow[i];
      if (sample.ceiling - sample.target < 0.000001) continue;
      const distance = (sample.x - x) / spread;
      const amount = (0.25 + radius * 0.15) * Math.exp(-distance * distance / 2);
      // Each position approaches its own persistent ceiling; valleys never fill flat.
      const unit=amount/sample.ceiling;
      sample.target += (sample.ceiling-sample.target) * (rate === 1 ? unit : 1-Math.pow(Math.max(0,1-unit),rate));
      settledCover = undefined; winterCover = undefined;
    }
  }

  function drawCover(seconds: number): void {
    const cached = winterScenery ? winterCover : settledCover;
    if (cached) {
      paintCover(cached);
      return;
    }
    const blend = 1 - Math.exp(-seconds * 3);
    let settled = true;
    for (const sample of snow) {
      sample.depth += (sample.target - sample.depth) * blend;
      if (sample.target - sample.depth > 0.000001) settled = false;
    }
    // Cache only settled geometry; growing cover uses Canvas's reusable current path.
    const path = settled ? new Path2D() : ctx;
    if (!settled) ctx.beginPath();
    path.moveTo(0, height);
    path.lineTo(0, height - coverDepth(0));
    for (let i = 1; i < snow.length; i++) {
      const x = snow[i].x;
      const previousX = snow[i - 1].x;
      // Midpoint quadratic segments join smoothly and stay inside the depth cap.
      path.quadraticCurveTo(previousX, height - coverDepth(i - 1),
        (previousX + x) / 2, height - (coverDepth(i - 1) + coverDepth(i)) / 2);
    }
    path.lineTo(width, height - coverDepth(snow.length - 1));
    path.lineTo(width, height);
    path.closePath();
    if (settled) {
      if (winterScenery) winterCover = path as Path2D;
      else settledCover = path as Path2D;
      paintCover(path as Path2D);
    } else paintCover();
  }
  function createFlake(fromTop = false): Snowflake {
    const flake = {
      x: Math.random() * width,
      y: Math.random() * height,
      radius: 1 + Math.random() * 3,
      opacity: 0.3 + Math.random() * 0.6,
      speed: 25 + Math.random() * 65,
      swayAmplitude: 6 + Math.random() * 12,
      swayFrequency: 0.5 + Math.random() * 0.8,
      swayPhase: Math.random() * Math.PI * 2,
      swayOffset: 0,
    };
    if (fromTop) flake.y = -flake.radius;
    flake.swayOffset = Math.sin(elapsed * flake.swayFrequency + flake.swayPhase);
    return flake;
  }
  function normalizeCount(value: number): number {
    return Number.isFinite(value) ? Math.max(10, Math.min(150, Math.round(value / 10) * 10)) : 20;
  }
  let targetCount = normalizeCount(count);
  let spawnElapsed = 0;
  const spawnInterval = 0.1; // At most ten extra flakes per animation second.
  const flakes = Array.from({ length: targetCount }, () => createFlake());

  function setParticleCount(value: number): void {
    const nextCount = normalizeCount(value);
    if (nextCount !== targetCount) {
      targetCount = nextCount;
      spawnElapsed = 0;
    }
  }

  // Irregularly spaced peaks and valleys define a stable, non-repeating silhouette.
  // Independent widths on either side of a peak avoid symmetric mounds.
  const moundCount = Math.max(3, Math.ceil(width / 220));
  const tallest = 1 + 2 * Math.floor(Math.random() * moundCount);
  const knots = Array.from({ length: moundCount * 2 + 1 }, (_, i) => ({
    x: 0,
    spacing: 0.5 + Math.random(),
    depth: i % 2 === 0 ? 4 + Math.random() * 5 :
      i === tallest ? maxDepth : 20 + Math.random() * 8,
  }));
  for (let i = 1; i < knots.length; i++) knots[i].x = knots[i - 1].x + knots[i].spacing;
  const totalWidth = knots[knots.length - 1].x;
  for (const knot of knots) knot.x /= totalWidth;
  // Normalized samples preserve the silhouette and CSS depth on viewport resize.
  const snow = Array.from({ length: 129 }, (_, i) => {
    const x = i / 128;
    const right = knots.findIndex(knot => knot.x >= x);
    const a = knots[Math.max(0, right - 1)];
    const b = knots[right];
    const fraction = a === b ? 0 : (x - a.x) / (b.x - a.x);
    const blend = (1 - Math.cos(fraction * Math.PI)) / 2;
    return { x: x * width, depth: 0, target: 0, ceiling: a.depth + (b.depth - a.depth) * blend };
  });

  // Session-stable normalized position, with room for both shoulders at any width.
  const trailCenter = 0.18 + Math.random() * 0.64;
  const trailHalfWidth = 0.065;
  // The terrain and trail are immutable for this session: cache their ratios.
  const winterScale=snow.map((sample,index)=>{
    const distance=Math.abs(index/(snow.length-1)-trailCenter)/trailHalfWidth;
    const shoulder=1-Math.exp(-Math.pow(distance,4));
    return (4+(sample.ceiling*1.7-4)*shoulder)/sample.ceiling;
  });
  function coverDepth(index:number):number {
    return snow[index].depth * (winterScenery ? winterScale[index] : 1);
  }
  function paintCover(path?:Path2D):void {
    if (!winterScenery) { if(path) ctx.fill(path); else ctx.fill(); return; }
    if (!volumePaint) {
      volumePaint=ctx.createLinearGradient(0,height-52,0,height);
      volumePaint.addColorStop(0,'#fff'); volumePaint.addColorStop(0.55,'#f7fbff'); volumePaint.addColorStop(1,'#d7e7f4');

    }
    ctx.fillStyle=volumePaint; if(path) ctx.fill(path); else ctx.fill();
    const {center,half,rise}=roadGeometry();
    if (rise>0.05) {
      trailTexture ??= winterRoadTexture();
      ctx.drawImage(trailTexture,center-half,height-rise,half*2,rise);
    }
    ctx.fillStyle='#fff';
  }

  function resize(): void {
    const ratio = viewport.ratio;
    if (width === viewport.width && height === viewport.height && pixelRatio === ratio) return;
    const oldWidth = width;
    const oldHeight = height;
    width = viewport.width;
    height = viewport.height;
    pixelRatio = ratio;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    buttonCanvas.width = canvas.width;
    buttonCanvas.height = canvas.height;
    buttonCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    settledCover = undefined; winterCover = undefined; volumePaint = undefined;
    for (let i = 0; i < snow.length; i++) snow[i].x = i / (snow.length - 1) * width;
    for (const flake of flakes) {
      flake.x *= width / (oldWidth || 1);
      flake.y *= height / (oldHeight || 1);
    }
  }

  function surfaceDepth(x: number): number {
    const position = Math.max(0, Math.min(1, x / (width || 1))) * (snow.length - 1);
    const left = Math.floor(position);
    const right = Math.min(left + 1, snow.length - 1);
    return coverDepth(left) + (coverDepth(right) - coverDepth(left)) * (position - left);
  }

  function drawFlake(flake: Snowflake): void {
    if (realisticSnow) {
      crystals ??= crystalShapes();
      const index=Math.min(5,Math.floor(flake.swayAmplitude-6)%6);
      const direction=flake.swayPhase < Math.PI ? -1 : 1;
      const angle=flake.swayPhase + elapsed*direction*(0.15+flake.swayFrequency*0.25);
      ctx.save();
      ctx.translate(flake.x,flake.y);
      ctx.rotate(angle);
      const size=flake.radius*1.8;
      ctx.scale(size,size);
      // Orthographic projection of Ry * Rx onto the Canvas plane. Derive stable
      // per-flake phases/rates from existing attributes without consuming random
      // values or changing the classic particle trajectory.
      const flipX=flake.swayPhase + elapsed*direction*(0.38+flake.swayFrequency*0.32);
      const flipY=flake.opacity*Math.PI*2 - elapsed*direction*(0.28+flake.radius*0.09);
      const cosX=Math.cos(flipX), cosY=Math.cos(flipY);
      const shear=Math.sin(flipY)*Math.sin(flipX);
      ctx.transform(cosY,0,shear,cosX,0,0);
      ctx.globalAlpha=flake.opacity*0.8;
      ctx.strokeStyle='#fff'; ctx.lineWidth=0.12; ctx.lineCap='round';
      ctx.stroke(crystals[index]);
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.globalAlpha = flake.opacity;
    ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  function animate(time: number): void {
    const gap = previousTime === undefined ? 0 : time - previousTime;
    if (previousTime !== undefined && gap + timingTolerance < frameInterval) {
      frameId = requestAnimationFrame(animate);
      return;
    }
    // At most one update per callback. Discard long stalls rather than catching up
    // or jumping the flakes, wind, births and deposits forward on the next frame.
    const seconds = gap > maximumGap + timingTolerance ? 0 : Math.max(0, gap / 1000);
    previousTime = time;
    elapsed += seconds;
    autoCheck+=seconds;
    if(autoBlizzard && !blizzard.active() && autoCheck>=0.25){
      autoCheck=0;
      if(visuallySaturated())startBlizzard();
    }
    const storm=blizzard.step(seconds);
    if(storm.ended)weather.reset();
    const breeze=storm.active?{wind:0,fallScale:1,shed:false}:weather.step(storm.ended?0:seconds,accumulationSpeed);
    if(breeze.shed)trees.shed(0.35,breeze.wind);
    if(storm.shed)trees.shed();
    if(storm.erosion>0){
      for(let i=0;i<snow.length;i++){
        const sample=snow[i],removed=sample.depth*storm.erosion;
        if(i%4===0)blizzard.emit(sample.x,height-sample.depth,removed);
        sample.depth*=1-storm.erosion;sample.target*=1-storm.erosion;
      }
      buttons.erode(storm.erosion,blizzard.emit);video.erode(storm.erosion,blizzard.emit);
      settledCover=undefined;winterCover=undefined;
    }
    statusElapsed+=seconds;
    if(storm.ended || (storm.active && (storm.phase!==lastPhase || statusElapsed>=0.2))){
      lastPhase=storm.phase;publishBlizzard();
    }
    const depositRate=storm.active?0:accumulationSpeed;
    // Integrate a shared, slowly changing wind velocity (at most 18 px/s).
    // Animation time pauses with the tab, so resuming never advances the wind.
    const nextWindCosSlow = Math.cos(elapsed * 0.13);
    const nextWindCosFast = Math.cos(elapsed * 0.31);
    const windDrift = (12 / 0.13) * (windCosSlow - nextWindCosSlow) +
      (6 / 0.31) * (windCosFast - nextWindCosFast);
    windCosSlow = nextWindCosSlow;
    windCosFast = nextWindCosFast;
    renderedFrames++;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    video?.protect(ctx);
    ctx.fillStyle = '#fff';
    trees.layout(width,height,trailCenter,surfaceDepth);
    let activeCount = flakes.length;
    let write = 0;
    // Compact survivors in place, keeping their identity, order and motion.
    for (let read = 0; read < flakes.length; read++) {
      const flake = flakes[read];
      const previousBottom = flake.y + flake.radius;
      // Difference of offsets gives smooth sway without frame-rate-dependent drift.
      const swayOffset = Math.sin(elapsed * flake.swayFrequency + flake.swayPhase);
      flake.x += (storm.strength*400+breeze.wind*240)*seconds + windDrift + flake.swayAmplitude * (swayOffset - flake.swayOffset);
      flake.swayOffset = swayOffset;
      const span = width + 2 * flake.radius;
      if (flake.x < -flake.radius || flake.x > width + flake.radius) {
        flake.x = ((flake.x + flake.radius) % span + span) % span - flake.radius;
      }
      flake.y += flake.speed * seconds * storm.fallScale * breeze.fallScale;
      const onVideo = video?.land(previousBottom, flake.y + flake.radius, flake.x, flake.radius, depositRate) ?? false;
      const onButton = !onVideo && (buttons?.land(previousBottom, flake.y + flake.radius, flake.x, flake.radius, depositRate) ?? false);
      const onTree=!onVideo && !onButton && trees.land(previousBottom,flake.y+flake.radius,flake.x,flake.radius,depositRate);
      // Only flakes near the bottom need a surface-profile lookup.
      if (onVideo || onButton || onTree || (flake.y + flake.radius >= height - (winterScenery ? 52 : maxDepth) &&
          flake.y + flake.radius >= height - surfaceDepth(flake.x))) {
        if (!onButton && !onVideo && !onTree) deposit(Math.max(0, Math.min(width, flake.x)), flake.radius);
        if (activeCount > targetCount) {
          activeCount--;
          continue;
        }
        flake.y = -flake.radius;
        flake.x = Math.random() * width;
      }
      flakes[write++] = flake;
      drawFlake(flake);
    }
    flakes.length = write;
    if (flakes.length < targetCount) {
      spawnElapsed += seconds;
      while (spawnElapsed + 1e-9 >= spawnInterval && flakes.length < targetCount) {
        const flake = createFlake(true);
        flakes.push(flake);
        drawFlake(flake);
        spawnElapsed = Math.max(0, spawnElapsed - spawnInterval);
      }
    } else {
      spawnElapsed = 0;
    }
    ctx.globalAlpha = 1;
    video?.draw(ctx, seconds);
    drawCover(seconds);
    drawButtons(seconds);
    trees.layout(width,height,trailCenter,surfaceDepth);
    trees.draw(ctx,seconds,height,surfaceDepth,(x,radius)=>deposit(Math.max(0,Math.min(width,x)),radius,1),storm.active?storm.strength:breeze.wind);
    blizzard.draw(ctx,seconds,width,storm.strength);
    if(snowDust.active()){
      ctx.save();protectRoad(ctx);
      snowDust.draw(ctx,seconds,width,height,storm.active?storm.strength:breeze.wind,surfaceDepth,storm.active || weather.windy());
      ctx.restore();
    }
    trees.hits(data=>controlPort?.postMessage({type:'tree-hits',trees:data}));
    ctx.restore();
    frameId = requestAnimationFrame(animate);
  }

  function updateVisibility(nextVisible: boolean): void {
    visible = nextVisible;
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    frameId = undefined; previousTime = undefined;
    if (visible) { drawButtons(); frameId = requestAnimationFrame(animate); }
  }
  resize();
  updateVisibility(initial.visible);
  return {
    inspect: () => ({renderedFrames, buttonLayerFrames, buttonContext:buttonCtx.constructor.name, particles:flakes.length, targetCount, elapsed, treeState:trees.inspect(), snowDust:snowDust.inspect(), weather:weather.inspect(), blizzard:blizzard.inspect(), floor:snow.map(s=>({depth:s.depth,target:s.target,ceiling:s.ceiling})),
      thread: self.constructor.name, context:ctx.constructor.name, width:canvas.width, height:canvas.height,
      running:frameId !== undefined}),
    setParticleCount,
    command(command: Command) {
      if (command.type === 'resize') { viewport = command; resize(); drawButtons(); }
      if (command.type === 'visibility') updateVisibility(command.visible);
      if (command.type === 'scenery') { winterScenery = command.winterScenery; settledCover=undefined; winterCover=undefined; }
      if (command.type === 'mode') realisticSnow = command.realisticSnow;
      if (command.type === 'accumulation') accumulationSpeed = normalizeAccumulation(command.speed);
      if (command.type === 'blizzard')startBlizzard();
      if (command.type === 'dust')snowDust.enable(command.enabled);
      if (command.type === 'weather')weather.enable(command.enabled);
      if (command.type === 'auto-blizzard')autoBlizzard=command.enabled;
      if (command.type === 'trees') trees.enable(command.enabled);
      if (command.type === 'shake-tree') trees.shake(command.id);
      if (command.type === 'count') setParticleCount(command.count);
      if (command.type === 'surfaces') {
        if (command.buttons) buttons.update(command.buttons, command.clearButtons);
        if (command.videos) video.update(command.videos, command.clearVideos);
        drawButtons();
      }
    },
    getTargetParticleCount: () => targetCount,
    stop() {
      if (frameId !== undefined) cancelAnimationFrame(frameId);
      frameId = undefined;
      previousTime = undefined;
      spawnElapsed = 0;
      snowDust.stop();blizzard.stop();trees.stop(); buttons?.stop(); video?.stop();
      flakes.length = 0;
      snow.length = 0;
      settledCover = undefined;
      canvas.width = 0;
      canvas.height = 0;
      buttonCanvas.width = 0;
      buttonCanvas.height = 0;
    },
  };
}

let engine: ReturnType<typeof startSnow> | undefined;
let controlPort: MessagePort | undefined;
function receiveCommand({data: command}: MessageEvent<Command>): void {
 try {
  if (command.type === 'init') {
   if (engine) throw new Error('Already initialized');
   engine = startSnow(command.canvas, command);
   self.postMessage({type:'started', renderer:'worker-offscreen-2d'});
  } else if (command.type === 'connect') {
   controlPort?.close(); controlPort = command.port; controlPort.onmessage = receiveCommand;
  } else if (command.type === 'inspect') self.postMessage({type:'stats',...engine?.inspect()});
  else if (command.type === 'dispose') { engine?.stop(); engine = undefined; controlPort?.close(); controlPort = undefined; self.close(); }
  else engine?.command(command);
 } catch (error) { self.postMessage({type:'error', message:String(error)}); engine?.stop(); controlPort?.close(); controlPort = undefined; self.close(); }
};

self.onmessage = receiveCommand;
