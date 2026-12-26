/** M2p phase 1: ignite grass/meadow/forest → ash tile + grass 0 + 5.5s fire; rain 2.4× faster; persisted. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, igniteAt, igniteNear, grassAt, startRain, getEntity, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2p phase 1 · fire', () => {
  it('igniteAt: grass tile → ash (tile 5) + grass 0 + one 5.5s fire; refuses water/sand/ash/repeat', () => {
    const sim = createSim(20261221, 'hulunbuir');
    let spot: [number, number] | null = null;
    for (let y = 0; y < sim.terrain.rows && !spot; y++) for (let x = 0; x < sim.terrain.cols && !spot; x++) {
      const t = sim.terrain.tiles![y * sim.terrain.cols + x];
      if ((t === 2 || t === 3 || t === 4) && grassAt(sim, x + 0.5, y + 0.5) > 0) spot = [x, y];
    }
    expect(spot).toBeTruthy();
    const [x, y] = spot!;
    expect(igniteAt(sim, x, y)).toBe(true);
    expect(sim.terrain.tiles![y * sim.terrain.cols + x]).toBe(5);
    expect(grassAt(sim, x + 0.5, y + 0.5)).toBe(0);
    expect(sim.fires.length).toBe(1);
    expect(sim.burnt.length).toBe(1);
    expect(igniteAt(sim, x, y)).toBe(false);
    expect(igniteNear(sim, x, y, 0)).toBe(false);
    for (let i = 0; i < 240; i++) stepSim(sim, FIXED_DT); // dry 4s (may spread)
    expect(sim.fires.length).toBeGreaterThanOrEqual(1);
    startRain(sim, 8);
    for (let i = 0; i < 60 * 7; i++) stepSim(sim, FIXED_DT); // rain 2.4× → all burn out + ash recovers
    expect(sim.fires.length).toBe(0);
    expect(sim.burnt.length).toBe(0); // old ashAge 17 in rain → TILE.GRASS + grass 26
    const recovered = sim.terrain.tiles!.findIndex((t) => t === 2) >= 0;
    expect(recovered).toBe(true);
  });

  it('rain burns 2.4× faster; active fire + burnt tiles survive snapshot/save/restore', () => {
    const sim = createSim(20261221, 'hulunbuir');
    expect(igniteNear(sim, 147.2, 86, 6)).toBe(true);
    startRain(sim, 24);
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT); // 1s rain = 2.4 fire seconds
    expect(sim.fires.length).toBe(1);
    expect(sim.fires[0].t).toBeCloseTo(3.1, 2);
    const h = snapshotHash(sim);
    const sv = saveSim(sim, 'hulunbuir');
    expect(sv.burnt?.length).toBe(sim.burnt.length);
    expect(sv.fires?.length).toBe(1);
    const r = restoreSim(JSON.parse(JSON.stringify(sv)));
    expect(snapshotHash(r)).toBe(h);
    expect(r.terrain.tiles![sim.burnt[0]]).toBe(5);
    expect(r.fires.length).toBe(1);
  });

  it('dry fire can spread to a neighbouring grass tile; rain blocks spread', () => {
    const sim = createSim(20261221, 'hulunbuir');
    expect(igniteNear(sim, 147.2, 86, 6)).toBe(true);
    for (let i = 0; i < 60 * 8; i++) stepSim(sim, FIXED_DT);
    expect(sim.burnt.length).toBeGreaterThan(1);
    const sim2 = createSim(20261221, 'hulunbuir');
    expect(igniteNear(sim2, 147.2, 86, 6)).toBe(true);
    startRain(sim2, 4);
    const b0 = sim2.burnt.length;
    for (let i = 0; i < 60 * 8; i++) stepSim(sim2, FIXED_DT);
    expect(sim2.burnt.length).toBe(b0);
    expect(sim2.fires.length).toBe(0);
  });

  it('old ash aging: dry 17s or rain 5.3s turns burnt tile back to grass (tile 2, grass 26); snapshot/save persist ashAge', () => {
    const sim = createSim(20261221, 'hulunbuir');
    expect(igniteAt(sim, 147, 86)).toBe(true);
    const idx = sim.burnt[0];
    expect(sim.ashAge.get(idx)).toBe(0);
    for (let i = 0; i < 60 * 8; i++) stepSim(sim, FIXED_DT);
    expect(sim.ashAge.get(idx)!).toBeGreaterThan(6);
    expect(sim.ashAge.get(idx)!).toBeLessThan(12);
    const h = snapshotHash(sim);
    const r = restoreSim(JSON.parse(JSON.stringify(saveSim(sim, 'hulunbuir'))));
    expect(r.ashAge.get(idx)).toBeCloseTo(sim.ashAge.get(idx)!, 2);
    expect(snapshotHash(r)).toBe(h);
    for (let i = 0; i < 60 * 12; i++) stepSim(sim, FIXED_DT);
    expect(sim.burnt.includes(idx)).toBe(false);
    expect(sim.terrain.tiles![idx]).toBe(2);
    // recovers at grass 26, then normal regrowth/seeds may lift it a little (17s dry run)
    expect(grassAt(sim, 147.5, 86.5)).toBeGreaterThanOrEqual(26);
    expect(grassAt(sim, 147.5, 86.5)).toBeLessThan(40);
    expect(sim.events.some((ev) => ev.kind === 'fire' && ev.text.includes('长回'))).toBe(true);
  });

  it('an animal on a burning tile dies without leaving an edible carcass; fire event added', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const rabbit = getEntity(sim, 'rabbit-1')!;
    expect(igniteAt(sim, Math.floor(rabbit.x), Math.floor(rabbit.y))).toBe(true);
    const id = rabbit.id;
    stepSim(sim, FIXED_DT);
    expect(sim.entities.has(id)).toBe(false);
    expect(sim.carcasses.length).toBe(0);
    expect(sim.events.some((ev) => ev.kind === 'fire' && ev.text.includes('被火烧到'))).toBe(true);
  });
});
