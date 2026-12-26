/**
 * 昼夜真实光照（light.ts）：由 sim.time 派生的太阳方向与全场景调制色（纯视觉、不落盘）。
 * 验证：确定性、昼夜方向/长度变化、清晨暖光与入夜冷暗、调制色有界。
 */
import { describe, expect, it } from 'vitest';
import { sunOf } from '../src/game/light';
import { GAME_DAY_SECONDS } from '../src/game/legacy';
import { createSim, stepSim, FIXED_DT } from '../src/game/sim';
import { snapshotHash } from '../src/game/snapshot';

const tAt = (hour: number): number => {
  // 游戏从 06:00 起算，1 游戏日 = 600 游戏秒 → 每小时 600/24 秒
  return ((hour - 6 + 24) % 24) * (GAME_DAY_SECONDS / 24);
};

describe('light · sun state', () => {
  it('deterministic and bounded', () => {
    const s = sunOf(42.5);
    expect(s).toEqual(sunOf(42.5));
    expect(s.length).toBeGreaterThan(0);
    expect(Math.hypot(s.dx, s.dy)).toBeCloseTo(1, 6);
    for (const k of ['modR', 'modG', 'modB'] as const) {
      expect(s[k]).toBeGreaterThanOrEqual(0);
      expect(s[k]).toBeLessThanOrEqual(1);
    }
  });

  it('noon brightest & shortest shadow; dawn/dusk longer & warmer; night dark & cool', () => {
    const noon = sunOf(tAt(12));
    const dawn = sunOf(tAt(6.5));
    const dusk = sunOf(tAt(18.5));
    const night = sunOf(tAt(0));
    expect(noon.darkness).toBe(0);
    expect(noon.length).toBeLessThan(dawn.length);
    expect(noon.length).toBeLessThan(dusk.length);
    expect(dawn.warm).toBeGreaterThan(0);
    expect(dusk.warm).toBeGreaterThan(0);
    // 清晨影子朝西（dx<0），黄昏朝东（dx>0）
    expect(dawn.dx).toBeLessThan(0);
    expect(dusk.dx).toBeGreaterThan(0);
    expect(night.darkness).toBeGreaterThan(0.4);
    expect(night.daylight).toBe(0);
    // 夜间偏冷：蓝高于红
    expect(night.modB).toBeGreaterThan(night.modR);
    // 黄昏偏暖：红高于蓝
    expect(dusk.modR).toBeGreaterThan(dusk.modB);
  });

  it('light is derived only: not stored in sim / snapshot', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const h1 = snapshotHash(sim);
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(typeof sunOf(sim.time).modR).toBe('number');
    expect(JSON.stringify(sim)).not.toContain('"sun"');
    expect(typeof h1).toBe('string');
  });
});
