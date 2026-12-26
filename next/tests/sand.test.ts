/** M2r: simplified 铺沙 (paintSand) + rabbit sand bath (playerSand gate, dusts, cooldown 28+id%5*4, stress-14). */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, paintSand, eraseAt, isSandAt, grassAt, getEntity, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2r · sand bath', () => {
  it('paintSand paints 3×3 SAND tiles (grass 0), sets playerSand, persists via snapshot/save/restore', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const n = paintSand(sim, 147.2, 86, 1);
    expect(n).toBeGreaterThan(0);
    expect(sim.playerSand).toBe(true);
    expect(sim.paintedSand.length).toBe(n);
    const idx = sim.paintedSand[0];
    expect(sim.terrain.tiles![idx]).toBe(1);
    expect(isSandAt(sim, (idx % sim.terrain.cols) + 0.5, Math.floor(idx / sim.terrain.cols) + 0.5)).toBe(true);
    expect(grassAt(sim, (idx % sim.terrain.cols) + 0.5, Math.floor(idx / sim.terrain.cols) + 0.5)).toBe(0);
    const h = snapshotHash(sim);
    const r = restoreSim(JSON.parse(JSON.stringify(saveSim(sim, 'hulunbuir'))));
    expect(r.playerSand).toBe(true);
    expect(r.paintedSand.length).toBe(n);
    expect(r.terrain.tiles![idx]).toBe(1);
    expect(snapshotHash(r)).toBe(h);
  });

  it('with playerSand, a rabbit near painted sand goes dust in dry weather: dusts++, stress-14, cooldown, 沙浴 event', () => {
    const sim = createSim(20261221, 'hulunbuir');
    paintSand(sim, 147, 86, 1);
    const rabbit = spawnAnimal(sim, 'rabbit', 147.5, 86.5, { sex: 'F', age: 500, energy: 80, water: 80 });
    rabbit.dustCooldown = 0; rabbit.needs.stress = 40;
    for (const id of ['lynx', 'fox', 'wolf']) { const p = getEntity(sim, id); if (p) { p.x = 20; p.y = 20; } }
    for (const id of ['rabbit-1', 'rabbit-2', 'rabbit-3']) { const p = getEntity(sim, id); if (p) { p.x = 20; p.y = 20; p.dead = true; } }
    for (let i = 0; i < 60 * 5 && sim.stats.dusts === 0; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.dusts).toBeGreaterThanOrEqual(1);
    expect(rabbit.dustCooldown).toBeGreaterThan(sim.time);
    expect(rabbit.needs.stress).toBeLessThan(40);
    expect(sim.events.some((ev) => ev.kind === 'dust' && ev.text.includes('沙浴'))).toBe(true);
  });

  it('橡皮 eraseAt restores original tiles/grass and clears paintedSand/burnt/fires; snapshot/save consistent', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const rx = 147, ry = 86;
    const idx = ry * sim.terrain.cols + rx;
    const orig = sim.originalTiles![idx];
    paintSand(sim, rx + 0.5, ry + 0.5, 1);
    expect(sim.terrain.tiles![idx]).toBe(1);
    expect(sim.paintedSand.includes(idx)).toBe(true);
    const n = eraseAt(sim, rx + 0.5, ry + 0.5, 1);
    expect(n).toBeGreaterThan(0);
    expect(sim.terrain.tiles![idx]).toBe(orig);
    expect(sim.paintedSand.length).toBe(0);
    expect(grassAt(sim, rx + 0.5, ry + 0.5)).toBeGreaterThan(0);
    expect(snapshotHash(restoreSim(JSON.parse(JSON.stringify(saveSim(sim, 'hulunbuir')))))).toBe(snapshotHash(sim));
  });
});