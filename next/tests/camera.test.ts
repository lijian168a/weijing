/** M1.2a camera math: 1.8× default close-up, clamp zoom [1,4], clamp centre; bench always fits. */
import { describe, expect, it } from 'vitest';
import { cameraTransform, defaultZoomFor, maxZoomFor, CAMERA_DEFAULT_ZOOM, VIEW_W, VIEW_H, TILE } from '../src/render/camera';

describe('next camera transform', () => {
  it('60×36 default fit = 0.985; 1.8× centre 30,18 gives a close-up ~33.8×20.3 tiles', () => {
    const xf = cameraTransform(60, 36, { zoom: 1.8, cx: 30, cy: 18 });
    const fit = Math.min(VIEW_W / (60 * TILE), VIEW_H / (36 * TILE)) * 0.985;
    expect(CAMERA_DEFAULT_ZOOM).toBe(1.8);
    expect(xf.zoom).toBe(1.8);
    expect(xf.scale).toBeCloseTo(fit * 1.8, 9);
    expect(xf.cx).toBeCloseTo(30, 9);
    expect(xf.cy).toBeCloseTo(18, 9);
    expect(xf.viewCols).toBeCloseTo(60 / (0.985 * 1.8), 6);
    expect(xf.viewRows).toBeCloseTo(36 / (0.985 * 1.8), 6);
    expect(xf.originX + xf.cx * TILE * xf.scale).toBeCloseTo(VIEW_W / 2, 6);
    expect(xf.originY + xf.cy * TILE * xf.scale).toBeCloseTo(VIEW_H / 2, 6);
  });

  it('clamps zoom to [1,4], clamps centre to map bounds; bench also uses camera zoom', () => {
    expect(cameraTransform(60, 36, { zoom: 99, cx: 30, cy: 18 }).zoom).toBe(4);
    expect(cameraTransform(60, 36, { zoom: 0.1, cx: 30, cy: 18 }).zoom).toBe(1);
    const edge = cameraTransform(60, 36, { zoom: 1.8, cx: 0, cy: 0 });
    expect(edge.cx).toBeGreaterThan(10);
    expect(edge.cy).toBeGreaterThan(5);
    const bench = cameraTransform(60, 36, { zoom: 3.5, cx: 30, cy: 19.2 }, 'bench');
    expect(bench.zoom).toBe(3.5);
    expect(bench.cx).toBe(30);
    expect(bench.cy).toBeCloseTo(19.2, 6);
    const tiny = cameraTransform(20, 12, { zoom: 1.8, cx: 99, cy: 99 });
    expect(tiny.viewCols).toBeLessThan(20);
    expect(tiny.cx).toBeCloseTo(20 - tiny.viewCols / 2, 6);
    expect(tiny.cy).toBeCloseTo(12 - tiny.viewRows / 2, 6);
  });
});

describe('next camera defaults for real 320×200 map', () => {
  it('old defaultZoomFor: 96×64 → 1.8; 320×200 → 6.0; maxZoom 13.2 (60×36 stays 1.8 / 4)', () => {
    expect(defaultZoomFor(96, 64)).toBeCloseTo(1.8, 9);
    expect(defaultZoomFor(60, 36)).toBeCloseTo(1.8, 9);
    expect(defaultZoomFor(320, 200)).toBeCloseTo(6.0, 9);
    expect(maxZoomFor(60, 36)).toBe(4);
    expect(maxZoomFor(320, 200)).toBeCloseTo(13.2, 9);
    const xf = cameraTransform(320, 200, { zoom: 6.0, cx: 147.2, cy: 86 });
    expect(xf.zoom).toBeCloseTo(6.0, 9);
    expect(xf.cx).toBeCloseTo(147.2, 6);
    expect(xf.cy).toBeCloseTo(86, 6);
    const fit = Math.min(VIEW_W / (320 * TILE), VIEW_H / (200 * TILE)) * 0.985;
    expect(xf.viewCols).toBeCloseTo(VIEW_W / (TILE * fit * 6.0), 5);
    expect(xf.viewRows).toBeCloseTo(VIEW_H / (TILE * fit * 6.0), 5);
  });
});
