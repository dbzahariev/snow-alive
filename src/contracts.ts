export interface SnowOptions {
  accumulationSpeed: number;
  buttonSnow: boolean;
  videoProtection: boolean;
  fullscreenSnow: boolean;
  realisticSnow: boolean;
  winterScenery: boolean;
  interactiveTrees: boolean;
  autoBlizzard: boolean;
  dynamicWeather: boolean;
  snowDust: boolean;
}

export interface BlizzardStatus { stage:number; remaining:number; duration:number; progress:number }

export interface SnowState extends SnowOptions {
  blizzardStatus?: BlizzardStatus;
  enabled: boolean;
  blizzardActive: boolean;
  count: number;
}

export interface SnowUpdate {
  accumulationSpeed?: number;
  buttonSnow?: boolean;
  videoProtection?: boolean;
  fullscreenSnow?: boolean;
  realisticSnow?: boolean;
  winterScenery?: boolean;
  interactiveTrees?: boolean;
  autoBlizzard?: boolean;
  dynamicWeather?: boolean;
  snowDust?: boolean;
  triggerBlizzard?: boolean;
  enabled?: boolean;
  count?: number;
}

export interface SnowController {
  getState(): SnowState;
  update(update: SnowUpdate): SnowState;
}

export interface SnowRequest extends SnowUpdate {
  type: 'snowtab:get' | 'snowtab:update';
  tabId: number;
}

export type SnowResponse = { ok: true; state: SnowState } | { ok: false; error: string };
