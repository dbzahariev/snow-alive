interface Snowflake {
  x: number;
  y: number;
  radius: number;
  opacity: number;
  speed: number;
  swayAmplitude: number;
  swayFrequency: number;
  swayPhase: number;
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
  let elapsed = 0;
  const flakes: Snowflake[] = Array.from({ length: 150 }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    radius: 1 + Math.random() * 3,
    opacity: 0.3 + Math.random() * 0.6,
    speed: 25 + Math.random() * 65,
    swayAmplitude: 6 + Math.random() * 12,
    swayFrequency: 0.5 + Math.random() * 0.8,
    swayPhase: Math.random() * Math.PI * 2,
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
    const previousElapsed = elapsed;
    elapsed += seconds;
    // Integrate a shared, slowly changing wind velocity (at most 18 px/s).
    // Animation time pauses with the tab, so resuming never advances the wind.
    const windDrift =
      (12 / 0.13) * (Math.cos(previousElapsed * 0.13) - Math.cos(elapsed * 0.13)) +
      (6 / 0.31) * (Math.cos(previousElapsed * 0.31) - Math.cos(elapsed * 0.31));
    ctx.clearRect(0, 0, width, height);
    for (const flake of flakes) {
      // Difference of offsets gives smooth sway without frame-rate-dependent drift.
      flake.x += windDrift + flake.swayAmplitude * (
        Math.sin(elapsed * flake.swayFrequency + flake.swayPhase) -
        Math.sin(previousElapsed * flake.swayFrequency + flake.swayPhase)
      );
      const span = width + 2 * flake.radius;
      if (flake.x < -flake.radius || flake.x > width + flake.radius) {
        flake.x = ((flake.x + flake.radius) % span + span) % span - flake.radius;
      }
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
