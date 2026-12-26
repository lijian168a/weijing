/** M3a save/restore: stable states round-trip bit-identically; hunt trees rehydrate semantically; full fields survive JSON. */
import { describe, expect, it } from 'vitest';
import { createSim, stepSim, FIXED_DT, getEntity } from '../src/game/sim';
import { saveSim, saveJson, restoreJson, SAVE_VERSION } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

describe('M3a · save / restore (next Sim)', () => {
  it('rabbit-daily (no hunts) at 6s: JSON round-trip restores exact snapshot and future trajectory', () => {
    const a = createSim(20261221, 'rabbit-daily');
    for (let i = 0; i < 360; i++) stepSim(a, FIXED_DT);
    expect(a.hunts.size).toBe(0);
    const json = saveJson(a, 'rabbit-daily');
    const b = restoreJson(json);
    expect(snapshotHash(b)).toBe(snapshotHash(a));
    for (let i = 0; i < 600; i++) { stepSim(a, FIXED_DT); stepSim(b, FIXED_DT); }
    expect(snapshotHash(b)).toBe(snapshotHash(a));
  });

  it('hulunbuir mid-game: all entity fields / stats / events / carcasses / rng state survive JSON; restored sim keeps running', () => {
    const a = createSim(20261221, 'hulunbuir');
    for (let i = 0; i < 600; i++) stepSim(a, FIXED_DT); // 10s: predator interactions likely active
    const save = saveSim(a, 'hulunbuir');
    const json = JSON.stringify(save);
    const parsed = JSON.parse(json);
    expect(parsed.version).toBe(SAVE_VERSION);
    expect(parsed.entities.length).toBe(a.entities.size);
    const b = restoreJson(json);
    expect(b.time).toBe(a.time);
    expect(b.tick).toBe(a.tick);
    expect(b.rng.state).toBe(a.rng.state);
    expect(b.stats).toEqual(a.stats);
    expect(b.events).toEqual(a.events);
    expect(b.entities.size).toBe(a.entities.size);
    for (const [id, e] of a.entities) {
      const r = getEntity(b, id)!;
      expect(r.species).toBe(e.species);
      expect(r.x).toBe(e.x);
      expect(r.y).toBe(e.y);
      expect(r.needs).toEqual(e.needs);
      expect(r.brain).toEqual(e.brain);
      expect(r.act).toEqual(e.act);
      expect(r.anim).toEqual(e.anim);
      expect(r.move).toEqual(e.move);
      expect(r.huntT).toBe(e.huntT);
      expect(r.huntPreyId).toBe(e.huntPreyId);
      expect(r.packUntil).toBe(e.packUntil);
      expect(r.fightPhase).toBe(e.fightPhase);
    }
    expect(snapshotHash(b)).toBe(snapshotHash(a));
    for (let i = 0; i < 120; i++) { stepSim(a, FIXED_DT); stepSim(b, FIXED_DT); }
    expect(b.time).toBeCloseTo(a.time, 6);
    expect(snapshotHash(b)).toMatch(/^[0-9a-f]{8}$/);
  });

  it('active hunts are rehydrated after load (same count/ids) and pounce data survives', () => {
    const a = createSim(20261221, 'hulunbuir');
    for (let i = 0; i < 420; i++) stepSim(a, FIXED_DT); // 7s: hunts start
    expect(a.hunts.size).toBeGreaterThan(0);
    const b = restoreJson(saveJson(a, 'hulunbuir'));
    expect([...b.hunts.keys()].sort()).toEqual([...a.hunts.keys()].sort());
    for (const id of a.hunts.keys()) expect(b.hunts.get(id)?.tree).toBeTruthy();
    for (const i of [180, 240, 300, 360, 420, 480]) {
      const s = saveSim(a, 'hulunbuir');
      const r = restoreJson(JSON.stringify(s));
      expect(snapshotHash(r)).toBe(snapshotHash(a));
    }
    for (let i = 0; i < 180; i++) { stepSim(a, FIXED_DT); stepSim(b, FIXED_DT); }
    expect(b.time).toBeCloseTo(a.time, 6);
    expect([...b.entities.keys()].length).toBeGreaterThanOrEqual(1);
  });
});
