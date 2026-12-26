/**
 * Phase 1 · batch 5: old wolf pack rules (`_thinkWolf` / `_findWolfPartner`).
 *
 * Two wolves: one chase (BT hunt, sprint 5.1), one flank (2.6 tiles past the prey
 * relative to chaser, sprint 5.1, catch at ≤1.0). Pack lasts 9s; give up at 9.5s
 * (huntRestT 5.5); solo wolf gives up at 8.5s; partner must be <96 energy within 15.
 */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, getEntity, forceGoal, FIXED_DT } from '../src/game/sim';
import { SPECIES } from '../src/game/species';
import {
  WOLF_HUNT_MAX_TIME, WOLF_PACK_MAX_TIME, WOLF_PACK_GIVEUP_TIME, WOLF_PACK_BREAK_REST,
  WOLF_PACK_FLANK_OFFSET, WOLF_PACK_CATCH_RANGE,
} from '../src/game/legacy';

const wolves = (sim: ReturnType<typeof createSim>) => [...sim.entities.values()].filter((e) => e.species === 'wolf');

describe('phase 1 · wolf pack chase + flank', () => {
  it('pack forms within 1s: chase hunts via BT, flanker runs to the far side, shared prey/partner, pack event', () => {
    const sim = createSim(20261221, 'wolf-pack');
    for (let i = 0; i < 180 && sim.stats.packHunts === 0; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.packHunts).toBe(1);
    expect(sim.events.filter((e) => e.kind === 'pack').length).toBe(1);
    expect(sim.events.some((e) => e.text.includes('两只狼一前一后'))).toBe(true);
    const ws = wolves(sim);
    expect(ws.length).toBe(2);
    const chase = ws.find((w) => w.packRole === 'chase')!;
    const flank = ws.find((w) => w.packRole === 'flank')!;
    expect(chase).toBeTruthy();
    expect(flank).toBeTruthy();
    expect(chase.packPreyId).toBe(flank.packPreyId);
    expect(chase.packPartnerId).toBe(flank.id);
    expect(flank.packPartnerId).toBe(chase.id);
    expect(chase.packUntil).toBeCloseTo(sim.time + WOLF_PACK_MAX_TIME, 1);
    expect(chase.brain.goal).toBe('hunt');
    expect(sim.hunts.has(chase.id)).toBe(true);
    expect(flank.brain.goal).toBe('flank');
    expect(chase.move?.speed).toBe(SPECIES.wolf.runSpeed);
    expect(flank.move?.speed).toBe(SPECIES.wolf.runSpeed);
    // flanker's current path target: ~2.6 tiles from prey, on the side away from the chaser
    const prey = sim.entities.get(chase.packPreyId!)!;
    const path = flank.move?.path || [];
    expect(path.length).toBeGreaterThan(0);
    const target = path[path.length - 1];
    const tp = Math.hypot(target.x - prey.x, target.y - prey.y);
    expect(tp).toBeGreaterThan(1.2);
    expect(tp).toBeLessThanOrEqual(4.2);
    const vx = target.x - prey.x, vy = target.y - prey.y;
    const cx = chase.x - prey.x, cy = chase.y - prey.y;
    expect(vx * cx + vy * cy).toBeLessThan(0); // far side relative to chaser
  });

  it('pack give-up: huntT > 9.5s clears both wolves, enters 5.5s rest and does not re-form immediately', () => {
    const sim = createSim(20261221, 'wolf-pack');
    for (let i = 0; i < 180 && sim.stats.packHunts === 0; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.packHunts).toBe(1);
    const ws = wolves(sim);
    for (const w of ws) w.huntT = WOLF_PACK_GIVEUP_TIME - 0.01;
    stepSim(sim, FIXED_DT);
    for (const w of ws) {
      expect(w.packRole).toBeNull();
      expect(w.packPreyId).toBeNull();
      expect(w.packUntil).toBe(0);
      expect(w.huntT).toBe(0);
      expect(w.huntRestT).toBeGreaterThan(5.4);
      expect(['hunt', 'flank']).not.toContain(w.brain.goal);
      expect(sim.hunts.has(w.id)).toBe(false);
    }
    for (let i = 0; i < 120; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.packHunts).toBe(1);
    expect(wolves(sim).some((w) => w.brain.goal === 'hunt' || w.brain.goal === 'flank')).toBe(false);
    expect(WOLF_PACK_BREAK_REST).toBe(5.5);
  });

  it('solo wolf gives up at 8.5s (demo world has one wolf)', () => {
    const sim = createSim(20261221);
    const wolf = getEntity(sim, 'wolf')!;
    forceGoal(sim, 'wolf', 'hunt');
    expect(sim.hunts.has('wolf')).toBe(true);
    wolf.huntT = WOLF_HUNT_MAX_TIME - 0.01;
    stepSim(sim, FIXED_DT);
    expect(sim.hunts.has('wolf')).toBe(false);
    expect(wolf.huntRestT).toBeGreaterThan(5.4);
    expect(wolf.huntT).toBe(0);
  });

  it('partner eligibility: a wolf at energy ≥96 is not recruited', () => {
    const sim = createSim(20261221, 'wolf-pack');
    const ws = wolves(sim);
    ws[1].needs.energy = 98;
    for (let i = 0; i < 180; i++) stepSim(sim, FIXED_DT);
    expect(sim.stats.packHunts).toBe(0);
    expect(sim.events.some((e) => e.kind === 'pack')).toBe(false);
    expect(WOLF_PACK_CATCH_RANGE).toBe(1.0);
    expect(WOLF_PACK_FLANK_OFFSET).toBe(2.6);
  });
});
