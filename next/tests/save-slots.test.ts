/** M3c: 3 local save slots + JSON export/import validation. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSim, stepSim, FIXED_DT } from '../src/game/sim';
import { saveSim, restoreSim, saveSlot, loadSlot, listSlotMeta, clearSlot, parseSaveText, saveAuto, loadAuto, clearAuto, SAVE_SLOTS } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}

describe('M3c · multi-slot saves + export/import', () => {
  beforeEach(() => { (globalThis as any).localStorage = new MemStorage(); });
  afterEach(() => { delete (globalThis as any).localStorage; });

  it('3 slots are independent per scenario; listSlotMeta reports time/tick/animals; clear only clears one slot', () => {
    expect(SAVE_SLOTS).toBe(3);
    const sim = createSim(101, 'rabbit-daily');
    for (let i = 0; i < 120; i++) stepSim(sim, FIXED_DT);
    saveSlot('rabbit-daily', saveSim(sim, 'rabbit-daily'), 1);
    const h1 = snapshotHash(sim);
    for (let i = 0; i < 180; i++) stepSim(sim, FIXED_DT);
    saveSlot('rabbit-daily', saveSim(sim, 'rabbit-daily'), 2);
    const h2 = snapshotHash(sim);
    expect(loadSlot('rabbit-daily', 1)).toBeTruthy();
    expect(loadSlot('rabbit-daily', 3)).toBeNull();
    expect(snapshotHash(restoreSim(loadSlot('rabbit-daily', 1)!))).toBe(h1);
    expect(snapshotHash(restoreSim(loadSlot('rabbit-daily', 2)!))).toBe(h2);
    const meta = listSlotMeta('rabbit-daily');
    expect(meta.map((m) => m.exists)).toEqual([true, true, false]);
    expect(meta[0].time).toBeCloseTo(2, 3);
    expect(meta[1].time).toBeCloseTo(5, 3);
    expect(meta[0].animals).toBe(3);
    clearSlot('rabbit-daily', 1);
    expect(loadSlot('rabbit-daily', 1)).toBeNull();
    expect(loadSlot('rabbit-daily', 2)).toBeTruthy();
  });

  it('parseSaveText validates version/scenario/entities; exported JSON round-trips to the exact snapshot', () => {
    const sim = createSim(101, 'rabbit-daily');
    for (let i = 0; i < 90; i++) stepSim(sim, FIXED_DT);
    const text = JSON.stringify(saveSim(sim, 'rabbit-daily', Date.now(), ['alarm', 'fox-stalk', 'rank']));
    expect(JSON.parse(text).discoveries).toEqual(['alarm', 'fox-stalk', 'rank']);
    const parsed = parseSaveText(text);
    expect(snapshotHash(restoreSim(parsed))).toBe(snapshotHash(sim));
    expect(() => parseSaveText('{not json')).toThrow();
    expect(() => parseSaveText(JSON.stringify({ ...parsed, version: 999 }))).toThrow(/版本/);
    expect(() => parseSaveText(JSON.stringify({ ...parsed, entities: [] }))).toThrow(/实体/);
    expect(() => parseSaveText(JSON.stringify({ ...parsed, scenario: 'moon' }))).toThrow(/场景/);
    expect(() => parseSaveText(JSON.stringify({ ...parsed, seed: 'x' }))).toThrow(/关键字段/);
  });

  it('autosave is a separate key: round-trips, does not touch manual slots, can be cleared', () => {
    const sim = createSim(101, 'rabbit-daily');
    for (let i = 0; i < 90; i++) stepSim(sim, FIXED_DT);
    saveSlot('rabbit-daily', saveSim(sim, 'rabbit-daily'), 1);
    const h = snapshotHash(sim);
    saveAuto('rabbit-daily', saveSim(sim, 'rabbit-daily'));
    expect(loadAuto('rabbit-daily')).toBeTruthy();
    expect(snapshotHash(restoreSim(loadAuto('rabbit-daily')!))).toBe(h);
    expect(loadSlot('rabbit-daily', 2)).toBeNull();
    clearAuto('rabbit-daily');
    expect(loadAuto('rabbit-daily')).toBeNull();
    expect(loadSlot('rabbit-daily', 1)).toBeTruthy();
  });
});