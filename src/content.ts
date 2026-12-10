import { startSnow } from './snow-engine';

(() => {
  const canvasId = 'snowtab-canvas';
  if (document.getElementById(canvasId)) return;
  const canvas = document.createElement('canvas');
  canvas.id = canvasId;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;pointer-events:none!important;z-index:2147483647!important;background:transparent!important;';
  document.documentElement.append(canvas);
  startSnow(canvas);
})();
