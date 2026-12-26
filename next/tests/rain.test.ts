/** M2n phase 1: rain timer, faster regrowth, snapshot/save persistence. (UI/visuals covered by E2E.) */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, grassAt, grazeAt, startRain, stopRain, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2n phase 1 · rain', () => {
  it('startRain(24) counts down; rain speeds regrowth 0.8→3.4/s; stopRain clears', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const r = getEntity(sim, 'rabbit-1')!;
    const rx = r.x, ry = r.y; const g0 = grassAt(sim, rx, ry);
    grazeAt(sim, rx, ry, 3);
    startRain(sim, 24);
    expect(sim.rainT).toBe(24);
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(sim.rainT).toBeCloseTo(23, 2);
    expect(grassAt(sim, rx, ry)).toBeCloseTo(g0 - 42 + 3.4, 2);
    stopRain(sim);
    expect(sim.rainT).toBe(0);
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(grassAt(sim, rx, ry)).toBeCloseTo(g0 - 42 + 3.4 + 0.8, 2);
  });

  it('rainT persists through snapshot/save/restore', () => {
    const sim = createSim(20261221, 'hulunbuir');
    startRain(sim, 24);
    for (let i = 0; i < 120; i++) stepSim(sim, FIXED_DT);
    const h = snapshotHash(sim);
    const sv = saveSim(sim, 'hulunbuir');
    expect(sv.rainT).toBeCloseTo(sim.rainT, 3);
    const rr = restoreSim(JSON.parse(JSON.stringify(sv)));
    expect(rr.rainT).toBeCloseTo(sim.rainT, 3);
    expect(snapshotHash(rr)).toBe(h);
  });
});
