/**
 * M3b · pragmatic legacy save importer (old `weijing.eco.saves.v1` / EcoWorld snapshot v3 → next save v1).
 *
 * Scope (explicit, lossy):
 *  - accepted maps: old 320×200 呼伦贝尔 only (the new default runtime map);
 *  - imports animal identity/species/age/x,y/needs/boldness/rank/home/timers + time/tick/seed + overlapping stats;
 *  - old map edits/grass/fires/rains/seeds, carcasses, discoveries, journal/story, fox mate/young and
 *    active BT states are NOT migrated (warned); old snapshot has no RNG state → RNG restarts from seed;
 *  - animals landing on water are nudged to nearest land; dead old animals are skipped.
 *  - never touches the old localStorage entry; caller supplies the JSON text (read-only).
 */
import { SPECIES, type SpeciesId } from './species';
import type { Entity, Scenario } from './sim';
import { createSim } from './sim';
import { SAVE_VERSION, type SimSave } from './save';

type OldWorld = Record<string, any>;

export interface LegacyImportReport {
  sourceName: string;
  importedAnimals: number;
  skippedDead: number;
  skippedUnknown: number;
  clampedToLand: number;
  warnings: string[];
  counts: Partial<Record<SpeciesId, number>>;
}

export class LegacyImportError extends Error {}

const OLD_SPECIES: Record<string, SpeciesId> = {
  lepus_capensis: 'rabbit', vulpes_vulpes: 'fox', canis_lupus: 'wolf',
};
const STAT_KEYS = ['alarms', 'alarmHerd', 'packHunts', 'predations', 'ranks', 'threats', 'submits', 'fights', 'lunges', 'hits', 'wounds', 'misses', 'rankChanges', 'wolfTerritory', 'robs', 'steals', 'stolenMeat', 'wolfCoreAlerts', 'foxAvoids', 'foxWolfHolds', 'foxPairs', 'foxTerritory', 'births', 'plays', 'guards', 'nurses', 'motherThreats', 'shelters', 'dusts', 'seedsReleased', 'seedsLanded'] as const;

interface Candidate { world: OldWorld; name: string; discoveries?: string[] }

/** Accepts a whole old save library, a single old save record, `{ world }`, or a raw old world snapshot. */
export function legacyCandidates(input: any): Candidate[] {
  if (!input || typeof input !== 'object') return [];
  if (Array.isArray(input.saves)) {
    return input.saves
      .filter((r: any) => r && r.data && r.data.world && typeof r.data.world === 'object')
      .sort((a: any, b: any) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      .map((r: any) => ({ world: r.data.world, name: String(r.name || r.id || '旧存档'), discoveries: Array.isArray(r.discoveries) ? r.discoveries.filter((x: any) => typeof x === 'string') : [] }));
  }
  if (input.data && input.data.world && typeof input.data.world === 'object') return [{ world: input.data.world, name: String(input.name || input.id || '旧存档') }];
  if (input.world && typeof input.world === 'object') return [{ world: input.world, name: '旧世界快照' }];
  if (Array.isArray(input.animals)) return [{ world: input, name: '旧世界快照' }];
  return [];
}

export function isCompatibleLegacyWorld(w: any): boolean {
  const c = Number(w && w.cols), r = Number(w && w.rows);
  return !!w && Number.isFinite(c) && Number.isFinite(r) && c > 0 && r > 0 && Array.isArray(w.animals);
}

const clamp01 = (v: any, def: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : def;
};

export function importLegacyWorld(w: OldWorld, sourceName = '旧存档', legacyDiscoveries: string[] = []): { save: SimSave; report: LegacyImportReport } {
  if (!isCompatibleLegacyWorld(w)) {
    throw new LegacyImportError('没有找到可用的旧版世界快照（需要 cols/rows/animals）。');
  }
  const srcCols = Number(w.cols), srcRows = Number(w.rows);
  const nativeMap = srcCols === 320 && srcRows === 200 && w.preset === 'hulunbuir';
  // old 96×64 风栖 / expanded maps: keep relative positions but rebuild on the new 320×200 hulunbuir terrain
  const mapX = nativeMap ? 1 : 320 / srcCols;
  const mapY = nativeMap ? 1 : 200 / srcRows;
  const seed = (Number(w.seed) >>> 0) || 20261217;
  const base = createSim(seed, 'hulunbuir');
  const templates: Partial<Record<SpeciesId, Entity>> = {};
  for (const e of base.entities.values()) if (!templates[e.species]) templates[e.species] = e;
  const out: Entity[] = [];
  const counts: Partial<Record<SpeciesId, number>> = {};
  let skippedDead = 0, skippedUnknown = 0, clampedToLand = 0;
  const time = Number(w.time) || 0;
  for (const a of w.animals) {
    if (!a || a.alive === false) { skippedDead++; continue; }
    const sp = OLD_SPECIES[a.species];
    if (!sp) { skippedUnknown++; continue; }
    const tpl = templates[sp];
    if (!tpl) { skippedUnknown++; continue; }
    const e = JSON.parse(JSON.stringify(tpl)) as Entity;
    const nx = Number(a.x) * mapX, ny = Number(a.y) * mapY;
    const px = Number.isFinite(nx) ? nx : tpl.x, py = Number.isFinite(ny) ? ny : tpl.y;
    const land = base.terrain.nearestWalkable(px, py);
    if (Math.hypot(land.x - px, land.y - py) > 0.01) clampedToLand++;
    e.id = `${sp}-${a.id ?? out.length + 1}`;
    e.species = sp;
    e.label = `${SPECIES[sp].label} #${a.id ?? out.length + 1}`;
    e.x = land.x; e.y = land.y;
    e.age = Number.isFinite(Number(a.age)) ? Number(a.age) : tpl.age;
    e.sex = a.sex === 'M' ? 'M' : 'F';
    e.mateId = null; e.mateUntil = 0; e.motherId = null; e.birthCooldown = 0; e.playCooldown = 0; e.dustCooldown = 0; e.guardCooldown = 0; e.nurseCooldown = 0;
    e.needs = {
      energy: clamp01(a.energy, 76), water: clamp01(a.water, 78), health: clamp01(a.health, 100),
      stress: clamp01(a.stress, 0), stamina: clamp01(a.stamina, 100),
    };
    e.facing = Number(a.face) >= 0 ? 1 : -1;
    e.boldness = Number.isFinite(Number(a.boldness)) ? Number(a.boldness) : tpl.boldness;
    e.rank = Number.isFinite(Number(a.rank)) ? Number(a.rank) : 0;
    e.homeX = Number.isFinite(Number(a.homeX)) ? Number(a.homeX) : (sp === 'fox' || sp === 'wolf' ? e.x : null);
    e.homeY = Number.isFinite(Number(a.homeY)) ? Number(a.homeY) : (sp === 'fox' || sp === 'wolf' ? e.y : null);
    e.restReadyAt = Number(a.restReadyAt) || Math.max(time, 4);
    e.eatEventAt = Number.isFinite(Number(a.eatEventAt)) ? Number(a.eatEventAt) : -99;
    e.alertT = Number(a.alertT) || 0;
    e.alarmCooldown = Number(a.alarmCooldown) || 0;
    e.pounceCooldown = Number(a.pounceCooldown) || 0;
    e.pounceHit = !!a.pounceHit;
    e.huntT = Number(a.huntT) || 0;
    e.huntRestT = Number(a.huntRestT) || 0;
    e.fearT = Number(a.fearT) || 0;
    e.fleeDirX = typeof a.fleeDirX === 'number' ? a.fleeDirX : null;
    e.fleeDirY = typeof a.fleeDirY === 'number' ? a.fleeDirY : null;
    e.fleeDirT = Number.isFinite(Number(a.fleeDirT)) ? Number(a.fleeDirT) : -1;
    // active BT / fights / threats are reset rather than half-imported
    e.threatId = null; e.brain = { goal: 'idle', score: 0, nextThink: time + 0.25 + out.length * 0.07, reason: '旧档导入', targetId: null };
    e.act = { kind: 'idle', phase: 'do', elapsed: 0, duration: 0.4 };
    e.anim = { mode: 'idle', elapsed: 0, distance: 0, progress: 0, frame: 0 };
    delete e.move;
    e.dead = false;
    if (sp === 'wolf') e.rank = e.rank || 0;
    out.push(e);
    counts[sp] = (counts[sp] || 0) + 1;
  }
  const sim = createSim(seed, 'hulunbuir');
  const stats = { ...sim.stats };
  if (w.stats && typeof w.stats === 'object') {
    for (const k of STAT_KEYS) if (Number.isFinite(Number(w.stats[k]))) (stats as any)[k] = Number(w.stats[k]);
  }
  const warnings = [
    ...(nativeMap ? [] : [`旧地图 ${srcCols}×${srcRows}（${w.preset || '未知 preset'}）未迁移：动物位置按比例映射到新 320×200 呼伦贝尔，地形/物件/环境均不保留。`]),
    '旧地图瓦片/草量/火/雨/种子/发现/笔记/残骸未迁移；地表按新默认 320×200 呼伦贝尔重建。',
    '旧版快照没有 RNG 状态：迁移后从 seed 重新开始随机序列，未来轨迹不会与原局一致。',
    '旧档的狐配对/母兔幼崽/旧等级与进行中的打架/狩猎行为不迁移（动物回收为 idle）。',
  ];
  if (clampedToLand > 0) warnings.push(`${clampedToLand} 只动物的旧坐标在水里/不可走，已挪到最近陆地。`);
  if (skippedDead > 0) warnings.push(`跳过 ${skippedDead} 只旧档已死亡的动物。`);
  if (skippedUnknown > 0) warnings.push(`跳过 ${skippedUnknown} 只未知物种。`);
  const save: SimSave = {
    version: SAVE_VERSION, scenario: 'hulunbuir' as Scenario, seed, tick: Number(w.tick) || 0, time,
    rngState: sim.rng.state >>> 0, stats, lastAlarmAt: -99,
    nextEventId: 2,
    events: [{ id: 1, t: time, text: `旧版存档导入：${sourceName} · ${out.length} 只动物 · 时间 ${time.toFixed(1)}s（环境与未迁移项见报告）`, kind: 'info' }],
    carcasses: [], nextCarcassId: 1, entities: out, savedAt: Date.now(),
    ...(legacyDiscoveries.length ? { discoveries: [...legacyDiscoveries] } : {}),
  };
  return { save, report: { sourceName, importedAnimals: out.length, skippedDead, skippedUnknown, clampedToLand, warnings, counts } };
}

/** Parse old storage JSON and pick the newest compatible save. */
export function importLegacyText(text: string): { save: SimSave; report: LegacyImportReport } {
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { throw new LegacyImportError('不是合法的 JSON 旧档。'); }
  const candidates = legacyCandidates(parsed);
  if (!candidates.length) throw new LegacyImportError('没有找到旧版世界快照（需要 data.world / animals）。');
  let lastErr: unknown = null;
  for (const c of candidates) {
    try { return importLegacyWorld(c.world, c.name, c.discoveries); } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new LegacyImportError('旧档导入失败。');
}
