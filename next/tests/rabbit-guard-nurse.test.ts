/** M2e · mother guard (fox near young) + nurse (3.2s, 55s cooldown, time>18). */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, FIXED_DT } from '../src/game/sim';

describe('M2e · rabbit mother guard & nurse', () => {
  it('fox 4.4–9.5 tiles away with young within 4.2 → mother guards (event/stat/cooldown/goal guard)', () => {
    const sim = createSim(20261221, 'rabbit-daily');
    const mom = spawnAnimal(sim, 'rabbit', 30.5, 20.5, { age: 700, energy: 85, water: 85, sex: 'F' });
    mom.birthCooldown = 99;
    const young = spawnAnimal(sim, 'rabbit', 31.5, 20.5, { age: 5, motherId: mom.id, energy: 60, water: 70, sex: 'F' });
    const fox = spawnAnimal(sim, 'fox', 37.5, 20.5, { age: 700, energy: 60, water: 75, sex: 'M' });
    fox.needs.energy = 60;
    sim.time = 3;
    let sawGuard = false;
    for (let i = 0; i < 40; i++) { stepSim(sim, FIXED_DT); if (mom.brain.goal === 'guard') sawGuard = true; }
    expect(sim.stats.guards).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((ev) => ev.kind === 'guard' && ev.text.includes('母兔挡在了前面'))).toBe(true);
    expect(mom.guardCooldown).toBeGreaterThan(0);
    expect(sawGuard).toBe(true);
    expect(young.motherId).toBe(mom.id);
    // old mother-threat follow-up: while the fox stays near after guard → 1.2s stomp warning (9s cooldown)
    let sawMotherThreat = false;
    for (let i = 0; i < 180 && !sawMotherThreat; i++) { stepSim(sim, FIXED_DT); if (mom.brain.goal === 'threat' && sim.stats.motherThreats > 0) sawMotherThreat = true; }
    expect(sim.stats.motherThreats).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((ev) => ev.kind === 'threat' && ev.text.includes('跺了跺后腿'))).toBe(true);
    expect(sawMotherThreat).toBe(true);
  });

  it('no predator, young within 2.0, time>18 & good condition → nurse 3.2s with 55s cooldown; mother returns to normal after', () => {
    const sim = createSim(20261221, 'rabbit-daily');
    const mom = spawnAnimal(sim, 'rabbit', 30.5, 20.5, { age: 700, energy: 85, water: 70, sex: 'F' });
    mom.birthCooldown = 99; mom.nurseCooldown = 0;
    spawnAnimal(sim, 'rabbit', 31.1, 20.5, { age: 5, motherId: mom.id, energy: 60, water: 70, sex: 'F' });
    sim.time = 20;
    let sawNurse = false;
    for (let i = 0; i < 60; i++) { stepSim(sim, FIXED_DT); if (mom.brain.goal === 'nurse') sawNurse = true; }
    expect(sim.stats.nurses).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((ev) => ev.kind === 'nurse' && ev.text.includes('伏下身子'))).toBe(true);
    expect(sawNurse).toBe(true);
    expect(mom.nurseCooldown).toBeGreaterThan(sim.time);
    expect(mom.nurseCooldown - sim.time).toBeLessThanOrEqual(56);
    for (let i = 0; i < 240; i++) stepSim(sim, FIXED_DT);
    expect(mom.brain.goal).not.toBe('nurse');
  });
});
