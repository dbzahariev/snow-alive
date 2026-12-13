import type { SnowOptions } from './contracts';
export interface SurfaceSnapshot {
 id: number; left: number; right: number; top: number; bottom: number;
 samples: { x:number; base:number; ceiling:number; target:number; depth:number; exposed:boolean }[];
 outside: [string, unknown[]][]; bounds: [string, unknown[]][]; masks: [string, unknown[]][][];
}
export type Command =
 | {type:'init'; canvas:OffscreenCanvas; buttonCanvas:OffscreenCanvas; width:number; height:number; ratio:number; count:number; accumulationSpeed:number; visible:boolean; realisticSnow:boolean; winterScenery:boolean; interactiveTrees:boolean; autoBlizzard:boolean; dynamicWeather:boolean; snowDust:boolean}
 | {type:'resize'; width:number; height:number; ratio:number}
 | {type:'visibility'; visible:boolean}
 | {type:'count'; count:number}
 | {type:'accumulation'; speed:number}
 | {type:'mode'; realisticSnow:boolean}
 | {type:'scenery'; winterScenery:boolean}
 | {type:'trees'; enabled:boolean}
 | {type:'blizzard'}
 | {type:'auto-blizzard'; enabled:boolean}
 | {type:'weather'; enabled:boolean}
 | {type:'dust'; enabled:boolean}
 | {type:'shake-tree'; id:number}
 | {type:'surfaces'; buttons?:SurfaceSnapshot[]; videos?:SurfaceSnapshot[]; clearButtons?:boolean; clearVideos?:boolean}
 | {type:'connect'; port:MessagePort}
 | {type:'inspect'}
 | {type:'dispose'};
