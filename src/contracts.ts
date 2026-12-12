export interface SnowOptions {
  accumulationSpeed: number;
  buttonSnow: boolean;
  videoProtection: boolean;
  fullscreenSnow: boolean;
  realisticSnow: boolean;
  winterScenery: boolean;
  interactiveTrees: boolean;
  autoBlizzard: boolean;
}

export interface SnowState extends SnowOptions {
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
