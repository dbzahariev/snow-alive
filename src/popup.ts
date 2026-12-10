import './popup.css';
import type { SnowRequest, SnowResponse, SnowState } from './contracts';

const enabled = document.querySelector<HTMLInputElement>('#enabled')!;
const count = document.querySelector<HTMLInputElement>('#count')!;
const value = document.querySelector<HTMLOutputElement>('#count-value')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
let tabId: number;
let revision = 0;
let confirmedRevision = 0;
let confirmed: SnowState = { enabled: false, count: 20 };

function render(state: SnowState): void {
  enabled.checked = state.enabled;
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
  try {
    const state = await request({ type: 'snowtab:update', tabId,
      enabled: enabled.checked, count: count.valueAsNumber });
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

enabled.addEventListener('change', () => { void update(); });
count.addEventListener('input', () => { void update(); });

void (async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) throw new Error('Няма активен таб.');
    tabId = tab.id;
    confirmed = await request({ type: 'snowtab:get', tabId });
    render(confirmed);
    enabled.disabled = false;
    count.disabled = false;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Възникна грешка.';
  }
})();
