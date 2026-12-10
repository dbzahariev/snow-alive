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

import { createButtonSnow } from './button-snow';
import { createDomCoordinator } from './dom-coordinator';
import type { SnowOptions } from './contracts';

export interface SnowEngine {
  stop(): void;
  setParticleCount(count: number): void;
  getTargetParticleCount(): number;
  setOptions(options: SnowOptions): void;
}

export function startSnow(canvas: HTMLCanvasElement, count = 20,
  options: SnowOptions = { buttonSnow: true, videoProtection: true, fullscreenSnow: false }): SnowEngine | undefined {
  const context = canvas.getContext('2d');
  if (!context) {
    canvas.remove();
    return;
  }
  const ctx = context;
  let fullscreenSnow = options.fullscreenSnow;
  let fullscreenPaused = false;
  let popover = false;
  const dom = createDomCoordinator(canvas);
  let buttons = options.buttonSnow ? createButtonSnow(canvas, false, dom) : undefined;
  let video = options.videoProtection ? createButtonSnow(canvas, true, dom) : undefined;
  let width = window.innerWidth;
  let height = window.innerHeight;
  let pixelRatio = 0;
  let frameId: number | undefined;
  let previousTime: number | undefined;
  const frameInterval = 1000 / 60;
  const timingTolerance = 0.000001; // Floating-point noise in rAF timestamps only.
  const maximumGap = 100; // Keep the existing 100 ms boundary for normal delta time.
  let elapsed = 0;
  let windCosSlow = 1;
  let windCosFast = 1;
  let settledCover: Path2D | undefined;
  const maxDepth = 30; // CSS pixels, independent of devicePixelRatio.

  function deposit(x: number, radius: number): void {
    const spread = 24 + radius * 8;
    for (let i = 0; i < snow.length; i++) {
      const sample = snow[i];
      if (sample.ceiling - sample.target < 0.000001) continue;
      const distance = (sample.x - x) / spread;
      const amount = (0.25 + radius * 0.15) * Math.exp(-distance * distance / 2);
      // Each position approaches its own persistent ceiling; valleys never fill flat.
      sample.target += amount * (1 - sample.target / sample.ceiling);
      settledCover = undefined;
    }
  }

  function drawCover(seconds: number): void {
    if (settledCover) {
      ctx.fill(settledCover);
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
    path.lineTo(0, height - snow[0].depth);
    for (let i = 1; i < snow.length; i++) {
      const x = snow[i].x;
      const previousX = snow[i - 1].x;
      // Midpoint quadratic segments join smoothly and stay inside the depth cap.
      path.quadraticCurveTo(previousX, height - snow[i - 1].depth,
        (previousX + x) / 2, height - (snow[i - 1].depth + snow[i].depth) / 2);
    }
    path.lineTo(width, height - snow[snow.length - 1].depth);
    path.lineTo(width, height);
    path.closePath();
    if (settled) {
      settledCover = path as Path2D;
      ctx.fill(settledCover);
    } else ctx.fill();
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

  function resize(): void {
    const ratio = window.devicePixelRatio || 1;
    if (width === window.innerWidth && height === window.innerHeight && pixelRatio === ratio) return;
    const oldWidth = width;
    const oldHeight = height;
    width = window.innerWidth;
    height = window.innerHeight;
    pixelRatio = ratio;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.setProperty('width', `${width}px`, 'important');
    canvas.style.setProperty('height', `${height}px`, 'important');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    settledCover = undefined;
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
    return snow[left].depth + (snow[right].depth - snow[left].depth) * (position - left);
  }

  function drawFlake(flake: Snowflake): void {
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
    // Integrate a shared, slowly changing wind velocity (at most 18 px/s).
    // Animation time pauses with the tab, so resuming never advances the wind.
    const nextWindCosSlow = Math.cos(elapsed * 0.13);
    const nextWindCosFast = Math.cos(elapsed * 0.31);
    const windDrift = (12 / 0.13) * (windCosSlow - nextWindCosSlow) +
      (6 / 0.31) * (windCosFast - nextWindCosFast);
    windCosSlow = nextWindCosSlow;
    windCosFast = nextWindCosFast;
    dom.flush(); // Dirty geometry only; all reads finish before drawing.
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    video?.protect(ctx);
    ctx.fillStyle = '#fff';
    let activeCount = flakes.length;
    let write = 0;
    // Compact survivors in place, keeping their identity, order and motion.
    for (let read = 0; read < flakes.length; read++) {
      const flake = flakes[read];
      const previousBottom = flake.y + flake.radius;
      // Difference of offsets gives smooth sway without frame-rate-dependent drift.
      const swayOffset = Math.sin(elapsed * flake.swayFrequency + flake.swayPhase);
      flake.x += windDrift + flake.swayAmplitude * (swayOffset - flake.swayOffset);
      flake.swayOffset = swayOffset;
      const span = width + 2 * flake.radius;
      if (flake.x < -flake.radius || flake.x > width + flake.radius) {
        flake.x = ((flake.x + flake.radius) % span + span) % span - flake.radius;
      }
      flake.y += flake.speed * seconds;
      const onVideo = video?.land(previousBottom, flake.y + flake.radius, flake.x, flake.radius) ?? false;
      const onButton = !onVideo && (buttons?.land(previousBottom, flake.y + flake.radius, flake.x, flake.radius) ?? false);
      // Only flakes near the bottom need a surface-profile lookup.
      if (onVideo || onButton || (flake.y + flake.radius >= height - maxDepth &&
          flake.y + flake.radius >= height - surfaceDepth(flake.x))) {
        if (!onButton && !onVideo) deposit(Math.max(0, Math.min(width, flake.x)), flake.radius);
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
    buttons?.draw(ctx, seconds);
    video?.draw(ctx, seconds);
    drawCover(seconds);
    ctx.restore();
    frameId = requestAnimationFrame(animate);
  }

  function updateVisibility(): void {
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    frameId = undefined;
    previousTime = undefined;
    if (!document.hidden && !fullscreenPaused) frameId = requestAnimationFrame(animate);
  }

  function placeCanvas(): void {
    const fullscreen = document.fullscreenElement;
    fullscreenPaused = !!fullscreen && !fullscreenSnow;
    canvas.style.setProperty('display', fullscreenPaused ? 'none' : 'block', 'important');
    if (popover) { canvas.hidePopover(); canvas.removeAttribute('popover'); popover = false; }
    // Container fullscreen paints children in its top layer; reuse this Canvas.
    const container = fullscreen && fullscreenSnow && !['VIDEO', 'IFRAME'].includes(fullscreen.tagName)
      ? fullscreen : document.documentElement;
    if (canvas.parentElement !== container) container.append(canvas);
    // Replaced native VIDEO/IFRAME elements cannot paint children. A manual,
    // non-modal popover puts this same pointer-transparent Canvas above them.
    if (fullscreen && fullscreenSnow && ['VIDEO', 'IFRAME'].includes(fullscreen.tagName)) {
      canvas.setAttribute('popover', 'manual');
      canvas.showPopover();
      popover = true;
    }
    resize();
    updateVisibility();
  }

  resize();
  dom.flush();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', updateVisibility);
  document.addEventListener('fullscreenchange', placeCanvas);
  placeCanvas();

  return {
    setParticleCount,
    setOptions(next) {
      if (fullscreenSnow !== next.fullscreenSnow) {
        fullscreenSnow = next.fullscreenSnow;
        if (document.fullscreenElement) placeCanvas();
      }
      if (!next.buttonSnow && buttons) { buttons.stop(); buttons = undefined; }
      else if (next.buttonSnow && !buttons) buttons = createButtonSnow(canvas, false, dom);
      if (!next.videoProtection && video) { video.stop(); video = undefined; }
      else if (next.videoProtection && !video) video = createButtonSnow(canvas, true, dom);
    },
    getTargetParticleCount: () => targetCount,
    stop() {
      if (frameId !== undefined) cancelAnimationFrame(frameId);
      frameId = undefined;
      previousTime = undefined;
      spawnElapsed = 0;
      buttons?.stop(); video?.stop();
      dom.stop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', updateVisibility);
      document.removeEventListener('fullscreenchange', placeCanvas);
      if (popover) canvas.hidePopover();
      flakes.length = 0;
      snow.length = 0;
      settledCover = undefined;
      canvas.remove();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
