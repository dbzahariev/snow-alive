import { isVideoSurface } from './media';

interface Sample {
  x: number;
  base: number;
  ceiling: number;
  target: number;
  depth: number;
  exposed: boolean;
}

interface Surface {
  element: HTMLElement;
  boxElement: HTMLElement;
  left: number;
  right: number;
  top: number;
  bottom: number;
  samples: Sample[];
  profile: number[];
  outside: Path2D;
  bounds: Path2D;
  masks: Path2D[];
  corners: string;
  settled?: Path2D;
}

const selector = 'button,[role="button"],input[type="button"],input[type="submit"],input[type="reset"],a[href],summary';
const playerSelector = '#movie_player,.html5-video-player,.video-js,.plyr,.jwplayer,[data-player]';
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

const topOf = (sample: Sample) => sample.base - (sample.exposed ? Math.min(sample.depth, sample.ceiling) : 0);

/** Experimental DOM geometry cache; land() and draw() never read the DOM. */
export function createButtonSnow(canvas: HTMLCanvasElement, video = false) {
  let surfaces: Surface[] = [];
  let history = new WeakMap<HTMLElement, { samples: Sample[]; profile: number[] }>();
  let dirty = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checkTimer = false;
  let concealed = false;
  const moving = new Map<EventTarget, Set<string>>();
  const frames = new Map<Document, MutationObserver>();
  const observed = new Set<Element>();
  const checks = new Set<HTMLElement>();
  let candidates: HTMLElement[] = [];
  const sourceSelector = video ? 'video,iframe,#movie_player,.html5-video-player' : selector;
  const empty = new Path2D();
  const hide = () => {
    if (video && !concealed) { canvas.style.setProperty('visibility', 'hidden', 'important'); concealed = true; }
  };
  const observer = new MutationObserver(records => {
    const relevant = records.filter(record => record.target !== canvas && !canvas.contains(record.target));
    if (!relevant.length) return;
    if (video) {
      const discovery = relevant.some(record =>
        (record.attributeName === 'src' && (record.target as Element).matches?.(sourceSelector)) ||
        Array.from(record.addedNodes ?? []).some(node => (node as Element).matches?.(sourceSelector) ||
          (node as Element).querySelector?.(sourceSelector)));
      if (discovery) { dirty = true; hide(); invalidate(false); return; }
      // Hover colour/class changes do not invalidate masks or scan the DOM.
      for (const element of candidates) checks.add(element);
      checkGeometry();
    } else if (!video && relevant.every(record => record.type === 'attributes' &&
        ['class', 'style'].includes(record.attributeName ?? '') && history.has(record.target as HTMLElement))) {
      for (const record of relevant) checks.add(record.target as HTMLElement);
      scheduleCheck();
    } else {
      for (const record of relevant) {
        const target = record.target as Element;
        // Player progress, time and hover graphics change during playback. They
        // do not change button outlines. Keep generic page/overlay invalidation
        // outside players, and structural/visibility changes inside them.
        const paintOnly = target.closest?.(playerSelector) &&
          ((record.type === 'attributes' && ['class', 'style'].includes(record.attributeName ?? '')) ||
           (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes]
             .every(node => node.nodeType === Node.TEXT_NODE)));
        if (!paintOnly) { invalidate(false); return; }
        for (const element of candidates) {
          if (element === target || target.contains(element)) checks.add(element);
        }
      }
      if (checks.size) scheduleCheck();
    }
  });
  const sizes = new ResizeObserver(() => {
    if (video) invalidate(true);
    else { for (const surface of surfaces) checks.add(surface.element); scheduleCheck(); }
  });

  function refresh(): void {
    timer = undefined;
    checkTimer = false;
    if (stopped || document.hidden) return;
    const next: Surface[] = [];
    for (const target of moving.keys()) if ((target as Node).isConnected === false) moving.delete(target);
    const viewportWidth = window.innerWidth, viewportHeight = window.innerHeight;
    const allCandidates = Array.from(document.querySelectorAll<HTMLElement>(sourceSelector));
    // Use the player as identity: YouTube can hide/replace its VIDEO during ads
    // and SPA navigation while the same player and controls remain visible.
    candidates = video ? [...new Set(allCandidates.filter(isVideoSurface).map(element =>
      (element.closest?.(playerSelector) as HTMLElement | null) ?? element))] : allCandidates;
    if (video) {
      const live = new Set<Document>();
      for (const element of allCandidates) {
        if (element.tagName !== 'IFRAME') continue;
        try {
          const doc = (element as HTMLIFrameElement).contentDocument;
          if (!doc?.documentElement) continue;
          live.add(doc);
          if (!frames.has(doc)) {
            let recognized = isVideoSurface(element);
            const inner = new MutationObserver(() => {
              const next = isVideoSurface(element);
              if (next !== recognized) { recognized = next; dirty = true; hide(); invalidate(false); }
            });
            inner.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
            frames.set(doc, inner);
          }
        } catch { /* Cross-origin frames are protected using the outer rectangle. */ }
      }
      for (const [doc, observer] of frames) if (!live.has(doc)) { observer.disconnect(); frames.delete(doc); }
    }
    for (const element of candidates) {
      if (!video && next.length >= maxSurfaces) break;
      if (!element.isConnected || element === canvas ||
          !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const style = getComputedStyle(element);
      if (element.matches('a[href]') && element.getAttribute('role') !== 'button' &&
          (style.display === 'inline' ||
           (style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) === 0))) continue;
      // Rectangles cannot reliably describe rotated/skewed button contours.
      if (!video && style.transform !== 'none') {
        const transform = new DOMMatrixReadOnly(style.transform);
        if (!transform.is2D || Math.abs(transform.b) > 0.001 || Math.abs(transform.c) > 0.001 ||
            transform.a <= 0 || transform.d <= 0) continue;
      }
      const boxElement = video ? (element.closest?.(playerSelector) as HTMLElement | null) ?? element : element;
      const rect = boxElement.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8 || (!video && rect.height > 200) || rect.top >= viewportHeight ||
          rect.bottom <= 0 || rect.right <= 0 || rect.left >= viewportWidth) continue;
      let clipLeft = 0, clipRight = viewportWidth, clipTop = 0, clipBottom = viewportHeight;
      for (let parent = boxElement.parentElement; parent; parent = parent.parentElement) {
        // Root overflow (and BODY overflow propagated by a visible-overflow root)
        // clips to the viewport, NOT to their DOM rect. YouTube's BODY is 0px high.
        if (parent === document.documentElement) continue;
        if (parent === document.body) {
          const root = getComputedStyle(document.documentElement);
          if (root.overflowX === 'visible' && root.overflowY === 'visible') continue;
        }
        const parentStyle = getComputedStyle(parent);
        const clipX = /hidden|clip|auto|scroll/.test(parentStyle.overflowX);
        const clipY = /hidden|clip|auto|scroll/.test(parentStyle.overflowY);
        if (clipX || clipY) {
          const box = parent.getBoundingClientRect();
          if (clipX) { clipLeft = Math.max(clipLeft, box.left); clipRight = Math.min(clipRight, box.right); }
          if (clipY) { clipTop = Math.max(clipTop, box.top); clipBottom = Math.min(clipBottom, box.bottom); }
        }
      }
      if ((!video && rect.top < clipTop) || rect.bottom <= clipTop || rect.top >= clipBottom || rect.right <= clipLeft || rect.left >= clipRight) continue;
      const scaleX = rect.width / (element.offsetWidth || rect.width);
      const scaleY = rect.height / (element.offsetHeight || rect.height);
      const cornerValues = [style.borderTopLeftRadius, style.borderTopRightRadius,
        style.borderBottomRightRadius, style.borderBottomLeftRadius];
      const radii = cornerValues
        .map(value => corner(value, rect.width, rect.height, scaleX, scaleY));
      if (video) for (const radius of radii) { radius.x = 0; radius.y = 0; }
      const [tl, tr, br, bl] = radii;
      const factor = Math.min(1, rect.width / ((tl.x + tr.x) || 1), rect.width / ((bl.x + br.x) || 1),
        rect.height / ((tl.y + bl.y) || 1), rect.height / ((tr.y + br.y) || 1));
      for (const radius of radii) { radius.x *= factor; radius.y *= factor; }
      const previous = history.get(element);
      const profile = previous?.profile ?? createProfile();
      const samples = previous?.samples ?? Array.from({ length: sampleCount }, () =>
        ({ x: 0, base: 0, ceiling: 0, target: 0, depth: 0, exposed: false }));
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
          sample.base < clipBottom && !!hit && (hit === boxElement || boxElement.contains(hit));
        // Occlusion and transient styles must never erase the accumulated history.
        sample.ceiling = Math.min(6, rect.height * 0.18) * profile[i];
        sample.exposed = exposed;
        visible ||= exposed;
      }
      if (!visible && !video) continue;
      history.set(element, { samples, profile });
      const outside = new Path2D();
      outside.rect(0, 0, viewportWidth, viewportHeight);
      outside.roundRect(rect.left, rect.top, rect.width, rect.height, radii);
      const bounds = new Path2D();
      bounds.rect(clipLeft, clipTop, Math.max(0, clipRight - clipLeft), Math.max(0, clipBottom - clipTop));
      next.push({ element, boxElement, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        samples, profile, outside, bounds, masks: [], corners: cornerValues.join('|') });
    }
    const nextObserved = new Set<Element>([document.documentElement, ...next.flatMap(surface => [surface.element, surface.boxElement])]);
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

  function invalidate(spatial = true): void {
    if (stopped) return;
    if (video && !candidates.length && !surfaces.length) spatial = false;
    dirty ||= spatial;
    if (spatial) hide();
    if (timer !== undefined && checkTimer) { clearTimeout(timer); timer = undefined; checkTimer = false; }
    if (timer === undefined && !document.hidden) timer = setTimeout(refresh, 80);
  }

  function checkGeometry(): void {
    let changed = false;
    for (const element of checks) {
      const surface = surfaces.find(item => item.element === element);
      if (!element.isConnected || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        changed ||= !!surface;
        continue;
      }
      const rect = (surface?.boxElement ?? element).getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!video && !surface) {
        // Missing surfaces can be hidden/offscreen or plain inline links. They
        // must not force a full hit-test pass on every player class change.
        if (rect.width < 8 || rect.height < 8 || rect.height > 200 || rect.top >= window.innerHeight ||
            rect.bottom <= 0 || rect.right <= 0 || rect.left >= window.innerWidth) continue;
        if (element.matches('a[href]') && element.getAttribute('role') !== 'button' &&
            (style.display === 'inline' ||
             (style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) === 0))) continue;
      }
      const corners = [style.borderTopLeftRadius, style.borderTopRightRadius,
        style.borderBottomRightRadius, style.borderBottomLeftRadius].join('|');
      changed ||= !surface || Math.abs(rect.left - surface.left) > 0.5 || Math.abs(rect.right - surface.right) > 0.5 ||
        Math.abs(rect.top - surface.top) > 0.5 || Math.abs(rect.bottom - surface.bottom) > 0.5 || corners !== surface.corners;
    }
    checks.clear();
    if (changed) invalidate(video);
  }

  function scheduleCheck(): void {
    if (timer !== undefined || document.hidden || stopped) return;
    checkTimer = true;
    timer = setTimeout(() => { timer = undefined; checkTimer = false; checkGeometry(); }, 80);
  }

  function visual(event: Event): void {
    if (video && event?.target && /^(transition|animation)(end|cancel)$/.test(event.type)) {
      const active = moving.get(event.target);
      active?.delete(motionKey(event));
      if (active && !active.size) moving.delete(event.target);
      if (active) invalidate(true);
    }
    if (video) { for (const element of candidates) checks.add(element); }
    else {
      const element = (event?.target as Element | undefined)?.closest?.(selector) as HTMLElement | null;
      if (element && history.has(element)) checks.add(element);
    }
    if (checks.size) scheduleCheck();
  }

  function motionKey(event: Event): string {
    return event.type.startsWith('animation') ? `a:${(event as AnimationEvent).animationName}` :
      `t:${(event as TransitionEvent).propertyName}`;
  }

  function motion(event: Event): void {
    const target = event.target as Element | null;
    if (video && target && candidates.some(element => element === target || target.contains?.(element))) {
      if (!moving.has(target)) moving.set(target, new Set());
      moving.get(target)!.add(motionKey(event)); invalidate(true);
    }
  }

  const spatial = () => invalidate(true);
  const layout = () => invalidate(video);
  let shifts: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      shifts = new PerformanceObserver(() => {
        for (const element of candidates) checks.add(element);
        if (video) checkGeometry();
        else scheduleCheck();
      });
      shifts.observe({ type: 'layout-shift' });
    } catch { shifts?.disconnect(); shifts = undefined; }
  }

  function visibility(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (document.hidden) dirty = true;
    else refresh();
  }

  const events = ['transitionend', 'transitioncancel', 'animationend', 'animationcancel', 'pointerover', 'pointerout', 'focusin', 'focusout'] as const;
  for (const event of events) document.addEventListener(event, visual, { capture: true, passive: true });
  document.addEventListener('scroll', spatial, { capture: true, passive: true });
  document.addEventListener('load', layout, true);
  document.addEventListener('fullscreenchange', spatial);
  if (video) {
    document.addEventListener('transitionrun', motion, true);
    document.addEventListener('animationstart', motion, true);
    document.addEventListener('yt-navigate-finish', spatial);
    document.addEventListener('yt-player-updated', spatial);
  }
  window.addEventListener('resize', spatial);
  document.addEventListener('visibilitychange', visibility);
  document.fonts?.addEventListener('loadingdone', layout);
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded', 'role', 'type', 'href', 'src', 'open'] });
  if (!document.hidden) refresh();

  return {
    protect(ctx: CanvasRenderingContext2D): void {
      if (!video) return;
      if (dirty || moving.size) { ctx.clip(empty); hide(); return; }
      for (const surface of surfaces) ctx.clip(surface.outside, 'evenodd');
      if (concealed) { canvas.style.removeProperty('visibility'); concealed = false; }
    },
    land(previousBottom: number, bottom: number, x: number, radius: number): boolean {
      if (dirty || stopped) return false;
      let landing: Surface | undefined;
      let landingY = Infinity;
      for (const surface of surfaces) {
        if (surface.top - 6 > bottom) break;
        if (x <= surface.left || x >= surface.right || previousBottom > surface.bottom) continue;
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
    stop(): void {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      observer.disconnect();
      sizes.disconnect();
      shifts?.disconnect();
      for (const observer of frames.values()) observer.disconnect();
      frames.clear();
      observed.clear();
      history = new WeakMap();
      checks.clear(); candidates = [];
      moving.clear();
      if (concealed) canvas.style.removeProperty('visibility');
      for (const event of events) document.removeEventListener(event, visual, true);
      document.removeEventListener('scroll', spatial, true);
      document.removeEventListener('load', layout, true);
      document.removeEventListener('fullscreenchange', spatial);
      if (video) {
        document.removeEventListener('transitionrun', motion, true);
        document.removeEventListener('animationstart', motion, true);
        document.removeEventListener('yt-navigate-finish', spatial);
        document.removeEventListener('yt-player-updated', spatial);
      }
      window.removeEventListener('resize', spatial);
      document.removeEventListener('visibilitychange', visibility);
      document.fonts?.removeEventListener('loadingdone', layout);
      surfaces = [];
    },
  };
}
