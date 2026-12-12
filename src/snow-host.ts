import type { Command } from './worker-protocol';
const token = location.hash.slice(1);
const canvas = document.querySelector<HTMLCanvasElement>('#snowfall')!;
const buttonCanvas = document.querySelector<HTMLCanvasElement>('#button-snow')!;
let worker: Worker | undefined;
let disposed = false;
const notify = (type:string, extra = {}) => parent.postMessage({snowtab:token,type,...extra}, '*');
function dispose() { disposed = true; worker?.terminate(); worker = undefined; window.removeEventListener('message', receive); canvas.remove(); buttonCanvas.remove(); }
function receive(event:MessageEvent) {
 if (disposed || event.source !== parent || event.data?.snowtab !== token) return;
 const command = event.data.command as Command;
 if (command.type === 'dispose') { dispose(); return; }
 try {
 if (command.type === 'init') {
 if (worker) return;
 worker = new Worker(chrome.runtime.getURL('snow-worker.js'), {type:'module', name:'SnowTab WORKER physics + Canvas 2D'});
 worker.onmessage = ({data}) => notify(data.type, data);
 worker.onerror = event => { notify('error', {message:event.message}); dispose(); };
 worker.onmessageerror = () => { notify('error', {message:'Worker message decoding failed'}); dispose(); };
 const offscreen = canvas.transferControlToOffscreen();
 const buttonOffscreen = buttonCanvas.transferControlToOffscreen();
 worker.postMessage({...command,canvas:offscreen,buttonCanvas:buttonOffscreen}, [offscreen,buttonOffscreen]);
 } else if (command.type === 'connect') worker?.postMessage(command, [command.port]);
 else worker?.postMessage(command);
 } catch(error) { notify('error', {message:String(error)}); dispose(); }
}
window.addEventListener('message', receive);
window.addEventListener('pagehide', dispose, {once:true});
notify('ready');
