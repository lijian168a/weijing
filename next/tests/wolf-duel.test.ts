/**
 * Phase 1 · batch 9: duel state machine (`_duelStart` → `_updateFights` → `_duelEnd`).
 *
 * threat 1.2s → standoff 0.65s → lunge 0.45s → hurt 0.55s → (round 2) → fight-end.
 * Hit chance = clamp(0.64 + (confA−confB)/200 + 0.12 wolf-vs-fox, 0.30, 0.92);
 * wolf→fox hit 14, wolf→wolf 11, fox hit 7; health floor 1 (duel never kills).
 * Triggers covered: wolf core territory (warn → duel) + bold hungry beta defying alpha at a carcass.
 * Carcass duel (`_foxWillHold`/`_foxWillDefend`) is NOT wired yet.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, FIXED_DT } from '../src/game/sim';

function runUntil(sim: ReturnType<typeof createSim>, pred: () => boolean, maxTicks = 900) {
  for (let i = 0; i < maxTicks; i++) { stepSim(sim, FIXED_DT); if (pred()) return i + 1; }
  return -1;
}

describe('phase 1 · territory duel (wolf vs fox in wolf core)', () => {
  it('warn → wolf-vs-fox duel → threat/standoff/lunge/hit → fight-end; loser submits and backs off', () => {
    const sim = createSim(20261221);
    const fox = getEntity(sim, 'fox')!;
    const wolf = getEntity(sim, 'wolf')!;
    // Put fox inside the wolf core and also make this its own home, so it holds instead of avoiding.
    fox.homeX = 49.5; fox.homeY = 17.0; fox.x = 49.5; fox.y = 17.0;
    let fightAt = -1;
    for (let i = 0; i < 360 && fightAt < 0; i++) {
      stepSim(sim, FIXED_DT);
      if (sim.stats.fights > 0) fightAt = sim.time;
    }
    expect(fightAt).toBeGreaterThan(0);
    expect(sim.stats.fights).toBe(1);
    expect(sim.stats.wolfTerritory).toBe(1);
    expect(wolf.fightKind).toBe('territory');
    expect(wolf.fightRole).toBe('attacker');
    expect(fox.fightRole).toBe('defender');
    expect(wolf.fightPhase).toBe('threat');
    expect(wolf.fightWithId).toBe('fox');
    expect(fox.fightWithId).toBe('wolf');
    // run to fight-end
    const ended = runUntil(sim, () => sim.events.some((e) => e.kind === 'fight-end'), 600);
    expect(ended).toBeGreaterThan(0);
    const kinds = sim.events.map((e) => e.kind);
    for (const k of ['threat', 'standoff', 'lunge', 'fight-end']) expect(kinds, 'missing ' + k).toContain(k);
    expect(kinds.includes('hit') || kinds.includes('fight-miss')).toBe(true);
    expect(sim.stats.lunges).toBeGreaterThanOrEqual(1);
    expect(sim.stats.hits + sim.stats.misses).toBe(sim.stats.lunges);
    expect(sim.events.some((e) => e.kind === 'fight-end' && e.text.includes('核心领地'))).toBe(true);
    expect(wolf.fightWithId).toBeNull();
    expect(fox.fightWithId).toBeNull();
    expect(wolf.fightCooldown).toBeGreaterThan(sim.time);
    expect(fox.fightCooldown).toBeGreaterThan(sim.time);
    expect(fox.brain.goal).toBe('submit');
    expect(fox.submitT).toBeGreaterThan(0);
    expect(fox.avoidCarcassUntil).toBeGreaterThan(sim.time);
    expect(sim.stats.submits).toBeGreaterThanOrEqual(1);
    expect(fox.needs.health < 100 || wolf.needs.health < 100).toBe(true);
    expect(fox.needs.health).toBeGreaterThanOrEqual(1);
  });
});

describe('phase 1 · rank duel (bold hungry beta defies alpha)', () => {
  it('beta with boldness≥62, energy≤55, health/stamina high defies; duel resolves; ranks stay or swap consistently', () => {
    const sim = createSim(20261221, 'wolf-pack');
    const alpha = getEntity(sim, 'wolf-1')!;
    const beta = getEntity(sim, 'wolf-2')!;
    beta.needs.energy = 40;
    beta.boldness = 70;
    begin: {
      const f = runUntil(sim, () => sim.stats.fights > 0, 300);
      expect(f).toBeGreaterThan(0);
    }
    expect(sim.stats.fights).toBe(1);
    expect(alpha.fightKind).toBe('rank');
    expect(alpha.fightRole).toBe('attacker');
    expect(beta.fightRole).toBe('defender');
    const ended = runUntil(sim, () => sim.events.some((e) => e.kind === 'fight-end' || e.kind === 'rank'), 600);
    expect(ended).toBeGreaterThan(0);
    expect(sim.stats.lunges).toBeGreaterThanOrEqual(1);
    expect(sim.stats.hits + sim.stats.misses).toBe(sim.stats.lunges);
    const kinds = sim.events.map((e) => e.kind);
    for (const k of ['threat', 'standoff', 'lunge']) expect(kinds, 'missing ' + k).toContain(k);
    expect(kinds.some((k) => k === 'hit' || k === 'fight-miss')).toBe(true);
    expect(kinds.some((k) => k === 'rank' || k === 'submit' || k === 'fight-end')).toBe(true);
    expect(alpha.fightWithId).toBeNull();
    expect(beta.fightWithId).toBeNull();
    expect(alpha.fightCooldown).toBeGreaterThan(sim.time);
    expect(beta.submitT).toBeGreaterThan(0);
    expect(beta.brain.goal).toBe('submit');
    // winner must have lower rank number; both ranks remain {0,1}
    const ws = [alpha, beta].sort((a, b) => a.rank - b.rank);
    expect(ws.map((w) => w.rank)).toEqual([0, 1]);
    // hit target (defender or attacker) lost some health; duel never kills
    expect(alpha.needs.health > 0 && beta.needs.health > 0).toBe(true);
    expect(alpha.needs.health < 100 || beta.needs.health < 100).toBe(true);
  });
});
