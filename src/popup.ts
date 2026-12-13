import './popup.css';
import type { SnowRequest, SnowResponse, SnowState } from './contracts';

const enabled = document.querySelector<HTMLInputElement>('#enabled')!;
const count = document.querySelector<HTMLInputElement>('#count')!;
const value = document.querySelector<HTMLOutputElement>('#count-value')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const buttonSnow = document.querySelector<HTMLInputElement>('#button-snow')!;
// Keep the stored protection preference compatible; the UI expresses its inverse.
const videoSnow = document.querySelector<HTMLInputElement>('#video-snow')!;
const fullscreenSnow = document.querySelector<HTMLInputElement>('#fullscreen-snow')!;
const realisticSnow = document.querySelector<HTMLInputElement>('#realistic-snow')!;
const winterScenery = document.querySelector<HTMLInputElement>('#winter-scenery')!;
const accumulationSpeed = document.querySelector<HTMLInputElement>('#accumulation-speed')!;
const accumulationValue = document.querySelector<HTMLOutputElement>('#accumulation-value')!;
const interactiveTrees = document.querySelector<HTMLInputElement>('#interactive-trees')!;
const snowDust = document.querySelector<HTMLInputElement>('#snow-dust')!;
const dynamicWeather = document.querySelector<HTMLInputElement>('#dynamic-weather')!;
const autoBlizzard = document.querySelector<HTMLInputElement>('#auto-blizzard')!;
const blizzardButton = document.querySelector<HTMLButtonElement>('#blizzard')!;
const blizzardInfo=document.querySelector<HTMLDivElement>('#blizzard-info')!;
const blizzardStage=document.querySelector<HTMLParagraphElement>('#blizzard-stage')!;
const blizzardTime=document.querySelector<HTMLParagraphElement>('#blizzard-time')!;
const blizzardProgress=document.querySelector<HTMLProgressElement>('#blizzard-progress')!;
let blizzardPending=false;
let blizzardRevision=0;
let tabId: number;
let revision = 0;
let confirmedRevision = 0;
let confirmed: SnowState = { blizzardActive:false, autoBlizzard:false, dynamicWeather:false, snowDust:false, accumulationSpeed: 1, enabled: false, count: 20, buttonSnow: true, videoProtection: true, fullscreenSnow: false, realisticSnow: false, winterScenery: false, interactiveTrees: false };

function renderBlizzard(state: SnowState): void {
  const stage=state.blizzardStatus;
  blizzardInfo.hidden=!state.blizzardActive || !stage;
  if(stage){
    const names=["\u0423\u0441\u0438\u043b\u0432\u0430\u043d\u0435 \u043d\u0430 \u0432\u044f\u0442\u044a\u0440\u0430", "\u0421\u0438\u043b\u0435\u043d \u0445\u043e\u0440\u0438\u0437\u043e\u043d\u0442\u0430\u043b\u0435\u043d \u0441\u043d\u0435\u0433\u043e\u0432\u0430\u043b\u0435\u0436", "\u0418\u0437\u0434\u0443\u0445\u0432\u0430\u043d\u0435 \u043d\u0430 \u043d\u0430\u0442\u0440\u0443\u043f\u0430\u043d\u0438\u044f \u0441\u043d\u044f\u0433", "\u0423\u0442\u0438\u0445\u0432\u0430\u043d\u0435 \u043d\u0430 \u0432\u044f\u0442\u044a\u0440\u0430"];
    blizzardStage.textContent=`Етап ${stage.stage}/4 — ${names[stage.stage-1]}`;
    blizzardTime.textContent=`Остават ${Math.ceil(stage.remaining*10)/10} сек.`;
    blizzardProgress.value=stage.progress;
  }
  blizzardButton.disabled = !state.enabled || state.blizzardActive || blizzardPending;
  blizzardButton.textContent = state.blizzardActive || blizzardPending ? 'Виелица в ход…' : 'Предизвикай виелица';
}

function render(state: SnowState): void {
  renderBlizzard(state);
  accumulationSpeed.value = String(state.accumulationSpeed);
  accumulationValue.value = `${state.accumulationSpeed.toFixed(1)}×`;
  snowDust.checked = state.snowDust;
  dynamicWeather.checked = state.dynamicWeather;
  autoBlizzard.checked = state.autoBlizzard;

  enabled.checked = state.enabled;
  interactiveTrees.checked = state.interactiveTrees;
  winterScenery.checked = state.winterScenery;
  realisticSnow.checked = state.realisticSnow;
  buttonSnow.checked = state.buttonSnow;
  videoSnow.checked = !state.videoProtection;
  fullscreenSnow.checked = state.fullscreenSnow;
  count.value = String(state.count);
  value.value = String(state.count);
  status.textContent = state.enabled ? 'Включен в този таб' : 'Изключен в този таб';
}

async function request(message: SnowRequest): Promise<SnowState> {
  const before=blizzardRevision;
  const response: SnowResponse = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error ?? 'SnowAlive не отговаря.');
  return before===blizzardRevision ? response.state : {...response.state,blizzardActive:confirmed.blizzardActive,blizzardStatus:confirmed.blizzardStatus};
}

async function update(): Promise<void> {
  const current = ++revision;
  value.value = count.value;
  accumulationValue.value = `${accumulationSpeed.valueAsNumber.toFixed(1)}×`;
  try {
    const state = await request({ type: 'snowtab:update', tabId,
      accumulationSpeed: accumulationSpeed.valueAsNumber, enabled: enabled.checked, count: count.valueAsNumber,
      snowDust:snowDust.checked, dynamicWeather:dynamicWeather.checked, autoBlizzard:autoBlizzard.checked, interactiveTrees: interactiveTrees.checked, winterScenery: winterScenery.checked, realisticSnow: realisticSnow.checked, buttonSnow: buttonSnow.checked, videoProtection: !videoSnow.checked, fullscreenSnow: fullscreenSnow.checked });
    if (current > confirmedRevision) {
      confirmed = state;
      confirmedRevision = current;
    }
    if (current === revision) render(state);
  } catch (error) {
    if (current === revision) {
      render(confirmed);
      status.textContent = error instanceof Error ? error.message : 'Възникна грешка.';
    }
  }
}

snowDust.addEventListener('change', () => {void update();});
dynamicWeather.addEventListener('change', () => {void update();});
autoBlizzard.addEventListener('change', () => {void update();});
blizzardButton.addEventListener('click', async()=>{
  if(blizzardButton.disabled || blizzardPending || confirmed.blizzardActive)return;
  blizzardPending=true;render(confirmed);
  try {confirmed=await request({type:'snowtab:update',tabId,triggerBlizzard:true});}
  catch(error){status.textContent=String(error);}
  finally {blizzardPending=false;render(confirmed);}
});
chrome.runtime.onMessage?.addListener((message,sender)=>{
  if(message?.type==='snowtab:blizzard-state' && sender.tab?.id===tabId){
    blizzardRevision++;
    confirmed={...confirmed,blizzardStatus:message.state.blizzardStatus,blizzardActive:message.state.blizzardActive,enabled:message.state.enabled};renderBlizzard(confirmed);
  }
});
accumulationSpeed.addEventListener('input' , () => { void update(); });
interactiveTrees.addEventListener('change', () => { void update(); });
winterScenery.addEventListener('change', () => { void update(); });
realisticSnow.addEventListener('change', () => { void update(); });
enabled.addEventListener('change', () => { void update(); });
count.addEventListener('input', () => { void update(); });
buttonSnow.addEventListener('change', () => { void update(); });
videoSnow.addEventListener('change', () => { void update(); });
fullscreenSnow.addEventListener('change', () => { void update(); });

void (async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) throw new Error('Няма активен таб.');
    tabId = tab.id;
    confirmed = await request({ type: 'snowtab:get', tabId });
    render(confirmed);
    enabled.disabled = false;
    autoBlizzard.disabled = false;
    dynamicWeather.disabled = false;
    snowDust.disabled = false;
    interactiveTrees.disabled = false;
    accumulationSpeed.disabled = false;
    winterScenery.disabled = false;
    realisticSnow.disabled = false;
    count.disabled = false;
    buttonSnow.disabled = false;
    videoSnow.disabled = false;
    fullscreenSnow.disabled = false;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Възникна грешка.';
  }
})();
