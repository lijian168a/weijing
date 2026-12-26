/** M2d · rabbit birth + young follow/play (old v0.41; nurse/guard NOT migrated yet). */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, getEntity, FIXED_DT } from '../src/game/sim';
import { LEGACY_TRAITS } from '../src/game/legacy';

describe('M2d · rabbit mother & young (birth / follow / play; no nurse/guard yet)', () => {
  it('adult female + male with energy≥74 / water≥56 / birthCooldown 0 gives birth (1–2 babies, motherId, 30s cooldown, stat/event)', () => {
    const sim = createSim(20261221, 'rabbit-daily');
    const mom = spawnAnimal(sim, 'rabbit', 30.5, 20.5, { age: 700, energy: 85, water: 85, sex: 'F' });
    mom.birthCooldown = 0;
    const male = getEntity(sim, 'rabbit-1')!;
    male.sex = 'M'; male.age = 600;
    sim.time = 3;
    const before = sim.entities.size;
    for (let i = 0; i < 120; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.births).toBeGreaterThanOrEqual(1);
    expect(sim.entities.size).toBeGreaterThan(before);
    expect(sim.events.some((ev) => ev.kind === 'birth')).toBe(true);
    const babies = [...sim.entities.values()].filter((e) => e.motherId === mom.id);
    expect(babies.length).toBe(sim.stats.births);
    expect(babies.length).toBeGreaterThanOrEqual(1);
    expect(babies.length).toBeLessThanOrEqual(2);
    for (const b of babies) {
      expect(b.species).toBe('rabbit');
      expect(b.age).toBeLessThan(2);
      expect(b.needs.energy).toBeGreaterThan(55);
    }
    expect(mom.birthCooldown).toBeGreaterThan(0);
    expect(mom.birthCooldown).toBeLessThanOrEqual(LEGACY_TRAITS.lepus_capensis.birthCooldown + 0.1);
  });

  it('young rabbits follow mother when >1.4 tiles; two young rabbits near each other play (event/stat/goal)', () => {
    const sim = createSim(20261221, 'rabbit-daily');
    const mom = spawnAnimal(sim, 'rabbit', 30.5, 20.5, { age: 700, energy: 85, water: 85, sex: 'F' });
    mom.birthCooldown = 99;
    const y1 = spawnAnimal(sim, 'rabbit', 34.5, 20.5, { age: 5, motherId: mom.id, energy: 60, water: 70, sex: 'F' });
    const y2 = spawnAnimal(sim, 'rabbit', 41.5, 20.5, { age: 5, motherId: mom.id, energy: 60, water: 70, sex: 'M' });
    sim.time = 3;
    let sawFollow = false;
    for (let i = 0; i < 60; i++) { stepSim(sim, FIXED_DT); if (y1.brain.goal === 'follow') sawFollow = true; }
    expect(sawFollow).toBe(true);
    expect(sim.events.some((ev) => ev.kind === 'follow' && ev.text.includes(y1.label))).toBe(true);
    expect(y1.brain.targetId === mom.id || y2.brain.targetId === mom.id).toBe(true);
    // bring the two young together (away from mother) to trigger play
    y1.x = 35.5; y1.y = 30.5; y2.x = 36.6; y2.y = 30.5;
    y1.playCooldown = 0; y2.playCooldown = 0;
    for (let i = 0; i < 90 && sim.stats.plays === 0; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.plays).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((ev) => ev.kind === 'play')).toBe(true);
    expect([y1.brain.goal, y2.brain.goal].includes('play') || [y1.anim.mode, y2.anim.mode].includes('play')).toBe(true);
  });
});
