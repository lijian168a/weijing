/**
 * Phase 1 · batch 4: old fox hunt give-up / huntRestT and cover detection.
 *
 * old `_thinkFox`: huntT accumulates while stalking/pouncing; > 7.5s → give up,
 * huntRestT = 5.5s (during which the fox just wanders).
 * old `_nearestPredator`: predator in cover ×1.2; old `_nearestPrey`: fox vs a
 * rabbit in cover ×1.32 (wolves ignore cover).
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, forceGoal, FIXED_DT } from '../src/game/sim';
import {
  FOX_HUNT_MAX_TIME, FOX_HUNT_REST_TIME, FOX_POUNCE_COOLDOWN,
  LEGACY_TRAITS, predatorCoverDistance, foxPreyCoverDistance,
} from '../src/game/legacy';

describe('phase 1 · fox hunt rest basics', () => {
  it('huntRestT blocks fox hunting and counts down from 5.5s', () => {
    const sim = createSim(20261221);
    const fox = getEntity(sim, 'fox')!;
    fox.huntRestT = FOX_HUNT_REST_TIME;
    fox.needs.energy = 20;
    fox.needs.water = 95;
    let hunted = false;
    for (let i = 0; i < 300; i++) {
      stepSim(sim, FIXED_DT);
      if (fox.brain.goal === 'hunt') hunted = true;
    }
    expect(hunted).toBe(false);
    expect(fox.huntRestT).toBeCloseTo(0.5, 2);
    for (let i = 0; i < 90; i++) stepSim(sim, FIXED_DT);
    expect(fox.huntRestT).toBe(0);
  });

  it('a fox with huntT > 7.5s aborts the hunt and enters the 5.5s rest', () => {
    const sim = createSim(20261221);
    const fox = getEntity(sim, 'fox')!;
    const rabbit = getEntity(sim, 'rabbit-2')!;
    fox.x = rabbit.x + 3; fox.y = rabbit.y;
    fox.needs.energy = 20;
    fox.needs.water = 95;
    forceGoal(sim, 'fox', 'hunt');
    expect(sim.hunts.has('fox')).toBe(true);
    fox.huntT = FOX_HUNT_MAX_TIME - 0.01;
    stepSim(sim, FIXED_DT);
    expect(fox.huntT).toBe(0);
    expect(sim.hunts.has('fox')).toBe(false);
    expect(fox.huntRestT).toBeGreaterThan(5);
    expect(fox.huntRestT).toBeLessThanOrEqual(FOX_HUNT_REST_TIME);
    // While resting, it must not immediately start hunting again.
    let huntedAgain = false;
    for (let i = 0; i < 120; i++) {
      stepSim(sim, FIXED_DT);
      if (fox.brain.goal === 'hunt') huntedAgain = true;
    }
    expect(huntedAgain).toBe(false);
  });
});

describe('phase 1 · cover detection (old distance modifiers)', () => {
  it('predator in cover ×1.2; fox prey in cover ×1.32', () => {
    expect(predatorCoverDistance(8, false)).toBeCloseTo(8, 9);
    expect(predatorCoverDistance(8, true)).toBeCloseTo(9.6, 9);
    expect(foxPreyCoverDistance(8, false)).toBeCloseTo(8, 9);
    expect(foxPreyCoverDistance(8, true)).toBeCloseTo(10.56, 9);
    // old fox sense = 11: raw 9.0 detected in the open, but in cover effective 11.88 > 11
    expect(foxPreyCoverDistance(9, false)).toBeLessThanOrEqual(LEGACY_TRAITS.vulpes_vulpes.sense);
    expect(foxPreyCoverDistance(9, true)).toBeGreaterThan(LEGACY_TRAITS.vulpes_vulpes.sense);
  });

  it('pinned constants: 7.5s / 5.5s / 2.2s', () => {
    expect(FOX_HUNT_MAX_TIME).toBe(7.5);
    expect(FOX_HUNT_REST_TIME).toBe(5.5);
    expect(FOX_POUNCE_COOLDOWN).toBe(2.2);
  });
});
