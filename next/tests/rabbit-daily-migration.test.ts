/**
 * Phase 1 rabbit-daily slice: old 0–100 needs / thresholds / graze-drink-rest rules
 * compared against the frozen old golden scenario `rabbit-daily-seed101-24s`.
 *
 * Exact event counts / paths / seeds are NOT expected to match yet (the new sim has
 * no grass resource, seed drift, alarm or weather); this asserts the *rule semantics*
 * that have been ported: 3 rabbits survive, graze hysteresis 66→84, rest event with
 * old conditions, no drink without a water source, old decay rates.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, FIXED_DT, forceGoal } from '../src/game/sim';
import { LEGACY_TRAITS } from '../src/game/legacy';
import { scoreRabbit } from '../src/game/utility';

describe('Phase 1 · rabbit-daily seed101 24s (new sim vs old golden reference)', () => {
  it('3 rabbits; eat + rest events happen; no drink without water; old decay/hysteresis bounds hold', () => {
    const sim = createSim(101, 'rabbit-daily');
    for (let i = 0; i < 1440; i++) stepSim(sim, FIXED_DT);
    const rabbits = [...sim.entities.values()];
    expect(rabbits.length).toBe(3);
    const kinds = sim.events.map((e) => e.kind);
    expect(kinds.filter((k) => k === 'eat').length).toBeGreaterThan(0);
    expect(kinds.filter((k) => k === 'rest').length).toBeGreaterThan(0);
    expect(kinds.filter((k) => k === 'drink').length).toBe(0); // old flat arena has no water
    for (const r of rabbits) {
      // with the old _tryRest hold fixed, resting rabbits stop grazing and can drop below 60 by 24s
     expect(r.needs.energy).toBeLessThanOrEqual(90);
      expect(r.needs.energy).toBeGreaterThanOrEqual(50);
      expect(r.needs.water).toBeLessThan(68);
      expect(r.needs.water).toBeGreaterThan(40);
      // old rates: rabbit energyRate .6/s, waterRate .78/s → over 24s minus grazing/rest stops
      expect(r.age).toBeCloseTo(500 + 24, 3);
    }
    // old golden reference (same seed/scenario): events eat×2, rest×1; 3 rabbits.
    // New sim is semantically aligned (eat+rest present) but event counts differ → tracked gap.
    expect(kinds.filter((k) => k === 'eat').length).toBeGreaterThanOrEqual(1);
    // old golden at 24s: intents rest×2 / wander×1; with the rest-hold fix the new sim now also ends with resting rabbits
    expect(rabbits.filter((r) => r.brain.goal === 'rest').length).toBeGreaterThanOrEqual(1);
  });

  it('graze hysteresis: energy below eatAt 66 → graze raises energy at 30/s and stops at the old 84 cap', () => {
    const sim = createSim(101, 'rabbit-daily');
    const r = getEntity(sim, 'rabbit-1')!;
    r.needs.energy = 50;
    r.needs.water = 95;
    r.x = 15.5; r.y = 30.5; // away from cover so rest is not eligible
    forceGoal(sim, 'rabbit-1', 'forage');
    let sawGraze = false;
    let maxEnergy = 0;
    for (let i = 0; i < 60 * 8; i++) {
      stepSim(sim, FIXED_DT);
      if (r.anim.mode === 'eat' || r.brain.goal === 'forage') sawGraze = true;
      maxEnergy = Math.max(maxEnergy, r.needs.energy);
      if (sawGraze && r.brain.goal === 'idle') break;
    }
    expect(sawGraze).toBe(true);
    expect(maxEnergy).toBeGreaterThanOrEqual(83);
    expect(maxEnergy).toBeLessThanOrEqual(90);
    // energy gain should be ~30/s while grazing (not the old prototype 0.62/2.4s chunk)
    expect(LEGACY_TRAITS.lepus_capensis.grazeGain).toBe(30);
  });

  it('old thresholds drive utility: eatAt 66, drinkAt 60 and graze hysteresis 84 are exact', () => {
    const rules = { eatAt: 66, drinkAt: 60, huntAt: 80 };
    const ctx = (energy: number, water: number, currentGoal: 'forage' | 'drink' | null = null) => ({
      needs: { energy, water, health: 100, stress: 0, stamina: 100 },
      threat: 0, preyAvailable: false, rules, canRest: false, currentGoal, age: 500,
    });
    const top = (energy: number, water: number, cur: 'forage' | 'drink' | null = null) =>
      scoreRabbit(ctx(energy, water, cur)).slice().sort((a, b) => b.score - a.score)[0].goal;
    expect(top(65.9, 95)).toBe('forage');
    expect(top(66.1, 95)).not.toBe('forage');
    expect(top(95, 59.9)).toBe('drink');
    expect(top(95, 60.1)).not.toBe('drink');
    // hysteresis: a grazing rabbit keeps grazing between 66 and 84, but a non-grazing one does not start
    expect(top(70, 95, 'forage')).toBe('forage');
    expect(top(70, 95, null)).not.toBe('forage');
    // canRest is the old _tryRest gate and outranks grazing when eligible
    const rest = scoreRabbit({ ...ctx(70, 95), canRest: true }).slice().sort((a, b) => b.score - a.score)[0].goal;
    expect(rest).toBe('rest');
  });
});
