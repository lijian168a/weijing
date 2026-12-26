/** M3b · legacy save import: genuine old-engine hulunbuir snapshot → next save; lossy scope reported honestly. */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  importLegacyText, importLegacyWorld, isCompatibleLegacyWorld, LegacyImportError, legacyCandidates,
} from '../src/game/legacy-save';
import { restoreSim } from '../src/game/save';
import { snapshotHash } from '../src/game/snapshot';
import { getEntity } from '../src/game/sim';

const require = createRequire(import.meta.url);
const E = require('../../js/eco.js');

function oldSample() {
  const w = new E.EcoWorld({ seed: 101, preset: 'hulunbuir', cols: 320, rows: 200 });
  let p: [number, number] = [0, 0];
  outer: for (let y = 70; y < 110; y++) for (let x = 130; x < 170; x++) if (w.tiles[y * w.cols + x] !== 0) { p = [x + 0.5, y + 0.5]; break outer; }
  for (const [sp, dx, dy, age] of [['lepus_capensis', 0, 0, 500], ['lepus_capensis', 2, 1, 520], ['vulpes_vulpes', 4, 0, 680], ['canis_lupus', 6, 2, 780]] as any[]) {
    w.spawn(sp, p[0] + dx, p[1] + dy, { sex: 'F', age, energy: 72, water: 68 });
  }
  for (let i = 0; i < 120; i++) w.step();
  return w;
}

describe('M3b · legacy save import (old hulunbuir 320×200)', () => {
  it('real old snapshot → next save: animals/time/tick/seed/overlap stats restored, positions on land, lossy fields warned', () => {
    const w = oldSample();
    const snap = w.snapshot();
    expect(snap.v).toBe(3);
    const lib = { v: 1, saves: [{ id: 'old-1', name: '呼伦贝尔旧档样本', updatedAt: 123, data: { world: snap } }] };
    const { save, report } = importLegacyText(JSON.stringify(lib));
    const alive = w.animals.filter((a: any) => a.alive).length;
    expect(report.sourceName).toBe('呼伦贝尔旧档样本');
    expect(report.importedAnimals).toBe(alive);
    expect(report.importedAnimals).toBe(save.entities.length);
    expect(report.warnings.length).toBeGreaterThanOrEqual(3);
    expect(save.scenario).toBe('hulunbuir');
    expect(save.seed).toBe(101);
    expect(save.tick).toBe(snap.tick);
    expect(save.time).toBeCloseTo(snap.time, 6);
    const sim = restoreSim(save);
    expect(sim.entities.size).toBe(alive);
    for (const e of sim.entities.values()) {
      expect(e.id).toMatch(/^(rabbit|fox|wolf)-\d+$/);
      expect(sim.terrain.isWalkable(e.x, e.y), e.id + ' on land').toBe(true);
      expect(e.needs.energy).toBeGreaterThanOrEqual(0);
      expect(e.needs.stamina).toBeLessThanOrEqual(100);
    }
    const oldRabbit = w.animals.find((a: any) => a.species === 'lepus_capensis' && a.alive);
    const newRabbit = sim.entities.get('rabbit-' + oldRabbit.id)!;
    expect(newRabbit).toBeTruthy();
    expect(newRabbit.needs.energy).toBeCloseTo(oldRabbit.energy, 4);
    expect(newRabbit.age).toBeCloseTo(oldRabbit.age, 4);
    expect(sim.stats.fights).toBe(w.stats.fights || 0);
    expect(sim.events.some((ev) => ev.text.includes('旧版存档导入'))).toBe(true);
    expect(snapshotHash(restoreSim(save))).toBe(snapshotHash(sim));
  });

  it('packed old world is accepted; library skips an invalid newest entry and picks the newest usable save; 96×64/fengqi maps with a warning', () => {
    const w = oldSample();
    const packed = E.packSnapshot(w.snapshot());
    expect(packed._packed).toBe(1);
    const lib = { v: 1, saves: [
      { id: 'bad', name: '损坏档', updatedAt: 999, data: { world: { cols: 96, rows: 64, preset: 'fengqi' } } },
      { id: 'good', name: '辽阔旧档', updatedAt: 10, data: { world: packed } },
    ] };
    const cands = legacyCandidates(lib);
    expect(cands[0].name).toBe('损坏档');
    const { save, report } = importLegacyText(JSON.stringify(lib));
    expect(report.sourceName).toBe('辽阔旧档');
    expect(save.entities.length).toBeGreaterThan(0);
    // old 96×64 风栖 maps animals proportionally onto the new 320×200 hulunbuir terrain (terrain/env not migrated)
    const fengqi = { ...w.snapshot(), cols: 96, rows: 64, preset: 'fengqi' };
    expect(isCompatibleLegacyWorld(fengqi)).toBe(true);
    const mapped = importLegacyWorld(fengqi, '风栖旧档');
    expect(mapped.report.warnings.some((x) => x.includes('按比例映射'))).toBe(true);
    expect(mapped.save.entities.length).toBeGreaterThan(0);
    const mappedSim = restoreSim(mapped.save);
    for (const e of mappedSim.entities.values()) {
      expect(e.x).toBeGreaterThanOrEqual(1);
      expect(e.x).toBeLessThanOrEqual(319);
      expect(e.y).toBeGreaterThanOrEqual(1);
      expect(e.y).toBeLessThanOrEqual(199);
      expect(mappedSim.terrain.isWalkable(e.x, e.y)).toBe(true);
    }
    expect(() => importLegacyWorld({ cols: 96, rows: 64 })).toThrow(LegacyImportError);
  });

  it('dead/unknown animals skipped; water-position animals clamped to land; legacy library is not modified', () => {
    const w = oldSample();
    const snap = w.snapshot();
    snap.animals.push({ ...snap.animals[0], id: 9001, alive: false });
    snap.animals.push({ ...snap.animals[0], id: 9002, species: 'lynx_lynx' });
    snap.animals.push({ ...snap.animals[0], id: 9003, species: 'lepus_capensis', x: 136.5, y: 85.5, alive: true }); // water on seed 20261217 hulunbuir
    const before = JSON.stringify(snap);
    const { report, save } = importLegacyWorld(snap, '边界样本');
    expect(report.skippedDead).toBe(1);
    expect(report.skippedUnknown).toBe(1);
    expect(report.clampedToLand).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(snap)).toBe(before); // import never mutates old data
    const sim = restoreSim(save);
    expect(sim.entities.size).toBe(report.importedAnimals);
    for (const e of sim.entities.values()) expect(sim.terrain.isWalkable(e.x, e.y)).toBe(true);
    expect(getEntity(sim, 'rabbit-9003')).toBeTruthy();
  });
});
