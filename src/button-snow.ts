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
  viewportWidth: number;
  viewportHeight: number;
  clip: string;
  settled?: Path2D;
}

const selector = 'button,[role="button"],input[type="button"],input[type="submit"],input[type="reset"],a[href],summary';
const playerSelector = '#movie_player,.html5-video-player,.video-js,.plyr,.jwplayer,[data-player]';
const thumbnailSelector = 'yt-lockup-view-model,ytd-compact-video-renderer';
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
  const videoGeometry = new Map<HTMLElement, { left: number; right: number; top: number; bottom: number } | null>();
  type Box = { left: number; right: number; top: number; bottom: number };
  let buttonRegions: Box[] = [];
  let exposureAreas: Box[] = [];
  let allExposure = true;
  let decorations = new WeakMap<Element, (Box & { pointerEvents: string; zIndex: string }) | null>();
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
        [...Array.from(record.addedNodes ?? []), ...Array.from(record.removedNodes ?? [])].some(node => (node as Element).matches?.(sourceSelector) ||
          (node as Element).querySelector?.(sourceSelector)));
      if (discovery) { dirty = true; hide(); invalidate(false); return; }
      // Only a video's own box or an ancestor can directly change its geometry.
      // Thumbnail graphics, tooltips and controls elsewhere are not dependencies.
      for (const record of relevant) addVideoChecks(record.target);
      if (checks.size) checkGeometry();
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
        const paintOnly = (target.closest?.(playerSelector) &&
          ((record.type === 'attributes' && ['class', 'style'].includes(record.attributeName ?? '')) ||
           (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes]
             .every(node => node.nodeType === Node.TEXT_NODE)))) ||
          (target.closest?.(thumbnailSelector) &&
           ((record.type === 'attributes' && (['class', 'style'].includes(record.attributeName ?? '') ||
              (target.tagName === 'IMG' && record.attributeName === 'src'))) ||
            (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(node =>
              !(node as Element).matches?.(selector) && !(node as Element).querySelector?.(selector)))));
        if (!paintOnly) {
          const nodes = [...Array.from(record.addedNodes ?? []), ...Array.from(record.removedNodes ?? [])];
          const structural = nodes.some(node => (node as Element).matches?.(selector) ||
            (node as Element).querySelector?.(selector) || (record.removedNodes &&
              Array.from(record.removedNodes).includes(node) && node.nodeType !== Node.TEXT_NODE));
          const dependency = candidates.some(element => element === target || target.contains?.(element));
          const eligibility = record.type === 'attributes' && ['role', 'type', 'href'].includes(record.attributeName ?? '') &&
            target.matches?.(selector);
          // A decorative overlay outside the controls only needs hit testing
          // when its visible bounds change and overlap a possible snow cap.
          if (eligibility || structural || dependency || decorationAffectsButtons(target) ||
              Array.from(record.addedNodes ?? []).some(node => node.nodeType !== Node.TEXT_NODE &&
                decorationAffectsButtons(node as Element))) {
            for (const change of relevant) {
              markExposure(change.target);
              for (const node of change.addedNodes ?? []) if (node.nodeType !== Node.TEXT_NODE) markExposure(node);
              for (const node of change.removedNodes ?? []) if (node.nodeType !== Node.TEXT_NODE) {
                const card = (change.target as Element).closest?.(thumbnailSelector);
                markExposure(card ?? node);
              }
            }
            invalidate(false, true); return;
          }
          continue;
        }
        for (const element of candidates) {
          if (element === target || target.contains(element)) checks.add(element);
        }
      }
      if (checks.size) scheduleCheck();
    }
  });
  const sizes = new ResizeObserver(() => {
    if (video) { for (const element of candidates) checks.add(element); checkGeometry(); }
    else { for (const surface of surfaces) checks.add(surface.element); scheduleCheck(); }
  });

  function refresh(): void {
    timer = undefined;
    checkTimer = false;
    if (stopped || document.hidden) return;
    const next: Surface[] = [];
    if (!video) buttonRegions = [];
    for (const target of moving.keys()) if ((target as Node).isConnected === false) moving.delete(target);
    const viewportWidth = window.innerWidth, viewportHeight = window.innerHeight;
    const allCandidates = Array.from(document.querySelectorAll<HTMLElement>(sourceSelector));
    // Use the player as identity: YouTube can hide/replace its VIDEO during ads
    // and SPA navigation while the same player and controls remain visible.
    candidates = video ? [...new Set(allCandidates.filter(isVideoSurface).map(element =>
      (element.closest?.(playerSelector) as HTMLElement | null) ?? element))] : allCandidates;
    if (video) videoGeometry.clear();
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
          !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        if (video) videoGeometry.set(element, null);
        continue;
      }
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
      if (video) videoGeometry.set(element, { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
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
      if (!video) buttonRegions.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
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
      const previousSurface = surfaces.find(surface => surface.element === element);
      const clip = [clipLeft, clipRight, clipTop, clipBottom].join('|');
      const resample = video || allExposure || !previousSurface || previousSurface.left !== rect.left ||
        previousSurface.right !== rect.right || previousSurface.top !== rect.top || previousSurface.bottom !== rect.bottom ||
        previousSurface.corners !== cornerValues.join('|') || previousSurface.clip !== clip ||
        exposureAreas.some(box => box.right > rect.left && box.left < rect.right && box.bottom > rect.top - 6 && box.top < rect.bottom);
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
        const hit = resample ? document.elementFromPoint(sample.x, sample.base + 1) : null;
        const exposed = resample ? sample.x >= clipLeft && sample.x <= clipRight && sample.base >= clipTop &&
          sample.base < clipBottom && !!hit && (hit === boxElement || boxElement.contains(hit)) : sample.exposed;
        // Occlusion and transient styles must never erase the accumulated history.
        sample.ceiling = Math.min(6, rect.height * 0.18) * profile[i];
        sample.exposed = exposed;
        visible ||= exposed;
      }
      if (!visible && !video) continue;
      history.set(element, { samples, profile });
      let outside = video && previousSurface && previousSurface.left === rect.left && previousSurface.right === rect.right &&
        previousSurface.top === rect.top && previousSurface.bottom === rect.bottom &&
        previousSurface.viewportWidth === viewportWidth && previousSurface.viewportHeight === viewportHeight
        ? previousSurface.outside : undefined;
      if (!outside) {
        outside = new Path2D();
        outside.rect(0, 0, viewportWidth, viewportHeight);
        outside.roundRect(rect.left, rect.top, rect.width, rect.height, radii);
      }
      const bounds = new Path2D();
      bounds.rect(clipLeft, clipTop, Math.max(0, clipRight - clipLeft), Math.max(0, clipBottom - clipTop));
      next.push({ element, boxElement, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        samples, profile, outside, bounds, masks: [], corners: cornerValues.join('|'), viewportWidth, viewportHeight, clip });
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
    exposureAreas = []; allExposure = false;
    dirty = false;
  }

  function invalidate(spatial = true, localExposure = false): void {
    if (stopped) return;
    if (video && !candidates.length && !surfaces.length) spatial = false;
    dirty ||= spatial;
    if (!video && !localExposure) allExposure = true;
    if (spatial) hide();
    if (timer !== undefined && checkTimer) { clearTimeout(timer); timer = undefined; checkTimer = false; }
    if (timer === undefined && !document.hidden) timer = setTimeout(refresh, 80);
  }

  function checkGeometry(): void {
    let changed = false;
    for (const element of checks) {
      const surface = surfaces.find(item => item.element === element);
      if (!element.isConnected || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        if (!video && surface) exposureAreas.push(surface);
        changed ||= video ? !!videoGeometry.get(element) : !!surface;
        continue;
      }
      const rect = (surface?.boxElement ?? element).getBoundingClientRect();
      if (video) {
        // Cache even invisible/offscreen/clipped candidates: absence of a drawn
        // surface does not mean that unchanged geometry needs a new mask.
        const previous = videoGeometry.get(element);
        changed ||= !previous || Math.abs(rect.left - previous.left) > 0.5 || Math.abs(rect.right - previous.right) > 0.5 ||
          Math.abs(rect.top - previous.top) > 0.5 || Math.abs(rect.bottom - previous.bottom) > 0.5;
        continue; // Video masks are rectangular; hover radius/colour is irrelevant.
      }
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
      const moved = !surface || Math.abs(rect.left - surface.left) > 0.5 || Math.abs(rect.right - surface.right) > 0.5 ||
        Math.abs(rect.top - surface.top) > 0.5 || Math.abs(rect.bottom - surface.bottom) > 0.5 || corners !== surface.corners;
      if (moved) { if (surface) exposureAreas.push(surface); exposureAreas.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }); }
      changed ||= moved;
    }
    checks.clear();
    if (changed) invalidate(video, !video);
  }

  function scheduleCheck(): void {
    if (timer !== undefined || document.hidden || stopped) return;
    checkTimer = true;
    timer = setTimeout(() => { timer = undefined; checkTimer = false; checkGeometry(); }, 80);
  }

  function addVideoChecks(target: EventTarget | null, includeChildren = false): void {
    const node = target as Node | null;
    if (!node) return;
    for (const element of candidates) {
      if (element === node || node.contains?.(element) || (includeChildren && element.contains(node))) checks.add(element);
    }
  }

  function decorationAffectsButtons(element: Element): boolean {
    if (element.nodeType === Node.TEXT_NODE && element.parentElement) element = element.parentElement;
    if (!element.getBoundingClientRect) return true;
    const previous = decorations.get(element);
    const visible = element.isConnected !== false && element.checkVisibility({ checkVisibilityCSS: true });
    const rect = visible ? element.getBoundingClientRect() : null;
    const style = rect ? getComputedStyle(element) : null;
    const next = rect && style ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      pointerEvents: style.pointerEvents, zIndex: style.zIndex } : null;
    decorations.set(element, next);
    if ((!previous && !next) || (previous && next && previous.left === next.left && previous.right === next.right &&
        previous.top === next.top && previous.bottom === next.bottom && previous.pointerEvents === next.pointerEvents &&
        previous.zIndex === next.zIndex)) return false;
    const overlaps = (box: Box | null | undefined) => box && buttonRegions.some(region =>
      box.right > region.left && box.left < region.right && box.bottom > region.top - 6 && box.top < region.bottom);
    return !!(overlaps(previous) || overlaps(next));
  }

  function markExposure(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) { if (node.parentElement) markExposure(node.parentElement); return; }
    const element = node as Element;
    for (const surface of surfaces) {
      if (surface.element === element || element.contains?.(surface.element)) exposureAreas.push(surface);
    }
    if (element.getBoundingClientRect && element.isConnected !== false) {
      const rect = element.getBoundingClientRect();
      exposureAreas.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    } else allExposure = true;
  }

  function visual(event: Event): void {
    if (video && event?.target && /^(transition|animation)(end|cancel)$/.test(event.type)) {
      const active = moving.get(event.target);
      active?.delete(motionKey(event));
      if (active && !active.size) moving.delete(event.target);
      if (active) invalidate(true);
    }
    if (video) addVideoChecks(event?.target ?? null, true);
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
    if (event.type === 'transitionrun' &&
        !/^(transform|translate|scale|rotate|left|right|top|bottom|width|height|min-|max-|inset|margin|padding|border.*width|flex|grid|gap|font|line-height)/
          .test((event as TransitionEvent).propertyName)) return;
    if (video && target && candidates.some(element => element === target || target.contains?.(element))) {
      if (!moving.has(target)) moving.set(target, new Set());
      moving.get(target)!.add(motionKey(event)); invalidate(true);
    }
  }

  const spatial = () => invalidate(true);
  const layout = (event: Event) => {
    if (!video) {
      const card = (event.target as Element | null)?.closest?.(thumbnailSelector);
      if (!card) { invalidate(false); return; }
      for (const element of candidates) if (card.contains(element)) checks.add(element);
      if (checks.size) scheduleCheck();
      return;
    }
    // Image loads during thumbnail hover can leave the player completely still.
    // Compare cached boxes instead of hiding the entire snow layer for 80 ms.
    // A reloaded iframe needs rediscovery (its inner document may have changed).
    if ((event.target as Element | null)?.tagName === 'IFRAME') { dirty = true; hide(); invalidate(false); return; }
    for (const element of candidates) checks.add(element);
    checkGeometry();
  };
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
      videoGeometry.clear();
      buttonRegions = []; exposureAreas = []; decorations = new WeakMap();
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
