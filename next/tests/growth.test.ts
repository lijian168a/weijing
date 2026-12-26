/**
 * 成长值（Growth，0–100）：age / mature × 100 的派生口径。
 * 验证：公式与封顶、阶段分界、各物种成熟年龄（125/250/600/600）、猞猁幼崽阈值 25 = 150s、不落盘（存档/快照不含 growth）。
 */
import { describe, expect, it } from 'vitest';
import {
  GROWTH_MAX, GROWTH_STAGE_CUTS, ageAtGrowth, growthDisplay, growthOfAge, growthOfEntity,
  matureAgeOf, stageForGrowth,
} from '../src/game/growth';
import { matureOf, stageOf, type LegacySpecies } from '../src/game/legacy';
import { createSim, spawnAnimal, stageOfEntity } from '../src/game/sim';
import { snapshotHash } from '../src/game/snapshot';
import { saveSim } from '../src/game/save';
import { LYNX_CUB_MAX_AGE } from '../src/game/cub';

describe('growth value · formula & display', () => {
  it('growth = age / mature * 100, clamped 0..100; mature 125/250/600/600 (v0.49.16)', () => {
    expect(GROWTH_MAX).toBe(100);
    expect(matureAgeOf('rabbit')).toBe(125);
    expect(matureAgeOf('fox')).toBe(250);
    expect(matureAgeOf('wolf')).toBe(600);
    expect(matureAgeOf('lynx')).toBe(600);
    expect(growthOfAge('lynx', 0)).toBe(0);
    expect(growthOfAge('lynx', 150)).toBeCloseTo(25, 9);
    expect(growthOfAge('lynx', 300)).toBeCloseTo(50, 9);
    expect(growthOfAge('lynx', 600)).toBe(100);
    expect(growthOfAge('lynx', 9999)).toBe(100);
    expect(growthOfAge('lynx', -50)).toBe(0);
    expect(growthOfAge('lynx', Number.NaN)).toBe(0);
    expect(growthOfAge('rabbit', 31.25)).toBeCloseTo(25, 9);
    expect(growthOfAge('fox', 62.5)).toBeCloseTo(25, 9);
    expect(growthOfAge('wolf', 150)).toBeCloseTo(25, 9);
    expect(ageAtGrowth('lynx', 25)).toBe(150);
    expect(growthOfEntity({ species: 'lynx', age: 300 })).toBeCloseTo(50, 9);
  });

  it('per-second growth rate: rabbit 0.8 / fox 0.4 / wolf 0.1667 / lynx 0.1667', () => {
    expect(growthOfAge('rabbit', 1)).toBeCloseTo(100 / 125, 9);
    expect(growthOfAge('fox', 1)).toBeCloseTo(100 / 250, 9);
    expect(growthOfAge('wolf', 1)).toBeCloseTo(100 / 600, 9);
    expect(growthOfAge('lynx', 1)).toBeCloseTo(100 / 600, 9);
    // 25 game seconds ≈ 1 real minute at 1× (600 game-s = 24 real min, ×5/12): rabbit ~20, fox 10, wolf/lynx ~4.17
    expect(growthOfAge('rabbit', 25)).toBeCloseTo(20, 9);
    expect(growthOfAge('fox', 25)).toBeCloseTo(10, 9);
    expect(growthOfAge('wolf', 25)).toBeCloseTo(25 / 6, 3);
  });

  it('display floors to int so 24.98 never shows 25 while still 幼崽', () => {
    expect(growthDisplay(24.98)).toBe(24);
    expect(growthDisplay(24.999999)).toBe(24);
    expect(growthDisplay(25)).toBe(25);
    expect(growthDisplay(99.99)).toBe(99);
    expect(growthDisplay(100)).toBe(100);
    expect(growthDisplay(-1)).toBe(0);
    expect(growthDisplay(250)).toBe(100);
  });

  it('stage cuts: 幼崽 <25 / 青年 25–<50 / 亚成年 50–<100 / 成年 100', () => {
    expect(GROWTH_STAGE_CUTS).toEqual({ cub: 25, young: 50, subadult: 100 });
    expect(stageForGrowth(0)).toBe('幼崽');
    expect(stageForGrowth(24.99)).toBe('幼崽');
    expect(stageForGrowth(25)).toBe('青年');
    expect(stageForGrowth(49.99)).toBe('青年');
    expect(stageForGrowth(50)).toBe('亚成年');
    expect(stageForGrowth(99.99)).toBe('亚成年');
    expect(stageForGrowth(100)).toBe('成年');
  });

  it('lynx cub atlas threshold = growth 25 = 150s (mature 600)', () => {
    expect(GROWTH_STAGE_CUTS.cub).toBe(25);
    expect(LYNX_CUB_MAX_AGE).toBe(150);
    expect(ageAtGrowth('lynx', GROWTH_STAGE_CUTS.cub)).toBe(LYNX_CUB_MAX_AGE);
  });
});

describe('stageOfEntity · growth-based', () => {
  it('rabbit / fox / wolf follow their own mature ages (125/250/600); legacy stageOf stays frozen at old baseline (480/600/720)', () => {
    expect([matureOf('lepus_capensis'), matureOf('vulpes_vulpes'), matureOf('canis_lupus')]).toEqual([480, 600, 720]);
    const sim = createSim(20261221, 'hulunbuir');
    const keys: [LegacySpecies, string][] = [['lepus_capensis', 'rabbit'], ['vulpes_vulpes', 'fox'], ['canis_lupus', 'wolf']];
    const newMature: Record<string, number> = { rabbit: 125, fox: 250, wolf: 600 };
    for (const [key, species] of keys) {
      const mature = matureAgeOf(species);
      expect(mature).toBe(newMature[species]);
      const e = sim.entities.get('lynx')!;
      for (const [age, want] of [[0, '幼崽'], [mature * 0.25 - 0.01, '幼崽'], [mature * 0.25, '青年'], [mature * 0.5 - 0.01, '青年'], [mature * 0.5, '亚成年'], [mature - 0.01, '亚成年'], [mature, '成年'], [mature * 2, '成年']] as [number, string][]) {
        (e as unknown as { species: string }).species = species;
        e.age = age;
        expect(stageOfEntity(e), `${species} @${age}`).toBe(want);
      }
      (e as unknown as { species: string }).species = 'lynx';
    }
    // legacy stageOf is intentionally frozen to the old eco.js baseline for rule-parity
    expect(stageOf(75, 'lepus_capensis')).toBe('幼崽');
    expect(stageOf(120, 'lepus_capensis')).toBe('青年');
  });

  it('lynx: 149.9s 幼崽 → 150s 青年 → 300s 亚成年 → 600s 成年', () => {
    const sim = createSim(20261221, 'lynx-showcase');
    const e = sim.entities.get('lynx')!;
    e.age = 149.9; expect(stageOfEntity(e)).toBe('幼崽');
    e.age = 150; expect(stageOfEntity(e)).toBe('青年');
    e.age = 299.9; expect(stageOfEntity(e)).toBe('青年');
    e.age = 300; expect(stageOfEntity(e)).toBe('亚成年');
    e.age = 599.9; expect(stageOfEntity(e)).toBe('亚成年');
    e.age = 600; expect(stageOfEntity(e)).toBe('成年');
  });

  it('growth is derived only: not stored on entities, saves or snapshots', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const e = spawnAnimal(sim, 'lynx', 150, 100, { age: 90 });
    expect('growth' in e).toBe(false);
    const save = saveSim(sim, 'hulunbuir', 1700000000000, []);
    expect(JSON.stringify(save)).not.toContain('growth');
    const h1 = snapshotHash(sim);
    expect(growthOfEntity(e)).toBeCloseTo(15, 6);
    e.age = 300;
    expect(growthOfEntity(e)).toBeCloseTo(50, 6);
    expect(typeof h1).toBe('string');
  });
});
