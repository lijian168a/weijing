/**
 * M1.2b map preview: real 320×200 呼伦贝尔 map data (content export from old EcoWorld)
 * rendered with a new Pixi runtime + shared camera. No old Canvas loop/old game code.
 * Terrain/prop art is a transitional procedural paint (to be replaced by final 2× art).
 */
import { Application, Container, Sprite, Texture } from 'pixi.js';
import {
  cameraTransform, defaultZoomFor, maxZoomFor, VIEW_W, VIEW_H, TILE,
  type CameraState,
} from './render/camera';

import { paintHulunbuirGround, HULUNBUIR_RAW as data } from './world/hulunbuir-ground';

async function main(): Promise<void> {
  const app = new Application();
  await app.init({
    width: VIEW_W, height: VIEW_H, background: '#30412f', antialias: false,
    autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1), preference: 'webgl',
  });
  app.ticker.stop();
  const host = document.getElementById('mapStage')!;
  app.canvas.style.display = 'block';
  app.canvas.style.width = '100%';
  app.canvas.style.height = 'auto';
  host.appendChild(app.canvas);

  const canvas = paintHulunbuirGround();
  const tex = Texture.from(canvas);
  tex.source.scaleMode = 'linear';
  const sprite = new Sprite(tex);
  sprite.width = data.cols * TILE; sprite.height = data.rows * TILE;
  const container = new Container();
  container.addChild(sprite);
  app.stage.addChild(container);
  const zoomDefault = defaultZoomFor(data.cols, data.rows);
  const zoomMax = maxZoomFor(data.cols, data.rows);
  const camera: CameraState = { zoom: zoomDefault, cx: data.focus.x * data.cols, cy: data.focus.y * data.rows };
  const zoomLabel = document.getElementById('mapZoom')!;
  const render = (): void => {
    const xf = cameraTransform(data.cols, data.rows, camera, 'eco');
    container.scale.set(xf.scale);
    container.position.set(Math.round(xf.originX), Math.round(xf.originY));
    zoomLabel.textContent = `${Math.round(xf.zoom * 100)}%`;
    app.renderer.render(app.stage);
  };
  render();
  window.addEventListener('resize', render);

  const canvasEl = app.canvas as HTMLCanvasElement;
  canvasEl.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    camera.zoom = Math.max(1, Math.min(zoomMax, camera.zoom * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)));
    render();
  }, { passive: false });
  let drag: { x: number; y: number; cx: number; cy: number } | null = null;
  canvasEl.addEventListener('pointerdown', (ev) => { if (ev.button !== 0) return; drag = { x: ev.clientX, y: ev.clientY, cx: camera.cx, cy: camera.cy }; });
  window.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const xf = cameraTransform(data.cols, data.rows, camera, 'eco');
    const pxPerTile = TILE * xf.scale;
    camera.cx = drag.cx - (ev.clientX - drag.x) / pxPerTile;
    camera.cy = drag.cy - (ev.clientY - drag.y) / pxPerTile;
    render();
  });
  window.addEventListener('pointerup', () => { drag = null; });

  (window as any).__WEIJING_MAP__ = {
    getState: () => ({ cols: data.cols, rows: data.rows, props: data.props.length, tileCount: data.cols * data.rows, zoom: camera.zoom, zoomDefault, zoomMax, camera: cameraTransform(data.cols, data.rows, camera, 'eco'), canvas: [app.canvas.width, app.canvas.height] }),
    setCamera: (p: Partial<CameraState>) => { Object.assign(camera, p); render(); return camera; },
  };
  document.documentElement.dataset.mapReady = '1';
}

main().catch((err) => {
  document.documentElement.dataset.mapError = String(err);
  const el = document.getElementById('err'); if (el) el.textContent = '地图预览失败：' + String(err);
  console.error(err);
});
