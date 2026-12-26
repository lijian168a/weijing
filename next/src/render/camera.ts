/** Camera model for the next Pixi runtime (fixed 960×576 view, tile 16px, default 1.8× old close-up). */
export const VIEW_W = 960;
export const VIEW_H = 576;
export const TILE = 16;
export const CAMERA_DEFAULT_ZOOM = 1.8;
export const CAMERA_MIN_ZOOM = 1;
export const CAMERA_MAX_ZOOM = 4;

/** old `defaultZoomFor`: 96×64 → 1.8×; 320×200 → 6.0× (same relative close-up); capped at 20. */
export function defaultZoomFor(cols: number, rows: number): number {
  if (cols <= 96 && rows <= 64) return CAMERA_DEFAULT_ZOOM; // small/standard maps keep the 1.8× close-up
  return Math.min(20, CAMERA_DEFAULT_ZOOM * Math.max(cols / 96, rows / 64));
}

/** old `maxZoomFor`: at least 4×; large maps get defaultZoom × 2.2. */
export function maxZoomFor(cols: number, rows: number): number {
  return Math.max(CAMERA_MAX_ZOOM, defaultZoomFor(cols, rows) * 2.2);
}

export interface CameraState { zoom: number; cx: number; cy: number }

export interface CameraTransform {
  scale: number; zoom: number; cx: number; cy: number;
  originX: number; originY: number; viewCols: number; viewRows: number;
}

/** Fit the whole map at zoom 1; camera.zoom 1.8 = old close-up; centre is clamped so the map stays framed. Bench also uses the camera zoom. */
export function cameraTransform(
  cols: number, rows: number, camera: CameraState, view: 'eco' | 'bench' = 'eco',
  viewW = VIEW_W, viewH = VIEW_H, tile = TILE,
): CameraTransform {
  const zoom = Math.max(CAMERA_MIN_ZOOM, Math.min(maxZoomFor(cols, rows), camera.zoom || CAMERA_DEFAULT_ZOOM));
  const fit = Math.min(viewW / (cols * tile), viewH / (rows * tile)) * 0.985;
  const scale = fit * zoom;
  const halfW = viewW / (2 * tile * scale);
  const halfH = viewH / (2 * tile * scale);
  const cx = halfW * 2 >= cols ? cols / 2 : Math.max(halfW, Math.min(cols - halfW, camera.cx));
  const cy = halfH * 2 >= rows ? rows / 2 : Math.max(halfH, Math.min(rows - halfH, camera.cy));
  return {
    scale, zoom, cx, cy,
    originX: viewW / 2 - cx * tile * scale,
    originY: viewH / 2 - cy * tile * scale,
    viewCols: viewW / (tile * scale), viewRows: viewH / (tile * scale),
  };
}
