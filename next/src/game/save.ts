/**
 * Full state save / restore for the next Sim.
 * - save v1 is a complete plain-JSON state: every entity field, move path, brain/act/anim,
 *   carcasses, stats, events, next ids, rng state, time/tick, scenario.
 * - restore rebuilds the same terrain scenario, re-adds entities to a fresh Miniplex World,
 *   restores rng/time/stats, then rehydrates hunting Mistreevous trees (restart from root).
 * - Stable states round-trip bit-identically (snapshot hash); an active hunt is semantically
 *   restored (same entities/goal/huntT/pounce data) but its BT restarts from root.
 * Storage key: weijing.next.save.v1.<scenario> (per-scenario local slot).
 */
import { World } from 'miniplex';
import type { World as MiniplexWorld } from 'miniplex';
import { createSim, rehydrateHunts } from './sim';
import type { Carcass, Entity, Scenario, Seed, Sim, SimEvent } from './sim';

export const SAVE_VERSION = 1;
export interface SimSave {
  version: number;
  scenario: Scenario;
  seed: number;
  tick: number;
  time: number;
  rngState: number;
  stats: Sim['stats'];
  lastAlarmAt: number;
  nextEventId: number;
  events: SimEvent[];
  carcasses: Carcass[];
  nextCarcassId: number;
  grass?: Array<[number, number]>;
  grassRegrowAcc?: number;
  rainT?: number;
  seeds?: Seed[];
  seedAcc?: number;
  seedScan?: number;
  fires?: import('./sim').Fire[];
  burnt?: number[];
  ashAge?: Array<[number, number]>;
  paintedSand?: number[];
  paintedForest?: number[];
  playerSand?: boolean;
  entities: Entity[];
  savedAt?: number;
  discoveries?: string[];
}

export function saveSim(sim: Sim, scenario: Scenario, savedAt = Date.now(), discoveries?: string[]): SimSave {
  return {
    version: SAVE_VERSION, scenario, seed: sim.seed, tick: sim.tick, time: sim.time,
    rngState: sim.rng.state, stats: { ...sim.stats }, lastAlarmAt: sim.lastAlarmAt,
    nextEventId: sim.nextEventId, events: sim.events.map((ev) => ({ ...ev })),
    carcasses: sim.carcasses.map((c) => ({ ...c })),
    nextCarcassId: sim.nextCarcassId,
    grass: Array.from(sim.grass.entries()).sort((a, b) => a[0] - b[0]),
    grassRegrowAcc: sim.grassRegrowAcc,
    rainT: sim.rainT,
    seeds: sim.seeds.map((sd) => ({ ...sd })),
    seedAcc: sim.seedAcc,
    seedScan: sim.seedScan,
    fires: sim.fires.map((f) => ({ ...f })),
    burnt: [...sim.burnt],
    ashAge: Array.from(sim.ashAge.entries()).sort((a, b) => a[0] - b[0]),
    paintedSand: [...sim.paintedSand],
    paintedForest: [...sim.paintedForest],
    playerSand: sim.playerSand,
    entities: Array.from(sim.entities.values()).sort((a, b) => a.id.localeCompare(b.id)).map((e) => JSON.parse(JSON.stringify(e)) as Entity),
    savedAt,
    ...(discoveries && discoveries.length ? { discoveries: [...discoveries] } : {}),
  };
}

export function saveJson(sim: Sim, scenario: Scenario): string {
  return JSON.stringify(saveSim(sim, scenario));
}

export function restoreSim(save: SimSave): Sim {
  if (!save || save.version !== SAVE_VERSION) throw new Error(`unsupported save version: ${save && save.version}`);
  const sim = createSim(save.seed, save.scenario);
  sim.entities = new Map();
  sim.world = new World<Entity>() as MiniplexWorld<Entity>;
  for (const raw of save.entities) {
    const e = raw as Entity;
    if (typeof e.howlCooldown !== 'number') e.howlCooldown = 0; // 旧存档无该字段 → 兼容补 0
    sim.entities.set(e.id, e);
    sim.world.add(e);
  }
  sim.time = save.time;
  sim.tick = save.tick;
  sim.rng.restore(save.rngState);
  sim.stats = { ...save.stats };
  sim.lastAlarmAt = save.lastAlarmAt;
  sim.nextEventId = save.nextEventId;
  sim.events = save.events.map((ev) => ({ ...ev }));
  sim.carcasses = save.carcasses.map((c) => ({ ...c, bornAt: c.bornAt ?? 0 }));
  sim.nextCarcassId = save.nextCarcassId;
  sim.grass = new Map((save.grass ?? []).map(([i, g]) => [Number(i), Number(g)]));
  sim.grassRegrowAcc = Number(save.grassRegrowAcc) || 0;
  sim.rainT = Number(save.rainT) || 0;
  sim.seeds = (save.seeds ?? []).map((sd) => ({ ...sd }));
  sim.seedAcc = Number(save.seedAcc) || 0;
  sim.seedScan = Number(save.seedScan) || 0;
  sim.fires = (save.fires ?? []).map((f) => ({ ...f }));
  sim.burnt = (save.burnt ?? []).slice();
  if (sim.terrain.tiles) for (const idx of sim.burnt) sim.terrain.tiles[idx] = 5;
  sim.ashAge = new Map((save.ashAge ?? []).map(([i, a]) => [Number(i), Number(a)]));
  sim.paintedSand = [...(save.paintedSand ?? [])];
  sim.paintedForest = [...(save.paintedForest ?? [])];
  sim.playerSand = !!save.playerSand;
  if (sim.terrain.tiles) for (const idx of sim.paintedSand) sim.terrain.tiles[idx] = 1;
  if (sim.terrain.tiles) for (const idx of sim.paintedForest) sim.terrain.tiles[idx] = 4;
  if (sim.terrain.tiles) for (const idx of sim.burnt) sim.terrain.tiles[idx] = 5;
  rehydrateHunts(sim); // hunting trees restart from root (entity hunt state preserved)
  return sim;
}

export function restoreJson(json: string): Sim {
  return restoreSim(JSON.parse(json) as SimSave);
}

export const SAVE_SLOTS = 3;
const SLOT_PREFIX = 'weijing.next.save.v1.';
const slotKey = (scenario: Scenario, slot: number): string => `${SLOT_PREFIX}${scenario}.${slot}`;
const legacyKey = (scenario: Scenario): string => `${SLOT_PREFIX}${scenario}`;
const normSlot = (slot: number): number => Math.max(1, Math.min(SAVE_SLOTS, Math.round(Number(slot) || 1)));

/** Validate an imported save JSON/text before touching the live simulation. */
export function parseSaveText(text: string): SimSave {
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new Error('不是合法的 JSON 存档。'); }
  if (!raw || typeof raw !== 'object') throw new Error('存档内容为空或格式错误。');
  if (raw.version !== SAVE_VERSION) throw new Error(`不支持的存档版本：${raw.version ?? '无'}（需要 v${SAVE_VERSION}）。`);
  if (!Array.isArray(raw.entities) || !raw.entities.length) throw new Error('存档里没有实体。');
  if (!raw.scenario || !['demo', 'rabbit-daily', 'wolf-pack', 'lynx-showcase', 'hulunbuir'].includes(raw.scenario)) throw new Error('存档场景无效。');
  if (!Number.isFinite(raw.seed) || !Number.isFinite(raw.time) || !Number.isFinite(raw.rngState)) throw new Error('存档关键字段缺失。');
  return raw as SimSave;
}

export function saveSlot(scenario: Scenario, save: SimSave, slot = 1): void {
  try { globalThis.localStorage?.setItem(slotKey(scenario, normSlot(slot)), JSON.stringify(save)); } catch { /* storage unavailable */ }
}

export function loadSlot(scenario: Scenario, slot = 1): SimSave | null {
  const n = normSlot(slot);
  try {
    const raw = globalThis.localStorage?.getItem(slotKey(scenario, n)) ?? (n === 1 ? globalThis.localStorage?.getItem(legacyKey(scenario)) : null);
    if (!raw) return null;
    const save = JSON.parse(raw) as SimSave;
    return save && save.version === SAVE_VERSION && save.scenario === scenario ? save : null;
  } catch { return null; }
}

export function clearSlot(scenario: Scenario, slot = 1): void {
  try { globalThis.localStorage?.removeItem(slotKey(scenario, normSlot(slot))); } catch { /* ignore */ }
}

export function hasSlot(scenario: Scenario, slot = 1): boolean {
  return loadSlot(scenario, slot) !== null;
}

export interface SlotMeta { slot: number; exists: boolean; time?: number; tick?: number; savedAt?: number; animals?: number }

export function listSlotMeta(scenario: Scenario): SlotMeta[] {
  const out: SlotMeta[] = [];
  for (let i = 1; i <= SAVE_SLOTS; i++) {
    const s = loadSlot(scenario, i);
    out.push(s ? { slot: i, exists: true, time: s.time, tick: s.tick, savedAt: s.savedAt, animals: s.entities.length } : { slot: i, exists: false });
  }
  return out;
}

const AUTO_PREFIX = 'weijing.next.autosave.v1.';

/** Separate autosave key (never overwrites the 3 manual slots). */
export function saveAuto(scenario: Scenario, save: SimSave): void {
  try { globalThis.localStorage?.setItem(AUTO_PREFIX + scenario, JSON.stringify(save)); } catch { /* storage unavailable */ }
}

export function loadAuto(scenario: Scenario): SimSave | null {
  try {
    const raw = globalThis.localStorage?.getItem(AUTO_PREFIX + scenario);
    if (!raw) return null;
    const save = JSON.parse(raw) as SimSave;
    return save && save.version === SAVE_VERSION && save.scenario === scenario ? save : null;
  } catch { return null; }
}

export function clearAuto(scenario: Scenario): void {
  try { globalThis.localStorage?.removeItem(AUTO_PREFIX + scenario); } catch { /* ignore */ }
}
