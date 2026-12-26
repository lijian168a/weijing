/**
 * 地图烘焙噪声与混合工具（terrain-noise.ts）的确定性 / 连续性 / 边界契约。
 * 不依赖 DOM，仅验证纯函数；地图烘焙本身由 E2E 截图与 FPS 冒烟覆盖。
 */
import { describe, expect, it } from 'vitest';
import { ValueNoise, hash2, mixRgb, smoothstep, worley, hillshade, NOISE_SIZE } from '../src/world/terrain-noise';

describe('terrain noise · deterministic & continuous', () => {
  it('hash2 deterministic in [0,1) and seed-sensitive', () => {
    expect(hash2(3, 7, 11)).toBe(hash2(3, 7, 11));
    expect(hash2(3, 7, 11)).toBeGreaterThanOrEqual(0);
    expect(hash2(3, 7, 11)).toBeLessThan(1);
    expect(hash2(3, 7, 11)).not.toBe(hash2(3, 7, 12));
  });

  it('ValueNoise.sample is deterministic, bounded, periodic & continuous', () => {
    const n = new ValueNoise(20261217);
    expect(n.sample(12.3, 45.6)).toBe(n.sample(12.3, 45.6));
    for (const [x, y] of [[0, 0], [12.3, 45.6], [-8.2, 3.1], [300, 700]]) {
      const v = n.sample(x, y);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    // 周期平铺：相差 NOISE_SIZE 的整数倍采样一致
    expect(n.sample(3.25, 5.75)).toBeCloseTo(n.sample(3.25 + NOISE_SIZE, 5.75), 9);
    // 连续性：相邻极小偏移不产生突变
    expect(Math.abs(n.sample(10.0, 20.0) - n.sample(10.01, 20.0))).toBeLessThan(0.02);
  });

  it('fBm bounded and deterministic', () => {
    const n = new ValueNoise(99);
    const a = n.fbm(2.5, 7.5, 3);
    expect(a).toBe(n.fbm(2.5, 7.5, 3));
    expect(a).toBeGreaterThanOrEqual(-1);
    expect(a).toBeLessThanOrEqual(1);
  });

  it('smoothstep & mixRgb', () => {
    expect(smoothstep(0, 1, -0.5)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 1.5)).toBe(1);
    expect(mixRgb([0, 0, 0], [100, 200, 50], 0.25)).toEqual([25, 50, 12.5]);
  });

  it('worley cellular distance: deterministic, bounded [0,1], low at feature points', () => {
    expect(worley(3.2, 7.8, 11)).toBe(worley(3.2, 7.8, 11));
    let min = 1, max = 0;
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        const v = worley(x * 0.5, y * 0.5, 11);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        min = Math.min(min, v); max = Math.max(max, v);
      }
    }
    expect(min).toBeLessThan(0.5);
    expect(max).toBeGreaterThan(0.5);
  });

  it('hillshade: sun-facing slope brighter than away-facing, flat = lz', () => {
    const lx = -0.55, ly = -0.6, lz = 0.58;
    expect(hillshade(0, 0, lx, ly, lz)).toBeCloseTo(lz, 9);
    // 光源在西北（lx,ly<0）：东高西低的坡法线朝西北，受光更亮
    expect(hillshade(0.5, 0.5, lx, ly, lz)).toBeGreaterThan(hillshade(-0.5, -0.5, lx, ly, lz));
  });
});
