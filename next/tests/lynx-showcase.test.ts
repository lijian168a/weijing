/**
 * Phase 1 · batch 11: lynx showcase (2× only, no legacy 1× models on screen)
 * + first lynx-specific rule (daytime rest with restReadyAt cooldown/gates).
 * Lynx rules are new design (no old EcoWorld baseline) and are marked as a v1 draft.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, setNeed, LYNX_SHOWCASE_INITIAL, FIXED_DT } from '../src/game/sim';

describe('phase 1 · lynx showcase (2× only)', () => {
  it('createSim(seed, "lynx-showcase") has only the lynx; no rabbit/fox/wolf; rests after ~5s day window', () => {
    const sim = createSim(20261221, 'lynx-showcase');
    expect(sim.entities.size).toBe(1);
    expect([...sim.entities.values()].map((e) => e.species)).toEqual(['lynx']);
    expect(LYNX_SHOWCASE_INITIAL.length).toBe(1);
    expect(LYNX_SHOWCASE_INITIAL[0].species).toBe('lynx');
    for (let i = 0; i < 480; i++) stepSim(sim, FIXED_DT); // 8s
    const lynx = getEntity(sim, 'lynx')!;
    expect(sim.events.some((e) => e.kind === 'rest')).toBe(true);
    expect(lynx.brain.goal).toBe('rest');
    expect(lynx.anim.mode).toBe('rest');
    expect(lynx.restReadyAt).toBeGreaterThan(sim.time);
    expect(sim.events.some((e) => e.kind === 'kill' || e.kind === 'hunt')).toBe(false);
  });

  it('lynx rest gate: energy below 55 blocks rest (new lynx v1 rule); no legacy species are introduced', () => {
    const sim = createSim(20261221, 'lynx-showcase');
    setNeed(sim, 'lynx', 'energy', 40);
    for (let i = 0; i < 480; i++) stepSim(sim, FIXED_DT);
    expect(sim.events.some((e) => e.kind === 'rest')).toBe(false);
    expect(getEntity(sim, 'lynx')!.brain.goal).not.toBe('rest');
    expect([...sim.entities.values()].every((e) => e.species === 'lynx')).toBe(true);
  });
});
