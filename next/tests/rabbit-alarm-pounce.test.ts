/**
 * Phase 1 · batch 3: rabbit alarm / herd flee + fox pounce chance.
 *
 * Old rules: `_alarm` (7.2s per-rabbit cooldown, 2.6s global gap, 7.2 tile herd,
 * 2.6s shared flee direction); `_thinkFox` pounceChance 0.66 ± age / alertT /
 * stamina, clamp [0.35, 0.86]; `_pounceMiss` 2.2s cooldown.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, FIXED_DT } from '../src/game/sim';
import { foxPounceChance, LEGACY_TRAITS } from '../src/game/legacy';

describe('phase 1 · rabbit alarm & herd flee', () => {
  it('a nearby predator triggers alarm; both nearby rabbits join, share the flee direction and run', () => {
    const sim = createSim(20261221);
    const r1 = getEntity(sim, 'rabbit-1')!, r2 = getEntity(sim, 'rabbit-2')!, r3 = getEntity(sim, 'rabbit-3')!;
    r1.x = 28.6; r1.y = 13.0;
    r2.x = 29.6; r2.y = 14.0;
    r3.x = 30.4; r3.y = 13.4;
    const lynx = getEntity(sim, 'lynx')!;
    lynx.x = 26.6; lynx.y = 13.2;
    const fox = getEntity(sim, 'fox')!, wolf = getEntity(sim, 'wolf')!;
    fox.x = 8; fox.y = 30; wolf.x = 55; wolf.y = 33;
    let firstAlarm = -1;
    for (let i = 0; i < 180; i++) {
      stepSim(sim, FIXED_DT);
      if (firstAlarm < 0 && sim.stats.alarms > 0) firstAlarm = sim.time;
    }
    expect(firstAlarm).toBeGreaterThan(0);
    expect(firstAlarm).toBeLessThan(1.5);
    expect(sim.stats.alarms).toBe(1);
    expect(sim.stats.alarmHerd).toBe(2);
    expect(sim.events.some((e) => e.kind === 'alarm' && e.text.includes('跳脚报警'))).toBe(true);
    for (const r of [r1, r2, r3]) {
      expect(r.brain.goal).toBe('flee');
      expect(r.threatId).toBe('lynx');
      expect(r.alertT).toBeGreaterThan(0);
      expect(r.fleeDirX).toBeCloseTo(r1.fleeDirX!, 6);
      expect(r.fleeDirY).toBeCloseTo(r1.fleeDirY!, 6);
    }
    // they actually moved away from the lynx in the shared direction (opposite of fleeDir)
    expect(r1.x).toBeLessThan(28.6);
    expect(r2.x).toBeLessThan(29.6);
    expect(r3.x).toBeLessThan(30.4);
  });

  it('old alarm cadence: alarm events in the default 20s demo are at least 2.6s apart', () => {
    const sim = createSim(20261221);
    // events buffer is capped; collect alarm events while stepping instead of reading at the end
    const times: number[] = [];
    let lastId = 0;
    for (let i = 0; i < 1200; i++) {
      stepSim(sim, FIXED_DT);
      for (const ev of sim.events) {
        if (ev.id > lastId) {
          if (ev.kind === 'alarm') times.push(ev.t);
          lastId = ev.id;
        }
      }
    }
    expect(sim.stats.alarms).toBeGreaterThanOrEqual(2);
    expect(times.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(2.6 - 1e-9);
  });
});

describe('phase 1 · fox pounce chance (old formula, clamped)', () => {
  const base = LEGACY_TRAITS.vulpes_vulpes.pounceChance;
  it('base .66 for adult, calm, full-stamina rabbit; old modifiers apply', () => {
    expect(base).toBe(0.66);
    expect(foxPounceChance(base, 500, 0, 100)).toBeCloseTo(0.66, 9);  // adult, calm, stamina full
    expect(foxPounceChance(base, 479, 0, 100)).toBeCloseTo(0.76, 9);  // juvenile +0.10
    expect(foxPounceChance(base, 500, 2, 100)).toBeCloseTo(0.56, 9);  // alerted −0.10
    expect(foxPounceChance(base, 500, 0, 24.9)).toBeCloseTo(0.74, 9); // low stamina +0.08
    expect(foxPounceChance(base, 479, 2, 24)).toBeCloseTo(0.74, 9);   // +.10 −.10 +.08
  });

  it('clamps to the old [0.35, 0.86] window', () => {
    expect(foxPounceChance(0.95, 500, 0, 100)).toBe(0.86);
    expect(foxPounceChance(0.2, 500, 0, 100)).toBe(0.35);
    expect(foxPounceChance(0.66, 500, 0, 100)).toBeLessThanOrEqual(0.86);
  });
});
