export interface SnowState {
  enabled: boolean;
  count: number;
}

export interface SnowUpdate {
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
