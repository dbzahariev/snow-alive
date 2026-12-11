import type { WorkerCommand } from './protocol';

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  opacity: number;
  speed: number;
}

let canvas: OffscreenCanvas | undefined;
let ctx: OffscreenCanvasRenderingContext2D | undefined;
let width = 0;
let height = 0;
let frameId: number | undefined;
let previousTime: number | undefined;
let flakes: Snowflake[] = [];

function resize(nextWidth: number, nextHeight: number, ratio: number): void {
  if (!canvas || !ctx) return;
  const oldWidth = width;
  const oldHeight = height;
  width = nextWidth;
  height = nextHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (const flake of flakes) {
    flake.x *= width / (oldWidth || 1);
    flake.y *= height / (oldHeight || 1);
  }
}

function animate(time: number): void {
  if (!ctx) return;
  const seconds = previousTime === undefined ? 0 : Math.min((time - previousTime) / 1000, 0.1);
  previousTime = time;
  ctx.clearRect(0, 0, width, height);
  for (const flake of flakes) {
    flake.y += flake.speed * seconds;
    if (flake.y - flake.radius > height) {
      flake.y = -flake.radius;
      flake.x = Math.random() * width;
    }
    ctx.beginPath();
    ctx.fillStyle = `rgba(255,255,255,${flake.opacity})`;
    ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  frameId = self.requestAnimationFrame(animate);
}

function updateVisibility(visible: boolean): void {
  if (frameId !== undefined) self.cancelAnimationFrame(frameId);
  frameId = undefined;
  previousTime = undefined;
  if (visible) frameId = self.requestAnimationFrame(animate);
}

self.onmessage = ({ data }: MessageEvent<WorkerCommand>) => {
  switch (data.type) {
    case 'init': {
      if (canvas) return;
      canvas = data.canvas;
      ctx = canvas.getContext('2d') ?? undefined;
      if (!ctx) throw new Error('OffscreenCanvas 2D is unavailable; no main-thread fallback.');
      width = data.width;
      height = data.height;
      // Keep the original v0.0.2 count, random distributions and motion.
      flakes = Array.from({ length: 150 }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: 1 + Math.random() * 3,
        opacity: 0.3 + Math.random() * 0.6,
        speed: 25 + Math.random() * 65,
      }));
      resize(width, height, data.ratio);
      updateVisibility(data.visible);
      self.postMessage({ type: 'started', renderer: 'worker-offscreen-2d', particles: flakes.length });
      break;
    }
    case 'resize':
      resize(data.width, data.height, data.ratio);
      break;
    case 'visibility':
      updateVisibility(data.visible);
      break;
    case 'dispose':
      updateVisibility(false);
      flakes = [];
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      ctx = undefined;
      canvas = undefined;
      self.onmessage = null;
      self.close();
      break;
  }
};
