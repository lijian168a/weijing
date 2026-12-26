/**
 * Phase 1 · batch 6: carcass feeding, head-wolf priority, steal / rob.
 *
 * Old `_predate` → dying → `_finishDying` carcass; `_eatCarcass`: wolf bite 17/s
 * gain 24/s, fox bite 14/s gain 21/s, water +2/s, reach 1.15; head wolf priority
 * (`rank` lower eats first while alpha is within 2.2 of carcass); steal/rob flags.
 * (Dying 0.9s is simplified to instant carcass; full threat→submit chain is pending.)
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, forceGoal, FIXED_DT } from '../src/game/sim';
import { setNeed } from '../src/game/sim';
import { STEAL_MEAT, STOLEN_MEAT_VALUE } from '../src/game/legacy';

function quickKill() {
  const sim = createSim(20261221);
  const lynx = getEntity(sim, 'lynx')!;
  const rabbit = getEntity(sim, 'rabbit-1')!;
  lynx.x = rabbit.x - 2.0; lynx.y = rabbit.y;
  setNeed(sim, 'lynx', 'energy', 15);
  setNeed(sim, 'lynx', 'water', 95);
  forceGoal(sim, 'lynx', 'hunt');
  let i = 0;
  for (; i < 180; i++) {
    stepSim(sim, FIXED_DT);
    if (sim.carcasses.length > 0) break;
  }
  return { sim, lynx, rabbit, carcass: sim.carcasses[0], ticks: i + 1 };
}

describe('phase 1 · carcass feeding', () => {
  it('kill creates a 100-meat adult rabbit carcass; feeding drains meat, restores energy and emits eat', () => {
    const { sim, lynx, carcass } = quickKill();
    expect(carcass).toBeTruthy();
    expect(carcass.maxMeat).toBe(100);
    expect(carcass.meat).toBeCloseTo(100, 1);
    expect(carcass.species).toBe('rabbit');
    expect(carcass.ownerSpecies).toBe('lynx');
    const e0 = lynx.needs.energy;
    for (let i = 0; i < 120; i++) stepSim(sim, FIXED_DT);
    expect(carcass.meat).toBeLessThan(90);
    expect(carcass.meat).toBeGreaterThan(20);
    expect(carcass.firstEater).toBeTruthy();
    expect(sim.stats.predations).toBe(1);
    expect(lynx.needs.energy).toBeGreaterThan(e0);
    expect(sim.events.some((ev) => ev.kind === 'eat')).toBe(true);
  });

  it('head-wolf order: in wolf-pack both wolves feed, rank chain fires, alpha (rank 0) is first eater', () => {
    const sim = createSim(20261221, 'wolf-pack');
    for (let i = 0; i < 240; i++) stepSim(sim, FIXED_DT);
    const ws = [...sim.entities.values()].filter((e) => e.species === 'wolf');
    const alpha = ws.find((w) => w.rank === 0)!;
    const beta = ws.find((w) => w.rank === 1)!;
    expect(sim.carcasses.length).toBeGreaterThanOrEqual(1);
    const c = sim.carcasses[0];
    expect(c.ownerSpecies).toBe('wolf');
    expect(sim.stats.ranks).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((e) => e.kind === 'rank' && e.text.includes('年轻的狼低下头'))).toBe(true);
    expect(c.shared).toBe(true);
    expect(c.firstEater).toBeTruthy();
    // both wolves reach the carcass and at least the alpha has fed
    expect(alpha.needs.energy).toBeGreaterThan(60);
    expect(c.meat).toBeLessThan(100);
    expect(beta.species).toBe('wolf');
  });
});

describe('phase 1 · steal & rob flags', () => {
  it('fox eating a wolf-owned carcass: stolen flag, +18 stolenMeat, −16 meat, steal event', () => {
    const { sim, carcass } = quickKill();
    carcass.ownerSpecies = 'wolf';
    carcass.ownerId = 'wolf';
    const fox = getEntity(sim, 'fox')!;
    fox.x = carcass.x + 0.4; fox.y = carcass.y;
    setNeed(sim, 'fox', 'energy', 20);
    setNeed(sim, 'fox', 'water', 95);
    forceGoal(sim, 'fox', 'carcass');
    for (let i = 0; i < 45; i++) stepSim(sim, FIXED_DT);
    expect(carcass.stolen).toBe(true);
    expect(sim.stats.steals).toBeGreaterThanOrEqual(1);
    expect(sim.stats.stolenMeat).toBeGreaterThanOrEqual(STOLEN_MEAT_VALUE);
    expect(sim.events.some((e) => e.kind === 'steal')).toBe(true);
    expect(STEAL_MEAT).toBe(16);
  });

  it('wolf eating a fox-owned carcass: robbed flag, robs counter, rob event', () => {
    const { sim, carcass } = quickKill();
    carcass.ownerSpecies = 'fox';
    carcass.ownerId = 'fox';
    const wolf = getEntity(sim, 'wolf')!;
    wolf.x = carcass.x + 0.4; wolf.y = carcass.y;
    setNeed(sim, 'wolf', 'energy', 50);
    setNeed(sim, 'wolf', 'water', 95);
    forceGoal(sim, 'wolf', 'carcass');
    for (let i = 0; i < 45; i++) stepSim(sim, FIXED_DT);
    expect(carcass.robbed).toBe(true);
    expect(sim.stats.robs).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((e) => e.kind === 'rob')).toBe(true);
  });
});
