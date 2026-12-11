import { isViewport } from './protocol';
import type { HostCommand, WorkerCommand } from './protocol';

const token = location.hash.slice(1);
const canvas = document.querySelector('canvas')!;
let worker: Worker | undefined;
let disposed = false;

function notify(type: string, extra: Record<string, unknown> = {}): void {
  parent.postMessage({ snowtab: token, type, ...extra }, '*');
}

function dispose(): void {
  if (disposed) return;
  disposed = true;
  window.removeEventListener('message', onMessage);
  window.removeEventListener('pagehide', dispose);
  if (worker) {
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    // Terminate is unconditional: cleanup does not depend on a queued worker message.
    worker.terminate();
    worker = undefined;
  }
  canvas.remove();
}

function fail(message: string): void {
  notify('error', { message });
  dispose();
}

function onMessage(event: MessageEvent): void {
  if (event.source !== parent || event.data?.snowtab !== token || disposed) return;
  const command = event.data.command as HostCommand | undefined;
  if (!command) return;
  if (command.type === 'dispose') { dispose(); return; }
  if (command.type === 'init') {
    if (worker || !isViewport(command)) return;
    try {
      if (typeof canvas.transferControlToOffscreen !== 'function') {
        throw new Error('OffscreenCanvas is unavailable; no main-thread fallback.');
      }
      worker = new Worker(chrome.runtime.getURL('snow-worker.js'), {
        type: 'module', name: 'SnowTab TEST physics + Canvas 2D',
      });
      worker.onmessage = ({ data }) => {
        if (data.type === 'started') notify('started', data);
      };
      worker.onerror = event => fail(event.message || 'Worker failed.');
      worker.onmessageerror = () => fail('Worker message could not be decoded.');
      const offscreen = canvas.transferControlToOffscreen();
      const init: WorkerCommand = { ...command, canvas: offscreen };
      worker.postMessage(init, [offscreen]);
    } catch (error) {
      fail(String(error));
    }
  } else if (command.type === 'resize') {
    if (isViewport(command)) worker?.postMessage(command satisfies WorkerCommand);
  } else if (command.type === 'visibility' && typeof command.visible === 'boolean') {
    worker?.postMessage(command satisfies WorkerCommand);
  }
}

window.addEventListener('message', onMessage);
window.addEventListener('pagehide', dispose);
notify('ready');
