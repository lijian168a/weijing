/**
 * Phase 1 · batch 7: old threat → submit rank chain at a carcass.
 *
 * In `_eatCarcass` when a lower-ranked wolf wants the same carcass:
 *  - alpha: threat 1.4s, threatCooldown 4.0s, stands facing beta;
 *  - beta: submit 2.2s, stress +22, backs away 2.4 tiles, avoidCarcassUntil +7s;
 *  - first time: rank discovery event; later times: submit event.
 * Duel (defiance → standoff/lunge) and wolf-core territory are NOT in this batch.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, FIXED_DT } from '../src/game/sim';
import { SUBMIT_AVOID_TIME, THREAT_COOLDOWN, THREAT_TIME, SUBMIT_TIME } from '../src/game/legacy';

function untilThreat() {
  const sim = createSim(20261221, 'wolf-pack');
  let i = 0;
  for (; i < 240 && sim.stats.threats === 0; i++) stepSim(sim, FIXED_DT);
  const ws = [...sim.entities.values()].filter((e) => e.species === 'wolf');
  return { sim, alpha: ws.find((w) => w.rank === 0)!, beta: ws.find((w) => w.rank === 1)!, ticks: i };
}

describe('phase 1 · threat → submit at the carcass', () => {
  it('alpha threatens 1.4s and beta submits 2.2s: events, timers, stress +22, avoid 7s, back-away movement', () => {
    const { sim, alpha, beta } = untilThreat();
    expect(sim.stats.threats).toBe(1);
    expect(sim.stats.submits).toBe(1);
    expect(sim.stats.ranks).toBe(1);
    expect(sim.events.some((e) => e.kind === 'threat' && e.text.includes('头狼压低喉咙低吼了一声'))).toBe(true);
    expect(sim.events.some((e) => e.kind === 'rank' && e.text.includes('年轻的狼低下头'))).toBe(true);
    expect(sim.carcasses[0].shared).toBe(true);
    expect(alpha.brain.goal).toBe('threat');
    expect(beta.brain.goal).toBe('submit');
    expect(alpha.anim.mode).toBe('threat');
    expect(beta.anim.mode).toBe('submit');
    expect(alpha.threatT).toBeGreaterThan(THREAT_TIME - 0.05);
    expect(alpha.threatT).toBeLessThanOrEqual(THREAT_TIME);
    expect(beta.submitT).toBeGreaterThan(SUBMIT_TIME - 0.05);
    expect(beta.submitT).toBeLessThanOrEqual(SUBMIT_TIME);
    expect(alpha.threatCooldown).toBeGreaterThan(THREAT_COOLDOWN - 0.1);
    expect(beta.avoidCarcassUntil - sim.time).toBeGreaterThan(SUBMIT_AVOID_TIME - 0.1);
    expect(beta.needs.stress).toBeGreaterThan(20);
    const betaStart = { x: beta.x, y: beta.y };
    for (let i = 0; i < 60; i++) stepSim(sim, FIXED_DT);
    expect(Math.hypot(beta.x - betaStart.x, beta.y - betaStart.y)).toBeGreaterThan(0.5);
  });

  it('timers expire in order: alpha resumes the carcass, beta stays away after submit ends', () => {
    const { sim, alpha, beta } = untilThreat();
    for (let i = 0; i < 90; i++) stepSim(sim, FIXED_DT); // +1.5s → alpha threat ended, submit still active
    expect(alpha.brain.goal).not.toBe('threat');
    expect(beta.brain.goal).toBe('submit');
    for (let i = 0; i < 45; i++) stepSim(sim, FIXED_DT); // +0.75s → submit ended
    expect(beta.brain.goal).not.toBe('submit');
    expect(beta.brain.goal).not.toBe('carcass');
    expect(beta.avoidCarcassUntil).toBeGreaterThan(sim.time);
    expect(sim.stats.threats).toBe(1);
    // alpha leaves threat and resumes normal ecology (carcass / re-pack may follow)
    expect(alpha.brain.goal).not.toBe('threat');
    expect(alpha.brain.goal).not.toBe('submit');
  });
});
