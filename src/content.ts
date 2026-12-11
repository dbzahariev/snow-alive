import type { HostCommand } from './protocol';

(() => {
  const canvasId = 'snowtab-canvas';
  if (document.getElementById(canvasId)) return;
  const token = crypto.randomUUID();
  const origin = `chrome-extension://${chrome.runtime.id}`;
  let frame: HTMLIFrameElement | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function send(command: HostCommand): void {
    frame?.contentWindow?.postMessage({ snowtab: token, command }, origin);
  }

  function viewport() {
    return { width: window.innerWidth, height: window.innerHeight, ratio: window.devicePixelRatio || 1 };
  }

  function resize(): void { send({ type: 'resize', ...viewport() }); }
  function visibility(): void { send({ type: 'visibility', visible: !document.hidden }); }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearTimeout(timeout);
    window.removeEventListener('resize', resize);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', visibility);
    send({ type: 'dispose' });
    frame?.remove(); // Destroy the extension document and its dedicated worker as well.
    frame = undefined;
  }

  function onMessage(event: MessageEvent): void {
    if (event.source !== frame?.contentWindow || event.origin !== origin || event.data?.snowtab !== token) return;
    if (event.data.type === 'ready') {
      send({ type: 'init', ...viewport(), visible: !document.hidden });
    } else if (event.data.type === 'started') {
      clearTimeout(timeout);
      frame!.dataset.renderer = 'worker-offscreen-2d';
      console.info('SnowTab TEST: 150 particles; physics and Canvas 2D run in a dedicated Worker.');
    } else if (event.data.type === 'error') {
      console.error('SnowTab TEST stopped (no main-thread fallback):', event.data.message);
      dispose();
    }
  }

  function mount(): void {
    frame = document.createElement('iframe');
    frame.id = canvasId;
    frame.title = 'SnowTab TEST snowfall';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;width:100%!important;height:100%!important;display:block!important;pointer-events:none!important;z-index:2147483647!important;background:transparent!important;border:0!important;';
    frame.src = chrome.runtime.getURL('snow-host.html') + '#' + token;
    document.documentElement.append(frame);
    timeout = setTimeout(() => {
      console.error('SnowTab TEST: Worker startup timed out; no main-thread fallback.');
      dispose();
    }, 10000);
  }

  function onPageHide(event: PageTransitionEvent): void {
    if (!event.persisted) { dispose(); return; }
    clearTimeout(timeout);
    send({ type: 'dispose' });
    frame?.remove();
    frame = undefined;
  }

  function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted && !disposed && !frame) mount();
  }

  window.addEventListener('resize', resize);
  window.addEventListener('message', onMessage);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('visibilitychange', visibility);
  mount();
})();
