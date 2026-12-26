/** M2g · old `_foxWillDefend` fox-vs-fox carcass duel trigger (previously wired but untested). */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, getEntity, forceGoal, setNeed, FIXED_DT } from '../src/game/sim';

describe('M2g · fox-vs-fox carcass defense duel', () => {
  it('bold, hungry rival foxes at the same carcass → carcass duel (not rob/steal); loser ends with fightCooldown', () => {
    const sim = createSim(20261221);
    const lynx = getEntity(sim, 'lynx')!, rabbit = getEntity(sim, 'rabbit-1')!;
    lynx.x = rabbit.x - 2; lynx.y = rabbit.y;
    setNeed(sim, 'lynx', 'energy', 15); setNeed(sim, 'lynx', 'water', 95);
    forceGoal(sim, 'lynx', 'hunt');
    for (let i = 0; i < 180 && sim.carcasses.length === 0; i++) stepSim(sim, FIXED_DT);
    expect(sim.carcasses.length).toBeGreaterThan(0);
    const c = sim.carcasses[0];
    c.ownerSpecies = 'fox'; c.ownerId = 'fox';
    const fox1 = getEntity(sim, 'fox')!;
    const fox2 = spawnAnimal(sim, 'fox', c.x - 1.4, c.y + 0.2);
    fox2.sex = fox1.sex === 'M' ? 'F' : 'M';
    for (const f of [fox1, fox2]) {
      f.age = 700; f.needs.health = 80; f.needs.water = 80; f.needs.stamina = 100; f.needs.stress = 0;
      f.boldness = 70; f.fightCooldown = 0; f.mateId = null; f.mateUntil = 0;
    }
    fox1.needs.energy = 20; fox2.needs.energy = 40;
    fox1.x = c.x + 0.6; fox1.y = c.y;
    forceGoal(sim, 'fox', 'carcass'); forceGoal(sim, fox2.id, 'carcass');
    let fightTick = -1;
    let kindAtFight: string | null = null;
    for (let i = 0; i < 600; i++) {
      stepSim(sim, FIXED_DT);
      if (fightTick < 0 && sim.stats.fights > 0) fightTick = i;
      if (fightTick >= 0 && kindAtFight == null) kindAtFight = fox1.fightKind || fox2.fightKind || null;
      if (fightTick >= 0 && sim.events.some((e) => e.kind === 'fight-end')) break;
    }
    expect(fightTick).toBeGreaterThanOrEqual(0);
    expect(sim.stats.fights).toBe(1);
    expect(kindAtFight).toBe('carcass');
    expect(sim.stats.robs + sim.stats.steals).toBe(0);
    expect(sim.events.some((e) => e.kind === 'threat' && e.text.includes('谁也不肯让出这具猎物'))).toBe(true);
    expect(sim.events.some((e) => e.kind === 'fight-end')).toBe(true);
    expect(fox1.fightCooldown).toBeGreaterThan(sim.time);
    expect(fox2.fightCooldown).toBeGreaterThan(sim.time);
    expect([fox1.fightWithId, fox2.fightWithId]).toEqual([null, null]);
  });
});
