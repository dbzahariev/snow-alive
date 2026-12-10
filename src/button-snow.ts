interface Sample {
  x: number;
  base: number;
  ceiling: number;
  target: number;
  depth: number;
}

interface Surface {
  element: HTMLElement;
  left: number;
  right: number;
  top: number;
  bottom: number;
  samples: Sample[];
  profile: number[];
  outside: Path2D;
  bounds: Path2D;
  masks: Path2D[];
  settled?: Path2D;
}

const selector = 'button,[role="button"],input[type="button"],input[type="submit"],input[type="reset"],a[href],summary';
const sampleCount = 33;
const maxSurfaces = 200;

function corner(value: string, width: number, height: number, scaleX: number, scaleY: number) {
  const [horizontal, vertical = horizontal] = value.split(/\s+/);
  const length = (part: string, size: number, scale: number) =>
    Math.max(0, part.endsWith('%') ? parseFloat(part) * size / 100 : (parseFloat(part) || 0) * scale);
  return { x: length(horizontal, width, scaleX), y: length(vertical, height, scaleY) };
}

function createProfile(): number[] {
  const bumps = Array.from({ length: 3 }, () => ({
    center: Math.random(), width: 0.1 + Math.random() * 0.2, height: 0.5 + Math.random(),
  }));
  const profile = Array.from({ length: sampleCount }, (_, i) => {
    const position = i / (sampleCount - 1);
    let depth = 0.15;
    for (const bump of bumps) {
      const distance = (position - bump.center) / bump.width;
      depth += bump.height * Math.exp(-distance * distance / 2);
    }
    return depth * Math.sin(position * Math.PI);
  });
  const maximum = Math.max(...profile);
  return profile.map(depth => depth / maximum);
}

/** Experimental DOM geometry cache; land() and draw() never read the DOM. */
export function createButtonSnow(canvas: HTMLCanvasElement) {
  let surfaces: Surface[] = [];
  let history = new WeakMap<HTMLElement, { samples: Sample[]; profile: number[] }>();
  let dirty = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observed = new Set<Element>();
  const observer = new MutationObserver(records => {
    if (records.some(record => record.target !== canvas && !canvas.contains(record.target))) invalidate();
  });
  const sizes = new ResizeObserver(() => invalidate());

  function refresh(): void {
    timer = undefined;
    if (stopped || document.hidden) return;
    const next: Surface[] = [];
    const viewportWidth = window.innerWidth, viewportHeight = window.innerHeight;
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (next.length >= maxSurfaces) break;
      if (!element.isConnected || element === canvas ||
          !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const style = getComputedStyle(element);
      if (element.matches('a[href]') && element.getAttribute('role') !== 'button' &&
          (style.display === 'inline' ||
           (style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) === 0))) continue;
      // Rectangles cannot reliably describe rotated/skewed button contours.
      if (style.transform !== 'none') {
        const transform = new DOMMatrixReadOnly(style.transform);
        if (!transform.is2D || Math.abs(transform.b) > 0.001 || Math.abs(transform.c) > 0.001 ||
            transform.a <= 0 || transform.d <= 0) continue;
      }
      const rect = element.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8 || rect.height > 200 || rect.top >= viewportHeight ||
          rect.bottom <= 0 || rect.right <= 0 || rect.left >= viewportWidth) continue;
      let clipLeft = 0, clipRight = viewportWidth, clipTop = 0, clipBottom = viewportHeight;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const parentStyle = getComputedStyle(parent);
        const clipX = /hidden|clip|auto|scroll/.test(parentStyle.overflowX);
        const clipY = /hidden|clip|auto|scroll/.test(parentStyle.overflowY);
        if (clipX || clipY) {
          const box = parent.getBoundingClientRect();
          if (clipX) { clipLeft = Math.max(clipLeft, box.left); clipRight = Math.min(clipRight, box.right); }
          if (clipY) { clipTop = Math.max(clipTop, box.top); clipBottom = Math.min(clipBottom, box.bottom); }
        }
      }
      if (rect.top < clipTop || rect.top >= clipBottom || rect.right <= clipLeft || rect.left >= clipRight) continue;
      const scaleX = rect.width / (element.offsetWidth || rect.width);
      const scaleY = rect.height / (element.offsetHeight || rect.height);
      const radii = [style.borderTopLeftRadius, style.borderTopRightRadius,
        style.borderBottomRightRadius, style.borderBottomLeftRadius]
        .map(value => corner(value, rect.width, rect.height, scaleX, scaleY));
      const [tl, tr, br, bl] = radii;
      const factor = Math.min(1, rect.width / ((tl.x + tr.x) || 1), rect.width / ((bl.x + br.x) || 1),
        rect.height / ((tl.y + bl.y) || 1), rect.height / ((tr.y + br.y) || 1));
      for (const radius of radii) { radius.x *= factor; radius.y *= factor; }
      const previous = history.get(element);
      const profile = previous?.profile ?? createProfile();
      const samples = previous?.samples ?? Array.from({ length: sampleCount }, () =>
        ({ x: 0, base: 0, ceiling: 0, target: 0, depth: 0 }));
      let visible = false;
      for (let i = 0; i < samples.length; i++) {
        const localX = i / (samples.length - 1) * rect.width;
        let curve = 0;
        if (tl.x > 0 && localX < tl.x) {
          curve = tl.y * (1 - Math.sqrt(Math.max(0, 1 - ((tl.x - localX) / tl.x) ** 2)));
        } else if (tr.x > 0 && localX > rect.width - tr.x) {
          curve = tr.y * (1 - Math.sqrt(Math.max(0, 1 - ((localX - rect.width + tr.x) / tr.x) ** 2)));
        }
        const sample = samples[i];
        sample.x = rect.left + localX;
        sample.base = rect.top + curve - 0.5;
        const hit = document.elementFromPoint(sample.x, sample.base + 1);
        const exposed = sample.x >= clipLeft && sample.x <= clipRight && sample.base >= clipTop &&
          sample.base < clipBottom && !!hit && (hit === element || element.contains(hit));
        sample.ceiling = exposed ? Math.min(6, rect.height * 0.18) * profile[i] : 0;
        sample.target = Math.min(sample.target, sample.ceiling);
        sample.depth = Math.min(sample.depth, sample.ceiling);
        visible ||= exposed;
      }
      if (!visible) continue;
      history.set(element, { samples, profile });
      const outside = new Path2D();
      outside.rect(0, 0, viewportWidth, viewportHeight);
      outside.roundRect(rect.left, rect.top, rect.width, rect.height, radii);
      const bounds = new Path2D();
      bounds.rect(clipLeft, clipTop, Math.max(0, clipRight - clipLeft), Math.max(0, clipBottom - clipTop));
      next.push({ element, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        samples, profile, outside, bounds, masks: [] });
    }
    const nextObserved = new Set<Element>([document.documentElement, ...next.map(surface => surface.element)]);
    for (const element of observed) if (!nextObserved.has(element)) { sizes.unobserve(element); observed.delete(element); }
    for (const element of nextObserved) if (!observed.has(element)) { sizes.observe(element); observed.add(element); }
    for (const surface of next) {
      // Intersect exterior masks to protect both this button and nearby controls.
      surface.masks = next.filter(other => other.right >= surface.left && other.left <= surface.right &&
        other.bottom >= surface.top - 6 && other.top <= surface.bottom).map(other => other.outside);
    }
    surfaces = next.sort((a, b) => a.top - b.top);
    dirty = false;
  }

  function invalidate(): void {
    if (stopped) return;
    dirty = true;
    if (timer === undefined && !document.hidden) timer = setTimeout(refresh, 80);
  }

  function visibility(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (document.hidden) dirty = true;
    else refresh();
  }

  const events = ['scroll', 'load', 'transitionend', 'animationend'] as const;
  for (const event of events) document.addEventListener(event, invalidate, { capture: true, passive: true });
  window.addEventListener('resize', invalidate);
  document.addEventListener('visibilitychange', visibility);
  document.fonts?.addEventListener('loadingdone', invalidate);
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded', 'role', 'type', 'href', 'open'] });
  if (!document.hidden) refresh();

  return {
    land(previousBottom: number, bottom: number, x: number, radius: number): boolean {
      if (dirty || stopped) return false;
      let landing: Surface | undefined;
      let landingY = Infinity;
      for (const surface of surfaces) {
        if (surface.top - 6 > bottom) break;
        if (x <= surface.left || x >= surface.right || previousBottom > surface.bottom) continue;
        const position = (x - surface.left) / (surface.right - surface.left) * (sampleCount - 1);
        const left = Math.floor(position), fraction = position - left;
        const a = surface.samples[left], b = surface.samples[left + 1];
        if (a.ceiling <= 0 || b.ceiling <= 0) continue;
        const y = (a.base - a.depth) * (1 - fraction) + (b.base - b.depth) * fraction;
        if (previousBottom <= y && bottom >= y && y < landingY) { landing = surface; landingY = y; }
      }
      if (!landing) return false;
      for (const sample of landing.samples) {
        if (sample.ceiling <= 0 || sample.ceiling - sample.target < 0.000001) continue;
        const distance = (sample.x - x) / Math.min(28, Math.max(8, (landing.right - landing.left) * 0.16));
        sample.target += (0.12 + radius * 0.05) * Math.exp(-distance * distance / 2) * (1 - sample.target / sample.ceiling);
      }
      landing.settled = undefined;
      return true;
    },
    draw(ctx: CanvasRenderingContext2D, seconds: number): void {
      if (dirty || stopped) return;
      const blend = 1 - Math.exp(-seconds * 3);
      for (const surface of surfaces) {
        let visible = false, settled = true;
        for (const sample of surface.samples) {
          sample.depth += (sample.target - sample.depth) * blend;
          visible ||= sample.depth > 0.000001;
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
          path.moveTo(samples[0].x, samples[0].base - samples[0].depth);
          for (let i = 1; i < samples.length; i++) {
            const a = samples[i - 1], b = samples[i];
            path.quadraticCurveTo(a.x, a.base - a.depth, (a.x + b.x) / 2,
              (a.base - a.depth + b.base - b.depth) / 2);
          }
          const last = samples[samples.length - 1];
          path.lineTo(last.x, last.base - last.depth);
          for (let i = samples.length - 1; i >= 0; i--) path.lineTo(samples[i].x, samples[i].base);
          path.closePath();
          if (settled) { surface.settled = path as Path2D; ctx.fill(surface.settled); }
          else ctx.fill();
        }
        ctx.restore();
      }
    },
    stop(): void {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      observer.disconnect();
      sizes.disconnect();
      observed.clear();
      history = new WeakMap();
      for (const event of events) document.removeEventListener(event, invalidate, true);
      window.removeEventListener('resize', invalidate);
      document.removeEventListener('visibilitychange', visibility);
      document.fonts?.removeEventListener('loadingdone', invalidate);
      surfaces = [];
    },
  };
}
