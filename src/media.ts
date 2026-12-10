/** Recognize embeds from the parent document; never bypass cross-origin access. */
export function isVideoSurface(element: HTMLElement): boolean {
  if (element.tagName === 'VIDEO' || element.matches?.('#movie_player,.html5-video-player')) return true;
  if (element.tagName !== 'IFRAME') return false;
  const frame = element as HTMLIFrameElement;
  try {
    const url = new URL(frame.src || '', document.baseURI);
    if (((url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com') ||
          url.hostname === 'youtube-nocookie.com' || url.hostname.endsWith('.youtube-nocookie.com')) &&
         url.pathname.startsWith('/embed/')) ||
        (url.hostname === 'player.vimeo.com' && url.pathname.startsWith('/video/'))) return true;
  } catch { /* Invalid/empty source; same-origin inspection may still work. */ }
  try { return !!frame.contentDocument?.querySelector('video'); }
  catch { return false; }
}
