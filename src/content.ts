import { startSnow, type SnowEngine } from './snow-engine';
import type { SnowController, SnowState } from './contracts';

(() => {
  const state = globalThis as typeof globalThis & { snowTab?: SnowController };
  if (state.snowTab) return;

  let engine: SnowEngine | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let count = 20;

  function stop(): void {
    engine?.stop();
    engine = undefined;
    canvas = undefined;
  }

  function getState(): SnowState {
    if (engine && !canvas?.isConnected) stop();
    return { enabled: !!engine, count: engine?.getTargetParticleCount() ?? count };
  }

  state.snowTab = {
    getState,
    update(update) {
      getState();
      if (update.count !== undefined) {
        count = Number.isFinite(update.count)
          ? Math.max(10, Math.min(150, Math.round(update.count / 10) * 10)) : 20;
        engine?.setParticleCount(count);
      }
      if (update.enabled === false) stop();
      if (update.enabled === true && !engine) {
        canvas = document.createElement('canvas');
        canvas.id = 'snowtab-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;pointer-events:none!important;z-index:2147483647!important;background:transparent!important;';
        document.documentElement.append(canvas);
        engine = startSnow(canvas, count);
        if (!engine) {
          canvas = undefined;
          throw new Error('Canvas 2D is unavailable');
        }
      }
      return getState();
    },
  };
})();
