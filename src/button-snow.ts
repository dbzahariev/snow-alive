// Serializable geometry only: no Canvas context or raster drawing on the page thread.
class GeometryPath {
 commands: [string, unknown[]][] = [];
 rect(...args: unknown[]) { this.commands.push(['rect', args]); }
 roundRect(...args: unknown[]) { this.commands.push(['roundRect', args]); }
}
let nextIdentity = 0;
const identities = new WeakMap<HTMLElement, number>();
function identity(element: HTMLElement): number {
 let id = identities.get(element); if (id === undefined) { id = ++nextIdentity; identities.set(element, id); } return id;
}
import { isVideoSurface } from './media';
import { createDomCoordinator, type DomCoordinator, type DomBatch } from './dom-coordinator';

interface Sample {
  x: number;
  base: number;
  ceiling: number;
  target: number;
  depth: number;
  exposed: boolean;
  occlusionExposed?: boolean;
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
// Player controls never receive button accumulation, regardless of video/fullscreen preferences.
const playerControlsSelector = playerSelector + ',.vjs-control-bar,.plyr__controls,.jw-controls,.mejs__controls,.mejs-controls,.shaka-controls-container,media-controller';
const thumbnailSelector = 'yt-lockup-view-model,ytd-compact-video-renderer,ytd-rich-grid-media,ytd-rich-item-renderer';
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
export function createButtonSnow(canvas: HTMLCanvasElement, video = false, shared?: DomCoordinator) {
  const coordinator = shared ?? createDomCoordinator(canvas);
  let surfaces: Surface[] = [];
  let history = new WeakMap<HTMLElement, { samples: Sample[]; profile: number[] }>();
  let stopped = false;
  let revision = 0;
  const exposureQueue = new Map<HTMLElement, Surface>();
  let exposureTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleExposure(): void {
    if (exposureTimer !== undefined || !exposureQueue.size || stopped || document.hidden) return;
    exposureTimer = setTimeout(checkExposure, 16);
  }
  function checkExposure(): void {
    exposureTimer = undefined;
    if (stopped || document.hidden) return;
    // One contour per task: never put all native hit tests back on the scroll path.
    const entry = exposureQueue.entries().next().value;
    if (!entry) return;
    const [element, surface] = entry;
    exposureQueue.delete(element);
    if (element.isConnected && cache.get(element) === surface) {
      const [left, right, top, bottom] = surface.clip.split('|').map(Number);
      // Exact native checks avoid rebuilding a page-wide occlusion index in a background task.
      const exposure = (x: number, y: number): boolean => {
        const hit = document.elementFromPoint(x, y);
        return !!hit && (hit === surface.boxElement || surface.boxElement.contains(hit));
      };
      let changed = false;
      for (const sample of surface.samples) {
        const inside = sample.x >= left && sample.x <= right && sample.base >= top && sample.base < bottom;
        const occlusionExposed = inside && exposure(sample.x, sample.base + 1);
        changed ||= sample.exposed !== occlusionExposed;
        sample.occlusionExposed = occlusionExposed;
        sample.exposed = occlusionExposed;
      }
      if (changed) { revision++; coordinator.notifyGeometry(); }
    }
    scheduleExposure();
  }
  let initial = true;
  let candidates: HTMLElement[] = [];
  const sources = new Set<HTMLElement>();
  const affected = new Set<HTMLElement>();
  const cache = new Map<HTMLElement, Surface | null>();
  const recognized = new WeakMap<HTMLElement, boolean>();
  type Box = { left: number; right: number; top: number; bottom: number };
  let buttonRegions: Box[] = [];
  let exposureAreas: Box[] = [];
  let allExposure = true;
  let decorations = new WeakMap<Element, (Box & { pointerEvents: string; zIndex: string }) | null>();
  const sourceSelector = video ? 'video,iframe,#movie_player,.html5-video-player' : selector;

  function discover(node: Node): void {
    const element = node as HTMLElement;
    if (element.matches?.(sourceSelector)) sources.add(element);
    for (const found of element.querySelectorAll?.<HTMLElement>(sourceSelector) ?? []) sources.add(found);
  }
  function dependencies(node: Node | null): void {
    if (!node) return;
    for (const element of candidates) if (node === element || node.contains?.(element)) affected.add(element);
  }
  function read(batch: DomBatch): () => void {
    if (stopped) return () => {};
    if (!video && batch.scrollPositionsHandled && !batch.all && !batch.mutations.length && !batch.resized.size &&
        batch.events.every(event => event.type === 'scroll')) return () => {};
    if (!initial && video && !batch.all && !batch.mutations.length && !batch.resized.size &&
        batch.events.every(event => ['pointerover', 'pointerout', 'focusin', 'focusout'].includes(event.type))) return () => {};
    const before = new Set(sources);
    if (initial || batch.rescan) {
      sources.clear();
      for (const element of document.querySelectorAll<HTMLElement>(sourceSelector)) sources.add(element);
    }
    for (const record of batch.mutations) {
      for (const node of record.addedNodes ?? []) discover(node);
      if (record.type === 'attributes' && ['role', 'type', 'href', 'src', 'class'].includes(record.attributeName ?? '')) {
        const element = record.target as HTMLElement;
        if (element.matches?.(sourceSelector)) sources.add(element);
      }
    }
    for (const element of sources) if (!element.isConnected || !element.matches?.(sourceSelector) &&
        !(video && ['VIDEO', 'IFRAME'].includes(element.tagName))) sources.delete(element);
    // Normalize VIDEO to its stable player identity, retaining histories during replacement.
    candidates = video ? [...new Set([...sources].filter(element => {
      if (!recognized.has(element) || batch.all || batch.events.some(event => event.type === 'load' && event.target === element) ||
          batch.mutations.some(record => record.target === element && record.attributeName === 'src')) recognized.set(element, isVideoSurface(element));
      return recognized.get(element);
    }).map(element =>
      (element.closest?.(playerSelector) as HTMLElement | null) ?? element))] : [...sources];
    const live = new Set(candidates);
    for (const element of cache.keys()) if (!live.has(element)) cache.delete(element);
    for (const element of candidates) if (!cache.has(element)) affected.add(element);
    if (video) for (const element of sources) if (!before.has(element)) dependencies((element.closest?.(playerSelector) as HTMLElement | null) ?? element);
    if (batch.all || initial) for (const element of candidates) affected.add(element);
    if (!video && (initial || batch.rescan || batch.exposureAll)) allExposure = true;
    if (!video && batch.exposureAreas) exposureAreas.push(...batch.exposureAreas);
    for (const target of batch.resized) {
      if (target === document.documentElement) for (const element of candidates) affected.add(element);
      else dependencies(target);
    }
    for (const record of batch.mutations) {
      dependencies(record.target);
      if (!video) {
        const target = record.target as Element;
        if (target === document.documentElement && record.type === 'attributes') allExposure = true;
        const decorative = target.closest?.(playerSelector + ',' + thumbnailSelector) &&
          ((record.type === 'attributes' && ['class', 'style', 'src'].includes(record.attributeName ?? '')) ||
            (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(node => node.nodeType === Node.TEXT_NODE)));
        const dependency = candidates.some(element => element === target || target.contains?.(element));
        if (!decorative && !dependency && (decorationAffectsButtons(target) ||
            [...record.addedNodes ?? []].some(node => decorationAffectsButtons(node as Element)))) {
          markExposure(record.target);
          for (const node of record.addedNodes ?? []) markExposure(node);
          for (const node of record.removedNodes ?? []) markExposure(target.closest?.(thumbnailSelector) ?? node);
        }
      }
    }
    for (const event of batch.events) {
      const target = event.target as Element | null;
      if (['resize', 'scroll', 'fullscreenchange', 'loadingdone', 'yt-navigate-finish', 'yt-player-updated'].includes(event.type)) {
        for (const element of candidates) affected.add(element);
        allExposure = true;
      } else if (['pointerover', 'pointerout', 'focusin', 'focusout'].includes(event.type)) {
        if (!video) { const control = target?.closest?.(selector) as HTMLElement; if (control) affected.add(control); }
      } else if (event.type === 'load') {
        // Loads can move layout without changing the player's own style.
        const card = !video && target?.closest?.(thumbnailSelector);
        if (card) dependencies(card);
        else for (const element of candidates) affected.add(element);
      } else if (event.type === 'geometry-motion' || /^(transition|animation)(end|cancel)$/.test(event.type)) dependencies(target);
    }
    if (!video) for (const element of affected) {
      const old = cache.get(element);
      if (old && (!element.isConnected || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))) exposureAreas.push(old);
    }
    if (!video && allExposure) for (const element of candidates) affected.add(element);
    if (!video && exposureAreas.length) for (const element of candidates) {
      const surface = cache.get(element);
      if (surface && exposureAreas.some(box => box.right > surface.left && box.left < surface.right && box.bottom > surface.top - 6 && box.top < surface.bottom)) affected.add(element);
    }
    const topologyChanged = surfaces.some(surface => !live.has(surface.element)) || [...sources].some(element => !before.has(element));
    const frameReloaded = video && batch.events.some(event => event.type === 'load' && (event.target as Element | null)?.tagName === 'IFRAME');
    if (!initial && !affected.size && !topologyChanged && !frameReloaded) return () => {};
    const next = refresh(!video && !initial);
    initial = false; affected.clear(); exposureAreas = []; allExposure = false;
    return () => { if (!stopped) { surfaces = next; revision++; } };
  }

  function refresh(deferExposure = false): Surface[] {
    const next: Surface[] = [];
    if (!video) buttonRegions = [];
    const viewportWidth = window.innerWidth, viewportHeight = window.innerHeight;
    if (video) {
      const documents: Document[] = [];
      for (const element of sources) if (element.tagName === 'IFRAME') {
        try { const doc = (element as HTMLIFrameElement).contentDocument; if (doc?.documentElement) documents.push(doc); } catch { /* Cross origin: outer bounds only. */ }
      }
      coordinator.watchFrames(documents);
    }
    for (const element of candidates) {
      if (!video && next.length >= maxSurfaces) break;
      const previousSurface = cache.get(element);
      if (!affected.has(element) && cache.has(element)) {
        if (previousSurface) { next.push(previousSurface); if (!video) buttonRegions.push(previousSurface); }
        continue;
      }
      cache.set(element, null);
      if (!video && element.closest?.(playerControlsSelector)) {
        history.delete(element); exposureQueue.delete(element); continue;
      }
      if (!element.isConnected || element === canvas) continue;
      const boxElement = video ? (element.closest?.(playerSelector) as HTMLElement | null) ?? element : element;
      const rect = coordinator.rect(boxElement);
      if (rect.width < 8 || rect.height < 8 || (!video && rect.height > 200) || rect.top >= viewportHeight ||
          rect.bottom <= 0 || rect.right <= 0 || rect.left >= viewportWidth) continue;
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const style = coordinator.style(element);
      if (element.matches('a[href]') && element.getAttribute('role') !== 'button' &&
          (style.display === 'inline' ||
           (style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) === 0))) continue;
      // Rectangles cannot reliably describe rotated/skewed button contours.
      if (!video && style.transform !== 'none') {
        const transform = new DOMMatrixReadOnly(style.transform);
        if (!transform.is2D || Math.abs(transform.b) > 0.001 || Math.abs(transform.c) > 0.001 ||
            transform.a <= 0 || transform.d <= 0) continue;
      }
      let clipLeft = 0, clipRight = viewportWidth, clipTop = 0, clipBottom = viewportHeight;
      const roundedVideo = video && [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius].some(radius => parseFloat(radius) > 0);
      let exactExposure = roundedVideo || !!style.clipPath && style.clipPath !== 'none' || !!style.maskImage && style.maskImage !== 'none' || !!style.clip && style.clip !== 'auto';
      for (let parent = boxElement.parentElement; parent; parent = parent.parentElement) {
        // Root overflow (and BODY overflow propagated by a visible-overflow root)
        // clips to the viewport, NOT to their DOM rect. YouTube's BODY is 0px high.
        if (parent === document.documentElement) continue;
        if (parent === document.body) {
          const root = coordinator.style(document.documentElement);
          if (root.overflowX === 'visible' && root.overflowY === 'visible') continue;
        }
        const parentStyle = coordinator.style(parent);
        exactExposure ||= !!parentStyle.clipPath && parentStyle.clipPath !== 'none' || !!parentStyle.maskImage && parentStyle.maskImage !== 'none';
        exactExposure ||= !!parentStyle.transform && parentStyle.transform !== 'none' || !!parentStyle.clip && parentStyle.clip !== 'auto';
        const clipX = /hidden|clip|auto|scroll/.test(parentStyle.overflowX);
        const clipY = /hidden|clip|auto|scroll/.test(parentStyle.overflowY);
        if (clipX || clipY) {
          exactExposure ||= [parentStyle.borderTopLeftRadius, parentStyle.borderTopRightRadius,
            parentStyle.borderBottomLeftRadius, parentStyle.borderBottomRightRadius].some(radius => parseFloat(radius) > 0);
          const box = coordinator.rect(parent);
          if (clipX) { clipLeft = Math.max(clipLeft, box.left); clipRight = Math.min(clipRight, box.right); }
          if (clipY) { clipTop = Math.max(clipTop, box.top); clipBottom = Math.min(clipBottom, box.bottom); }
        }
      }
      if ((!video && rect.top < clipTop) || rect.bottom <= clipTop || rect.top >= clipBottom || rect.right <= clipLeft || rect.left >= clipRight) continue;
      if (!video) buttonRegions.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
      const scaleX = rect.width / (element.offsetWidth || rect.width);
      const scaleY = rect.height / (element.offsetHeight || rect.height);
      const cornerValues = video ? ['0px', '0px', '0px', '0px'] : [style.borderTopLeftRadius, style.borderTopRightRadius,
        style.borderBottomRightRadius, style.borderBottomLeftRadius];
      const radii = cornerValues
        .map(value => corner(value, rect.width, rect.height, scaleX, scaleY));
      if (video) for (const radius of radii) { radius.x = 0; radius.y = 0; }
      const [tl, tr, br, bl] = radii;
      const factor = Math.min(1, rect.width / ((tl.x + tr.x) || 1), rect.width / ((bl.x + br.x) || 1),
        rect.height / ((tl.y + bl.y) || 1), rect.height / ((tr.y + br.y) || 1));
      for (const radius of radii) { radius.x *= factor; radius.y *= factor; }
      const previous = history.get(element);
      const clip = [clipLeft, clipRight, clipTop, clipBottom].join('|');
      const resample = allExposure || !previousSurface || previousSurface.left !== rect.left ||
        previousSurface.right !== rect.right || previousSurface.top !== rect.top || previousSurface.bottom !== rect.bottom ||
        previousSurface.corners !== cornerValues.join('|') || previousSurface.clip !== clip ||
        exposureAreas.some(box => box.right > rect.left && box.left < rect.right && box.bottom > rect.top - 6 && box.top < rect.bottom);
      if (!resample && previousSurface && previousSurface.viewportWidth === viewportWidth && previousSurface.viewportHeight === viewportHeight) {
        cache.set(element, previousSurface); next.push(previousSurface); continue;
      }
      const profile = previous?.profile ?? createProfile();
      const samples: Sample[] = previous?.samples ?? Array.from({ length: sampleCount }, () =>
        ({ x: 0, base: 0, ceiling: 0, target: 0, depth: 0, exposed: false }));
      let visible = false;
      const exposure = resample && !deferExposure ? coordinator.exposure(boxElement, { left: rect.left, right: rect.right,
        top: rect.top - 0.5, bottom: rect.top + Math.max(tl.y, tr.y) + 1 }, exactExposure ? 'none' : style.pointerEvents) : undefined;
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
        const inside = sample.x >= clipLeft && sample.x <= clipRight && sample.base >= clipTop && sample.base < clipBottom;
        if (resample && !deferExposure) sample.occlusionExposed = inside && exposure!(sample.x, sample.base + 1);
        const exposed = resample ? inside && (sample.occlusionExposed ?? sample.exposed) : sample.exposed;
        // Occlusion and transient styles must never erase the accumulated history.
        sample.ceiling = Math.min(6, rect.height * 0.18) * profile[i];
        sample.exposed = exposed;
        visible ||= exposed;
      }
      history.set(element, { samples, profile });
      let outside = previousSurface && previousSurface.corners === cornerValues.join('|') && previousSurface.left === rect.left && previousSurface.right === rect.right &&
        previousSurface.top === rect.top && previousSurface.bottom === rect.bottom &&
        previousSurface.viewportWidth === viewportWidth && previousSurface.viewportHeight === viewportHeight
        ? previousSurface.outside : undefined;
      if (!outside) {
        outside = new GeometryPath() as unknown as Path2D;
        outside.rect(0, 0, viewportWidth, viewportHeight);
        outside.roundRect(rect.left, rect.top, rect.width, rect.height, radii);
      }
      const bounds = new GeometryPath() as unknown as Path2D;
      bounds.rect(clipLeft, clipTop, Math.max(0, clipRight - clipLeft), Math.max(0, clipBottom - clipTop));
      const unchanged = previousSurface && previousSurface.left === rect.left && previousSurface.right === rect.right &&
        previousSurface.top === rect.top && previousSurface.bottom === rect.bottom && previousSurface.clip === clip &&
        previousSurface.corners === cornerValues.join('|') && previousSurface.viewportWidth === viewportWidth && previousSurface.viewportHeight === viewportHeight;
      const surface: Surface = unchanged ? previousSurface : { element, boxElement, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        samples, profile, outside, bounds, masks: [], corners: cornerValues.join('|'), viewportWidth, viewportHeight, clip };
      if (resample) surface.settled = undefined;
      if (deferExposure) exposureQueue.set(element, surface);
      else exposureQueue.delete(element);
      cache.set(element, surface); next.push(surface);
    }
    if (deferExposure) scheduleExposure();
    const changed = next.length !== surfaces.length || next.some(surface => !surfaces.includes(surface));
    if (!changed) return surfaces;
    for (const surface of next) {
      // Intersect exterior masks to protect both this button and nearby controls.
      surface.masks = next.filter(other => other.right >= surface.left && other.left <= surface.right &&
        other.bottom >= surface.top - 6 && other.top <= surface.bottom).map(other => other.outside);
    }
    return next.sort((a, b) => a.top - b.top);
  }

  function decorationAffectsButtons(element: Element): boolean {
    if (element.nodeType === Node.TEXT_NODE && element.parentElement) element = element.parentElement;
    if (!element.getBoundingClientRect) return true;
    const previous = decorations.get(element);
    const visible = element.isConnected !== false && element.checkVisibility({ checkVisibilityCSS: true });
    const rect = visible ? coordinator.rect(element) : null;
    const style = rect ? coordinator.style(element) : null;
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
    if (typeof element.getBoundingClientRect === 'function' && element.isConnected !== false) {
      const rect = coordinator.rect(element);
      exposureAreas.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    } else allExposure = true;
  }

  const unsubscribe = coordinator.subscribe({ read, video,
    ...(!video ? { scroll: (batch: DomBatch) => initial ? () => {} : read(batch) } : {}), targets: () => surfaces.flatMap(surface => [surface.element, surface.boxElement]) });
  if (!shared) coordinator.flush();

  return {
    revision: () => revision,
    snapshot() {
      return surfaces.map(surface => ({
        id: identity(surface.element), left: surface.left, right: surface.right, top: surface.top, bottom: surface.bottom,
        samples: surface.samples.map(sample => ({ ...sample })),
        outside: (surface.outside as unknown as GeometryPath).commands,
        bounds: (surface.bounds as unknown as GeometryPath).commands,
        masks: surface.masks.map(mask => (mask as unknown as GeometryPath).commands),
      }));
    },
    stop(): void {
      stopped = true;
      if (exposureTimer !== undefined) clearTimeout(exposureTimer);
      exposureTimer = undefined; exposureQueue.clear();
      unsubscribe();
      if (video) coordinator.watchFrames([]);
      if (!shared) coordinator.stop();
      sources.clear(); affected.clear(); cache.clear(); candidates = [];
      history = new WeakMap();
      buttonRegions = []; exposureAreas = []; decorations = new WeakMap();
      surfaces = [];
    },
  };
}
