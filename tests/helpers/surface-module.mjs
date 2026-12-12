import { readFileSync } from 'node:fs';
import { transformWithOxc } from 'vite';

const stripExports = code => code.replace(/export\s+(?=function)/g, '').replace(/export\s*\{[^}]*\};?/g, '');
const media = await transformWithOxc(readFileSync(new URL('../../src/media.ts', import.meta.url), 'utf8'), 'media.ts');
const surface = await transformWithOxc(readFileSync(new URL('../../src/button-snow.ts', import.meta.url), 'utf8'), 'button-snow.ts');
const coordinator = await transformWithOxc(readFileSync(new URL('../../src/dom-coordinator.ts', import.meta.url), 'utf8'), 'dom-coordinator.ts');
const occlusion = await transformWithOxc(readFileSync(new URL('../../src/occlusion-cache.ts', import.meta.url), 'utf8'), 'occlusion-cache.ts');
export const occlusionCode = stripExports(occlusion.code);
const renderer = await transformWithOxc(readFileSync(new URL('../../src/surface-renderer.ts', import.meta.url), 'utf8'), 'surface-renderer.ts');
export const surfaceCode = stripExports(media.code) + '\n' + occlusionCode + '\n' + stripExports(coordinator.code)
  .replace(/import\s*\{[^}]*createOcclusionCache[^}]*\}\s*from\s*['"][^'"]+['"];?/, '') + '\n' + stripExports(surface.code)
  .replace(/import\s*\{[^}]*createDomCoordinator[^}]*\}\s*from\s*['"][^'"]+['"];?/, '')
  .replace(/import\s*\{[^}]*isVideoSurface[^}]*\}\s*from\s*['"][^'"]+['"];?/, '');

// Exercise DOM geometry and the worker renderer together for existing surface contracts.
export const combinedSurfaceCode = surfaceCode + '\nconst createSurfaceRenderer = ' + '(function(){' + stripExports(renderer.code) + ';return createSurfaceRenderer;})()' + `
const geometryFactory = createButtonSnow;
createButtonSnow = (...args) => {
 const geometry = geometryFactory(...args), render = createSurfaceRenderer(args[1]);
 let previous;
 const sync = () => { const data = geometry.snapshot(); const key = JSON.stringify(data); if (key !== previous) {render.update(data); previous = key;} };
 return { ...geometry,
 land(...args) {sync();return render.land(...args);},
 draw(...args) {sync();return render.draw(...args);},
 freeze(...args) {sync();return render.freeze(...args);},
 erode(...args) {sync();return render.erode(...args);},
 protect(...args) {sync();return render.protect(...args);},
 stop() {geometry.stop();render.stop();}
 };
};`;
