/** M2n phase 2: rain → rabbit seeks cover, rests under it (shelters stat/event), leaves when rain stops. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, spawnAnimal, startRain, stopRain, FIXED_DT } from '../src/game/sim';

describe('M2n phase 2 · rabbit rain shelter', () => {
  it('rain with a nearby forest tile → rabbit moves to cover, shelters (stat/event), leaves after rain', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const t = sim.terrain;
    let spot: { x: number; y: number } | null = null;
    for (let y = 1; y < t.rows - 1 && !spot; y++) for (let x = 1; x < t.cols - 1 && !spot; x++) {
      if (!t.isCover(x + 0.5, y + 0.5)) continue;
      if (!t.isWalkable(x + 0.5, y + 0.5)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (t.isWalkable(x + dx + 0.5, y + dy + 0.5) && !t.isCover(x + dx + 0.5, y + dy + 0.5)) { spot = { x: x + dx + 0.5, y: y + dy + 0.5 }; break; }
      }
    }
    expect(spot).toBeTruthy();
    const rabbit = spawnAnimal(sim, 'rabbit', spot!.x, spot!.y, { sex: 'M', age: 500, energy: 80, water: 80 });
    rabbit.needs.energy = 80; rabbit.needs.water = 80;
    startRain(sim, 24);
    let sawShelterGoal = false;
    for (let i = 0; i < 60 * 10 && sim.stats.shelters === 0; i++) { stepSim(sim, FIXED_DT); if (rabbit.brain.goal === 'shelter') sawShelterGoal = true; }
    expect(sawShelterGoal).toBe(true);
    expect(sim.stats.shelters).toBeGreaterThanOrEqual(1);
    expect(sim.events.some((ev) => ev.kind === 'shelter' && ev.text.includes('躲雨'))).toBe(true);
    expect(rabbit.brain.goal).toBe('shelter');
    stopRain(sim);
    for (let i = 0; i < 60 * 2; i++) stepSim(sim, FIXED_DT);
    expect(rabbit.brain.goal).not.toBe('shelter');
    expect(sim.stats.shelters).toBe(1);
  });
});
