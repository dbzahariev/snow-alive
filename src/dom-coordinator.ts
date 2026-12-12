import { createOcclusionCache } from './occlusion-cache';

export interface DomBatch {
  mutations: MutationRecord[];
  events: Event[];
  resized: Set<Element>;
  all: boolean;
  scrollPositionsHandled?: boolean;
  rescan?: boolean;
  exposureAll?: boolean;
  exposureAreas?: Array<{ left: number; right: number; top: number; bottom: number }>;
}

type Consumer = { read(batch: DomBatch): (() => void); targets(): Iterable<Element>; video: boolean; scroll?(batch: DomBatch): (() => void) };

/** One event source per tab. Callbacks collect signals; flush reads every cache
 * before committing any of them. No Canvas or layout writes happen here. */
export function createDomCoordinator(canvas: HTMLCanvasElement) {
  let rects = new WeakMap<Element, DOMRect>();
  let styles = new WeakMap<Element, CSSStyleDeclaration>();
  function rect(element: Element): DOMRect {
    let value = rects.get(element);
    if (!value) { value = element.getBoundingClientRect(); rects.set(element, value); }
    return value;
  }
  function style(element: Element): CSSStyleDeclaration {
    let value = styles.get(element);
    if (!value) { value = getComputedStyle(element); styles.set(element, value); }
    return value;
  }
  const occlusion = createOcclusionCache(canvas, rect);
  const flushed = new Set<() => void>();
  const consumers = new Set<Consumer>();
  let observer: MutationObserver | undefined;
  let sizes: ResizeObserver | undefined;
  let shifts: PerformanceObserver | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let batch = empty();
  let scrollQueued = false;
  const observed = new Set<Element>();
  const motion = new Map<EventTarget, Set<string>>();
  const frames = new Map<Document, MutationObserver>();
  const events = ['scroll', 'load', 'fullscreenchange', 'visibilitychange', 'transitionrun',
    'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel'];
  const buttonEvents = ['pointerover', 'pointerout', 'focusin', 'focusout'];
  const videoEvents = ['yt-navigate-finish', 'yt-player-updated'];
  const registered = new Set<string>();

  function listeners(): void {
    const needed = new Set(consumers.size ? events : []);
    if ([...consumers].some(consumer => !consumer.video)) for (const event of buttonEvents) needed.add(event);
    if ([...consumers].some(consumer => consumer.video)) for (const event of videoEvents) needed.add(event);
    for (const event of registered) if (!needed.has(event)) { document.removeEventListener(event, signal, true); registered.delete(event); }
    for (const event of needed) if (!registered.has(event)) { document.addEventListener(event, signal, { capture: true, passive: true }); registered.add(event); }
  }

  function empty(): DomBatch { return { mutations: [], events: [], resized: new Set(), all: false }; }
  function schedule(): void {
    if (timer === undefined && !document.hidden && consumers.size) timer = setTimeout(flush, motion.size ? 16 : 0);
  }
  function collect(records: MutationRecord[]): void {
    if (document.hidden) { batch = empty(); batch.all = true; batch.rescan = true; return; }
    for (const record of records) if (record.target !== canvas && !canvas.contains(record.target)) batch.mutations.push(record);
    if (batch.mutations.length) schedule();
  }
  function signal(event?: Event): void {
    if (document.hidden) {
      batch = empty(); batch.all = true; batch.rescan = true;
      if (timer !== undefined) clearTimeout(timer); timer = undefined;
      return;
    }
    if (!event || event.type === 'visibilitychange') { batch.all = true; batch.rescan = true; }
    else batch.events.push(event);
    if (event?.type === 'scroll') {
      if (!scrollQueued) {
        scrollQueued = true;
        queueMicrotask(() => {
          scrollQueued = false;
          if (document.hidden || !consumers.size) return;
          rects = new WeakMap(); styles = new WeakMap();
          occlusion.invalidate([], false);
          const positions: DomBatch = { ...empty(), events: batch.events.filter(event => event.type === 'scroll') };
          const commits = [...consumers].filter(consumer => consumer.scroll).map(consumer => consumer.scroll!(positions));
          for (const commit of commits) commit();
          batch.scrollPositionsHandled = true;
          for (const notify of flushed) notify();
        });
      }
    }
    schedule();
  }
  function connect(): void {
    observer = new MutationObserver(collect);
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded', 'role', 'type', 'href', 'src', 'open'] });
    sizes = new ResizeObserver(entries => {
      if (!entries) batch.all = true;
      else for (const entry of entries) batch.resized.add(entry.target);
      schedule();
    });
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        shifts = new PerformanceObserver(list => {
          batch.all = true;
          const entries = list?.getEntries();
          if (!entries?.length) batch.exposureAll = true;
          for (const entry of entries ?? []) {
            const sources = (entry as PerformanceEntry & { sources?: Array<{ previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }> }).sources;
            if (!sources?.length) batch.exposureAll = true;
            for (const source of sources ?? []) (batch.exposureAreas ??= []).push(source.previousRect, source.currentRect);
          }
          schedule();
        });
        shifts.observe({ type: 'layout-shift' });
      }
      catch { shifts?.disconnect(); shifts = undefined; }
    }
    listeners();
    window.addEventListener('resize', signal);
    document.fonts?.addEventListener('loadingdone', signal);
  }
  function disconnect(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined; batch = empty(); motion.clear();
    rects = new WeakMap(); styles = new WeakMap();
    occlusion.stop();
    observer?.disconnect(); sizes?.disconnect(); shifts?.disconnect();
    observer = undefined; sizes = undefined; shifts = undefined; observed.clear();
    for (const inner of frames.values()) inner.disconnect(); frames.clear();
    for (const event of registered) document.removeEventListener(event, signal, true);
    registered.clear();
    window.removeEventListener('resize', signal);
    document.fonts?.removeEventListener('loadingdone', signal);
  }
  function syncTargets(): void {
    const next = new Set<Element>(consumers.size ? [document.documentElement] : []);
    for (const consumer of consumers) for (const target of consumer.targets()) next.add(target);
    for (const target of observed) if (!next.has(target)) { sizes?.unobserve(target); observed.delete(target); }
    for (const target of next) if (!observed.has(target)) { sizes?.observe(target); observed.add(target); }
    for (const target of motion.keys()) if (![...next].some(element => element === target || (target as Node).contains?.(element))) motion.delete(target);
  }
  function flush(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (document.hidden || !consumers.size) return;
    // Only actual geometric CSS motion is sampled between its start and end.
    for (const event of batch.events) {
      if (!/^(transition|animation)/.test(event.type)) continue;
      const target = event.target;
      if (!target || ![...consumers].some(consumer => [...consumer.targets()].some(element => element === target || (target as Node).contains?.(element)))) continue;
      const animation = event.type.startsWith('animation');
      const key = animation ? `a:${(event as AnimationEvent).animationName}` : `t:${(event as TransitionEvent).propertyName}`;
      if (event.type === 'animationstart' || (event.type === 'transitionrun' &&
          /^(transform|translate|scale|rotate|left|right|top|bottom|width|height|min-|max-|inset|margin|padding|border.*width|flex|grid|gap|font|line-height)/.test((event as TransitionEvent).propertyName))) {
        if (!motion.has(target)) motion.set(target, new Set()); motion.get(target)!.add(key);
      } else if (/^(transition|animation)(end|cancel)$/.test(event.type)) {
        motion.get(target)?.delete(key); if (!motion.get(target)?.size) motion.delete(target);
      }
    }
    for (const target of motion.keys()) {
      if (!(target as Node).isConnected) { motion.delete(target); continue; }
      batch.events.push({ type: 'geometry-motion', target } as Event);
    }
    if (!batch.all && !batch.mutations.length && !batch.events.length && !batch.resized.size) return;
    const current = batch; batch = empty();
    rects = new WeakMap(); styles = new WeakMap();
    occlusion.invalidate(current.mutations, !!current.rescan);
    const commits = [...consumers].map(consumer => consumer.read(current));
    for (const commit of commits) commit();
    syncTargets();
    for (const notify of flushed) notify();
    if (motion.size) schedule();
  }
  return {
    onFlush(notify: () => void) { flushed.add(notify); return () => { flushed.delete(notify); }; },
    flush,
    rect,
    style,
    exposure: occlusion.test,
    notifyGeometry() { for (const notify of flushed) notify(); },
    subscribe(consumer: Consumer) {
      consumers.add(consumer); if (!observer) connect(); else listeners(); batch.all = true; schedule();
      return () => { consumers.delete(consumer); if (!consumers.size) disconnect(); else { listeners(); syncTargets(); } };
    },
    // Same-origin iframe discovery is enabled only by the video consumer.
    watchFrames(documents: Iterable<Document>) {
      const live = new Set(documents);
      for (const [doc, inner] of frames) if (!live.has(doc)) { inner.disconnect(); frames.delete(doc); }
      for (const doc of live) if (!frames.has(doc)) {
        const inner = new MutationObserver(() => { batch.all = true; schedule(); });
        inner.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] }); frames.set(doc, inner);
      }
    },
    stop: disconnect,
  };
}

export type DomCoordinator = ReturnType<typeof createDomCoordinator>;
