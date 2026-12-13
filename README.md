# SnowAlive v1.0.0 RELEASE

*Watch winter come alive.*

[GitHub repository](https://github.com/dbzahariev/snow-alive) · [Website and privacy policy](https://dbzahariev.github.io/snow-alive/)

For the existing local checkout, see the [folder rename procedure](docs/local-folder-rename.md).

SnowAlive is a Manifest V3 Chrome extension that adds the approved decorative winter scene to the active HTTP/HTTPS tab. Version 1.0.0 preserves the functionality, rendering, physics and defaults approved in v0.8.2. It is a release-preparation change, not a new effect or visual correction.

## Features and architecture

- Classic round flakes or cached realistic six-arm flakes with individual rotation and spatial tumbling.
- 10-150 snowfall particles, a 0.0x-10.0x accumulation multiplier and a maximum 60 FPS animation gate. Existing flakes and accumulated snow survive live setting changes.
- Ground snow, button accumulation with natural shedding from moving controls, optional drifts and a winter asphalt road, interactive snowy trees, a four-phase blizzard, dynamic winter weather and opt-in horizontal ground snow dust.
- Snow dust has its own reusable 96-slot pool and cached grain sprite. It is visual only, follows wind and actual ground cover, and leaves asphalt clear.
- One dedicated Worker per active tab, inside one extension iframe, and two OffscreenCanvas layers (snowfall/scene and button snow). Page coordinates are cached by the shared DOM coordinator. No main-thread rendering fallback.
- Hidden tabs pause animation. Resuming discards hidden time rather than fast-forwarding. Stopping releases the Worker, observers, listeners and canvases.
- Clicking a tree shakes off its snow; clicks outside trees and ordinary page scrolling remain available. Snowfall is opt-in per tab and ends on page reload.

## Unchanged defaults

| Setting | Default |
| --- | --- |
| Snowfall in a tab | OFF |
| Intensity | 20 particles (10-150, step 10) |
| Accumulation speed | 1.0x (0.0x-10.0x, step 0.1) |
| Button accumulation | ON |
| Snowfall over video | OFF (stored videoProtection=true) |
| Snowfall in fullscreen | OFF |
| Realistic flakes | OFF |
| Drifts and road | OFF |
| Interactive trees | OFF |
| Automatic blizzard | OFF |
| Dynamic winter weather | OFF |
| Snow dust | OFF |

Preferences remain in chrome.storage.local with the existing names and values. The enabled state and live simulation are not persisted. Fullscreen ON takes priority over video protection; exiting restores the saved video preference. Player controls never receive button snow. Other active tabs receive live option changes, while particle-count changes retain their established per-tab behavior.

## Install and develop

Requires Chrome 133 or newer and a supported Node/npm installation for development.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
```

Load `dist/` through chrome://extensions > Developer mode > Load unpacked. Reload the extension and the test page after an update. Chrome blocks injection into restricted pages such as chrome:// pages and the Chrome Web Store.

`npm.cmd test` creates a **test-mode** build containing inspection snapshots, then runs the automated suite. `npm.cmd run build` performs TypeScript checks and replaces it with the clean **production** build. Always run the production build last before packaging. Historical diagnostic scripts that inspect Worker state require the test build; they are not shipped.

The release ZIP contains production files only, with manifest.json at its root. See [release preparation and validation](docs/v1.0.0-release.md) for the exact artifact, checksum, checks and store-listing prerequisites. No upload, publication or v1.0.0 release tag is performed by preparing the package.

## Permissions and privacy

Only `activeTab`, `scripting` and `storage` are requested. There are no persistent host permissions, automatic content scripts, analytics, accounts, remote assets or remote executable code. The extension initiates no external network requests. Supported video embed addresses are recognized locally; they are not fetched by SnowAlive.

Page geometry, CSS properties, text-node presence/geometry and tree-click coordinates are processed locally to place and protect effects. They are not saved as browsing records or sent to a server. Only user preferences are persisted locally. See the [privacy audit](docs/v1.0.0-privacy-audit.md) for precise findings and limitations; it is input for the publisher's future privacy policy, not an already published policy.

## Release scope

The approved v0.8.2 release tag is the functional baseline. v1.0.0 changes version metadata, documentation and release packaging, and removes test-only inspection endpoints from production bundles. Existing local warning/error messages remain for actual startup/control failures; no per-frame/debug logging is shipped. Historical test screenshots, measurements, scripts and reports remain in the repository but are excluded from the ZIP.

The approved SnowAlive name and PNG icons replace the former SnowTab branding. Storage identifiers, extension ID, repository and historical tags remain unchanged. No new runtime dependencies, effect rendering changes, physics changes or default-setting changes are included. Accepted visual defects are intentionally preserved.

## License and artwork

SnowAlive is licensed under the standard [PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`), without additional restrictions. The full, unchanged license text is copied from the [official PolyForm Project release](https://github.com/polyformproject/polyform-licenses/blob/1.0.0/PolyForm-Noncommercial-1.0.0.md). Third-party dependencies retain their respective licenses.

The SnowAlive logo and corresponding PNG icons were developed specifically for SnowAlive with AI assistance and approved by the project owner.

## Chrome Web Store package

Keep the original release ZIP and local manifest unchanged: their `key` preserves the local development extension ID. Generate the separate Store upload ZIP with:

```powershell
python scripts/package-store.py
# Or specify a future approved release archive:
python scripts/package-store.py releases/SnowAlive-v1.0.0.zip
```

The default source follows the version in `package.json`. The Store packager automatically removes only the top-level manifest `key`, checks that every other file is byte-identical and all remaining manifest values are unchanged, verifies ZIP integrity, and writes a separate `-store.zip` and SHA-256 file beside the source. It refuses to overwrite an existing Store package. Use the `-store.zip` for Chrome Web Store uploads; it does not change the local extension ID, source archive or release tag.
