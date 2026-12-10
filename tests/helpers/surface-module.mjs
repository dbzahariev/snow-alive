import { readFileSync } from 'node:fs';
import { transformWithOxc } from 'vite';

const stripExports = code => code.replace(/export\s+(?=function)/g, '').replace(/export\s*\{[^}]*\};?/g, '');
const media = await transformWithOxc(readFileSync(new URL('../../src/media.ts', import.meta.url), 'utf8'), 'media.ts');
const surface = await transformWithOxc(readFileSync(new URL('../../src/button-snow.ts', import.meta.url), 'utf8'), 'button-snow.ts');
const coordinator = await transformWithOxc(readFileSync(new URL('../../src/dom-coordinator.ts', import.meta.url), 'utf8'), 'dom-coordinator.ts');
const occlusion = await transformWithOxc(readFileSync(new URL('../../src/occlusion-cache.ts', import.meta.url), 'utf8'), 'occlusion-cache.ts');
export const occlusionCode = stripExports(occlusion.code);
export const surfaceCode = stripExports(media.code) + '\n' + occlusionCode + '\n' + stripExports(coordinator.code)
  .replace(/import\s*\{[^}]*createOcclusionCache[^}]*\}\s*from\s*['"][^'"]+['"];?/, '') + '\n' + stripExports(surface.code)
  .replace(/import\s*\{[^}]*createDomCoordinator[^}]*\}\s*from\s*['"][^'"]+['"];?/, '')
  .replace(/import\s*\{[^}]*isVideoSurface[^}]*\}\s*from\s*['"][^'"]+['"];?/, '');
