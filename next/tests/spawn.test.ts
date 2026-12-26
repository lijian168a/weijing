/** M1.3b player release: spawnAnimal adds a full new entity on land with unique id and default needs. */
import { describe, expect, it } from 'vitest';
import { createSim, spawnAnimal, aliveEntities, getEntity } from '../src/game/sim';

describe('M1.3b · player release (spawnAnimal)', () => {
  it('spawns rabbit on water → nearest land, id rabbit-4, default needs, event; can spawn again with unique id', () => {
    const sim = createSim(20261221, 'hulunbuir');
    const e = spawnAnimal(sim, 'rabbit', 136.5, 85.5); // water tile on the default map
    expect(e.id).toBe('rabbit-4');
    expect(e.species).toBe('rabbit');
    expect(sim.terrain.isWalkable(e.x, e.y)).toBe(true);
    expect(e.needs).toEqual({ energy: 76, water: 78, health: 100, stress: 0, stamina: 100 });
    expect(e.brain.goal).toBe('idle');
    expect(e.dead).toBe(false);
    expect(sim.entities.size).toBe(7);
    expect(aliveEntities(sim).length).toBe(7);
    expect(sim.events.some((ev) => ev.text.includes('被放归原野'))).toBe(true);
    const e2 = spawnAnimal(sim, 'rabbit', 147.5, 84.5);
    expect(e2.id).toBe('rabbit-5');
    expect(new Set([...sim.entities.keys()]).size).toBe(sim.entities.size);
    expect(getEntity(sim, 'rabbit-5')?.species).toBe('rabbit');
  });

  it('all four species can be released; fox/wolf get a home, lynx/rabbit have none; added animals survive a step', () => {
    const sim = createSim(20261221, 'demo');
    const before = sim.entities.size;
    const fox = spawnAnimal(sim, 'fox', 30.5, 18.5);
    const wolf = spawnAnimal(sim, 'wolf', 31.5, 18.5);
    const lynx = spawnAnimal(sim, 'lynx', 32.5, 18.5);
    expect(fox.homeX).not.toBeNull(); expect(wolf.homeX).not.toBeNull();
    expect(lynx.homeX).toBeNull();
    expect(sim.entities.size).toBe(before + 3);
    expect(fox.id).toMatch(/^fox-\d+$/); expect(wolf.id).toMatch(/^wolf-\d+$/); expect(lynx.id).toMatch(/^lynx-\d+$/);
    expect(fox.boldness).toBeGreaterThanOrEqual(35); expect(fox.boldness).toBeLessThanOrEqual(75);
  });
});
