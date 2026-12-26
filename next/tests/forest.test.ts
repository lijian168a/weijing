/** M2w: 种树 mini tool (FOREST tile=4 cover) with overlay + persistence + eraser. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, paintForest, paintSand, eraseAt, igniteAt, startRain, grassAt, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2w · paint forest', () => {
  it('paintForest makes 3×3 cover tiles (tile 4), erases back, persists through snapshot/save/restore', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const n = paintForest(sim, 147, 86, 1);
    expect(n).toBeGreaterThan(0);
    expect(sim.paintedForest.length).toBe(n);
    const idx = sim.paintedForest[0];
    expect(sim.terrain.tiles![idx]).toBe(4);
    expect(sim.terrain.isCover((idx % sim.terrain.cols) + 0.5, Math.floor(idx / sim.terrain.cols) + 0.5)).toBe(true);
    const h = snapshotHash(sim);
    const r = restoreSim(JSON.parse(JSON.stringify(saveSim(sim, 'hulunbuir'))));
    expect(r.paintedForest.length).toBe(n);
    expect(r.terrain.tiles![idx]).toBe(4);
    expect(snapshotHash(r)).toBe(h);
    eraseAt(sim, 147, 86, 1);
    expect(sim.paintedForest.length).toBe(0);
  });

  it('painted forest is cleaned when burnt/sanded: fire removes paintedForest, ash recovery returns grass (not forest); paintSand removes paintedForest', () => {
    const sim = createSim(20261221, 'hulunbuir');
    paintForest(sim, 147, 86, 1);
    const idx = sim.paintedForest[0];
    expect(igniteAt(sim, idx % sim.terrain.cols, Math.floor(idx / sim.terrain.cols))).toBe(true);
    expect(sim.terrain.tiles![idx]).toBe(5);
    expect(sim.paintedForest.includes(idx)).toBe(false);
    startRain(sim, 8);
    for (let i = 0; i < 60 * 7; i++) stepSim(sim, FIXED_DT);
    expect(sim.terrain.tiles![idx]).toBe(2);
    expect(sim.paintedForest.includes(idx)).toBe(false);
    paintForest(sim, 150, 86, 1);
    const fi = sim.paintedForest[0];
    paintSand(sim, (fi % sim.terrain.cols) + 0.5, Math.floor(fi / sim.terrain.cols) + 0.5, 0);
    expect(sim.paintedForest.includes(fi)).toBe(false);
    expect(sim.terrain.tiles![fi]).toBe(1);
  });
});
