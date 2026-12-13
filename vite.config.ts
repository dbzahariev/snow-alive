import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

// Tests inspect simulation snapshots; the store build must not expose that API.
export function releaseDiagnostics(mode:string):Plugin {
  return {name:'snowtab-release-diagnostics',enforce:'pre',transform(source,id){
    if(mode==='test')return;
    const file=id.replaceAll('\\','/').split('/').pop();
    if(!['snow-engine.ts','trees.ts','weather.ts','blizzard.ts','snow-dust.ts'].includes(file??''))return;
    let code=source;
    if(file==='snow-engine.ts'){
      code=code.replace(/    inspect: \(\) => \([\s\S]*?    setParticleCount,/, '    setParticleCount,');
      code=code.replace(/ else if \(command\.type === 'inspect'\) self\.postMessage\([^\r\n]+;/,'');
      code=code.replace(/  let (?:buttonLayerFrames|renderedFrames) = 0;[\r\n]*/g,'').replace(/    (?:buttonLayerFrames|renderedFrames)\+\+;[\r\n]*/g,'');
    }else code=code.replace(/^\s*inspect:\(\)=>[^\r\n]+(?:\r?\n|$)/m,'\n');
    if(code===source || /inspect\s*:|command\.type === 'inspect'/.test(code))throw new Error(`Release diagnostic stripping failed: ${file}`);
    return {code,map:null};
  }};
}

export default defineConfig(({mode})=>({
  plugins:[releaseDiagnostics(mode)],
  build: {
    modulePreload: { polyfill: false },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        'snow-host': fileURLToPath(new URL('./snow-host.html', import.meta.url)),
        'snow-worker': fileURLToPath(new URL('./src/snow-engine.ts', import.meta.url)),
        popup: fileURLToPath(new URL('./popup.html', import.meta.url)),
        background: fileURLToPath(new URL('./src/background.ts', import.meta.url)),
        content: fileURLToPath(new URL('./src/content.ts', import.meta.url)),
      },
      output: {
        entryFileNames: '[name].js',
      },
    },
  },
}));
