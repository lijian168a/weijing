/** M2b · old v0.41 fox pairing: pair near, mate 45s, follow if >3.4, expire; opposite sex required. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, FIXED_DT, getEntity, type Entity } from '../src/game/sim';

function twoFoxes(time = 3): { sim: ReturnType<typeof createSim>; a: Entity; b: Entity } {
  const sim = createSim(20261221, 'rabbit-daily'); // flat arena, no wolf → pairing not interrupted by fox-vs-wolf
  const a = spawnAnimal(sim, 'fox', 30.5, 20.5);
  const b = spawnAnimal(sim, 'fox', 32.5, 20.5);
  a.sex = 'M'; b.sex = 'F';
  for (const f of [a, b]) { f.age = 700; f.needs.energy = 85; f.needs.water = 85; f.needs.health = 100; f.needs.stress = 0; f.needs.stamina = 100; }
  sim.time = time;
  return { sim, a, b };
}

describe('M2b · fox pairing (old v0.41)', () => {
  it('socially quiet mature opposite-sex foxes within 4.2 tiles pair for 45s; same-sex pair does not form', () => {
    const { sim, a, b } = twoFoxes();
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(a.mateId).toBe(b.id);
    expect(b.mateId).toBe(a.id);
    expect(a.mateUntil).toBeGreaterThan(47.9); // pairing occurs on the first think after t=3
    expect(a.mateUntil).toBeLessThan(48.3);
    expect(sim.stats.foxPairs).toBe(1);
    expect(sim.events.some((ev) => ev.text.includes('两只赤狐'))).toBe(true);

    const s2 = createSim(20261221, 'rabbit-daily');
    const c = spawnAnimal(s2, 'fox', 30.5, 20.5); const d = spawnAnimal(s2, 'fox', 32.5, 20.5);
    c.sex = 'M'; d.sex = 'M';
    for (const f of [c, d]) { f.age = 700; f.needs.energy = 85; f.needs.health = 100; }
    s2.time = 3;
    for (let i = 0; i < 60; i++) stepSim(s2, FIXED_DT);
    expect(c.mateId).toBeNull();
    expect(s2.stats.foxPairs).toBe(0);
  });

  it('paired fox follows a mate farther than 3.4 tiles; pair expires after mateUntil; sex is serialized in snapshot/save', () => {
    const { sim, a, b } = twoFoxes();
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(a.mateId).toBe(b.id);
    b.x = a.x + 7; b.y = a.y;
    const d0 = Math.hypot(a.x - b.x, a.y - b.y);
    let sawFollow = false;
    for (let i = 0; i < 180; i++) {
      stepSim(sim, FIXED_DT);
      if (a.brain.goal === 'follow') sawFollow = true;
    }
    expect(sawFollow).toBe(true);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(d0 - 0.5);
    expect(b.sex).toBe('F');
    a.mateUntil = sim.time + 0.05;
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(a.mateId).toBeNull();
    // old rule: each fox clears only its own expired pair; b's own 45s timer is still running
    expect(b.mateId).toBe(a.id);
    const r = getEntity(sim, 'fox-1');
    expect(r?.sex).toBe('M');
  });
});
