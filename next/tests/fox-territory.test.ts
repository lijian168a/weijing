/** M2c · old v0.41 fox-fox home territory duel (bold non-mated rivals in same 4×scale home core). */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, FIXED_DT } from '../src/game/sim';

function setup(sexB: 'M' | 'F') {
  const sim = createSim(20261221, 'rabbit-daily');
  const a = spawnAnimal(sim, 'fox', 40.5, 30.5);
  const b = spawnAnimal(sim, 'fox', 41.8, 30.5);
  a.sex = 'M'; b.sex = sexB;
  for (const f of [a, b]) {
    f.age = 700; f.needs.energy = 85; f.needs.water = 85; f.needs.health = 100; f.needs.stamina = 100; f.needs.stress = 0;
    f.boldness = 60; f.homeX = 40.5; f.homeY = 30.5; f.fightCooldown = 0;
  }
  sim.time = 3;
  return { sim, a, b };
}

describe('M2c · fox-fox territory duel', () => {
  it('two bold same-sex rivals in the same home core start a territory duel and count foxTerritory', () => {
    const { sim, a, b } = setup('M');
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.foxTerritory).toBeGreaterThanOrEqual(1);
    expect(sim.stats.fights).toBeGreaterThanOrEqual(1);
    expect(a.fightKind === 'territory' || b.fightKind === 'territory').toBe(true);
    expect([a.fightWithId, b.fightWithId].sort()).toEqual([a.id, b.id].sort());
    expect(sim.stats.foxPairs).toBe(0);
  });

  it('paired (opposite-sex) foxes do not start a territory duel against the mate', () => {
    const { sim, a, b } = setup('F');
    for (let i = 0; i < 120; i++) stepSim(sim, FIXED_DT);
    expect(a.mateId).toBe(b.id);
    expect(sim.stats.foxPairs).toBeGreaterThanOrEqual(1);
    expect(sim.stats.foxTerritory).toBe(0);
  });
});
