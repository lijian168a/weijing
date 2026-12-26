/** M2i: default hulunbuir rabbits M/M/F with delayed birth → natural birth & mother/young around 55s. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, FIXED_DT, getEntity } from '../src/game/sim';
import { saveSim, restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M2i · default hulunbuir natural birth', () => {
  it('female rabbit-3 gives birth after birthCooldown 55s, young have motherId, no births in first 20s', () => {
    const sim = createSim(20261221, 'hulunbuir');
    expect(getEntity(sim, 'rabbit-1')?.sex).toBe('M');
    expect(getEntity(sim, 'rabbit-2')?.sex).toBe('M');
    expect(getEntity(sim, 'rabbit-3')?.sex).toBe('F');
    expect(getEntity(sim, 'rabbit-3')?.birthCooldown).toBe(55);
    for (let i = 0; i < 60 * 20; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.births).toBe(0); // first 20s comparable with earlier ecology checks
    for (let i = 0; i < 60 * 60; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.births).toBeGreaterThanOrEqual(1);
    const young = [...sim.entities.values()].filter((e) => e.motherId === 'rabbit-3');
    expect(young.length).toBeGreaterThanOrEqual(1);
    for (const y of young) { expect(y.species).toBe('rabbit'); expect(y.age).toBeLessThan(480); }
    expect(sim.events.some((ev) => ev.kind === 'birth')).toBe(true);
  }, 30000);

  it('mother/young/birth/guard/nurse fields survive save → restore with identical snapshot', () => {
    const sim = createSim(20261221, 'hulunbuir');
    for (let i = 0; i < 60 * 80; i++) stepSim(sim, FIXED_DT);
    const mom = getEntity(sim, 'rabbit-3')!;
    const young = [...sim.entities.values()].filter((e) => e.motherId === mom.id);
    expect(young.length).toBeGreaterThanOrEqual(1);
    const sv = saveSim(sim, 'hulunbuir', Date.now(), ['alarm', 'mother', 'play']);
    const json = JSON.parse(JSON.stringify(sv));
    expect(json.discoveries).toEqual(['alarm', 'mother', 'play']);
    const r = restoreSim(json);
    expect(snapshotHash(r)).toBe(snapshotHash(sim));
    const rm = getEntity(r, 'rabbit-3')!;
    expect(rm.motherId).toBe(mom.motherId);
    expect(rm.birthCooldown).toBe(mom.birthCooldown);
    expect(rm.guardCooldown).toBe(mom.guardCooldown);
    expect(rm.nurseCooldown).toBe(mom.nurseCooldown);
    for (const y of young) {
      const ry = getEntity(r, y.id)!;
      expect(ry.motherId).toBe(mom.id);
      expect(ry.age).toBe(y.age);
      expect(ry.birthCooldown).toBe(y.birthCooldown);
      expect(ry.playCooldown).toBe(y.playCooldown);
    }
  }, 30000);
});