import { startSnow } from './snow-engine';

(() => {
  // Content scripts share this isolated world only within their own tab/frame.
  const state = globalThis as typeof globalThis & { snowTabStop?: () => void };
  if (state.snowTabStop) {
    state.snowTabStop();
    delete state.snowTabStop;
    return;
  }
  const canvasId = 'snowtab-canvas';
  const canvas = document.createElement('canvas');
  canvas.id = canvasId;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;pointer-events:none!important;z-index:2147483647!important;background:transparent!important;';
  document.documentElement.append(canvas);
  state.snowTabStop = startSnow(canvas);
})();
