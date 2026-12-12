import type { SurfaceSnapshot } from './worker-protocol';
type Surface = Omit<SurfaceSnapshot, 'outside' | 'bounds' | 'masks'> & {outside:Path2D; bounds:Path2D; masks:Path2D[]; settled?:Path2D; quiet?:number};
const sampleCount = 33;
const topOf = (s: SurfaceSnapshot['samples'][number]) => s.base - (s.exposed ? Math.min(s.depth, s.ceiling) : 0);
export function createSurfaceRenderer(video = false) {
 let stopped = false;
 let surfaces: Surface[] = [];
 // Detached caps share a strict global budget, independent of snowfall density.
 const falling: { samples: SurfaceSnapshot['samples']; offset:number; speed:number; bottom:number }[] = [];
 // At most 200 live button surfaces can carry snow. Stop new deposits at
 // 200 airborne caps, leaving room for all already accumulated caps to detach.
 const depositBudget = 200;
 let viewportBottom = 0;
 function detach(surface: Surface) {
   const samples = surface.samples.map(s => ({...s, depth:s.exposed ? Math.min(s.depth,s.ceiling) : 0}));
   if (samples.some(s => s.depth > 0.000001)) {
     falling.push({samples, offset:0, speed:8, bottom: viewportBottom});
   }
   for (const sample of surface.samples) { sample.target = 0; sample.depth = 0; }
   surface.settled = undefined;
 }
 const history = new Map<number, SurfaceSnapshot['samples']>();
 let paths = new Map<string, Path2D>();
 let used = new Map<string, Path2D>();
 function path(commands: [string, unknown[]][]) { const key = JSON.stringify(commands); const cached = used.get(key) ?? paths.get(key); if(cached) {used.set(key,cached);return cached;} const p = new Path2D(); for (const [name, args] of commands) (p as any)[name](...args); used.set(key,p); return p; }
 return {
 update(next: SurfaceSnapshot[], reset = false) {
 if(reset) { history.clear(); falling.length = 0; surfaces = []; }
 viewportBottom = Number(next[0]?.outside.find(([name]) => name === 'rect')?.[1][3] ?? viewportBottom);
 const previous = new Map(surfaces.map(s => [s.id,s]));
 if (!video) for (const surface of surfaces) if (!next.some(s => s.id === surface.id)) {
   detach(surface); history.delete(surface.id);
 }
 used = new Map();
 surfaces = next.map(s => {
 const prior = previous.get(s.id);
 const moved = !video && prior && (prior.left !== s.left || prior.right !== s.right || prior.top !== s.top || prior.bottom !== s.bottom);
 if (moved) detach(prior);
 const old = history.get(s.id);
 const samples = s.samples.map((v, i) => ({...v, target: old?.[i]?.target ?? 0, depth: old?.[i]?.depth ?? 0}));
 history.set(s.id, samples);
 return {...s, samples, quiet: moved ? 0.18 : prior?.quiet ?? 0, outside:path(s.outside), bounds:path(s.bounds), masks:s.masks.map(path)};
 });
 paths = used;
 },
    covers(x:number,y:number):boolean {
      return surfaces.some(s=>x>=s.left && x<=s.right && y>=s.top && y<=s.bottom);
    },
    freeze():void {
      for(const samples of history.values())for(const sample of samples)sample.target=sample.depth;
      for(const surface of surfaces)surface.settled=undefined;
    },
    erode(fraction:number,emit:(x:number,y:number,amount:number)=>void):void {
      if(fraction<=0)return;
      for(const samples of history.values()) for(let i=0;i<samples.length;i++) {
        const sample=samples[i], removed=sample.depth*fraction;
        if(i%4===0 && sample.exposed && removed>0)emit(sample.x,sample.base-sample.depth,removed);
        sample.depth*=1-fraction;sample.target*=1-fraction;
      }
      for(const surface of surfaces)surface.settled=undefined;
      for(const cap of falling)for(const sample of cap.samples)sample.depth*=1-fraction;
    },
    protect(ctx: OffscreenCanvasRenderingContext2D): void {
      if (!video) return;
      for (const surface of surfaces) ctx.clip(surface.outside, 'evenodd');
    },
    land(previousBottom: number, bottom: number, x: number, radius: number, accumulationSpeed = 1): boolean {
      if (stopped || (!video && falling.length >= depositBudget)) return false;
      let landing: Surface | undefined;
      let landingY = Infinity;
      for (const surface of surfaces) {
        if (surface.top - 6 > bottom) break;
        if ((!video && (surface.quiet ?? 0) > 0) || x <= surface.left || x >= surface.right || previousBottom > surface.bottom) continue;
        const position = (x - surface.left) / (surface.right - surface.left) * (sampleCount - 1);
        // A point just inside the right edge can round to the last sample.
        const left = Math.min(sampleCount - 2, Math.floor(position)), fraction = position - left;
        const a = surface.samples[left], b = surface.samples[left + 1];
        if (!a.exposed || !b.exposed || a.ceiling <= 0 || b.ceiling <= 0) continue;
        const y = (a.base - Math.min(a.depth, a.ceiling)) * (1 - fraction) +
          (b.base - Math.min(b.depth, b.ceiling)) * fraction;
        if (previousBottom <= y && bottom >= y && y < landingY) { landing = surface; landingY = y; }
      }
      if (!landing) return false;
      for (const sample of landing.samples) {
        if (sample.ceiling <= 0 || sample.ceiling - sample.target < 0.000001) continue;
        const distance = (sample.x - x) / Math.min(28, Math.max(8, (landing.right - landing.left) * 0.16));
        const unit=Math.min(1,(0.12 + radius * 0.05) * Math.exp(-distance * distance / 2) / sample.ceiling);
        // Fractional virtual deposits compose exactly across equivalent rates.
        sample.target += (sample.ceiling-sample.target) * (accumulationSpeed === 1 ? unit : 1-Math.pow(Math.max(0,1-unit),accumulationSpeed));
      }
      landing.settled = undefined;
      return true;
    },
    draw(ctx: OffscreenCanvasRenderingContext2D, seconds: number): void {
      if (stopped) return;
      const blend = 1 - Math.exp(-seconds * 3);
      for (let i = falling.length - 1; i >= 0; i--) {
        const cap = falling[i];
        cap.offset += cap.speed * seconds + 90 * seconds * seconds;
        cap.speed += 180 * seconds;
        if (cap.samples.every(s => s.base - s.depth + cap.offset > cap.bottom + 6)) { falling.splice(i,1); continue; }
        // Draw in viewport space, free of the moving button's masks.
        ctx.beginPath();
        const samples = cap.samples;
        ctx.moveTo(samples[0].x, samples[0].base - samples[0].depth + cap.offset);
        for (let j = 1; j < samples.length; j++) {
          const a = samples[j-1], b = samples[j];
          ctx.quadraticCurveTo(a.x, a.base-a.depth+cap.offset, (a.x+b.x)/2, ((a.base-a.depth)+(b.base-b.depth))/2+cap.offset);
        }
        const last = samples[samples.length-1];
        ctx.lineTo(last.x,last.base-last.depth+cap.offset);
        for (let j=samples.length-1;j>=0;j--) ctx.lineTo(samples[j].x,samples[j].base+cap.offset);
        ctx.closePath(); ctx.fill();
      }
      for (const surface of surfaces) {
        surface.quiet = Math.max(0, (surface.quiet ?? 0) - seconds);
        let visible = false, settled = true;
        for (const sample of surface.samples) {
          sample.depth += (sample.target - sample.depth) * blend;
          visible ||= sample.exposed && sample.depth > 0.000001;
          if (sample.target - sample.depth > 0.000001) settled = false;
        }
        if (!visible) continue;
        ctx.save();
        ctx.clip(surface.bounds);
        for (const mask of surface.masks) ctx.clip(mask, 'evenodd');
        if (surface.settled) ctx.fill(surface.settled);
        else {
          const path = settled ? new Path2D() : ctx;
          if (!settled) ctx.beginPath();
          const samples = surface.samples;
          path.moveTo(samples[0].x, topOf(samples[0]));
          for (let i = 1; i < samples.length; i++) {
            const a = samples[i - 1], b = samples[i];
            path.quadraticCurveTo(a.x, topOf(a), (a.x + b.x) / 2, (topOf(a) + topOf(b)) / 2);
          }
          const last = samples[samples.length - 1];
          path.lineTo(last.x, topOf(last));
          for (let i = samples.length - 1; i >= 0; i--) path.lineTo(samples[i].x, samples[i].base);
          path.closePath();
          if (settled) { surface.settled = path as Path2D; ctx.fill(surface.settled); }
          else ctx.fill();
        }
        ctx.restore();
      }
    },
 stop() { stopped = true; surfaces = []; falling.length = 0; history.clear(); paths.clear(); used.clear(); }
 };
}
