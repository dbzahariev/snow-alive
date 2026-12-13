import { startSnow, type SnowEngine } from './snow-client';
import type { SnowController, SnowState, SnowOptions } from './contracts';

(() => {
  const state = globalThis as typeof globalThis & { snowTab?: SnowController };
  if (state.snowTab) return;

  let engine: SnowEngine | undefined;
  let canvas: HTMLIFrameElement | undefined;
  let count = 20;
  const options: SnowOptions = { accumulationSpeed: 1, buttonSnow: true, videoProtection: true, fullscreenSnow: false, realisticSnow: false, winterScenery: false, interactiveTrees: false, autoBlizzard: false, dynamicWeather: false, snowDust: false };

  function settingsChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
    if (area !== 'local') return;
    for (const key of ['buttonSnow', 'videoProtection', 'fullscreenSnow', 'realisticSnow', 'winterScenery', 'interactiveTrees', 'autoBlizzard', 'dynamicWeather', 'snowDust'] as const) {
      if (typeof changes[key]?.newValue === 'boolean') options[key] = changes[key].newValue;
    }
    if (typeof changes.accumulationSpeed?.newValue === 'number') options.accumulationSpeed = Math.max(0,Math.min(10,Math.round(changes.accumulationSpeed.newValue*10)/10));
    engine?.setOptions(options);
  }

  function stop(): void {
    engine?.stop();
    chrome.storage.onChanged.removeListener(settingsChanged);
    engine = undefined;
    canvas = undefined;
  }

  function getState(): SnowState {
    if (engine && !canvas?.isConnected) stop();
    return { blizzardStatus:engine?.getBlizzardStatus(), blizzardActive:engine?.isBlizzardActive() ?? false, enabled: !!engine, count: engine?.getTargetParticleCount() ?? count, ...options };
  }

  state.snowTab = {
    getState,
    update(update) {
      getState();
      if (typeof update.accumulationSpeed === 'number' && Number.isFinite(update.accumulationSpeed)) options.accumulationSpeed = Math.max(0,Math.min(10,Math.round(update.accumulationSpeed*10)/10));
      if (typeof update.buttonSnow === 'boolean') options.buttonSnow = update.buttonSnow;
      if (typeof update.videoProtection === 'boolean') options.videoProtection = update.videoProtection;
      if (typeof update.snowDust === 'boolean') options.snowDust = update.snowDust;
      if (typeof update.dynamicWeather === 'boolean') options.dynamicWeather = update.dynamicWeather;
      if (typeof update.autoBlizzard === 'boolean') options.autoBlizzard = update.autoBlizzard;
      if (typeof update.interactiveTrees === 'boolean') options.interactiveTrees = update.interactiveTrees;
      if (typeof update.winterScenery === 'boolean') options.winterScenery = update.winterScenery;
      if (typeof update.realisticSnow === 'boolean') options.realisticSnow = update.realisticSnow;
      if (typeof update.fullscreenSnow === 'boolean') options.fullscreenSnow = update.fullscreenSnow;
      engine?.setOptions(options);
      if (update.count !== undefined) {
        count = Number.isFinite(update.count)
          ? Math.max(10, Math.min(150, Math.round(update.count / 10) * 10)) : 20;
        engine?.setParticleCount(count);
      }
      if (update.enabled === false) stop();
      if (update.enabled === true && !engine) {
        canvas = document.createElement('iframe');
        canvas.title = 'SnowTab snowfall';
        canvas.tabIndex = -1;
        canvas.id = 'snowtab-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;pointer-events:none!important;z-index:2147483647!important;background:transparent!important;border:0!important;';
        document.documentElement.append(canvas);
        engine = startSnow(canvas, count, options, () => { void chrome.runtime.sendMessage({type:'snowtab:blizzard-state',state:getState()}).catch(()=>{}); });
        if (!engine) {
          canvas = undefined;
          throw new Error('Canvas 2D is unavailable');
        }
        chrome.storage.onChanged.addListener(settingsChanged);
      }
      if(update.triggerBlizzard) engine?.triggerBlizzard();
      return getState();
    },
  };
})();
