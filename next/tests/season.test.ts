/**
 * 季节系统（season.ts）：由 sim.time 派生的视觉/氛围口径（视觉先行、不落盘）。
 * 验证：播放倍率与时间基准、3 游戏日/季、春夏秋冬轮回、年进位、格式化文案、派生不落盘。
 */
import { describe, expect, it } from 'vitest';
import {
  DAYS_PER_YEAR, PLAYBACK_SCALE, REAL_MINUTES_PER_GAME_DAY, SEASON_DAYS, SEASON_SECONDS, YEAR_SECONDS,
  SEASONS, formatSeason, seasonOf,
} from '../src/game/season';
import { GAME_DAY_SECONDS } from '../src/game/legacy';
import { createSim, stepSim, FIXED_DT } from '../src/game/sim';
import { snapshotHash } from '../src/game/snapshot';
import { saveSim } from '../src/game/save';

describe('season · time base', () => {
  it('1 游戏日 = 24 现实分钟 (1×)，主循环 ×5/12；GAME_DAY_SECONDS 冻结 600', () => {
    expect(GAME_DAY_SECONDS).toBe(600);
    expect(REAL_MINUTES_PER_GAME_DAY).toBe(24);
    expect(PLAYBACK_SCALE).toBeCloseTo(5 / 12, 12);
    // 600 游戏秒 ÷ (5/12 游戏秒/现实秒) = 1440 现实秒 = 24 现实分钟
    expect(GAME_DAY_SECONDS / PLAYBACK_SCALE / 60).toBe(24);
    expect(SEASON_DAYS).toBe(3);
    expect(SEASON_SECONDS).toBe(1800);
    expect(DAYS_PER_YEAR).toBe(12);
    expect(YEAR_SECONDS).toBe(7200);
    expect(SEASONS.map((s) => s.key)).toEqual(['spring', 'summer', 'autumn', 'winter']);
  });
});

describe('season · derived from sim.time', () => {
  it('3 游戏日/季，春夏秋冬轮回，第 1 日 = 第 1 年 · 春 · 第 1 日', () => {
    expect(seasonOf(0)).toMatchObject({ key: 'spring', label: '春', index: 0, year: 1, dayInSeason: 1, dayOfYear: 1 });
    expect(seasonOf(599.9)).toMatchObject({ key: 'spring', dayInSeason: 1 });
    expect(seasonOf(600)).toMatchObject({ key: 'spring', dayInSeason: 2 });
    expect(seasonOf(1200)).toMatchObject({ key: 'spring', dayInSeason: 3 });
    expect(seasonOf(1799.9)).toMatchObject({ key: 'spring', dayInSeason: 3 });
    expect(seasonOf(1800)).toMatchObject({ key: 'summer', label: '夏', index: 1, year: 1, dayInSeason: 1, dayOfYear: 4 });
    expect(seasonOf(3600)).toMatchObject({ key: 'autumn', label: '秋', index: 2, dayInSeason: 1 });
    expect(seasonOf(5400)).toMatchObject({ key: 'winter', label: '冬', index: 3, dayInSeason: 1 });
    expect(seasonOf(7200)).toMatchObject({ key: 'spring', index: 0, year: 2, dayInSeason: 1, dayOfYear: 1 });
    expect(seasonOf(14400)).toMatchObject({ key: 'spring', year: 3 });
    expect(seasonOf(-100)).toMatchObject({ key: 'spring', year: 1, dayInSeason: 1 });
  });

  it('formatSeason short/long labels', () => {
    expect(formatSeason(0)).toBe('春 · 第 1 日');
    expect(formatSeason(1800, true)).toBe('第 1 年 · 夏 · 第 1 日');
    expect(formatSeason(7200, true)).toBe('第 2 年 · 春 · 第 1 日');
  });

  it('season is derived only: not stored on entities, saves or snapshots', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const h1 = snapshotHash(sim);
    const save = saveSim(sim, 'hulunbuir', 1700000000000, []);
    expect(JSON.stringify(save)).not.toContain('season');
    expect(JSON.stringify(sim)).not.toContain('"season"');
    // 跨 3 游戏日到夏（time 直接设定，避免 108000 次浮点累加误差）；season 不需任何落盘字段
    sim.time = SEASON_SECONDS + 0.1;
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(seasonOf(sim.time).key).toBe('summer');
    const save2 = saveSim(sim, 'hulunbuir', 1700000000000, []);
    expect(JSON.stringify(save2)).not.toContain('season');
    expect(typeof h1).toBe('string');
  });
});
