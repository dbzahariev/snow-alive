import type { SnowController, SnowRequest, SnowResponse, SnowState, SnowUpdate } from './contracts';

// Chrome serializes this function into the tab's isolated world: no runtime imports.
function controlPage(update?: SnowUpdate): SnowState | null {
  const controller = (globalThis as typeof globalThis & { snowTab?: SnowController }).snowTab;
  return controller ? (update ? controller.update(update) : controller.getState()) : null;
}

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 10 && value <= 150 && value % 10 === 0;
}

function validSpeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10 && Math.abs(value*10-Math.round(value*10)) < 1e-8;
}

async function handle(request: SnowRequest): Promise<SnowResponse> {
  try {
    const saved = await chrome.storage.local.get({ particleCount: 20, accumulationSpeed: 1, buttonSnow: true, videoProtection: true, fullscreenSnow: false, realisticSnow: false, winterScenery: false, interactiveTrees: false, autoBlizzard: false, dynamicWeather: false, snowDust: false });
    const preferred = validCount(saved.particleCount) ? saved.particleCount : 20;
    const options = { accumulationSpeed: validSpeed(saved.accumulationSpeed) ? saved.accumulationSpeed : 1, buttonSnow: typeof saved.buttonSnow === 'boolean' ? saved.buttonSnow : true,
      videoProtection: typeof saved.videoProtection === 'boolean' ? saved.videoProtection : true,
      snowDust: typeof saved.snowDust === 'boolean' ? saved.snowDust : false,
      dynamicWeather: typeof saved.dynamicWeather === 'boolean' ? saved.dynamicWeather : false,
      autoBlizzard: typeof saved.autoBlizzard === 'boolean' ? saved.autoBlizzard : false,
      interactiveTrees: typeof saved.interactiveTrees === 'boolean' ? saved.interactiveTrees : false,
      winterScenery: typeof saved.winterScenery === 'boolean' ? saved.winterScenery : false,
      realisticSnow: typeof saved.realisticSnow === 'boolean' ? saved.realisticSnow : false,
      fullscreenSnow: typeof saved.fullscreenSnow === 'boolean' ? saved.fullscreenSnow : false };
    const target = { tabId: request.tabId };
    let [result] = await chrome.scripting.executeScript({ target, func: controlPage });
    if (!result?.result) {
      await chrome.scripting.executeScript({ target, files: ['content.js'] });
    }
    if (request.type === 'snowtab:update') {
      if (request.accumulationSpeed !== undefined) options.accumulationSpeed = request.accumulationSpeed;
      if (request.buttonSnow !== undefined) options.buttonSnow = request.buttonSnow;
      if (request.videoProtection !== undefined) options.videoProtection = request.videoProtection;
      if (request.snowDust !== undefined) options.snowDust = request.snowDust;
      if (request.dynamicWeather !== undefined) options.dynamicWeather = request.dynamicWeather;
      if (request.autoBlizzard !== undefined) options.autoBlizzard = request.autoBlizzard;
      if (request.interactiveTrees !== undefined) options.interactiveTrees = request.interactiveTrees;
      if (request.winterScenery !== undefined) options.winterScenery = request.winterScenery;
      if (request.realisticSnow !== undefined) options.realisticSnow = request.realisticSnow;
      if (request.fullscreenSnow !== undefined) options.fullscreenSnow = request.fullscreenSnow;
      await chrome.storage.local.set(options);
      if (request.count !== undefined) {
        await chrome.storage.local.set({ particleCount: request.count });
      }
      [result] = await chrome.scripting.executeScript({ target, func: controlPage,
        args: [{ triggerBlizzard: request.triggerBlizzard, enabled: request.enabled, count: request.count, ...options }] });
    } else {
      [result] = await chrome.scripting.executeScript({ target, func: controlPage, args: [options] });
    }
    const state = result?.result;
    if (!state) throw new Error('SnowTab controller is unavailable');
    return { ok: true, state: { ...state,
      count: request.type === 'snowtab:get' && !state.enabled ? preferred : state.count } };
  } catch (error) {
    console.warn('SnowTab could not update this tab.', error);
    return { ok: false, error: 'SnowTab не е достъпен на тази страница.' };
  }
}

// Keep requests ordered even when the slider moves rapidly or the popup closes.
const pending = new Map<number, Promise<unknown>>();
const blizzardReservations=new Set<number>();
chrome.runtime.onMessage.addListener((request: SnowRequest, sender, sendResponse) => {
  const notification=request as unknown as {type:string;state?:SnowState};
  if(sender.id===chrome.runtime.id && notification?.type==='snowtab:blizzard-state' && sender.tab?.id!==undefined){
    if(notification.state?.blizzardActive)blizzardReservations.add(sender.tab.id);
    else blizzardReservations.delete(sender.tab.id);
    return false;
  }
  if (sender.id !== chrome.runtime.id || !request ||
      !['snowtab:get', 'snowtab:update'].includes(request.type) ||
      !Number.isInteger(request.tabId) || request.tabId < 0 ||
      (request.accumulationSpeed !== undefined && !validSpeed(request.accumulationSpeed)) ||
      (request.count !== undefined && !validCount(request.count)) ||
      (request.buttonSnow !== undefined && typeof request.buttonSnow !== 'boolean') ||
      (request.videoProtection !== undefined && typeof request.videoProtection !== 'boolean') ||
      (request.fullscreenSnow !== undefined && typeof request.fullscreenSnow !== 'boolean') ||
      (request.snowDust !== undefined && typeof request.snowDust !== 'boolean') ||
      (request.dynamicWeather !== undefined && typeof request.dynamicWeather !== 'boolean') ||
      (request.autoBlizzard !== undefined && typeof request.autoBlizzard !== 'boolean') ||
      (request.triggerBlizzard !== undefined && typeof request.triggerBlizzard !== 'boolean') ||
      (request.interactiveTrees !== undefined && typeof request.interactiveTrees !== 'boolean') ||
      (request.winterScenery !== undefined && typeof request.winterScenery !== 'boolean') ||
      (request.realisticSnow !== undefined && typeof request.realisticSnow !== 'boolean') ||
      (request.enabled !== undefined && typeof request.enabled !== 'boolean')) return false;

  if(request.triggerBlizzard){
    if(blizzardReservations.has(request.tabId)){sendResponse({ok:false,error:'Blizzard already active'});return false;}
    blizzardReservations.add(request.tabId);
  }
  const previous = pending.get(request.tabId) ?? Promise.resolve();
  const task = previous.then(() => handle(request)).then(response=>{
    if(!response.ok || !response.state.blizzardActive)blizzardReservations.delete(request.tabId);
    sendResponse(response);
  });
  pending.set(request.tabId, task);
  void task.finally(() => {
    if (pending.get(request.tabId) === task) pending.delete(request.tabId);
  });
  return true;
});
