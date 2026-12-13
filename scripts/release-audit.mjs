import assert from 'node:assert/strict';
import {readFile,readdir,stat,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join,relative} from 'node:path';
const base='v0.8.2',version='1.0.0',root=process.cwd();
const baseline=path=>execFileSync('git',['show',`${base}:${path}`],{encoding:'utf8'}).replaceAll('\r\n','\n');
const normalize=text=>text.replaceAll('\r\n','\n');
const manifest=JSON.parse(await readFile('dist/manifest.json','utf8')),old=JSON.parse(baseline('public/manifest.json'));
assert.equal(manifest.manifest_version,3);assert.equal(manifest.version,version);assert.equal(manifest.name,'SnowAlive');
assert.deepEqual(manifest.permissions,['activeTab','scripting','storage']);assert.equal(manifest.host_permissions,undefined);assert.equal(manifest.content_scripts,undefined);
assert.equal(manifest.optional_permissions,undefined);assert.equal(manifest.optional_host_permissions,undefined);
assert.equal(manifest.background.type,'module');assert.equal(manifest.key,old.key);assert.equal(manifest.minimum_chrome_version,'133');
assert.ok(manifest.description.length<=132);assert.equal(manifest.action.default_title,`SnowAlive v${version}`);
assert.equal(manifest.content_security_policy.extension_pages,"script-src 'self'; worker-src 'self'; object-src 'self';");
const metadata=m=>{const c=structuredClone(m);delete c.version;delete c.name;delete c.action.default_icon;delete c.action.default_title;delete c.icons;return c;};
assert.deepEqual(metadata(manifest),metadata(old),'approved manifest behavior preserved');
assert.equal(normalize(await readFile('popup.html','utf8')),baseline('popup.html').replaceAll('v0.8.2','v1.0.0').replaceAll('SnowTab','SnowAlive'),'popup layout and controls unchanged');
const sources=execFileSync('git',['ls-tree','-r','--name-only',base,'src'],{encoding:'utf8'}).trim().split(/\r?\n/);
for(const path of sources)assert.equal(normalize(await readFile(path,'utf8')),path==='src/popup.ts'?baseline(path).replaceAll('SnowTab','SnowAlive'):baseline(path),`${path}: approved runtime behavior unchanged`);
const extensionId=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
async function walk(dir){const result=[];for(const entry of await readdir(dir,{withFileTypes:true})){const path=join(dir,entry.name);if(entry.isDirectory())result.push(...await walk(path));else result.push(path);}return result;}
const allowed=/^(manifest\.json|background\.js|content\.js|popup\.html|popup\.js|snow-host\.html|snow-host\.js|snow-worker\.js|assets\/popup-[\w-]+\.css|icons\/icon(?:16|32|48|128)\.png)$/;
const files=[];let operationalLogs=0;
for(const path of (await walk('dist')).sort()){
 const name=relative('dist',path).replaceAll('\\','/');assert.match(name,allowed,`unexpected production resource: ${name}`);
 const data=await readFile(path);files.push({path:name,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
 if(name.endsWith('.js')||name.endsWith('.html')||name.endsWith('.css')){
  const text=data.toString('utf8');
  assert.ok(!/sourceMappingURL|dustProbe|benchmark-step|renderedFrames|buttonLayerFrames|['"]inspect['"]|inspect:|['"]stats['"]|console\.(?:log|debug|info|trace|table|time)\s*\(/.test(text),`${name}: diagnostic code/log`);
  assert.ok(!/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|eval)\s*\(|new\s+Function\b|https?:\/\//.test(text),`${name}: network/remote execution primitive`);
  operationalLogs+=(text.match(/console\.(?:warn|error)\s*\(/g)??[]).length;
 }
}
for(const path of ['manifest.json','background.js','content.js','popup.html','popup.js','snow-host.html','snow-host.js','snow-worker.js'])assert.ok(files.some(f=>f.path===path),`required ${path}`);
for(const path of Object.values(manifest.icons??{}))assert.ok(files.some(f=>f.path===path),`icon exists: ${path}`);
const expectedIcons=Object.fromEntries([16,32,48,128].map(n=>[String(n),`icons/icon${n}.png`]));
assert.deepEqual(manifest.icons,expectedIcons);assert.deepEqual(manifest.action.default_icon,expectedIcons);
for(const n of [16,32,48,128]){
 const data=await readFile(`dist/icons/icon${n}.png`);
 assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(data.readUInt32BE(16),n);assert.equal(data.readUInt32BE(20),n);
 assert.deepEqual(data,await readFile(`icons/icon${n}.png`),'approved PNG copied without modification');
}
const icon128=manifest.icons['128'];
const result={version,baseCommit:execFileSync('git',['rev-parse',`${base}^{commit}`],{encoding:'utf8'}).trim(),extensionId,manifestV3:true,permissions:manifest.permissions,
 runtimeSourceFilesUnchanged:sources.length-1,popupSourceChangedOnlyProductName:true,popupUnchangedExceptBrandAndVersion:true,diagnosticsAbsent:true,sourceMapsAbsent:true,externalNetworkPrimitivesAbsent:true,remoteCodeAbsent:true,
 operationalLocalWarningErrors:operationalLogs,icon128Present:!!icon128,approvedPngIconsVerified:true,files,totalBytes:files.reduce((sum,f)=>sum+f.bytes,0)};
await writeFile('docs/v1.0.0-build-audit.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
