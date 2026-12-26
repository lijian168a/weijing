/**
 * Phase 1 · batch 8: old v0.46 wolf-core warning + fox avoidance / home hold.
 *
 *  - mapScaleOf: 96×64=1, 320×200=2.5, 60×36 clamped to 1.
 *  - Wolf core: 7×scale around `_wolfPackHome`; no carcass / no pack → fox inside
 *    the core triggers warn 4.5s (cooldown 2.5s, wolfCoreAlerts), approach or threat.
 *  - Fox: wary 8×scale (10× at own 4×scale home); hold with threat 1.4s when the
 *    wolf is in fox home, otherwise avoid (walk 1.35×) and flee the patch.
 * Territory duel itself is NOT in this batch.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, FIXED_DT } from '../src/game/sim';
import {
  mapScaleOf, WOLF_CORE_RADIUS, WOLF_CORE_WARN_TIME, WOLF_CORE_COOLDOWN,
  FOX_HOME_RADIUS, FOX_WARY_RADIUS, FOX_HOME_WARY_RADIUS, FOX_AVOID_SPEED_MUL,
} from '../src/game/legacy';

describe('phase 1 · wolf core warning', () => {
  it('mapScaleOf matches old (96×64=1, 320×200=2.5, 60×36 clamps to 1)', () => {
    expect(mapScaleOf(96, 64)).toBe(1);
    expect(mapScaleOf(60, 36)).toBe(1);
    expect(mapScaleOf(160, 96)).toBeCloseTo(Math.sqrt(15360 / 6144), 9);
    expect(mapScaleOf(320, 200)).toBe(2.5);
    expect(WOLF_CORE_RADIUS).toBe(7);
    expect(WOLF_CORE_WARN_TIME).toBe(4.5);
    expect(WOLF_CORE_COOLDOWN).toBe(2.5);
  });

  it('a fox inside the wolf core triggers wolf-core alert + threat; fox alerts and avoids', () => {
    const sim = createSim(20261221);
    const fox = getEntity(sim, 'fox')!;
    const wolf = getEntity(sim, 'wolf')!;
    // wolf home = (51, 16.4), core radius 7 → put fox at (49.2, 17.0), close to wolf
    fox.x = 49.2; fox.y = 17.0;
    const homeX = fox.homeX!;
    let sawWolfCore = false;
    for (let i = 0; i < 90; i++) {
      stepSim(sim, FIXED_DT);
      if (sim.events.some((e) => e.kind === 'wolf-core')) sawWolfCore = true;
    }
    expect(sawWolfCore).toBe(true);
    expect(sim.stats.wolfCoreAlerts).toBeGreaterThanOrEqual(1);
    expect(sim.stats.foxAvoids).toBeGreaterThanOrEqual(1);
    expect(fox.alertT).toBeGreaterThan(0);
    expect(wolf.alertT).toBeGreaterThan(0);
    expect(wolf.wolfWarnId).toBe('fox');
    // fox left the patch / moved away from its original spot
    expect(Math.hypot(fox.x - 49.2, fox.y - 17.0)).toBeGreaterThan(0.5);
    expect(fox.brain.goal).not.toBe('threat');
    expect(homeX).toBeLessThan(49.2);
  });

  it('fox at its own home holds the wolf with a 1.4s threat instead of avoiding', () => {
    const sim = createSim(20261221);
    const fox = getEntity(sim, 'fox')!;
    const wolf = getEntity(sim, 'wolf')!;
    wolf.needs.energy = 95; wolf.needs.water = 95; // not hungry → stays near fox home
    wolf.x = 44.0; wolf.y = 26.0; // wolf within fox home radius 4
    fox.x = 43.2; fox.y = 26.0;
    let sawHold = false;
    for (let i = 0; i < 90; i++) {
      stepSim(sim, FIXED_DT);
      if (sim.events.some((e) => e.kind === 'threat' && e.text.includes('赤狐挡在巢域前'))) sawHold = true;
    }
    expect(sawHold).toBe(true);
    expect(sim.stats.foxWolfHolds).toBeGreaterThanOrEqual(1);
    expect(fox.alertT).toBeGreaterThan(0);
    expect(fox.threatCooldown).toBeGreaterThan(0);
    expect(fox.homeX).toBe(43.2);
    expect(FOX_HOME_RADIUS).toBe(4);
    expect(FOX_WARY_RADIUS).toBe(8);
    expect(FOX_HOME_WARY_RADIUS).toBe(10);
    expect(FOX_AVOID_SPEED_MUL).toBe(1.35);
  });
});
