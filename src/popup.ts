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
let tabId: number;
let revision = 0;
let confirmedRevision = 0;
let confirmed: SnowState = { accumulationSpeed: 1, enabled: false, count: 20, buttonSnow: true, videoProtection: true, fullscreenSnow: false, realisticSnow: false, winterScenery: false, interactiveTrees: false };

function render(state: SnowState): void {
  accumulationSpeed.value = String(state.accumulationSpeed);
  accumulationValue.value = `${state.accumulationSpeed.toFixed(1)}×`;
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
  const response: SnowResponse = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error ?? 'SnowTab не отговаря.');
  return response.state;
}

async function update(): Promise<void> {
  const current = ++revision;
  value.value = count.value;
  accumulationValue.value = `${accumulationSpeed.valueAsNumber.toFixed(1)}×`;
  try {
    const state = await request({ type: 'snowtab:update', tabId,
      accumulationSpeed: accumulationSpeed.valueAsNumber, enabled: enabled.checked, count: count.valueAsNumber,
      interactiveTrees: interactiveTrees.checked, winterScenery: winterScenery.checked, realisticSnow: realisticSnow.checked, buttonSnow: buttonSnow.checked, videoProtection: !videoSnow.checked, fullscreenSnow: fullscreenSnow.checked });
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

accumulationSpeed.addEventListener('input', () => { void update(); });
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
