export interface OcclusionBox { left: number; right: number; top: number; bottom: number }
interface Entry extends OcclusionBox { node: Node }
const cellSize = 128;

/** Broad phase only: a possible occluder always falls back to native hit testing.
 * Rectangles never decide that an overlapping element actually occludes snow. */
export function createOcclusionCache(canvas: HTMLCanvasElement, readRect = (element: Element) => element.getBoundingClientRect()) {
  let elements: Set<Element> | undefined;
  let dirty = true;
  let safe = false;
  let pending: MutationRecord[] = [];
  const cells = new Map<number, Entry[]>();
  const overlaps = (a: OcclusionBox, b: OcclusionBox) => a.right >= b.left && a.left <= b.right && a.bottom >= b.top && a.top <= b.bottom;
  const key = (x: number, y: number) => y * 65536 + x;
  function reset(): void { dirty = true; elements = undefined; pending = []; cells.clear(); }
  function build(): void {
    dirty = false; cells.clear(); safe = false;
    // Unknown stylesheets, generated content and shadow trees can paint outside
    // their host's DOM rect. Preserve exact existing behavior in those cases.
    if (!document.createRange || !document.styleSheets) return;
    try {
      const generated = (rules: CSSRuleList): boolean => Array.from(rules).some(rule =>
        /::|:(before|after|first-letter|first-line|marker)\b|:has\(/i.test(rule.cssText) ||
        ('styleSheet' in rule && (!(rule as CSSImportRule).styleSheet || generated((rule as CSSImportRule).styleSheet!.cssRules))) ||
        ('cssRules' in rule && generated((rule as CSSGroupingRule).cssRules)));
      for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets ?? []]) if (generated(sheet.cssRules)) return;
      elements ??= new Set(Array.from(document.querySelectorAll('*')).filter(element => element !== canvas));
      for (const record of pending) for (const node of record.addedNodes ?? []) if (node.nodeType === 1 && node !== canvas) {
        elements.add(node as Element);
        for (const element of (node as Element).querySelectorAll('*')) if (element !== canvas) elements.add(element);
      }
      pending = [];
      for (const element of elements) if (!element.isConnected) elements.delete(element);
      if ([...elements].some(element => element.shadowRoot || element.localName?.includes('-') || ['SLOT', 'SVG', 'svg', 'LI', 'SUMMARY'].includes(element.tagName))) return;
      const width = window.innerWidth, height = window.innerHeight;
      const put = (node: Node, rect: DOMRect) => {
        if (rect.width <= 0 || rect.height <= 0 || rect.right < 0 || rect.bottom < 0 || rect.left > width || rect.top > height) return;
        const entry = { node, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        for (let y = Math.max(0, Math.floor(rect.top / cellSize)); y <= Math.floor(Math.min(height, rect.bottom) / cellSize); y++) {
          for (let x = Math.max(0, Math.floor(rect.left / cellSize)); x <= Math.floor(Math.min(width, rect.right) / cellSize); x++) {
            const index = key(x, y); let bucket = cells.get(index);
            if (!bucket) { bucket = []; cells.set(index, bucket); } bucket.push(entry);
          }
        }
      };
      const range = document.createRange();
      for (const element of elements) {
        if (!element.isConnected) continue;
        put(element, readRect(element));
        // Text may overflow a parent's border box. Include its actual fragments.
        for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
          range.selectNode(node);
          if (range.getBoundingClientRect) put(node, range.getBoundingClientRect());
          else for (const rect of range.getClientRects()) put(node, rect);
        }
      }
      safe = true;
    } catch { cells.clear(); /* Exact fallback for inaccessible/unsupported DOM. */ }
  }
  return {
    invalidate(records: MutationRecord[], rescan = false) {
      dirty = true;
      if (rescan || pending.length + records.length > 512) { elements = undefined; pending = []; }
      if (!elements) return;
      pending.push(...records);
    },
    test(element: Element, band: OcclusionBox, pointerEvents?: string): (x: number, y: number) => boolean {
      const exact = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y);
        return !!hit && (hit === element || element.contains(hit));
      };
      if (dirty) build();
      if (!safe || pointerEvents === 'none') return exact;
      const blockers = new Set<Entry>();
      for (let y = Math.max(0, Math.floor(band.top / cellSize)); y <= Math.floor(Math.min(window.innerHeight, band.bottom) / cellSize); y++) {
        for (let x = Math.max(0, Math.floor(band.left / cellSize)); x <= Math.floor(Math.min(window.innerWidth, band.right) / cellSize); x++) {
          for (const entry of cells.get(key(x, y)) ?? []) if (overlaps(entry, band) && entry.node !== element &&
            !element.contains(entry.node) && !entry.node.contains(element)) blockers.add(entry);
        }
      }
      const possible = [...blockers];
      return (x, y) => possible.some(box => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) ? exact(x, y) : true;
    },
    stop: reset,
  };
}
