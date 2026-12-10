interface Snowflake {
  x: number;
  y: number;
  radius: number;
  opacity: number;
  speed: number;
}

export function startSnow(canvas: HTMLCanvasElement): (() => void) | undefined {
  const context = canvas.getContext('2d');
  if (!context) {
    canvas.remove();
    return;
  }
  const ctx = context;
  let width = window.innerWidth;
  let height = window.innerHeight;
  let frameId: number | undefined;
  let previousTime: number | undefined;
  const flakes: Snowflake[] = Array.from({ length: 150 }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    radius: 1 + Math.random() * 3,
    opacity: 0.3 + Math.random() * 0.6,
    speed: 25 + Math.random() * 65,
  }));

  function resize(): void {
    const oldWidth = width;
    const oldHeight = height;
    width = window.innerWidth;
    height = window.innerHeight;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.setProperty('width', `${width}px`, 'important');
    canvas.style.setProperty('height', `${height}px`, 'important');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const flake of flakes) {
      flake.x *= width / (oldWidth || 1);
      flake.y *= height / (oldHeight || 1);
    }
  }

  function animate(time: number): void {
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
    frameId = requestAnimationFrame(animate);
  }

  function updateVisibility(): void {
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    frameId = undefined;
    previousTime = undefined;
    if (!document.hidden) frameId = requestAnimationFrame(animate);
  }

  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', updateVisibility);
  updateVisibility();

  return () => {
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    frameId = undefined;
    previousTime = undefined;
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', updateVisibility);
    flakes.length = 0;
    canvas.remove();
    canvas.width = 0;
    canvas.height = 0;
  };
}
