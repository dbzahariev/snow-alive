# SnowTab TEST ? v0.0.2 Worker experiment

Diagnostic worktree: `C:\projects\snow-tab-test`, branch `diagnostic`,
based on `7f39803`. Production SnowTab and tag v0.0.10 are unaffected.

## Run

```powershell
npm.cmd ci
npm.cmd run build
```

Build includes separate TypeScript checks for DOM code and Worker code.
In Chrome, reload **SnowTab TEST** at `chrome://extensions`, reload the
test page and click its extension icon. Load unpacked path:
`C:\projects\snow-tab-test\dist`.

Name and public manifest key are preserved. Extension ID:
`ajajpaofijkpgcjpnhhaephlijcnhiid`.

## Execution

- Content script creates one transparent, pointer-events:none extension iframe.
  It only manages sizing, visibility, navigation lifecycle and startup errors.
- `snow-host.html` owns the HTML canvas, transfers it using
  `transferControlToOffscreen()`, then starts the packaged module
  `snow-worker.js` from its own extension origin.
- `src/snow-engine.ts` runs exclusively as a dedicated Worker. It creates all
  150 particles, calculates movement and draws directly into OffscreenCanvas 2D.
- Original v0.0.2 radius (1?4 CSS px), opacity (0.3?0.9), speed (25?90 CSS px/s),
  random positions, vertical movement, bottom respawn and 0.1s delta clamp remain.
- Worker requestAnimationFrame runs at the available browser refresh rate.
  There is no 60 FPS gate, wind, accumulation, video protection or new settings.
- Visibility messages cancel the Worker animation and reset its time origin.
  Navigation destroys the host and Worker. Host cleanup terminates the Worker
  unconditionally; cached-page restoration mounts a fresh host.
- There is **no main-thread physics or drawing fallback**. Unsupported APIs,
  Worker errors or startup failure stop the experiment and report a console error.

## Manifest V3

Permissions remain `activeTab` and `scripting`.
Only `snow-host.html` is web-accessible to HTTP/HTTPS sites; this is a resource
declaration, not an additional permission. Worker and host scripts are packaged
extension resources. The extension CSP permits only local scripts and Workers:
`script-src 'self'; worker-src 'self'; object-src 'self'`.
No remote code, eval or blob Worker is used. The extension-origin host avoids
creating a cross-origin Worker from a website content script.

References:
- https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- https://developer.chrome.com/docs/extensions/reference/manifest/web-accessible-resources

## Short functional checks

```powershell
node scripts/check-worker-physics.mjs
node scripts/check-worker-chrome.mjs
```

Chrome test uses an isolated disposable profile under ignored `.worker-check/`;
it installs the actual built MV3 extension using DevTools, clicks its action,
attaches to the real dedicated Worker, verifies its scope/URL and counts actual
OffscreenCanvas 2D calls: 150 arcs/fills per rendered frame. It also checks
duplicate prevention, click-through, resize and navigation teardown.
The page has restrictive `worker-src 'none'; frame-src 'none'` CSP, confirming
that the packaged extension host and Worker start in this configuration.

The inspected Chrome page remains visible under DevTools in this environment.
Pause/resume is therefore checked through controlled `visibilitychange` in the
real isolated content-script world, across the host and Worker. Native tab
switching without DevTools remains a manual check.

The deterministic physics check compares drawing calls with the original
`7f39803` engine at the same random seed, including resize, DPR, pause/resume
and respawn. It also checks cleanup and failure without fallback.

These are functional checks, not a performance benchmark. Visual smoothness on
YouTube and real tab switching remain for manual approval. Do not enable both
SnowTab versions on the same test page when comparing them.
