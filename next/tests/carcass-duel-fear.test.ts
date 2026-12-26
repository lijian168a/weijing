/**
 * Phase 1 · batch 10: carcass duel trigger (`_foxWillHold`) + fear ending.
 *
 * A bold, hungry, healthy fox at a wolf-contested carcass holds instead of
 * letting the wolf rob it → `startDuel(wolf, fox, 'carcass')`. If the loser's
 * health ≤ 72 after the duel it cowers (`fear` 1.8s) instead of submitting.
 * (`_foxWillDefend` fox-vs-fox trigger is wired but needs a 2-fox scenario; not tested here.)
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, forceGoal, setNeed, FIXED_DT } from '../src/game/sim';

describe('phase 1 · carcass duel (fox holds vs wolf) + fear', () => {
  it('bold fox + wolf at same carcass → carcass duel (not rob); wounded fox loses → fear 1.8s; wolf eats', () => {
    const sim = createSim(20261221);
    const lynx = getEntity(sim, 'lynx')!, rabbit = getEntity(sim, 'rabbit-1')!;
    lynx.x = rabbit.x - 2; lynx.y = rabbit.y;
    setNeed(sim, 'lynx', 'energy', 15); setNeed(sim, 'lynx', 'water', 95);
    forceGoal(sim, 'lynx', 'hunt');
    for (let i = 0; i < 180 && sim.carcasses.length === 0; i++) stepSim(sim, FIXED_DT);
    expect(sim.carcasses.length).toBeGreaterThan(0);
    const c = sim.carcasses[0];
    c.ownerSpecies = 'fox'; c.ownerId = 'fox';
    const fox = getEntity(sim, 'fox')!, wolf = getEntity(sim, 'wolf')!;
    fox.x = c.x + 0.6; fox.y = c.y; fox.needs.health = 80; fox.needs.energy = 20; fox.boldness = 70;
    wolf.x = c.x - 1.6; wolf.y = c.y; wolf.needs.energy = 50;
    forceGoal(sim, 'fox', 'carcass'); forceGoal(sim, 'wolf', 'carcass');
    let fightTick = -1;
    for (let i = 0; i < 600; i++) {
      stepSim(sim, FIXED_DT);
      if (fightTick < 0 && sim.stats.fights > 0) fightTick = i;
      if (fightTick >= 0 && sim.events.some((e) => e.kind === 'fight-end')) break;
    }
    expect(fightTick).toBeGreaterThanOrEqual(0);
    expect(sim.stats.fights).toBe(1);
    expect(sim.stats.robs).toBe(0); // duel took precedence over the rob flag
    expect(c.robbed).toBe(false);
    const kinds = sim.events.map((e) => e.kind);
    for (const k of ['threat', 'standoff', 'lunge', 'fight-end']) expect(kinds, 'missing ' + k).toContain(k);
    expect(kinds.includes('hit') || kinds.includes('fight-miss')).toBe(true);
    expect(sim.stats.hits + sim.stats.misses).toBe(1);
    expect(sim.events.some((e) => e.kind === 'threat' && e.text.includes('谁也不肯让出这具猎物'))).toBe(true);
    expect(fox.needs.health).toBeLessThanOrEqual(72);
    expect(fox.needs.health).toBeGreaterThanOrEqual(1);
    expect(fox.brain.goal).toBe('fear');
    expect(fox.anim.mode).toBe('fear');
    expect(fox.fearT).toBeGreaterThan(1.5);
    expect(wolf.brain.goal).toBe('carcass');
    expect(fox.fightWithId).toBeNull();
    expect(wolf.fightWithId).toBeNull();
    expect(fox.fightCooldown).toBeGreaterThan(sim.time);
    // Fear lasts 1.8s; afterwards the fox leaves fear (and avoids the carcass for ~6s).
    for (let i = 0; i < 150; i++) stepSim(sim, FIXED_DT);
    expect(fox.brain.goal).not.toBe('fear');
    expect(fox.avoidCarcassUntil).toBeGreaterThan(sim.time);
  });
});
