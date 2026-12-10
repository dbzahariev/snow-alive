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
  const maxDepth = 30; // CSS pixels, independent of devicePixelRatio.

  function deposit(x: number, radius: number): void {
    const spread = 24 + radius * 8;
    for (let i = 0; i < snow.length; i++) {
      const distance = (i / (snow.length - 1) * width - x) / spread;
      const amount = (0.25 + radius * 0.15) * Math.exp(-distance * distance / 2);
      const sample = snow[i];
      // Each position approaches its own persistent ceiling; valleys never fill flat.
      sample.target += amount * (1 - sample.target / sample.ceiling);
    }
  }

  function drawCover(seconds: number): void {
    const blend = 1 - Math.exp(-seconds * 3);
    for (const sample of snow) sample.depth += (sample.target - sample.depth) * blend;
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(0, height - snow[0].depth);
    for (let i = 1; i < snow.length; i++) {
      const x = i / (snow.length - 1) * width;
      const previousX = (i - 1) / (snow.length - 1) * width;
      // Midpoint quadratic segments join smoothly and stay inside the depth cap.
      ctx.quadraticCurveTo(previousX, height - snow[i - 1].depth,
        (previousX + x) / 2, height - (snow[i - 1].depth + snow[i].depth) / 2);
    }
    ctx.lineTo(width, height - snow[snow.length - 1].depth);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
  }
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
    return { depth: 0, target: 0, ceiling: a.depth + (b.depth - a.depth) * blend };
  });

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
        deposit(Math.max(0, Math.min(width, flake.x)), flake.radius);
        flake.y = -flake.radius;
        flake.x = Math.random() * width;
      }
      ctx.beginPath();
      ctx.fillStyle = `rgba(255,255,255,${flake.opacity})`;
      ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    drawCover(seconds);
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
    snow.length = 0;
    canvas.remove();
    canvas.width = 0;
    canvas.height = 0;
  };
}
