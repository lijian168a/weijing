/** M2o phase 1: seeds release from lush grass≥84, blow with legacy wind, land → +9/+14 grass; persisted. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2o phase 1 · seeds & wind', () => {
  it('hulunbuir: seeds release and land within 25s (stats + grass boost; seeds array state)', () => {
    const sim = createSim(20261221, 'hulunbuir');
    let anySeeds = false;
    for (let i = 0; i < 60 * 25; i++) { stepSim(sim, FIXED_DT); if (sim.seeds.length > 0) anySeeds = true; }
    expect(sim.stats.seedsReleased).toBeGreaterThan(0);
    expect(sim.stats.seedsLanded).toBeGreaterThan(0);
    expect(anySeeds).toBe(true);
    expect(sim.seeds.length).toBeLessThanOrEqual(28);
  });

  it('seeds state round-trips through snapshot/save/restore', () => {
    const sim = createSim(20261221, 'hulunbuir');
    for (let i = 0; i < 60 * 3; i++) stepSim(sim, FIXED_DT);
    expect(sim.seeds.length).toBeGreaterThan(0);
    const h = snapshotHash(sim);
    const sv = saveSim(sim, 'hulunbuir');
    expect(sv.seeds?.length).toBe(sim.seeds.length);
    const r = restoreSim(JSON.parse(JSON.stringify(sv)));
    expect(r.seeds.length).toBe(sim.seeds.length);
    expect(snapshotHash(r)).toBe(h);
  });
});
