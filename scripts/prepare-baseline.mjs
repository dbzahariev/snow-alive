import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'vite';

// Node 24; use the approved v0.0.5 code without modifying the working tree.
const revision = '83ad1a6';
const read = path => execFileSync('git', ['show', `${revision}:${path}`], { encoding: 'utf8' });
const engine = read('src/snow-engine.ts').replace('export function', 'function');
const content = read('src/content.ts').replace("import { startSnow } from './snow-engine';", '');
await mkdir('.benchmark', { recursive: true });
await writeFile('.benchmark/baseline.js', stripTypeScriptTypes(engine + '\n' + content));
await build({ configFile: false, publicDir: false, build: {
  outDir: '.benchmark/dist',
  rollupOptions: { input: '.benchmark/baseline.js', output: { entryFileNames: 'baseline.js' } },
} });
