/** M2m phase 1: sparse grass layer, grazeUse 14/s, regrowth 0.8/s, snapshot/save persistence. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, grassAt, grazeAt, forceGoal, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2m phase 1 · grass resource', () => {
  it('defaults by tile type; grazeUse=14/s drains current tile; non-walkable is 0', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const rabbit = getEntity(sim, 'rabbit-1')!;
    const g0 = grassAt(sim, rabbit.x, rabbit.y);
    expect(g0).toBeGreaterThan(40);
    const removed = grazeAt(sim, rabbit.x, rabbit.y, 1);
    expect(removed).toBeCloseTo(14, 3);
    expect(grassAt(sim, rabbit.x, rabbit.y)).toBeCloseTo(g0 - 14, 3);
    expect(grassAt(sim, 136.5, 85.5)).toBe(0); // water on seed 20261221 hulunbuir
    for (let i = 0; i < 20; i++) grazeAt(sim, rabbit.x, rabbit.y, 1);
    expect(grassAt(sim, rabbit.x, rabbit.y)).toBeGreaterThanOrEqual(0);
    expect(grazeAt(sim, 136.5, 85.5, 1)).toBe(0);
  });

  it('changed tiles regrow 0.8/s (capped at default) and grass persists through snapshot/save/restore', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const rabbit = getEntity(sim, 'rabbit-1')!;
    const rx = rabbit.x, ry = rabbit.y;
    const g0 = grassAt(sim, rx, ry);
    grazeAt(sim, rx, ry, 2);
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT); // 1s → +0.8
    expect(grassAt(sim, rx, ry)).toBeCloseTo(g0 - 28 + 0.8, 2);
    const h = snapshotHash(sim);
    const sv = saveSim(sim, 'hulunbuir');
    expect(sv.grass && sv.grass.length).toBeGreaterThan(0);
    const r = restoreSim(JSON.parse(JSON.stringify(sv)));
    expect(grassAt(r, rx, ry)).toBeCloseTo(grassAt(sim, rx, ry), 5);
    expect(snapshotHash(r)).toBe(h);
    expect(snapshotHash(sim)).toBe(h);
  });

  it('phase 2: forage gate — depleted tile (<4) stops eating; rabbit retargets a grass-rich tile', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const rabbit = getEntity(sim, 'rabbit-1')!;
    const rx = rabbit.x, ry = rabbit.y;
    for (let i = 0; i < 60; i++) grazeAt(sim, rx, ry, 1);
    expect(grassAt(sim, rx, ry)).toBe(0);
    rabbit.needs.energy = 50; rabbit.needs.water = 90;
    forceGoal(sim, 'rabbit-1', 'forage');
    const gx = rabbit.x, gy = rabbit.y;
    for (let i = 0; i < 180; i++) stepSim(sim, FIXED_DT);
    const moved = Math.hypot(rabbit.x - gx, rabbit.y - gy);
    expect(moved).toBeGreaterThan(0.1);
    expect(rabbit.needs.energy).toBeGreaterThan(51);
  });
});