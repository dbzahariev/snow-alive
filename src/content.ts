(() => {
  const messageId = 'snowtab-v001-message';
  document.getElementById(messageId)?.remove();

  const host = document.createElement('div');
  host.id = messageId;
  host.style.cssText =
    'all:initial!important;position:fixed!important;top:20px!important;right:20px!important;z-index:2147483647!important;pointer-events:none!important;';

  const shadow = host.attachShadow({ mode: 'closed' });
  const message = document.createElement('div');
  message.textContent = 'SnowTab v0.0.1 — OK';
  message.setAttribute('role', 'status');
  message.style.cssText =
    'padding:14px 20px;border-radius:10px;background:#172033;color:#fff;font:600 16px/1.5 system-ui,sans-serif;box-shadow:0 4px 20px #0004;';
  shadow.append(message);
  document.documentElement.append(host);

  window.setTimeout(() => host.remove(), 3000);
})();
