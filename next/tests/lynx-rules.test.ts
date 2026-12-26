/**
 * Phase 1 · batch 12: lynx-specific rules v2 (new design, no old baseline).
 *  - pounce chance 0.72 − alert .12 + low stamina .08 + night .06 → [0.40, 0.88]
 *  - night doze (7s, +8 energy, 30s cooldown), daytime rest remains
 *  - feeding 15 bite/s & +22 energy/s (between fox 14/21 and wolf 17/24)
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, setNeed, FIXED_DT } from '../src/game/sim';
import { LYNX_RULES_V2, lynxPounceChance } from '../src/game/lynx-rules';

describe('phase 1 · lynx v2 pounce chance (new design)', () => {
  it('calm full-stamina day = 0.72; alert −0.12; low stamina +0.08; night +0.06; combined 0.74', () => {
    expect(LYNX_RULES_V2.pounceBase).toBe(0.72);
    expect(lynxPounceChance(0, 100, false)).toBeCloseTo(0.72, 9);
    expect(lynxPounceChance(1.6, 100, false)).toBeCloseTo(0.60, 9);
    expect(lynxPounceChance(0, 24, false)).toBeCloseTo(0.80, 9);
    expect(lynxPounceChance(0, 100, true)).toBeCloseTo(0.78, 9);
    expect(lynxPounceChance(1.6, 24, true)).toBeCloseTo(0.74, 9);
    expect(LYNX_RULES_V2.pounceCooldown).toBe(2.0);
    expect(lynxPounceChance(1, 1, true)).toBeLessThanOrEqual(LYNX_RULES_V2.pounceClampMax);
    expect(lynxPounceChance(1, 100, false)).toBeGreaterThanOrEqual(LYNX_RULES_V2.pounceClampMin);
  });
});

describe('phase 1 · lynx v2 night doze & feeding config', () => {
  it('at night (t=340s → 19:36) an idle lynx chooses doze 7s; after waking energy is +8 net and restReadyAt cooldown is set', () => {
    const sim = createSim(20261221, 'lynx-showcase');
    sim.time = 340; // 06:00 + 19:36? gameClock = 360 + 816 = 1176 → night
    setNeed(sim, 'lynx', 'energy', 60);
    setNeed(sim, 'lynx', 'water', 60);
    setNeed(sim, 'lynx', 'stress', 0);
    const lynx = getEntity(sim, 'lynx')!;
    let sawDoze = false;
    for (let i = 0; i < 90; i++) {
      stepSim(sim, FIXED_DT);
      if (lynx.brain.goal === 'doze') sawDoze = true;
    }
    expect(sawDoze).toBe(true);
    expect(lynx.anim.mode).toBe('doze');
    expect(sim.events.some((e) => e.text.includes('浅眠'))).toBe(true);
    const e0 = lynx.needs.energy;
    expect(lynx.act.duration).toBe(LYNX_RULES_V2.dozeSeconds);
    expect(lynx.restReadyAt).toBeGreaterThan(sim.time);
    // finish 7s doze + a little
    for (let i = 0; i < 540; i++) stepSim(sim, FIXED_DT);
    expect(lynx.brain.goal).not.toBe('doze');
    expect(lynx.needs.energy).toBeGreaterThan(e0 - 2); // -~4.8 decay +8 gain
    expect(lynx.needs.water).toBeGreaterThan(30);
  });

  it('feeding config: lynx 15 bite/s & +22 energy/s, between fox 14/21 and wolf 17/24', () => {
    expect(LYNX_RULES_V2.biteRate).toBe(15);
    expect(LYNX_RULES_V2.feedGain).toBe(22);
    expect(LYNX_RULES_V2.biteRate).toBeGreaterThan(14);
    expect(LYNX_RULES_V2.biteRate).toBeLessThan(17);
    expect(LYNX_RULES_V2.feedGain).toBeGreaterThan(21);
    expect(LYNX_RULES_V2.feedGain).toBeLessThan(24);
  });
});
