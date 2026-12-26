/** Rabbit day-rest hold: old `_tryRest` stays resting until restT/window ends or threat/stress/health wake. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, FIXED_DT, getEntity, type Entity } from '../src/game/sim';

function findRested(sim: ReturnType<typeof createSim>): { r: Entity; startedAt: number } | null {
  for (const r of sim.entities.values()) if (r.brain.goal === 'rest' && r.anim.mode === 'rest') return { r, startedAt: sim.time };
  return null;
}

describe('rabbit day-rest hold (old _tryRest)', () => {
  it('rest lasts the full act duration (19s) without being cut by the next think; restReadyAt cooldown is set', () => {
    const sim = createSim(101, 'rabbit-daily');
    const r = getEntity(sim, 'rabbit-1')!;
    r.needs.energy = 70; r.needs.water = 80; r.needs.stress = 0; r.needs.health = 100;
    r.restReadyAt = 0;
    let found: { r: Entity; startedAt: number } | null = null;
    for (let i = 0; i < 60 * 20 && !found; i++) { stepSim(sim, FIXED_DT); found = findRested(sim); }
    expect(found, 'rabbit should start resting within 20s at cover').toBeTruthy();
    const { r: rester, startedAt } = found!;
    const dur = rester.act.duration;
    expect(dur).toBeGreaterThanOrEqual(18);
    expect(dur).toBeLessThanOrEqual(22);
    expect(rester.restReadyAt).toBeGreaterThanOrEqual(startedAt + dur + 35);
    // old _tryRest hold: 3s later still resting, same spot
    for (let i = 0; i < 180; i++) stepSim(sim, FIXED_DT);
    expect(rester.brain.goal).toBe('rest');
    expect(rester.anim.mode).toBe('rest');
    // run to just after the natural end; it must then wake and not instantly re-rest
    let guard = 0;
    while (rester.brain.goal === 'rest' && guard++ < 60 * 25) stepSim(sim, FIXED_DT);
    expect(sim.time - startedAt).toBeGreaterThanOrEqual(dur - 0.1);
    expect(rester.brain.goal).not.toBe('rest');
    expect(rester.restReadyAt).toBeGreaterThan(sim.time);
  });

  it('early wake: stress ≥ 48 breaks a day-rest; rest stays off until cooldown/window allows again', () => {
    const sim = createSim(101, 'rabbit-daily');
    const r = getEntity(sim, 'rabbit-1')!;
    r.needs.energy = 70; r.needs.water = 80; r.needs.stress = 0; r.needs.health = 100; r.restReadyAt = 0;
    let found: { r: Entity; startedAt: number } | null = null;
    for (let i = 0; i < 60 * 20 && !found; i++) { stepSim(sim, FIXED_DT); found = findRested(sim); }
    expect(found).toBeTruthy();
    const rester = found!.r;
    rester.needs.stress = 55;
    let woke = false;
    for (let i = 0; i < 60 * 2 && !woke; i++) { stepSim(sim, FIXED_DT); woke = rester.brain.goal !== 'rest'; }
    expect(woke).toBe(true);
    expect(rester.anim.mode).not.toBe('rest');
    // immediate re-rest is blocked by restReadyAt (cooldown from the original start)
    for (let i = 0; i < 60 * 2; i++) stepSim(sim, FIXED_DT);
    expect(rester.brain.goal).not.toBe('rest');
  });
});
