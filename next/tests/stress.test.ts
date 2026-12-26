/** M3d · hulunbuir stress: 40 animals for 20s, no NaN/dead-water, stable snapshot, save/restore. */
import { describe, expect, it } from 'vitest';
import { createSim, spawnAnimal, stepSim, aliveEntities, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M3d · real-map stress & save round-trip', () => {
  it('40 animals (rabbits/foxes/wolves) run 20s on 320×200; deterministic snapshot; save/restore identical', () => {
    const sim = createSim(20261221, 'hulunbuir');
    for (let i = 0; i < 24; i++) spawnAnimal(sim, 'rabbit', 140 + (i % 6) * 3.1, 79 + Math.floor(i / 6) * 2.3);
    for (let i = 0; i < 6; i++) spawnAnimal(sim, 'fox', 145 + i * 1.8, 84 + (i % 2) * 2.2);
    for (let i = 0; i < 4; i++) spawnAnimal(sim, 'wolf', 150 + i * 1.4, 86 + (i % 2) * 1.5);
    expect(sim.entities.size).toBe(40);
    const t0 = performance.now();
    for (let i = 0; i < 1200; i++) stepSim(sim, FIXED_DT);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(30000);
    expect(sim.time).toBeCloseTo(20, 6);
    const alive = aliveEntities(sim);
    expect(alive.length).toBeGreaterThan(0);
    for (const e of alive) {
      expect(Number.isFinite(e.x) && Number.isFinite(e.y)).toBe(true);
      expect(sim.terrain.isWalkable(Math.floor(e.x), Math.floor(e.y)), `${e.id} @ ${e.x.toFixed(2)},${e.y.toFixed(2)}`).toBe(true);
    }
    const h = snapshotHash(sim);
    const sv = saveSim(sim, 'hulunbuir');
    const restored = restoreSim(JSON.parse(JSON.stringify(sv)));
    expect(restored.entities.size).toBe(sim.entities.size);
    expect(snapshotHash(restored)).toBe(h);
    // 40 animals + 60s of history fit comfortably in a single save slot
    const kb = JSON.stringify(sv).length / 1024;
    expect(kb).toBeLessThan(400);
    console.log(`STRESS hulunbuir 40 animals 20s: ${elapsed.toFixed(0)}ms, alive ${alive.length}, save ${kb.toFixed(1)}KB`);
  }, 30000);
});
