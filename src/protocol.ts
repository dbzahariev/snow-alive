export interface Viewport {
  width: number;
  height: number;
  ratio: number;
}

export type WorkerCommand =
  | ({ type: 'init'; canvas: OffscreenCanvas; visible: boolean } & Viewport)
  | ({ type: 'resize' } & Viewport)
  | { type: 'visibility'; visible: boolean }
  | { type: 'dispose' };

export type HostCommand =
  | ({ type: 'init'; visible: boolean } & Viewport)
  | ({ type: 'resize' } & Viewport)
  | { type: 'visibility'; visible: boolean }
  | { type: 'dispose' };

export function isViewport(value: Viewport): boolean {
  return Number.isFinite(value.width) && value.width > 0
    && Number.isFinite(value.height) && value.height > 0
    && Number.isFinite(value.ratio) && value.ratio > 0;
}
