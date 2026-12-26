/**
 * 微境 · 下一代模拟核心（与渲染解耦）
 *
 * - Miniplex 2 ECS：实体 = 纯数据，systems = 纯函数
 * - 固定 60Hz 步进（外部 accumulator 驱动）→ 可复现、可 headless 测试
 * - Mulberry32 种子 RNG → 同一 seed + 同一 tick = 同一世界
 * - Utility AI（IAUS 启发的响应曲线 + hysteresis）选目标
 * - Mistreevous 行为树执行捕食链：HasPrey → Stalk → Pounce；击杀后生成残骸并进食
 * - A* 寻路绕开池塘；动画帧由 animation.ts（距离 / 循环 / 一次性）统一计算
 */
import { World } from 'miniplex';
import { BehaviourTree, State } from 'mistreevous';
import { frameFor, type ActionMode, type AnimationMeta } from './animation';
import { growthOfEntity, matureAgeOf, stageForGrowth } from './growth';
import { createTerrain, type Point, type Terrain, type TerrainSpec } from './grid';
import { LYNX_META } from './meta';
import { WOLF_ADULT_META, WOLF_CUB_META } from './wolf';
import { oneShotSeconds } from './atlas-contract';
import {
  LEGACY_TRAITS, isRestWindow, isNightAt, gameClockMinutes, foxPounceChance, windAt,
  ALARM_COOLDOWN, ALARM_SHARED_TIME, ALARM_MIN_INTERVAL, ALARM_HERD_RADIUS,
  THREAT_TIME, SUBMIT_TIME, THREAT_COOLDOWN, SUBMIT_AVOID_TIME,
  FOX_HUNT_MAX_TIME, FOX_HUNT_REST_TIME, FOX_POUNCE_COOLDOWN,
  predatorCoverDistance, foxPreyCoverDistance,
  WOLF_HUNT_MAX_TIME, WOLF_PACK_MAX_TIME, WOLF_PACK_GIVEUP_TIME, WOLF_PACK_BREAK_REST,
  WOLF_PARTNER_RADIUS, WOLF_PACK_MAX_DIST, WOLF_PACK_FLANK_OFFSET, WOLF_PACK_CATCH_RANGE,
  CARCASS_NOTICE_RADIUS, CARCASS_REACH, WOLF_BITE_RATE, FOX_BITE_RATE, WOLF_FEED_GAIN,
  FOX_FEED_GAIN, WOLF_RANK_WAIT_RADIUS, STEAL_MEAT, STOLEN_MEAT_VALUE,
  WOLF_CORE_RADIUS, WOLF_CORE_WARN_TIME, WOLF_CORE_COOLDOWN, WOLF_CORE_THREAT_RANGE,
  WOLF_CORE_SAY_GAP, FOX_HOME_RADIUS, FOX_WARY_RADIUS, FOX_HOME_WARY_RADIUS,
  FOX_HOME_THREAT_COOLDOWN, FOX_AVOID_SPEED_MUL, FOX_AVOID_MIN_HEALTH, FOX_AVOID_MIN_STAMINA,
  FOX_WOLF_SAY_GAP, mapScaleOf,
  type LegacySpecies,
} from './legacy';
import { Rng } from './rng';
import { LYNX_RULES_V2, lynxPounceChance } from './lynx-rules';
import { SPECIES, INITIAL_ENTITIES, type SpeciesId, type InitialEntity } from './species';
import { buildHulunbuirTerrain, HULUNBUIR_INITIAL } from './hulunbuir';
import {
  chooseGoal, clamp01, scorePredator, scoreRabbit,
  type Goal, type Needs, type GoalScore,
} from './utility';

export const FIXED_DT = 1 / 60;
const WANDER_RADIUS = 5.5;
/** 旧规则没有猞猁；这是猞猁的临时占位值（待猞猁规则定稿），不是旧规则。 */
const LYNX_RULES: RuleValues = { energyRate: 0.6, waterRate: 0.55, eatAt: 66, drinkAt: 60, huntAt: 80, grazeGain: 30, grazeUse: 14, drinkRate: 40 };

interface RuleValues {
  energyRate: number; waterRate: number; eatAt: number; drinkAt: number; huntAt: number;
  grazeGain: number; grazeUse: number; drinkRate: number;
}

/** Terrain mirrored from public/assets/world/meadow.json (60×36 tiles, pond at 18,18). */
export const WORLD_SPEC: TerrainSpec = {
  cols: 60, rows: 36,
  pond: { cx: 18, cy: 18, rx: 6.8, ry: 4.6 },
  // cover patches matching the decorative bush clusters near the rabbits (old zone.cover analogue)
  cover: [[29, 11, 32, 14], [39, 20, 42, 22], [47, 10, 50, 13]],
};

/** Controlled old-rule parity arena: flat 96×64 grass + a 4×4 forest cover patch, no pond. */
export const RABBIT_DAILY_SPEC: TerrainSpec = {
  cols: 96, rows: 64,
  pond: { cx: 0, cy: 0, rx: 0, ry: 0 },
  cover: [[24, 15, 27, 18]],
};
export const RABBIT_DAILY_INITIAL: InitialEntity[] = [
  { id: 'rabbit-1', species: 'rabbit', label: '草兔 1', x: 20.5, y: 16.5, age: 500, needs: { energy: 72, water: 68, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-2', species: 'rabbit', label: '草兔 2', x: 24.5, y: 18.5, age: 500, needs: { energy: 68, water: 72, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-3', species: 'rabbit', label: '草兔 3', x: 28.5, y: 14.5, age: 500, needs: { energy: 76, water: 64, health: 100, stress: 0, stamina: 100 } },
];

/** Controlled wolf-pack arena: flat 96×64, 3 rabbits, two wolves (for pack / flank / give-up). */
export const WOLF_PACK_SPEC: TerrainSpec = {
  cols: 96, rows: 64,
  pond: { cx: 0, cy: 0, rx: 0, ry: 0 },
  cover: [],
};
export const WOLF_PACK_INITIAL: InitialEntity[] = [
  { id: 'rabbit-1', species: 'rabbit', label: '草兔 1', x: 30.5, y: 18.5, age: 500, needs: { energy: 80, water: 80, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-2', species: 'rabbit', label: '草兔 2', x: 31.5, y: 17.5, age: 500, needs: { energy: 80, water: 80, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-3', species: 'rabbit', label: '草兔 3', x: 34.5, y: 19.5, age: 500, needs: { energy: 80, water: 80, health: 100, stress: 0, stamina: 100 } },
  { id: 'wolf-1', species: 'wolf', label: '灰狼 1', x: 38.5, y: 18.5, age: 780, rank: 0, needs: { energy: 60, water: 75, health: 100, stress: 0, stamina: 100 } },
  { id: 'wolf-2', species: 'wolf', label: '灰狼 2', x: 40.5, y: 17.5, age: 630, rank: 1, needs: { energy: 60, water: 75, health: 100, stress: 0, stamina: 100 } },
];

/** 猞猁主场：只用 2× 猞猁，不混旧 1× 三只；用于看新框架表现与猞猁专属休息规则。 */
export const LYNX_SHOWCASE_INITIAL: InitialEntity[] = INITIAL_ENTITIES.filter((e) => e.species === 'lynx');

export interface SimEvent {
  id: number;
  t: number;
  text: string;
kind: 'hunt' | 'pounce' | 'kill' | 'miss' | 'eat' | 'drink' | 'rest' | 'flee' | 'alarm' | 'pack' | 'rank' | 'threat' | 'submit' | 'standoff' | 'lunge' | 'hit' | 'fight-miss' | 'fight-end' | 'rob' | 'steal' | 'wolf-core' | 'birth' | 'follow' | 'play' | 'nurse' | 'guard' | 'shelter' | 'dust' | 'howl' | 'fire' | 'info';
}

export interface Brain {
  goal: Goal | 'idle';
  score: number;
  nextThink: number;
  reason: string;
  targetId: string | null;
}

export interface Act {
  kind: Goal | 'idle';
  phase: 'move' | 'do' | 'pounce' | 'feast' | 'recover' | 'stalk';
  elapsed: number;
  duration: number;
}

export interface AnimState {
  mode: ActionMode;
  elapsed: number;
  distance: number;
  progress: number;
  frame: number;
}

export interface MoveState {
  path: Point[];
  index: number;
  speed: number;
  active: boolean;
}

export interface Entity {
  id: string;
  species: SpeciesId;
  label: string;
  sex: 'M' | 'F';
  mateId: string | null;
  mateUntil: number;
  motherId: string | null;
  birthCooldown: number;
  playCooldown: number;
  dustCooldown: number;
  guardCooldown: number;
  nurseCooldown: number;
  /** 狼嚎叫冷却（成年 howl / 幼崽 howl_practice 共用；到点且平静无猎物时触发） */
  howlCooldown: number;
  x: number;
  y: number;
  age: number;
  restReadyAt: number;
  eatEventAt: number;
  alertT: number;
  alarmCooldown: number;
  threatId: string | null;
  fleeDirX: number | null;
  fleeDirY: number | null;
  fleeDirT: number;
  pounceCooldown: number;
  pounceHit: boolean;
  huntT: number;
  huntRestT: number;
  packUntil: number;
  packPreyId: string | null;
  packRole: 'chase' | 'flank' | null;
  packPartnerId: string | null;
  huntPreyId: string | null;
  rank: number;
  threatT: number;
  threatTargetId: string | null;
  threatCooldown: number;
  submitT: number;
  submitCooldown: number;
  avoidCarcassUntil: number;
  homeX: number | null;
  homeY: number | null;
  wolfWarnId: string | null;
  wolfWarnAt: number;
  wolfWarnUntil: number;
  wolfCoreCooldown: number;
  wolfCoreSayAt: number;
  foxWolfSayAt: number;
  boldness: number;
  fightWithId: string | null;
  fightRole: 'attacker' | 'defender' | null;
  fightKind: 'territory' | 'rank' | 'carcass' | null;
  fightCarcassId: number | null;
  fightPhase: 'threat' | 'standoff' | 'lunge' | 'hurt' | null;
  fightT: number;
  fightRound: number;
  fightHits: number;
  fightHitLast: boolean;
  fightCooldown: number;
  fearT: number;
  facing: 1 | -1;
  needs: Needs;
  brain: Brain;
  act: Act;
  anim: AnimState;
  move?: MoveState;
  dead: boolean;
}

interface HuntRuntime {
  tree: BehaviourTree;
  agent: Record<string, (...args: unknown[]) => unknown>;
  lastPathAt: number;
  lastTargetX: number;
  lastTargetY: number;
}

export interface Seed { x: number; y: number; vx: number; vy: number; life: number; ttl: number; src: number; }
export interface Fire { x: number; y: number; t: number; max: number; }

export interface Carcass {
  id: number;
  species: SpeciesId;
  age: number;
  x: number;
  y: number;
  meat: number;
  maxMeat: number;
  ownerId: string | null;
  ownerSpecies: SpeciesId | null;
  robbed: boolean;
  stolen: boolean;
  shared: boolean;
  firstEater: string | null;
  /** M2v: kill time for the visual-only 0.9s fall transition (feeding timing unchanged). */
  bornAt: number;
}

export interface Sim {
  seed: number;
  rng: Rng;
  terrain: Terrain;
  world: World<Entity>;
  entities: Map<string, Entity>;
  time: number;
  tick: number;
  events: SimEvent[];
  nextEventId: number;
  hunts: Map<string, HuntRuntime>;
  carcasses: Carcass[];
  nextCarcassId: number;
  /** M2m phase 1: sparse current grass per tile index (delta from deterministic default); grazeUse=14/s. */
  grass: Map<number, number>;
  grassRegrowAcc: number;
  /** M2n phase 1: rain seconds remaining (0 = dry); rain speeds grass regrowth 0.8→3.4/s. */
  rainT: number;
  /** M2o phase 1: wind-blown seeds from lush (grass≥84) tiles; landing boosts grass (+9 dry / +14 rain). */
  seeds: Seed[];
  seedAcc: number;
  seedScan: number;
  /** M2p phase 1: burning grass tiles (tile coords; old _igniteAt) + burnt tile indices (ash overlay). */
  fires: Fire[];
  burnt: number[];
  /** M2r: old playerSand + painted sand tile indices (铺沙 mini tool) + dusts stat. */
  playerSand: boolean;
  paintedSand: number[];
  paintedForest: number[];
  /** M2s: immutable copy of scenario tiles for 橡皮 (restores original terrain); not serialized. */
  originalTiles?: Uint8Array;
  /** M2p phase 3: ash age per burnt tile (old 17 → TILE.GRASS + grass 26; rain 3.2× dry). */
  ashAge: Map<number, number>;
  stats: { alarms: number; alarmHerd: number; packHunts: number; predations: number; ranks: number; threats: number; submits: number; fights: number; lunges: number; hits: number; wounds: number; misses: number; rankChanges: number; wolfTerritory: number; robs: number; steals: number; stolenMeat: number; wolfCoreAlerts: number; foxAvoids: number; foxWolfHolds: number; foxPairs: number; foxTerritory: number; births: number; plays: number; guards: number; nurses: number; motherThreats: number; shelters: number; dusts: number; seedsReleased: number; seedsLanded: number; howls: number };
  lastAlarmAt: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

function addEvent(sim: Sim, text: string, kind: SimEvent['kind'] = 'info'): void {
  sim.events.push({ id: sim.nextEventId++, t: sim.time, text, kind });
  if (sim.events.length > 60) sim.events.shift();
}

export function getEntity(sim: Sim, id: string): Entity | undefined {
  return sim.entities.get(id);
}

const LEGACY_SPECIES_KEY: Record<SpeciesId, LegacySpecies | null> = {
  lynx: null, rabbit: 'lepus_capensis', fox: 'vulpes_vulpes', wolf: 'canis_lupus',
};

/** 阶段入口：统一按成长值判定（幼崽 <25 / 青年 25–<50 / 亚成年 50–<100 / 成年 100），与旧 stageOf 分界等价；猞猁 <150s（成长值 <25，mature 600）为幼崽 → 渲染用独立幼崽图集 cub.png。 */
export function stageOfEntity(e: Entity): string {
  return stageForGrowth(growthOfEntity(e));
}

function idNumber(id: string): number {
  const m = /(\d+)$/.exec(id);
  return m ? Number(m[1]) : 0;
}

/** 旧 TRAITS 的字段 + 原型占位（猞猁）；其余参数（速度等）仍在 species.ts 的占位里。 */
function rulesFor(e: Entity): RuleValues {
  const key = LEGACY_SPECIES_KEY[e.species];
  if (!key) return LYNX_RULES;
  const t = LEGACY_TRAITS[key] as unknown as Record<string, number>;
  return {
    energyRate: t.energyRate, waterRate: t.waterRate,
    eatAt: t.eatAt ?? 66, drinkAt: t.drinkAt ?? 60, huntAt: t.huntAt ?? 80,
    grazeGain: t.grazeGain ?? 30, grazeUse: t.grazeUse ?? 14, drinkRate: t.drinkRate ?? 40,
  };
}

function nearCover(sim: Sim, e: Entity, radius: number): boolean {
  const r2 = Math.ceil(radius), cx = Math.floor(e.x), cy = Math.floor(e.y);
  for (let dy = -r2; dy <= r2; dy++) for (let dx = -r2; dx <= r2; dx++) {
    if (dx * dx + dy * dy > radius * radius) continue;
    if (sim.terrain.isCover(cx + dx + 0.5, cy + dy + 0.5)) return true;
  }
  return false;
}

/** old `_restThreat` for rabbits: nearest predator within 9.5 then distance ≤ 6.5. */
function restThreatFor(sim: Sim, e: Entity): Entity | null {
  if (e.species !== 'rabbit') return null;
  const near = nearestPredator(sim, e);
  return near && near.d <= 6.5 ? near.entity : null;
}

/** old `_tryRest` eligibility for rabbits (window, gates, cover, threat, cooldown). */
function canRabbitRest(sim: Sim, e: Entity): boolean {
  if (e.species !== 'rabbit') return false;
  // old `_tryRest` when already resting: stay until restT ends / window closes,
  // or wake early on threat, stress≥48 or health<25. (Previously this returned
  // false for goal==='rest', so the next think cut every rest short.)
  if (e.brain.goal === 'rest') {
    if (restThreatFor(sim, e) || e.needs.stress >= 48 || e.needs.health < 25) return false;
    return isRestWindow('lepus_capensis', sim.time, e.needs.energy);
  }
  if (e.brain.goal !== 'wander' && e.brain.goal !== 'idle') return false;
  if (sim.time < 3 || sim.time < e.restReadyAt) return false;
  if (!isRestWindow('lepus_capensis', sim.time, e.needs.energy)) return false;
  if (e.needs.energy < 55 || e.needs.water < 40 || e.needs.stress >= 35 || e.needs.health < 40) return false;
  if (restThreatFor(sim, e)) return false;
  return sim.terrain.isCover(e.x, e.y) || nearCover(sim, e, 2.5);
}

/**
 * 猞猁专属（无旧规则基线，v1 草案）：白天（06:00–17:00）且无近距离猎物时，
 * 满足 energy≥55 / water≥40 / stress<35 / health≥40 / 休息冷却后伏下休息。
 * 这是新规则设计，不是旧规则移植；数值可在后续用试玩调。
 */
function canLynxRest(sim: Sim, e: Entity): boolean {
  if (e.species !== 'lynx') return false;
  if (e.brain.goal === 'rest') return true; // keep resting until the 18–22s duration ends
  if (sim.time < 3 || sim.time < e.restReadyAt) return false;
  if (!isRestWindow('vulpes_vulpes', sim.time, e.needs.energy)) return false;
  if (e.needs.energy < 55 || e.needs.water < 40 || e.needs.stress >= 35 || e.needs.health < 40) return false;
  for (const o of sim.entities.values()) {
    if (!o.dead && o.species === 'rabbit' && dist(e, o) < 8) return false;
  }
  return true;
}

/** 猞猁 v2 夜间小睡：夜间、无近处猎物、energy≥35 / water≥30 / stress≤50、冷却结束。 */
function canLynxDoze(sim: Sim, e: Entity): boolean {
  if (e.species !== 'lynx' || !isNightAt(sim.time)) return false;
  if (e.brain.goal === 'doze') return true; // keep dozing until the 7s duration ends
  if (sim.time < e.restReadyAt) return false;
  if (e.needs.energy < LYNX_RULES_V2.dozeMinEnergy || e.needs.water < LYNX_RULES_V2.dozeMinWater || e.needs.stress > LYNX_RULES_V2.dozeMaxStress) return false;
  for (const o of sim.entities.values()) {
    if (!o.dead && o.species === 'rabbit' && dist(e, o) < LYNX_RULES_V2.dozePreyClearRadius) return false;
  }
  return true;
}

export const GRASS_DEFAULT = 80;
export const GRAZE_USE_PER_SEC = 14;
export const GRASS_REGROW_PER_SEC = 0.8;
export const GRASS_REGROW_RAIN_PER_SEC = 3.4;

/** M2n: start/stop rain (old startRain default 24s). */
export function startRain(sim: Sim, seconds = 24): void { sim.rainT = Math.max(sim.rainT, seconds); }

/** M2p phase 1: old _igniteAt — grass/meadow/forest tile becomes ash, grass=0, 5.5s fire (no spread/animals yet). */
export function igniteAt(sim: Sim, tx: number, ty: number): boolean {
  const t = sim.terrain.tiles; if (!t) return false;
  const x = Math.floor(tx), y = Math.floor(ty);
  if (x < 0 || y < 0 || x >= sim.terrain.cols || y >= sim.terrain.rows) return false;
  const idx = y * sim.terrain.cols + x;
  if (t[idx] !== 2 && t[idx] !== 3 && t[idx] !== 4) return false;
  if (sim.fires.some((f) => f.x === x && f.y === y)) return false;
  t[idx] = 5; sim.grass.set(idx, 0); sim.burnt.push(idx); sim.ashAge.set(idx, 0);
  sim.paintedForest = sim.paintedForest.filter((i) => i !== idx);
  sim.paintedSand = sim.paintedSand.filter((i) => i !== idx);
  sim.fires.push({ x, y, t: 5.5, max: 7.5 });
  if (!sim.events.some((ev) => ev.kind === 'fire')) addEvent(sim, '火苗窜起，草地烧成了灰烬。', 'fire');
  return true;
}
/** Ignite nearest burnable tile around a point (UI uses camera centre). */
export function igniteNear(sim: Sim, x: number, y: number, radius = 5): boolean {
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let r = 0; r <= radius; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    if (igniteAt(sim, cx + dx, cy + dy)) return true;
  }
  return false;
}
function updateAsh(sim: Sim, dt: number): void {
  if (!sim.burnt.length || !sim.terrain.tiles) return;
  const rate = sim.rainT > 0 ? 3.2 : 1;
  let changed = false;
  for (const idx of [...sim.burnt]) {
    const age = (sim.ashAge.get(idx) ?? 0) + dt * rate;
    if (age >= 17) {
      sim.terrain.tiles[idx] = 2; // old TILE.GRASS
      sim.grass.set(idx, 26);
      sim.ashAge.delete(idx);
      sim.burnt = sim.burnt.filter((i) => i !== idx);
      sim.paintedForest = sim.paintedForest.filter((i) => i !== idx);
      changed = true;
    } else sim.ashAge.set(idx, age);
  }
  if (changed && !sim.events.some((ev) => ev.kind === 'fire' && ev.text.includes('长回'))) addEvent(sim, '焦土慢慢松软下来，又长回了青草。', 'fire');
}

function updateFires(sim: Sim, dt: number): void {
  if (!sim.fires.length) return;
  const raining = sim.rainT > 0;
  const mul = raining ? 2.4 : 1;
  const initial = [...sim.fires];
  for (const f of initial) {
    f.t -= dt * mul;
    if (f.t > 0 && !raining && seedHash01(((f.x * 73856093) ^ (f.y * 19349663) ^ Math.imul(sim.tick, 2654435761)) >>> 0) < 0.016) {
      const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      const d = dirs[Math.floor(seedHash01(((sim.tick * 7919 + f.x * 31 + f.y * 131) >>> 0)) * 8) % 8];
      igniteAt(sim, f.x + d[0], f.y + d[1]);
    }
  }
  sim.fires = sim.fires.filter((f) => f.t > 0);
  // old _updateFires: animals within 0.95 of a flame die (fire leaves no edible carcass)
  for (const e of sim.entities.values()) {
    if (e.dead || e.species === 'lynx') continue; // lynx v2 has no fire rule; keep it safe
    for (const f of sim.fires) {
      if (Math.hypot(f.x + 0.5 - e.x, f.y + 0.5 - e.y) < 0.95) {
        e.dead = true;
        addEvent(sim, `${e.label} 躲闪不及，被火烧到了。`, 'fire');
        break;
      }
    }
  }
}
export function stopRain(sim: Sim): void { sim.rainT = 0; }
function grassDefaultAt(sim: Sim, idx: number): number {
  const t = sim.terrain.tiles?.[idx];
  if (t === undefined) return GRASS_DEFAULT;
  if (t === 0 || t === 1 || t === 5) return 0; // water / sand / ash
  if (t === 4) return 55; // forest
  if (t === 3) return 92; // meadow
  return 78; // grass
}
/** M2m phase 1: current grass of a walkable tile (0 for non-walkable/water/sand/ash). */
export function grassAt(sim: Sim, x: number, y: number): number {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) return 0;
  if (!sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) return 0;
  const idx = ty * sim.terrain.cols + tx;
  return sim.grass.get(idx) ?? grassDefaultAt(sim, idx);
}
/** Old grazeUse=14/s; returns grass actually removed (0 when tile is empty). */
export function grazeAt(sim: Sim, x: number, y: number, dt: number): number {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) return 0;
  if (!sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) return 0;
  const idx = ty * sim.terrain.cols + tx;
  const cur = sim.grass.get(idx) ?? grassDefaultAt(sim, idx);
  const removed = Math.min(cur, GRAZE_USE_PER_SEC * dt);
  if (removed > 0) sim.grass.set(idx, cur - removed);
  return removed;
}

function nearestGrassPoint(sim: Sim, e: Entity, radius = 6): Point | null {
  const cx = Math.floor(e.x), cy = Math.floor(e.y);
  let best: Point | null = null; let bestD = Infinity;
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) continue;
    if (grassAt(sim, tx + 0.5, ty + 0.5) < 4) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD && sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) { bestD = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
  }
  return best;
}

function seedHash01(n: number): number {
  let x = (Math.imul(n | 0, 2654435761) >>> 0);
  x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; x = Math.imul(x, 3266489917) >>> 0; x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
/** M2o phase 1: old _updateSeeds (wind drift, land to grass+9/+14, cap 28 seeds; independent hash = no RNG stream change). */
function updateSeeds(sim: Sim, dt: number): void {
  if (!sim.terrain.tiles) return;
  const wind = windAt(sim.time);
  const raining = sim.rainT > 0;
  sim.seedAcc += dt * (0.7 + wind.speed * 1.3) * (raining ? 1.35 : 1);
  let guard = 0;
  while (sim.seedAcc >= 1 && sim.seeds.length < 28 && guard++ < 8) {
    sim.seedAcc -= 1;
    let found = false;
    const tiles = sim.terrain.tiles;
    const total = sim.terrain.cols * sim.terrain.rows;
    for (let n = 0; n < total; n++) {
      const i = (sim.seedScan + n) % total, t = tiles[i];
      if (t !== 2 && t !== 3 && t !== 4) continue;
      if (grassAt(sim, (i % sim.terrain.cols) + 0.5, Math.floor(i / sim.terrain.cols) + 0.5) < 84) continue;
      const sx = (i % sim.terrain.cols) + 0.35 + seedHash01(i * 3 + 1) * 0.3;
      const sy = Math.floor(i / sim.terrain.cols) + 0.35 + seedHash01(i * 5 + 2) * 0.3;
      const spd = 1.2 + wind.speed * 2.3;
      sim.seeds.push({ x: sx, y: sy, vx: wind.ux * spd + (seedHash01(i + sim.tick) - 0.5) * 0.45, vy: wind.uy * spd + (seedHash01(i * 7 + sim.tick) - 0.5) * 0.45, life: 0, ttl: 1.5 + seedHash01(i * 11 + 4) * 1.3, src: i });
      sim.stats.seedsReleased++;
      sim.seedScan = (i + 1) % total;
      found = true; break;
    }
    if (!found) { sim.seedScan = 0; break; }
  }
  if (!sim.seeds.length) return;
  const nextSeeds: Seed[] = [];
  const cols = sim.terrain.cols, rows = sim.terrain.rows;
  for (const sd of sim.seeds) {
    sd.life += dt; sd.x += sd.vx * dt; sd.y += sd.vy * dt; sd.vx *= 0.992; sd.vy *= 0.992;
    const tx = Math.floor(sd.x), ty = Math.floor(sd.y);
    const out = tx < 0 || ty < 0 || tx >= cols || ty >= rows;
    const land = out || sd.life >= sd.ttl;
    if (!land) { nextSeeds.push(sd); continue; }
    if (out) continue;
    const i = ty * cols + tx, t = sim.terrain.tiles[i];
    if ((t === 2 || t === 3 || t === 4) && grassAt(sim, tx + 0.5, ty + 0.5) < 100) {
      if (raining || seedHash01(i * 13 + Math.floor(sim.time * 2.7)) < 0.45) {
        sim.grass.set(i, Math.min(100, grassAt(sim, tx + 0.5, ty + 0.5) + (raining ? 14 : 9)));
        sim.stats.seedsLanded++;
      }
    }
  }
  sim.seeds = nextSeeds;
}

export function isSandAt(sim: Sim, x: number, y: number): boolean {
  const tx = Math.floor(x), ty = Math.floor(y);
  return !!sim.terrain.tiles && tx >= 0 && ty >= 0 && tx < sim.terrain.cols && ty < sim.terrain.rows && sim.terrain.tiles[ty * sim.terrain.cols + tx] === 1;
}
/** M2r: simplified old 铺沙 tool — paint a square of SAND tiles around a point; enables rabbit sand baths (playerSand). */
export function paintSand(sim: Sim, x: number, y: number, radius = 1): number {
  if (!sim.terrain.tiles) return 0;
  const t = sim.terrain.tiles; let n = 0;
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) continue;
    if (!sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) continue;
    const idx = ty * sim.terrain.cols + tx;
    if (t[idx] === 1) continue;
    t[idx] = 1; sim.grass.set(idx, 0);
    sim.paintedForest = sim.paintedForest.filter((i) => i !== idx);
    if (!sim.paintedSand.includes(idx)) sim.paintedSand.push(idx);
    const bi = sim.burnt.indexOf(idx);
    if (bi >= 0) { sim.burnt.splice(bi, 1); sim.ashAge.delete(idx); }
    n++;
  }
  if (n > 0) { sim.playerSand = true; if (!sim.events.some((ev) => ev.kind === 'dust' && ev.text.includes('铺开'))) addEvent(sim, '有人把一小片沙地铺开了——草兔会来打滚。', 'dust'); }
  return n;
}
/** M2s: simplified 橡皮 — restore original tiles around a point (removes sand/fire/burnt, grass back to original default). */
export function eraseAt(sim: Sim, x: number, y: number, radius = 1): number {
  if (!sim.terrain.tiles || !sim.originalTiles) return 0;
  const t = sim.terrain.tiles; let n = 0;
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) continue;
    const idx = ty * sim.terrain.cols + tx;
    const orig = sim.originalTiles[idx];
    if (orig === 0) continue;
    if (t[idx] === orig && !sim.paintedSand.includes(idx) && !sim.paintedForest.includes(idx) && !sim.burnt.includes(idx)) continue;
    t[idx] = orig;
    if (orig === 2 || orig === 3 || orig === 4) sim.grass.delete(idx); // back to deterministic default
    else sim.grass.set(idx, 0);
    sim.paintedSand = sim.paintedSand.filter((i) => i !== idx);
    sim.paintedForest = sim.paintedForest.filter((i) => i !== idx);
    sim.burnt = sim.burnt.filter((i) => i !== idx);
    sim.ashAge.delete(idx);
    sim.fires = sim.fires.filter((f) => !(f.x === tx && f.y === ty));
    n++;
  }
  return n;
}

/** M2w: 种树 mini tool — paint a square of FOREST (tile 4 = cover) around a point. */
export function paintForest(sim: Sim, x: number, y: number, radius = 1): number {
  if (!sim.terrain.tiles) return 0;
  const t = sim.terrain.tiles; let n = 0;
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) continue;
    if (!sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) continue;
    const idx = ty * sim.terrain.cols + tx;
    if (t[idx] === 4) continue;
    t[idx] = 4; sim.grass.delete(idx);
    sim.paintedSand = sim.paintedSand.filter((i) => i !== idx);
    sim.burnt = sim.burnt.filter((i) => i !== idx); sim.ashAge.delete(idx);
    sim.fires = sim.fires.filter((f) => !(f.x === tx && f.y === ty));
    if (!sim.paintedForest.includes(idx)) sim.paintedForest.push(idx);
    n++;
  }
  return n;
}

function nearestSandPoint(sim: Sim, e: Entity, radius = 18): Point | null {
  if (!sim.terrain.tiles) return null;
  const cx = Math.floor(e.x), cy = Math.floor(e.y); let best: Point | null = null, bestD = Infinity;
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) continue;
    if (sim.terrain.tiles[ty * sim.terrain.cols + tx] !== 1) continue;
    if (!sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
  }
  return best;
}

function nearestCoverPoint(sim: Sim, e: Entity, radius = 20): Point | null {
  const cx = Math.floor(e.x), cy = Math.floor(e.y);
  let best: Point | null = null; let bestD = Infinity;
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= sim.terrain.cols || ty >= sim.terrain.rows) continue;
    if (!sim.terrain.isCover(tx + 0.5, ty + 0.5)) continue;
    if (!sim.terrain.isWalkable(tx + 0.5, ty + 0.5)) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
  }
  return best;
}

export function aliveEntities(sim: Sim): Entity[] {
  return Array.from(sim.world).filter((e) => !e.dead);
}

export type Scenario = 'demo' | 'rabbit-daily' | 'wolf-pack' | 'lynx-showcase' | 'hulunbuir';

export function createSim(seed = 20261221, scenario: Scenario = 'demo'): Sim {
  const terrain = scenario === 'hulunbuir' ? buildHulunbuirTerrain() : createTerrain(scenario === 'rabbit-daily' ? RABBIT_DAILY_SPEC : scenario === 'wolf-pack' ? WOLF_PACK_SPEC : WORLD_SPEC);
  const world = new World<Entity>();
  const entities = new Map<string, Entity>();
  const sim: Sim = {
    seed, rng: new Rng(seed), terrain, world, entities, time: 0, tick: 0,
    events: [], nextEventId: 1, hunts: new Map(), carcasses: [], nextCarcassId: 1, grass: new Map(), grassRegrowAcc: 0, rainT: 0, seeds: [], seedAcc: 0, seedScan: 0, fires: [], burnt: [], ashAge: new Map(), playerSand: false, paintedSand: [], paintedForest: [], originalTiles: terrain.tiles ? Uint8Array.from(terrain.tiles) : undefined,
    stats: { alarms: 0, alarmHerd: 0, packHunts: 0, predations: 0, ranks: 0, threats: 0, submits: 0, fights: 0, lunges: 0, hits: 0, wounds: 0, misses: 0, rankChanges: 0, wolfTerritory: 0, robs: 0, steals: 0, stolenMeat: 0, wolfCoreAlerts: 0, foxAvoids: 0, foxWolfHolds: 0, foxPairs: 0, foxTerritory: 0, births: 0, plays: 0, guards: 0, nurses: 0, motherThreats: 0, shelters: 0, dusts: 0, seedsReleased: 0, seedsLanded: 0, howls: 0 }, lastAlarmAt: -99,
  };
  const initial = scenario === 'rabbit-daily' ? RABBIT_DAILY_INITIAL : scenario === 'wolf-pack' ? WOLF_PACK_INITIAL : scenario === 'lynx-showcase' ? LYNX_SHOWCASE_INITIAL : scenario === 'hulunbuir' ? HULUNBUIR_INITIAL : INITIAL_ENTITIES;
  for (const [i, init] of initial.entries()) {
    const idn = idNumber(init.id) || i + 1;
    const e: Entity = {
      id: init.id, species: init.species, label: init.label,
      sex: init.sex ?? (((idn * 13 + i * 7) % 2 === 0) ? 'F' : 'M'), mateId: null, mateUntil: 0,
      motherId: null, birthCooldown: init.birthCooldown ?? 8 + ((idn * 5 + 1) % 11), playCooldown: 0, dustCooldown: 3 + ((idn * 7 + 3) % 10), guardCooldown: 0, nurseCooldown: 0, howlCooldown: 6 + ((idn * 7 + 3) % 9),
      x: init.x, y: init.y, age: init.age,
      restReadyAt: 4 + ((idn * 7 + 3) % 9) * 0.8,
      eatEventAt: -99,
      alertT: 0, alarmCooldown: 0, threatId: null,
      fleeDirX: null, fleeDirY: null, fleeDirT: -1,
      pounceCooldown: 0, pounceHit: false,
      huntT: 0, huntRestT: 0,
      packUntil: 0, packPreyId: null, packRole: null, packPartnerId: null, huntPreyId: null,
      rank: init.rank ?? 0,
      threatT: 0, threatTargetId: null, threatCooldown: 0, submitT: 0, submitCooldown: 0, avoidCarcassUntil: 0,
      homeX: init.species === 'fox' || init.species === 'wolf' ? init.x : null,
      homeY: init.species === 'fox' || init.species === 'wolf' ? init.y : null,
      wolfWarnId: null, wolfWarnAt: 0, wolfWarnUntil: 0, wolfCoreCooldown: 0, wolfCoreSayAt: 0, foxWolfSayAt: 0,
      boldness: 35 + ((idn * 37 + 11) % 41),
      fightWithId: null, fightRole: null, fightKind: null, fightCarcassId: null, fightPhase: null,
      fightT: 0, fightRound: 0, fightHits: 0, fightHitLast: false, fightCooldown: 0,
      fearT: 0,
      facing: -1,
      needs: { ...init.needs },
      brain: { goal: 'idle', score: 0, nextThink: 0.25 + i * 0.08 + sim.rng.range(0, 0.22), reason: '观察中', targetId: null },
      act: { kind: 'idle', phase: 'do', elapsed: 0, duration: 0.4 },
      anim: { mode: 'idle', elapsed: sim.rng.range(0, 3), distance: 0, progress: 0, frame: 0 },
      dead: false,
    };
    world.add(e);
    entities.set(e.id, e);
  }
  addEvent(sim, (scenario === 'hulunbuir' ? '呼伦贝尔原野' : '微境草甸') + ' · 世界初始化完成（seed ' + seed + ' · ' + scenario + '）', 'info');
  return sim;
}

/** Player release: add one adult animal of a species at the nearest walkable tile to (x,y). */
export interface SpawnOpts { age?: number; energy?: number; water?: number; motherId?: string | null; sex?: 'M' | 'F'; silent?: boolean }

export function spawnAnimal(sim: Sim, species: SpeciesId, x: number, y: number, opts: SpawnOpts = {}): Entity {
  const pick = createSim(1, 'demo'); // template source (all 4 species exist in the demo cast)
  const tpl = Array.from(pick.entities.values()).find((e) => e.species === species);
  if (!tpl) throw new Error('no template for ' + species);
  let maxN = 0;
  for (const id of sim.entities.keys()) if (id.startsWith(species + '-')) maxN = Math.max(maxN, idNumber(id) || 0);
  const n = maxN + 1;
  const e = JSON.parse(JSON.stringify(tpl)) as Entity;
  const land = sim.terrain.nearestWalkable(x, y);
  e.id = `${species}-${n}`;
  e.label = species === 'lynx' ? `欧亚猞猁 #${n}` : `${SPECIES[species].label} #${n}`;
  e.x = land.x; e.y = land.y;
  e.age = opts.age ?? tpl.age;
  e.sex = opts.sex ?? (n % 2 ? 'M' : 'F'); e.mateId = null; e.mateUntil = 0;
  e.motherId = opts.motherId ?? null; e.birthCooldown = 8 + ((n * 5 + 1) % 11); e.playCooldown = 0; e.dustCooldown = 3 + ((n * 7 + 3) % 10); e.guardCooldown = 0; e.nurseCooldown = 0; e.howlCooldown = 6 + ((n * 7 + 3) % 9);
  e.needs = { energy: opts.energy ?? 76, water: opts.water ?? 78, health: 100, stress: 0, stamina: 100 };
  e.restReadyAt = sim.time + 4 + ((n * 7 + 3) % 9) * 0.8;
  e.eatEventAt = -99; e.alertT = 0; e.alarmCooldown = 0; e.threatId = null;
  e.fleeDirX = null; e.fleeDirY = null; e.fleeDirT = -1;
  e.pounceCooldown = 0; e.pounceHit = false; e.huntT = 0; e.huntRestT = 0;
  e.packUntil = 0; e.packPreyId = null; e.packRole = null; e.packPartnerId = null; e.huntPreyId = null;
  e.rank = 0; e.threatT = 0; e.threatTargetId = null; e.threatCooldown = 0;
  e.submitT = 0; e.submitCooldown = 0; e.avoidCarcassUntil = 0;
  e.homeX = species === 'fox' || species === 'wolf' ? land.x : null;
  e.homeY = species === 'fox' || species === 'wolf' ? land.y : null;
  e.wolfWarnId = null; e.wolfWarnAt = 0; e.wolfWarnUntil = 0; e.wolfCoreCooldown = 0; e.wolfCoreSayAt = 0; e.foxWolfSayAt = 0;
  e.boldness = 35 + ((n * 37 + 11) % 41);
  e.fightWithId = null; e.fightRole = null; e.fightKind = null; e.fightCarcassId = null; e.fightPhase = null;
  e.fightT = 0; e.fightRound = 0; e.fightHits = 0; e.fightHitLast = false; e.fightCooldown = 0; e.fearT = 0;
  e.facing = -1;
  e.brain = { goal: 'idle', score: 0, nextThink: sim.time + 0.25 + sim.rng.next() * 0.15, reason: '刚被放生，观察中', targetId: null };
  e.act = { kind: 'idle', phase: 'do', elapsed: 0, duration: 0.4 };
  e.anim = { mode: 'idle', elapsed: 0, distance: 0, progress: 0, frame: 0 };
  delete e.move;
  e.dead = false;
  sim.world.add(e);
  sim.entities.set(e.id, e);
  if (!opts.silent) addEvent(sim, `${e.label} 被放归原野。`, 'info');
  return e;
}

function setAnim(e: Entity, mode: ActionMode): void {
  if (e.anim.mode === mode) return;
  e.anim.mode = mode;
  e.anim.elapsed = 0;
  e.anim.distance = 0;
  e.anim.progress = 0;
  e.anim.frame = 0;
}

function clearMove(e: Entity): void {
  if (e.move) e.move.active = false;
}

function beginMove(sim: Sim, e: Entity, target: Point, speed: number): boolean {
  const path = sim.terrain.findPath({ x: e.x, y: e.y }, target);
  if (!path.length) {
    e.move = undefined;
    return false;
  }
  e.move = { path, index: 0, speed, active: true };
  return true;
}

function randomPoint(sim: Sim, e: Entity, radius = WANDER_RADIUS): Point {
  for (let i = 0; i < 24; i++) {
    const x = clamp(e.x + sim.rng.range(-radius, radius), 1.5, sim.terrain.cols - 1.5);
    const y = clamp(e.y + sim.rng.range(-radius, radius), 2.5, sim.terrain.rows - 1.5);
    if (sim.terrain.isWalkable(x, y) && Math.hypot(x - e.x, y - e.y) > 1.2) return { x, y };
  }
  return sim.terrain.nearestWalkable(e.x + sim.rng.range(-2, 2), e.y + sim.rng.range(-2, 2));
}

function pondEdgePoint(sim: Sim, e: Entity): Point {
  const bank = sim.terrain.waterEdgePoint(e.x, e.y);
  if (bank) return bank;
  const p = WORLD_SPEC.pond;
  for (let i = 0; i < 16; i++) {
    const angle = sim.rng.range(0, Math.PI * 2);
    const x = p.cx + Math.cos(angle) * (p.rx + 1.8);
    const y = p.cy + Math.sin(angle) * (p.ry + 1.5);
    if (sim.terrain.isWalkable(x, y)) return { x, y };
  }
  return sim.terrain.nearestWalkable(p.cx + p.rx + 2, p.cy);
}

function nearestPredator(sim: Sim, rabbit: Entity): { entity: Entity; d: number } | null {
  let best: { entity: Entity; d: number } | null = null;
  let bestEff = 9.5; // old `_nearestPredator(a, 9.5)`
  for (const e of sim.entities.values()) {
    if (e.dead || SPECIES[e.species].kind !== 'predator') continue;
    const d = dist(e, rabbit);
    // old: predator hiding in cover is noticed 20% later (selection only; the
    // near/flee check below still uses raw distance, like old `anyDist`).
    const eff = predatorCoverDistance(d, sim.terrain.isCover(e.x, e.y));
    if (eff <= bestEff) { bestEff = eff; best = { entity: e, d }; }
  }
  return best;
}

/**
 * Threat uses predator posture: a stalking predator is quiet and only noticed
 * when close; a running / pouncing one is obvious from farther away.
 */
function threatFor(sim: Sim, rabbit: Entity): number {
  let threat = 0;
  for (const e of sim.entities.values()) {
    if (e.dead || SPECIES[e.species].kind !== 'predator') continue;
    const mode = e.anim.mode;
    const radius = mode === 'stalk' ? 2.2 : (mode === 'pounce' || mode === 'run' ? 6.5 : 5.2);
    const d = dist(e, rabbit);
    if (d < radius) threat = Math.max(threat, clamp01((radius - d) / radius));
  }
  return threat;
}

function findPrey(sim: Sim, predator: Entity): Entity | null {
  const sp = SPECIES[predator.species];
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const e of sim.entities.values()) {
    if (e.dead || SPECIES[e.species].kind !== 'prey') continue;
    const d = dist(predator, e);
    // old `_nearestPrey`: fox notices a rabbit in cover 32% later; wolves ignore cover.
    const eff = predator.species === 'fox' ? foxPreyCoverDistance(d, sim.terrain.isCover(e.x, e.y)) : d;
    if (eff <= sp.detect && eff < bestD) { best = e; bestD = eff; }
  }
  return best;
}

function fleePoint(sim: Sim, rabbit: Entity): Point {
  let ax = 0;
  let ay = 0;
  // old `_alarm` / `_thinkRabbit`: while shared flee direction is valid, all
  // alerted rabbits run the same way (herd scatter); otherwise directly away.
  if (rabbit.fleeDirT > sim.time && rabbit.fleeDirX != null && rabbit.fleeDirY != null) {
    ax = -rabbit.fleeDirX;
    ay = -rabbit.fleeDirY;
  } else {
    const threat = nearestPredator(sim, rabbit);
    if (threat) {
      ax = rabbit.x - threat.entity.x;
      ay = rabbit.y - threat.entity.y;
    } else {
      const a = sim.rng.range(0, Math.PI * 2);
      ax = Math.cos(a); ay = Math.sin(a);
    }
  }
  if (ax !== 0 || ay !== 0) {
    const len = Math.hypot(ax, ay) || 1;
    ax /= len; ay /= len;
  }
  for (const turn of [0, 0.5, -0.5, 1, -1, 1.6, -1.6]) {
    const c = Math.cos(turn), s = Math.sin(turn);
    const x = rabbit.x + (ax * c - ay * s) * 6.5;
    const y = rabbit.y + (ax * s + ay * c) * 6.5;
    if (sim.terrain.isWalkable(x, y)) return { x, y };
  }
  return sim.terrain.nearestWalkable(rabbit.x + ax * 3, rabbit.y + ay * 3);
}

/**
 * old `_alarm` (L2354–2388): 2.6s global gap / 7.2s per-rabbit cooldown;
 * shared flee direction toward opposite of the threat for 2.6s; rabbits within
 * 7.2 tiles of the alarm caller also flee (stats.alarmHerd).
 */
function emitRabbitAlarm(sim: Sim, rabbit: Entity, threat: Entity): void {
  if (rabbit.alarmCooldown > 0) return;
  if (sim.time - sim.lastAlarmAt < ALARM_MIN_INTERVAL) return;
  sim.lastAlarmAt = sim.time;
  rabbit.alarmCooldown = ALARM_COOLDOWN;
  sim.stats.alarms++;
  rabbit.alertT = Math.max(rabbit.alertT, 2.2);
  rabbit.threatId = threat.id;
  const ax = rabbit.x - threat.x, ay = rabbit.y - threat.y;
  const ad = Math.hypot(ax, ay) || 1;
  const ux = ax / ad, uy = ay / ad;
  const until = sim.time + ALARM_SHARED_TIME;
  rabbit.fleeDirX = ux; rabbit.fleeDirY = uy; rabbit.fleeDirT = until;
  addEvent(sim, `一只草兔发现了${threat.label}，跳脚报警——附近的草兔跟着朝同一个方向奔逃！`, 'alarm');
  let herd = 0;
  for (const o of sim.entities.values()) {
    if (o === rabbit || o.dead || o.species !== 'rabbit') continue;
    if (dist(o, rabbit) > ALARM_HERD_RADIUS) continue;
    o.alertT = Math.max(o.alertT, 2.0);
    o.threatId = threat.id;
    o.fleeDirX = ux; o.fleeDirY = uy; o.fleeDirT = until;
    if (o.brain.goal !== 'flee') startGoal(sim, o, 'flee');
    o.brain.nextThink = sim.time + 0.02;
    herd++;
  }
  if (herd) sim.stats.alarmHerd += herd;
}

/* ------------------------------------------------------------------ */
/* Goals                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Carcass / feeding (old `_predate` → dying → carcass → _eatCarcass)  */
/* ------------------------------------------------------------------ */

/** old `_carcassMeatFor`: rabbit 100 / fox 150 / wolf 210, scaled by stage. */
function carcassMeatFor(species: SpeciesId, age: number): number {
  const base = species === 'wolf' ? 210 : species === 'fox' ? 150 : species === 'lynx' ? 160 : 100;
  const mature = matureAgeOf(species);
  const mult = age < mature * 0.25 ? 0.45 : age < mature * 0.5 ? 0.65 : age < mature ? 0.85 : 1;
  return Math.max(20, Math.round(base * mult));
}

function createCarcass(sim: Sim, pred: Entity, prey: Entity): Carcass {
  const meat = carcassMeatFor(prey.species, prey.age);
  const c: Carcass = {
    id: sim.nextCarcassId++, species: prey.species, age: prey.age, x: prey.x, y: prey.y,
    meat, maxMeat: meat, ownerId: pred.id, ownerSpecies: pred.species,
    robbed: false, stolen: false, shared: false, firstEater: null, bornAt: sim.time,
  };
  sim.carcasses.push(c);
  return c;
}

/** Single kill entry point for Pounce and flank catches: dying 0.9s is simplified to instant carcass. */
function killPrey(sim: Sim, pred: Entity, prey: Entity): Carcass | null {
  if (prey.dead) return null;
  prey.dead = true;
  sim.stats.predations++;
  const c = createCarcass(sim, pred, prey);
  addEvent(sim, `${pred.label} 捕获 ${prey.label}`, 'kill');
  return c;
}

function nearestCarcass(sim: Sim, e: Entity, radius = CARCASS_NOTICE_RADIUS): Carcass | null {
  let best: Carcass | null = null;
  let bestD = radius;
  for (const c of sim.carcasses) {
    if (c.meat <= 0) continue;
    const d = Math.hypot(c.x - e.x, c.y - e.y);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

function carcassFromBrain(sim: Sim, e: Entity): Carcass | null {
  if (!e.brain.targetId) return null;
  const id = Number(e.brain.targetId);
  return sim.carcasses.find((c) => c.id === id && c.meat > 0) || null;
}

function finishAction(sim: Sim, e: Entity): void {
  clearMove(e);
  e.brain.goal = 'idle';
  e.brain.nextThink = sim.time;
  e.act.kind = 'idle';
  e.act.phase = 'do';
  e.act.elapsed = 0;
  e.act.duration = 0.3;
  setAnim(e, 'idle');
}

function startGoal(sim: Sim, e: Entity, goal: Goal): void {
  const sp = SPECIES[e.species];
  clearMove(e);
  e.brain.goal = goal;
  e.act.kind = goal;
  e.act.elapsed = 0;
  e.act.phase = 'do';
  e.act.duration = 0.5;
  if (goal === 'flank') {
    startFlank(sim, e);
    return;
  }
  if (goal === 'follow') {
    e.act.phase = 'move';
    const targetId = e.mateId ?? e.motherId;
    const target = targetId ? sim.entities.get(targetId) : null;
    if (target && !target.dead) beginMove(sim, e, { x: target.x, y: target.y }, sp.walkSpeed * 1.05);
    setAnim(e, 'walk');
    return;
  }
  if (goal === 'guard') {
    e.act.phase = 'move';
    e.act.duration = 1.4;
    const threat = e.threatTargetId ? sim.entities.get(e.threatTargetId) : null;
    const young = [...sim.entities.values()].filter((o) => !o.dead && o.motherId === e.id && dist(e, o) < 4.2);
    if (threat && young.length) {
      const yx = young.reduce((s, y) => s + y.x, 0) / young.length;
      const yy = young.reduce((s, y) => s + y.y, 0) / young.length;
      const gx = yx + (threat.x - yx) * 0.32, gy = yy + (threat.y - yy) * 0.32;
      beginMove(sim, e, sim.terrain.nearestWalkable(gx, gy), sp.walkSpeed * 1.05);
    }
    setAnim(e, 'walk');
    return;
  }
  if (goal === 'nurse') {
    e.act.phase = 'do';
    e.act.duration = 3.2;
    setAnim(e, 'nurse' as ActionMode); // legacy rabbit atlas has nurse frames; 5fps rule in stepAnimation
    return;
  }
  if (goal === 'howl') {
    e.act.phase = 'do';
    const cub = e.age < matureAgeOf('wolf');
    e.act.duration = cub ? 2.6 : 3.5;
    setAnim(e, cub ? 'howl_practice' : 'howl');
    return;
  }
  if (goal === 'shelter') {
    e.act.phase = 'move';
    e.act.duration = 24;
    const cp = sim.terrain.isCover(e.x, e.y) ? { x: e.x, y: e.y } : (nearestCoverPoint(sim, e, 20) ?? { x: e.x, y: e.y });
    beginMove(sim, e, cp, sp.walkSpeed * 1.1);
    setAnim(e, 'walk');
    return;
  }
  if (goal === 'dust') {
    e.act.phase = 'move';
    e.act.duration = 30;
    const kind = (e.id.match(/(\d+)$/) || [0, '0'])[1];
    const dp = isSandAt(sim, e.x, e.y) ? { x: e.x, y: e.y } : (nearestSandPoint(sim, e, 18) ?? { x: e.x, y: e.y });
    beginMove(sim, e, dp, sp.walkSpeed);
    setAnim(e, 'walk');
    return;
  }
  if (goal === 'hunt') {
    startHunt(sim, e);
    return;
  }
  if (goal === 'carcass') {
    const c = e.brain.targetId ? sim.carcasses.find((x) => x.id === Number(e.brain.targetId) && x.meat > 0) : nearestCarcass(sim, e);
    if (!c) { finishAction(sim, e); return; }
    e.brain.targetId = String(c.id);
    e.act.phase = 'move';
    beginMove(sim, e, { x: c.x, y: c.y }, sp.walkSpeed * 1.15);
    setAnim(e, 'walk');
    return;
  }
  if (goal === 'wander') {
    e.act.phase = 'move';
    beginMove(sim, e, randomPoint(sim, e), sp.walkSpeed);
    setAnim(e, 'walk');
  } else if (goal === 'forage') {
    e.act.phase = 'move';
    let target = randomPoint(sim, e, 4.2);
    if (sim.terrain.tiles) {
      for (let i = 0; i < 12 && grassAt(sim, target.x, target.y) < 4; i++) target = randomPoint(sim, e, 4.2);
      if (grassAt(sim, target.x, target.y) < 4) target = nearestGrassPoint(sim, e, 8) ?? target;
    }
    beginMove(sim, e, target, sp.walkSpeed);
    setAnim(e, 'walk');
  } else if (goal === 'drink') {
    e.act.phase = 'move';
    beginMove(sim, e, pondEdgePoint(sim, e), sp.walkSpeed);
    setAnim(e, 'walk');
  } else if (goal === 'flee') {
    e.act.phase = 'move';
    beginMove(sim, e, fleePoint(sim, e), sp.runSpeed);
    setAnim(e, 'run');
    const threat = nearestPredator(sim, e);
    const recentFlee = sim.events.slice(-4).some((ev) => ev.kind === 'flee' && ev.text.startsWith(e.label));
    if (!recentFlee) addEvent(sim, `${e.label} 发现天敌${threat ? '（' + threat.entity.label + '）' : ''}，逃跑！`, 'flee');
  } else if (goal === 'rest') {
    e.act.phase = 'do';
    if (e.species === 'rabbit' || e.species === 'lynx') {
      const idn = idNumber(e.id) || 1;
      const dur = 18 + ((idn * 5 + 1) % 5); // old _tryRest: 18–22s
      e.act.duration = dur;
      e.restReadyAt = sim.time + dur + 35 + ((idn * 11 + 3) % 21); // old cooldown 35–55s
    } else {
      e.act.duration = 4.0;
    }
    setAnim(e, 'rest');
    addEvent(sim, `${e.label} 伏下休息`, 'rest');
  } else if (goal === 'doze') {
    e.act.phase = 'do';
    e.act.duration = e.species === 'lynx' ? LYNX_RULES_V2.dozeSeconds : 7.0;
    if (e.species === 'lynx') e.restReadyAt = sim.time + LYNX_RULES_V2.dozeCooldown;
    setAnim(e, 'doze');
    addEvent(sim, `${e.label} 浅眠`, 'rest');
  } else if (goal === 'play') {
    e.act.phase = 'do';
    e.act.duration = 2.6;
    setAnim(e, 'play');
  }
}

function backAwayPoint(sim: Sim, e: Entity, threat: Entity, distance = 2.4): Point {
  const dx = e.x - threat.x, dy = e.y - threat.y;
  const d = Math.hypot(dx, dy) || 1;
  return sim.terrain.nearestWalkable(
    clamp(e.x + (dx / d) * distance, 1.5, sim.terrain.cols - 1.5),
    clamp(e.y + (dy / d) * distance, 2.5, sim.terrain.rows - 1.5),
  );
}

/** old `_eatCarcass` rank chain: alpha threats (1.4s), beta submits (2.2s) and backs off 2.4 tiles. */
function startWolfThreatSubmit(sim: Sim, alpha: Entity, beta: Entity, c: Carcass): void {
  if (alpha.brain.goal === 'threat' || beta.brain.goal === 'submit') return;
  alpha.brain.goal = 'threat';
  alpha.brain.targetId = beta.id;
  alpha.threatTargetId = beta.id;
  alpha.threatT = THREAT_TIME;
  alpha.threatCooldown = sim.time + THREAT_COOLDOWN;
  alpha.act.kind = 'threat';
  alpha.act.phase = 'do';
  alpha.act.elapsed = 0;
  alpha.act.duration = THREAT_TIME;
  clearMove(alpha);
  setAnim(alpha, 'threat');
  alpha.facing = beta.x >= alpha.x ? 1 : -1;
  alpha.brain.nextThink = sim.time + 0.2;
  beta.brain.goal = 'submit';
  beta.brain.targetId = null;
  beta.submitT = SUBMIT_TIME;
  beta.submitCooldown = sim.time + SUBMIT_TIME + 2.5;
  beta.threatId = alpha.id;
  beta.avoidCarcassUntil = sim.time + SUBMIT_AVOID_TIME;
  beta.needs.stress = Math.min(100, beta.needs.stress + 22);
  beta.act.kind = 'submit';
  beta.act.phase = 'move';
  beta.act.elapsed = 0;
  beta.act.duration = SUBMIT_TIME;
  setAnim(beta, 'submit');
  beginMove(sim, beta, backAwayPoint(sim, beta, alpha, 2.4), SPECIES[beta.species].walkSpeed);
  beta.brain.nextThink = sim.time + 0.2;
  sim.stats.threats++;
  sim.stats.submits++;
  addEvent(sim, '头狼压低喉咙低吼了一声，年轻的狼停住了脚步。', 'threat');
  if (!c.shared) {
    c.shared = true;
    sim.stats.ranks++;
    addEvent(sim, '年轻的狼低下头、退到一旁——同挤一具猎物时，这具猎物还是头狼先吃。', 'rank');
  } else {
    addEvent(sim, '年轻的狼低下头，退到一旁，等着头狼吃完。', 'submit');
  }
}

function territoryScale(sim: Sim): number {
  return mapScaleOf(sim.terrain.cols, sim.terrain.rows);
}

function wolfPackHome(sim: Sim): Point | null {
  let sx = 0, sy = 0, n = 0;
  for (const w of sim.entities.values()) {
    if (w.dead || w.species !== 'wolf' || w.homeX == null || w.homeY == null) continue;
    sx += w.homeX; sy += w.homeY; n++;
  }
  return n ? { x: sx / n, y: sy / n } : null;
}

function nearestWolf(sim: Sim, fox: Entity, radius: number): Entity | null {
  let best: Entity | null = null;
  let bd = radius;
  for (const o of sim.entities.values()) {
    if (o === fox || o.dead || o.species !== 'wolf') continue;
    const d = dist(fox, o);
    if (d <= bd) { bd = d; best = o; }
  }
  return best;
}

/** Core warning display: wolf stops, faces the fox, threat 1.4s / cooldown 5s (old core block). */
function startCoreThreat(sim: Sim, wolf: Entity, fox: Entity): void {
  clearMove(wolf);
  wolf.brain.goal = 'threat';
  wolf.brain.targetId = fox.id;
  wolf.threatTargetId = fox.id;
  wolf.threatT = THREAT_TIME;
  wolf.threatCooldown = sim.time + 5;
  wolf.act.kind = 'threat';
  wolf.act.phase = 'do';
  wolf.act.elapsed = 0;
  wolf.act.duration = THREAT_TIME;
  setAnim(wolf, 'threat');
  wolf.facing = fox.x >= wolf.x ? 1 : -1;
  wolf.brain.nextThink = sim.time + 0.2;
}

function startCoreApproach(sim: Sim, wolf: Entity, fox: Entity): void {
  clearMove(wolf);
  wolf.brain.goal = 'wander';
  wolf.brain.targetId = fox.id;
  wolf.act.kind = 'wander';
  wolf.act.phase = 'move';
  wolf.act.elapsed = 0;
  wolf.act.duration = 0.3;
  setAnim(wolf, 'walk');
  beginMove(sim, wolf, { x: fox.x, y: fox.y }, SPECIES[wolf.species].walkSpeed);
  wolf.brain.nextThink = sim.time + 0.5;
}

function startFoxAvoid(sim: Sim, fox: Entity): void {
  clearMove(fox);
  fox.brain.goal = 'wander';
  fox.brain.targetId = null;
  fox.act.kind = 'wander';
  fox.act.phase = 'move';
  fox.act.elapsed = 0;
  fox.act.duration = 0.3;
  setAnim(fox, 'walk');
  beginMove(sim, fox, fleePoint(sim, fox), SPECIES[fox.species].walkSpeed * FOX_AVOID_SPEED_MUL);
  fox.brain.nextThink = sim.time + 0.45;
}

/* ------------------------------------------------------------------ */
/* Duel state machine: threat → standoff → lunge → hurt → fight-end    */
/* ------------------------------------------------------------------ */

const CONF_SIZE: Record<SpeciesId, number> = { lynx: 90, rabbit: 28, fox: 55, wolf: 90 };

function rankScoreOf(e: Entity): number {
  if (e.species !== 'wolf') return 50;
  if (e.rank === 0) return 100;
  return Math.max(20, 45 - (e.rank - 1) * 12);
}

function confidenceOf(sim: Sim, e: Entity): number {
  let allies = 0;
  for (const o of sim.entities.values()) {
    if (o === e || o.dead || o.species !== e.species) continue;
    if (dist(o, e) <= 6.5) allies++;
  }
  const allyScore = Math.min(100, 25 + allies * 40);
  const score = e.needs.health * 0.30 + e.needs.stamina * 0.20 + (CONF_SIZE[e.species] ?? 30) * 0.25
    + rankScoreOf(e) * 0.15 + allyScore * 0.10 + e.boldness * 0.10;
  return clamp(score, 0, 100);
}

/** old `_wolfWillDefy`: bold, hungry, healthy beta with enough confidence may refuse to submit. */
function wolfWillDefy(sim: Sim, beta: Entity, alpha: Entity, c: Carcass): boolean {
  if (!beta || !alpha || beta.dead || alpha.dead) return false;
  if (beta.fightWithId != null || alpha.fightWithId != null) return false;
  if (sim.time < beta.fightCooldown) return false;
  if (beta.needs.health < 65 || beta.needs.stamina < 55) return false;
  if (beta.needs.energy > 55) return false;
  if (beta.boldness < 62) return false;
  if (beta.rank - alpha.rank > 2) return false;
  if (c.meat < 20) return false;
  if (confidenceOf(sim, beta) < confidenceOf(sim, alpha) - 14) return false;
  return true;
}

/** old `_foxWillHold`: bold hungry healthy fox near the wolf will not give up its carcass. */
function foxWillHold(sim: Sim, fox: Entity, wolf: Entity, c: Carcass): boolean {
  if (!fox || !wolf || fox.dead || wolf.dead || !c) return false;
  if (fox.fightWithId != null || wolf.fightWithId != null) return false;
  if (sim.time < fox.fightCooldown) return false;
  if (fox.needs.health < 68 || fox.needs.stamina < 55) return false;
  if (fox.boldness < 62) return false;
  if (fox.needs.energy > 55) return false;
  if (c.meat < 20) return false;
  if (Math.hypot(wolf.x - fox.x, wolf.y - fox.y) > 3.2) return false;
  return true;
}

/** old `_foxWillDefend`: fox vs rival fox over the same carcass. */
function foxWillDefend(sim: Sim, fox: Entity, rival: Entity, c: Carcass): boolean {
  if (!fox || !rival || fox.dead || rival.dead || fox.id === rival.id || !c) return false;
  if (fox.species !== 'fox' || rival.species !== 'fox') return false;
  if (fox.fightWithId != null || rival.fightWithId != null) return false;
  if (sim.time < fox.fightCooldown || sim.time < rival.fightCooldown) return false;
  if (fox.needs.health < 62 || fox.needs.stamina < 50 || rival.needs.health < 62 || rival.needs.stamina < 50) return false;
  if (fox.boldness < 62 || rival.boldness < 62) return false;
  if (rival.needs.energy > 55) return false;
  if (c.meat < 20) return false;
  return true;
}

function foxAtCarcass(sim: Sim, e: Entity, c: Carcass, radius: number): Entity[] {
  return [...sim.entities.values()].filter((o) => o !== e && !o.dead && o.species === 'fox'
    && Math.hypot(o.x - c.x, o.y - c.y) <= radius);
}

function wolfAtCarcass(sim: Sim, e: Entity, c: Carcass, radius: number): Entity | null {
  for (const o of sim.entities.values()) {
    if (o === e || o.dead || o.species !== 'wolf') continue;
    if (Math.hypot(o.x - c.x, o.y - c.y) <= radius) return o;
  }
  return null;
}

function clearFight(e: Entity): void {
  e.fightWithId = null; e.fightRole = null; e.fightKind = null; e.fightCarcassId = null;
  e.fightPhase = null; e.fightT = 0; e.fightRound = 0; e.fightHits = 0; e.fightHitLast = false;
}

function startDuel(sim: Sim, attacker: Entity, defender: Entity, kind: 'territory' | 'rank' | 'carcass', c: Carcass | null): boolean {
  if (!attacker || !defender || attacker.dead || defender.dead || attacker.id === defender.id) return false;
  if (attacker.species === 'rabbit' || defender.species === 'rabbit') return false;
  if (attacker.fightWithId != null || defender.fightWithId != null) return false;
  if (sim.time < attacker.fightCooldown || sim.time < defender.fightCooldown) return false;
  if (kind === 'carcass' && !c) return false;
  for (const [x, y] of [[attacker, defender], [defender, attacker]] as Array<[Entity, Entity]>) {
    clearMove(x); sim.hunts.delete(x.id); clearWolfPackState(x);
    x.brain.targetId = null; x.brain.nextThink = sim.time + 0.2;
    x.act.kind = 'idle'; x.act.phase = 'do'; x.act.elapsed = 0; x.act.duration = 0.3;
    x.fightWithId = y.id; x.fightRole = x === attacker ? 'attacker' : 'defender';
    x.fightKind = kind; x.fightCarcassId = c ? c.id : null;
    x.fightPhase = 'threat'; x.fightT = 1.2; x.fightRound = 0; x.fightHits = 0; x.fightHitLast = false;
    x.submitT = 0; x.threatT = 0; x.huntT = 0; x.huntPreyId = null;
  }
  attacker.brain.goal = 'threat'; attacker.threatTargetId = defender.id; attacker.threatId = null;
  attacker.needs.stress = Math.min(100, attacker.needs.stress + 6);
  defender.brain.goal = 'submit'; defender.threatId = attacker.id;
  defender.needs.stress = Math.min(100, defender.needs.stress + 12);
  setAnim(attacker, 'threat'); setAnim(defender, 'fight_clash');
  attacker.facing = defender.x >= attacker.x ? 1 : -1;
  defender.facing = attacker.x >= defender.x ? 1 : -1;
  sim.stats.threats++; sim.stats.fights++;
  const text = kind === 'territory'
    ? (attacker.species === 'wolf' ? '狼迎了上去，低吼一声——赤狐踏进了狼群的核心领地，得退到边界外。' : '赤狐压低身体，挡在巢域前低吼了一声——来者已经走进了它的核心领地。')
    : kind === 'rank' ? '头狼压低喉咙低吼了一声——年轻的狼这次没有退，反而压低了身子。'
      : '两只掠食者都压低了身子，谁也不肯让出这具猎物。';
  addEvent(sim, text, 'threat');
  return true;
}

function resolveDuelLunge(sim: Sim, a: Entity, b: Entity): void {
  const chance = clamp(0.64 + (confidenceOf(sim, a) - confidenceOf(sim, b)) / 200
    + (a.species === 'wolf' && b.species === 'fox' ? 0.12 : 0), 0.3, 0.92);
  const hit = sim.rng.next() < chance;
  if (hit) {
    const dmg = a.species === 'wolf' ? (b.species === 'fox' ? 14 : 11) : 7;
    b.needs.health = Math.max(1, b.needs.health - dmg);
    b.needs.stamina = Math.max(0, b.needs.stamina - 10);
    b.needs.stress = Math.min(100, b.needs.stress + 16);
    a.needs.stamina = Math.max(0, a.needs.stamina - 9);
    a.needs.stress = Math.min(100, a.needs.stress + 5);
    sim.stats.hits++; sim.stats.wounds++; a.fightHits++;
    addEvent(sim, a.fightKind === 'rank' ? '头狼扑上来撞中了年轻的狼——年轻的狼被撞得歪向一边，退了半步。'
      : (a.species === 'fox' ? '赤狐撞上了另一只赤狐——被撞的那只侧翻，起身后退了几步。' : '狼撞上了赤狐——赤狐被撞得侧翻，起身后退了几步。'), 'hit');
  } else {
    sim.stats.misses++;
    a.needs.stamina = Math.max(0, a.needs.stamina - 6);
    addEvent(sim, a.fightKind === 'rank' ? '头狼扑了个空——年轻的狼往旁边一让，又站住了。'
      : (a.species === 'fox' ? '赤狐的冲撞落空了——另一只赤狐往旁边一闪，仍守在猎物旁。' : '狼的冲撞落空了——赤狐往旁边一闪，仍守在猎物旁。'), 'fight-miss');
  }
  a.fightHitLast = hit; b.fightHitLast = hit;
  a.fightPhase = 'hurt'; b.fightPhase = 'hurt';
  a.fightT = 0.55; b.fightT = 0.55;
}

function endDuel(sim: Sim, winner: Entity, loser: Entity): void {
  const kind = winner.fightKind || loser.fightKind || 'carcass';
  const cid = winner.fightCarcassId ?? loser.fightCarcassId;
  const c = cid != null ? sim.carcasses.find((x) => x.id === cid) || null : null;
  const frightened = loser.needs.health <= 72; // old v0.33: heavily wounded loser cowers (fear 1.8s), light injury submits
  clearFight(winner); clearFight(loser);
  const cool = 18 + ((idNumber(winner.id) * 7 + idNumber(loser.id) * 3) % 13);
  for (const x of [winner, loser]) {
    x.fightCooldown = sim.time + cool;
    x.threatCooldown = Math.max(x.threatCooldown, sim.time + 8);
    x.submitCooldown = Math.max(x.submitCooldown, sim.time + 2);
    x.threatT = 0; x.threatTargetId = null; x.threatId = null;
    x.brain.targetId = null; x.brain.nextThink = sim.time + 0.2;
    clearMove(x);
  }
  winner.needs.stress = Math.min(100, winner.needs.stress + 4);
  loser.needs.stress = Math.min(100, loser.needs.stress + 14);
  loser.avoidCarcassUntil = sim.time + (kind === 'rank' ? SUBMIT_AVOID_TIME : 6);
  loser.submitT = kind === 'rank' ? SUBMIT_TIME : 1.8;
  loser.submitCooldown = sim.time + loser.submitT + 2.5;
  if (frightened) {
    loser.fearT = 1.8;
    loser.brain.goal = 'fear';
    loser.act.kind = 'fear'; loser.act.phase = 'do'; loser.act.elapsed = 0; loser.act.duration = 1.8;
    setAnim(loser, 'fear');
    clearMove(loser);
    loser.brain.nextThink = sim.time + 0.2;
  } else {
    loser.brain.goal = 'submit';
    loser.act.kind = 'submit'; loser.act.phase = 'move'; loser.act.elapsed = 0; loser.act.duration = loser.submitT;
    setAnim(loser, 'submit');
    beginMove(sim, loser, backAwayPoint(sim, loser, winner, 2.4), SPECIES[loser.species].walkSpeed);
    loser.brain.nextThink = sim.time + 0.2;
  }
  sim.stats.submits++;
  if (kind === 'rank' && winner.species === 'wolf' && loser.species === 'wolf') {
    if (winner.rank < loser.rank) {
      if (c && !c.shared) {
        c.shared = true; sim.stats.ranks++;
        addEvent(sim, '年轻的狼低下头、退到一旁——同挤一具猎物时，这具猎物还是头狼先吃。', 'rank');
      } else addEvent(sim, '年轻的狼低下头，退到一旁，等着头狼吃完。', 'submit');
    } else {
      const wr = winner.rank; winner.rank = loser.rank; loser.rank = wr;
      sim.stats.rankChanges++; if (c) c.shared = false;
      addEvent(sim, '年轻的狼顶住了头狼的冲击——它成了新的头狼，原来的头狼退到了一旁。', 'fight-end');
    }
  } else if (kind === 'territory') {
    addEvent(sim, winner.species === 'wolf' ? '狼把赤狐赶出了核心领地——赤狐退到了边界外。' : '赤狐把狼挡在了巢域之外——狼退开了。', 'fight-end');
  } else {
    addEvent(sim, '两只掠食者顶在一起，最后分出了胜负。', 'fight-end');
  }
  if (c && (kind === 'rank' || kind === 'carcass')) {
    winner.brain.targetId = String(c.id);
    startGoal(sim, winner, 'carcass');
    winner.brain.nextThink = sim.time + 0.2;
  } else {
    winner.brain.goal = 'wander';
    winner.act.kind = 'idle'; winner.act.phase = 'do'; winner.act.elapsed = 0; winner.act.duration = 0.3;
    setAnim(winner, 'idle');
    winner.brain.nextThink = sim.time + 0.3;
  }
}

function updateDuels(sim: Sim, dt: number): void {
  for (const a of Array.from(sim.entities.values())) {
    if (a.dead || a.fightWithId == null || a.fightRole !== 'attacker') continue;
    const b = sim.entities.get(a.fightWithId);
    if (!b || b.dead || b.fightWithId !== a.id) {
      clearFight(a); if (b) clearFight(b);
      continue;
    }
    a.fightT -= dt; b.fightT = a.fightT;
    a.facing = b.x >= a.x ? 1 : -1; b.facing = a.x >= b.x ? 1 : -1;
    if (a.fightPhase === 'threat') {
      a.brain.goal = 'threat'; b.brain.goal = 'submit';
      setAnim(a, 'threat'); setAnim(b, 'fight_clash');
      if (a.fightT <= 0) {
        if (b.needs.health <= 45 || b.needs.stamina <= 30 || b.needs.stress >= 82) endDuel(sim, a, b);
        else {
          a.fightPhase = 'standoff'; b.fightPhase = 'standoff'; a.fightT = 0.65; b.fightT = 0.65;
          setAnim(a, 'fight_clash'); setAnim(b, 'fight_clash');
          addEvent(sim, a.fightKind === 'rank' ? '两只狼在遗体旁僵住了，尾巴压低、喉咙里滚着低吼。'
            : (a.species === b.species ? `两只${SPECIES[a.species].label}都没有退开，身体压得更低，盯着对方。` : '狼和赤狐都没有退开，身体压得更低，盯着对方。'), 'standoff');
        }
      }
    } else if (a.fightPhase === 'standoff') {
      setAnim(a, 'fight_clash'); setAnim(b, 'fight_clash');
      if (a.fightT <= 0) {
        a.fightPhase = 'lunge'; b.fightPhase = 'lunge'; a.fightT = 0.45; b.fightT = 0.45;
        setAnim(a, 'fight_lunge'); sim.stats.lunges++;
        addEvent(sim, a.fightKind === 'rank' ? '头狼没有再多等，扑了上去。' : `${SPECIES[a.species].label}没有再等，低头撞了过去。`, 'lunge');
      }
    } else if (a.fightPhase === 'lunge') {
      setAnim(a, 'fight_lunge'); setAnim(b, 'fight_clash');
      if (a.fightT <= 0) resolveDuelLunge(sim, a, b);
    } else if (a.fightPhase === 'hurt') {
      setAnim(a, 'fight_clash');
      setAnim(b, b.fightHitLast ? 'fight_hurt' : 'fight_clash');
      if (a.fightT <= 0) {
        if (b.needs.health <= 42 || b.needs.stamina <= 24 || b.needs.stress >= 82) { endDuel(sim, a, b); return; }
        if (a.needs.health <= 30 || a.needs.stamina <= 14) { endDuel(sim, b, a); return; }
        if (a.fightHitLast && confidenceOf(sim, b) + 8 < confidenceOf(sim, a)) { endDuel(sim, a, b); return; }
        if (a.fightRound >= 1) {
          if (confidenceOf(sim, b) <= confidenceOf(sim, a)) endDuel(sim, a, b); else endDuel(sim, b, a);
          return;
        }
        a.fightRound = 1; b.fightRound = 1;
        a.fightPhase = 'standoff'; b.fightPhase = 'standoff'; a.fightT = 0.6; b.fightT = 0.6;
        setAnim(a, 'fight_clash'); setAnim(b, 'fight_clash');
        addEvent(sim, a.fightKind === 'rank' ? '两只狼又顶在一起，谁也不肯先移开目光。' : '两头掠食者又顶在一起，谁都没有先退。', 'standoff');
      }
    }
  }
}

function think(sim: Sim, e: Entity): void {
  if (e.brain.goal === 'hunt' && sim.hunts.has(e.id)) return;
  if (e.brain.goal === 'guard' || e.brain.goal === 'nurse' || e.brain.goal === 'shelter' || e.brain.goal === 'dust' || e.brain.goal === 'howl') { e.brain.nextThink = sim.time + 0.2; return; }
  if (e.brain.goal === 'threat' || e.brain.goal === 'fear' || (e.species === 'wolf' && e.brain.goal === 'submit')) {
    e.brain.nextThink = sim.time + 0.2;
    return;
  }
  const sp = SPECIES[e.species];
  if (e.species === 'wolf') {
    // old wolf-core guard: no free carcass / no pack → a fox inside 7×scale of
    // the pack home gets a 4.5s warning (2.5s cooldown), then threat/approach.
    const coreHome = wolfPackHome(sim);
    if (coreHome && !nearestCarcass(sim, e, 12) && e.packUntil <= sim.time
      && e.needs.health >= 50 && e.needs.stamina >= 35) {
      const coreR = WOLF_CORE_RADIUS * territoryScale(sim);
      let intruder: Entity | null = null;
      let idist = Infinity;
      for (const o of sim.entities.values()) {
        if (o.dead || o.species !== 'fox') continue;
        if (Math.hypot(o.x - coreHome.x, o.y - coreHome.y) > coreR) continue;
        const d = dist(e, o);
        if (d < idist) { idist = d; intruder = o; }
      }
      if (intruder) {
        e.alertT = Math.max(e.alertT, 1.6);
        e.threatId = intruder.id;
        e.facing = intruder.x >= e.x ? 1 : -1;
        if (e.wolfWarnId === intruder.id && sim.time < e.wolfWarnUntil) {
          if (idist <= WOLF_CORE_THREAT_RANGE) {
            if (startDuel(sim, e, intruder, 'territory', null)) {
              sim.stats.wolfTerritory++;
              e.wolfWarnId = null;
              e.wolfWarnUntil = 0;
              return;
            }
            if (sim.time >= e.threatCooldown) startCoreThreat(sim, e, intruder);
            else { clearMove(e); setAnim(e, 'threat'); e.brain.nextThink = sim.time + 0.2; }
          } else startCoreApproach(sim, e, intruder);
          return;
        }
        if (sim.time >= e.wolfCoreCooldown) {
          e.wolfWarnId = intruder.id;
          e.wolfWarnAt = sim.time;
          e.wolfWarnUntil = sim.time + WOLF_CORE_WARN_TIME;
          e.wolfCoreCooldown = sim.time + WOLF_CORE_COOLDOWN;
          sim.stats.wolfCoreAlerts++;
          if (sim.time >= e.wolfCoreSayAt) {
            e.wolfCoreSayAt = sim.time + WOLF_CORE_SAY_GAP;
            addEvent(sim, '狼抬起头，朝赤狐的方向迎了上去——它进了狼群的核心领地。', 'wolf-core');
          }
          if (idist <= WOLF_CORE_THREAT_RANGE) startCoreThreat(sim, e, intruder);
          else startCoreApproach(sim, e, intruder);
          return;
        }
        return;
      } else if (e.wolfWarnId != null) {
        e.wolfWarnId = null;
        e.wolfWarnUntil = 0;
      }
    }
  }
  if (e.species === 'wolf' && sim.time >= (e.howlCooldown ?? 0)) {
    // 狼新模型专属：成年 howl 嚎叫 / 幼崽 howl_practice 小嚎叫（仅渲染层动作，不改捕猎/等级/进食规则）。
    // 触发条件保守：处于平静目标、无伤无惧、不在围猎/决斗、附近没有猎物与残骸。
    const cub = e.age < matureAgeOf('wolf');
    const calm = e.brain.goal === 'idle' || e.brain.goal === 'wander' || e.brain.goal === 'play' || e.brain.goal === 'rest' || e.brain.goal === 'follow';
    if (calm && e.needs.health >= 55 && e.needs.energy >= 35 && e.needs.water >= 25
      && e.fightWithId == null && e.packUntil <= sim.time && e.fearT <= 0
      && !nearestCarcass(sim, e, 10) && !findPrey(sim, e)) {
      e.howlCooldown = sim.time + (cub ? 26 : 48 + ((idNumber(e.id) || 1) * 7) % 18);
      startGoal(sim, e, 'howl');
      e.brain.score = 0.4;
      e.brain.reason = cub ? '小狼崽练习嚎叫' : '对着旷野长嚎';
      sim.stats.howls++;
      addEvent(sim, cub ? `${e.label} 仰起小脑袋，学着大狼的样子奶声奶气地嚎了一声。` : `${e.label} 仰起头，对着旷野发出一声悠长的嚎叫。`, 'howl');
      e.brain.nextThink = sim.time + 0.25;
      return;
    }
  }
  if (e.species === 'wolf') {
    // old `_thinkWolf`: while a pack contract is alive, chase/flank are sticky
    // (and give up together at 9.5s); pack is dropped if prey is dead or too far.
    if (e.packUntil > sim.time && e.packPreyId) {
      const prey = sim.entities.get(e.packPreyId);
      if (!prey || prey.dead || dist(e, prey) >= WOLF_PACK_MAX_DIST) {
        clearWolfPackState(e);
      } else if (e.huntT > WOLF_PACK_GIVEUP_TIME) {
        abortWolfHunt(sim, e);
        return;
      } else if (e.packRole === 'flank') {
        if (e.brain.goal !== 'flank') startFlank(sim, e);
        e.brain.nextThink = sim.time + 0.25;
        return;
      } else if (e.packRole === 'chase') {
        if (!(e.brain.goal === 'hunt' && sim.hunts.has(e.id))) startHunt(sim, e);
        return;
      }
    } else if (e.packUntil > 0) {
      clearWolfPackState(e);
    }
  }
  if (sp.kind === 'predator' && e.brain.goal !== 'hunt' && e.brain.goal !== 'flank') {
    // old `_thinkWolf` / `_thinkFox`: a free carcass within 12 tiles is preferred
    // over hunting when energy < 98; while eating, keep the goal until full/gone.
    if (e.brain.goal === 'carcass') {
      const c = carcassFromBrain(sim, e);
      if (c && e.needs.energy < 99) {
        e.brain.nextThink = sim.time + 0.3;
        return;
      }
    } else {
      const c = sim.time >= e.avoidCarcassUntil ? nearestCarcass(sim, e) : null;
      if (c && e.needs.energy < 98) {
        e.brain.targetId = String(c.id);
        startGoal(sim, e, 'carcass');
        e.brain.nextThink = sim.time + 0.3;
        return;
      }
    }
  }
  if (e.species === 'fox' && e.brain.goal !== 'hunt' && e.brain.goal !== 'flank' && e.brain.goal !== 'carcass') {
    // old v0.46 fox-vs-wolf: wary 8×scale (10× at own 4×scale home); hold home
    // with a threat display, otherwise avoid the wolf; carcass priority wins.
    const scale = territoryScale(sim);
    const atHome = e.homeX != null && e.homeY != null
      && Math.hypot(e.x - e.homeX, e.y - e.homeY) <= FOX_HOME_RADIUS * scale;
    const waryR = (atHome ? FOX_HOME_WARY_RADIUS : FOX_WARY_RADIUS) * scale;
    const wolfNear = nearestWolf(sim, e, waryR);
    if (wolfNear && !nearestCarcass(sim, e, 9.5)) {
      const dW = dist(e, wolfNear);
      e.alertT = Math.max(e.alertT, 1.8);
      e.threatId = wolfNear.id;
      const wolfInHome = atHome && wolfNear.homeX != null && wolfNear.homeY != null
        && Math.hypot(wolfNear.x - e.homeX!, wolfNear.y - e.homeY!) <= FOX_HOME_RADIUS * scale;
      if (wolfInHome && e.needs.health >= FOX_AVOID_MIN_HEALTH && e.needs.stamina >= FOX_AVOID_MIN_STAMINA && sim.time >= e.threatCooldown) {
        clearMove(e);
        e.brain.goal = 'threat';
        e.brain.targetId = wolfNear.id;
        e.threatTargetId = wolfNear.id;
        e.threatT = THREAT_TIME;
        e.threatCooldown = sim.time + FOX_HOME_THREAT_COOLDOWN;
        e.act.kind = 'threat'; e.act.phase = 'do'; e.act.elapsed = 0; e.act.duration = THREAT_TIME;
        setAnim(e, 'threat');
        e.facing = wolfNear.x >= e.x ? 1 : -1;
        e.brain.nextThink = sim.time + 0.2;
        sim.stats.foxWolfHolds++;
        if (sim.time >= e.foxWolfSayAt) {
          e.foxWolfSayAt = sim.time + FOX_WOLF_SAY_GAP;
          addEvent(sim, '赤狐挡在巢域前，压低身子冲着狼低低地警告了一声。', 'threat');
        }
        return;
      }
      if (sim.time >= e.foxWolfSayAt && dW <= waryR) {
        e.foxWolfSayAt = sim.time + FOX_WOLF_SAY_GAP;
        sim.stats.foxAvoids++;
        addEvent(sim, '赤狐瞥见了狼，停下抬头，绕开了那片草地。', 'flee');
      }
      startFoxAvoid(sim, e);
      return;
    }
  }
  if (e.species === 'fox' && e.brain.goal !== 'hunt' && e.brain.goal !== 'flank' && e.brain.goal !== 'carcass') {
    // old v0.41 fox pairing: keep an existing mate for 45s; follow if >3.4 tiles.
    // New pairs: socially quiet (no free carcass, energy ≥ huntAt), both mature,
    // healthy ≥65, energy ≥45, opposite sex, within 4.2 tiles, neither mated/fighting.
    const tr = LEGACY_TRAITS.vulpes_vulpes;
    if (e.mateId != null) {
      const mate = sim.entities.get(e.mateId);
      if (!mate || mate.dead || sim.time >= e.mateUntil) { e.mateId = null; e.mateUntil = 0; }
      else if (e.fightWithId == null && dist(e, mate) > 3.4) {
        startGoal(sim, e, 'follow');
        e.brain.nextThink = sim.time + 0.45;
        return;
      }
    } else if (sim.time > 2 && e.age >= matureAgeOf('fox') && e.needs.health >= 65 && e.needs.energy >= 45
      && e.needs.energy >= tr.huntAt && !nearestCarcass(sim, e, 9.5) && e.fightWithId == null) {
      let mate: Entity | null = null;
      for (const o of sim.entities.values()) {
        if (o === e || o.dead || o.species !== 'fox' || o.sex === e.sex || o.age < matureAgeOf('fox') || o.mateId != null || o.fightWithId != null) continue;
        if (o.needs.health < 65 || o.needs.energy < 45) continue;
        if (dist(e, o) <= 4.2) { mate = o; break; }
      }
      if (mate) {
        e.mateId = mate.id; e.mateUntil = sim.time + 45;
        mate.mateId = e.id; mate.mateUntil = e.mateUntil;
        sim.stats.foxPairs++;
        addEvent(sim, '两只赤狐在草坡上对望了一会儿，一前一后结伴走开了。', 'info');
      }
    }
    // old v0.41 fox-fox home territory duel: bold fox at its 4×scale home, no carcass near,
    // healthy/rested, sees a non-mate rival in the same home core → territory duel.
    if (e.homeX != null && e.homeY != null && sim.time >= e.fightCooldown && e.needs.health >= 50
      && e.needs.stamina >= 35 && e.boldness >= 45 && e.fightWithId == null && !nearestCarcass(sim, e, 9.5)) {
      const foxCore = 4 * territoryScale(sim);
      const dh = Math.hypot(e.x - e.homeX, e.y - e.homeY);
      if (dh <= foxCore) {
        let rival: Entity | null = null;
        for (const o of sim.entities.values()) {
          if (o === e || o.dead || o.species !== 'fox' || o.id === e.mateId) continue;
          if (o.needs.health < 50 || o.needs.stamina < 30 || sim.time < o.fightCooldown) continue;
          if (Math.hypot(o.x - e.homeX, o.y - e.homeY) <= foxCore && Math.hypot(o.x - e.x, o.y - e.y) <= foxCore + 1.5) { rival = o; break; }
        }
        if (rival && startDuel(sim, e, rival, 'territory', null)) { sim.stats.foxTerritory++; return; }
      }
    }
  }
  const rules = rulesFor(e);
  const current = e.brain.goal === 'idle' ? null : e.brain.goal;
  let threatValue = 0;
  if (sp.kind === 'prey') {
    // old `_thinkRabbit`: look up to 9.5, fleeRadius 6.2, or keep fleeing while
    // alertT > 0 (e.g. herd alarm) and the threat is still alive.
    const any = nearestPredator(sim, e);
    const anyDist = any ? dist(e, any.entity) : Infinity;
    const near = any && anyDist <= LEGACY_TRAITS.lepus_capensis.fleeRadius ? any.entity : null;
    if (near) {
      if (near === any!.entity && anyDist < LEGACY_TRAITS.lepus_capensis.alarmRadius + 0.8) emitRabbitAlarm(sim, e, near);
      e.alertT = Math.max(e.alertT, 1.6);
      e.threatId = near.id;
    }
    let active: Entity | null = null;
    if (near) active = near;
    else if (e.alertT > 0 && e.threatId) {
      const remembered = sim.entities.get(e.threatId);
      if (remembered && !remembered.dead) active = remembered;
    }
    if (active) threatValue = 1;
    else if (e.alertT <= 0) e.threatId = null;
  }
  const ctx = {
    needs: e.needs,
    threat: threatValue,
    preyAvailable: sp.kind === 'predator' ? !!findPrey(sim, e) : false,
    rules: {
      eatAt: rules.eatAt,
      // old `_findWaterSpot`: no water on the flat arena → rabbits never choose drink
      drinkAt: sim.terrain.pond.rx > 0 || sim.terrain.tiles ? rules.drinkAt : -1,
      // old `_thinkFox`: while huntRestT > 0, rest first (wander) — no hunting.
      huntAt: e.huntRestT > 0 ? -1 : rules.huntAt,
    },
    canRest: e.species === 'rabbit' ? canRabbitRest(sim, e) : e.species === 'lynx' ? canLynxRest(sim, e) : false,
    currentGoal: current,
    age: e.age,
  };
  if (e.species === 'rabbit' && sim.playerSand && sim.rainT <= 0 && threatValue === 0 && e.needs.energy > 45 && e.needs.water > 40 && e.dustCooldown <= 0) {
    if (nearestSandPoint(sim, e, 18)) { startGoal(sim, e, 'dust'); e.brain.nextThink = sim.time + 0.25; return; }
  }
  if (e.species === 'rabbit' && sim.rainT > 0 && threatValue === 0) {
    const cp = sim.terrain.isCover(e.x, e.y) ? { x: e.x, y: e.y } : nearestCoverPoint(sim, e, 20);
    if (cp) { startGoal(sim, e, 'shelter'); e.brain.nextThink = sim.time + 0.2; return; }
  }
  if (e.species === 'rabbit' && e.sex === 'F' && e.age >= matureAgeOf('rabbit')) {
    const th = nearestPredator(sim, e);
    const dth = th ? dist(e, th.entity) : Infinity;
    const youngNear = [...sim.entities.values()].filter((o) => !o.dead && o.motherId === e.id && dist(e, o) < 4.2);
    if (th && e.guardCooldown <= 0 && dth > 4.4 && dth < 9.5 && youngNear.length) {
      e.threatId = th.entity.id; e.threatTargetId = th.entity.id;
      e.guardCooldown = 11; e.alertT = Math.max(e.alertT, 1.4);
      e.needs.stamina = Math.max(0, e.needs.stamina - 3);
      e.needs.stress = Math.min(100, e.needs.stress + 4);
      sim.stats.guards++;
      if (!sim.events.some((ev) => ev.kind === 'guard')) addEvent(sim, `一只${SPECIES[th.entity.species].label}正在靠近幼兔——母兔挡在了前面，压低身子不肯退开。`, 'guard');
      startGoal(sim, e, 'guard');
      e.brain.nextThink = sim.time + 0.2;
      return;
    }
    // old v0.14 mother-threat follow-up: after guarding, if the predator is still near → 1.2s stomp warning (9s cooldown)
    if (th && e.guardCooldown > 0 && dth < 9.8 && e.threatCooldown <= 0) {
      const young48 = [...sim.entities.values()].filter((o) => !o.dead && o.motherId === e.id && dist(e, o) < 4.8);
      if (young48.length) {
        e.brain.goal = 'threat'; e.brain.targetId = th.entity.id; e.brain.score = 0.96; e.brain.reason = '护崽威慑';
        e.threatTargetId = th.entity.id; e.threatId = th.entity.id; e.threatT = 1.2; e.threatCooldown = sim.time + 9;
        e.act.kind = 'threat'; e.act.phase = 'do'; e.act.elapsed = 0; e.act.duration = 1.2;
        clearMove(e); setAnim(e, 'threat'); e.facing = th.entity.x >= e.x ? 1 : -1;
        e.needs.stamina = Math.max(0, e.needs.stamina - 5); e.needs.stress = Math.min(100, e.needs.stress + 4);
        sim.stats.motherThreats++;
        addEvent(sim, `母兔压低身子，冲着${SPECIES[th.entity.species].label}重重地跺了跺后腿——幼崽就在身后。`, 'threat');
        e.brain.nextThink = sim.time + 0.18;
        return;
      }
    }
    if (!th && e.nurseCooldown <= 0 && sim.time > 18 && e.needs.energy > 55 && e.needs.water > 40 && e.needs.health > 60) {
      const young = [...sim.entities.values()].filter((o) => !o.dead && o.motherId === e.id && dist(e, o) < 2.0);
      if (young.length) {
        e.nurseCooldown = sim.time + 55;
        sim.stats.nurses++;
        if (!sim.events.some((ev) => ev.kind === 'nurse')) addEvent(sim, '母兔伏下身子，幼兔凑到身旁吃奶。', 'nurse');
        startGoal(sim, e, 'nurse');
        e.brain.nextThink = sim.time + 0.3;
        return;
      }
    }
  }
  if (e.species === 'rabbit' && threatValue === 0) {
    const tr = LEGACY_TRAITS.lepus_capensis;
    // young rabbit (v0.41): play with another young, otherwise follow mother when >1.4 tiles
    if (e.age < matureAgeOf('rabbit')) {
      if (e.playCooldown <= 0 && e.brain.goal !== 'play') {
        let peer: Entity | null = null;
        for (const o of sim.entities.values()) {
          if (o === e || o.dead || o.species !== 'rabbit' || o.age >= matureAgeOf('rabbit')) continue;
          if (o.playCooldown > 0 || o.brain.goal === 'play' || o.brain.goal === 'flee') continue;
          if (dist(e, o) < 2.8) { peer = o; break; }
        }
        if (peer) {
          e.playCooldown = 14 + (((idNumber(e.id) || 1) * 3 + 2) % 7);
          peer.playCooldown = 14 + (((idNumber(peer.id) || 1) * 3 + 2) % 7);
          startGoal(sim, e, 'play'); startGoal(sim, peer, 'play');
          sim.stats.plays++;
          if (!sim.events.some((ev) => ev.kind === 'play')) addEvent(sim, '两只幼兔互相追逐着蹦了起来，在草地上打了个滚。', 'play');
          e.brain.nextThink = sim.time + 0.3; peer.brain.nextThink = sim.time + 0.3;
          return;
        }
      }
      if (e.motherId != null) {
        const mom = sim.entities.get(e.motherId);
        if (mom && !mom.dead && dist(e, mom) > 1.4) {
          startGoal(sim, e, 'follow');
          e.brain.targetId = mom.id;
          e.brain.nextThink = sim.time + 0.35;
          if (!sim.events.some((ev) => ev.kind === 'follow' && ev.text.includes(e.label))) addEvent(sim, `${e.label} 小跑着跟上母兔，一步也不肯落下。`, 'follow');
          return;
        }
      }
    }
    // adult female rabbit birth (old v0.41): needs a male, energy≥birthEnergy, water≥56, cooldown 30s, rabbit cap 12
    if (e.sex === 'F' && e.age >= matureAgeOf('rabbit') && e.needs.energy >= tr.birthEnergy && e.needs.water >= 56 && e.birthCooldown <= 0
      && e.brain.goal !== 'rest' && e.brain.goal !== 'flee') {
      let hasMale = false, rabbits = 0;
      for (const o of sim.entities.values()) if (!o.dead && o.species === 'rabbit') { rabbits++; if (o.sex === 'M') hasMale = true; }
      if (hasMale && rabbits < 12) {
        e.birthCooldown = tr.birthCooldown;
        const n = sim.rng.next() < 0.32 ? 2 : 1;
        let born = 0;
        for (let k = 0; k < n && rabbits + born < 12; k++) {
          spawnAnimal(sim, 'rabbit', e.x + sim.rng.range(-1.2, 1.2), e.y + sim.rng.range(-1, 1), {
            age: 0, energy: 58, water: 80, motherId: e.id, sex: sim.rng.next() < 0.5 ? 'F' : 'M', silent: true,
          });
          born++;
        }
        if (born) {
          sim.stats.births += born;
          addEvent(sim, born > 1 ? `母兔生下了 ${born} 只兔宝宝，低头把它们拢在身边。` : '一只草兔宝宝出生了，母兔低头舔了舔它。', 'birth');
        }
        e.brain.nextThink = sim.time + 0.2;
        return;
      }
    }
  }
  let options: GoalScore[] = sp.kind === 'predator' ? scorePredator(ctx) : scoreRabbit(ctx);
  if (e.species === 'lynx' && canLynxDoze(sim, e)) {
    options = options.map((o) => (o.goal === 'doze' ? { ...o, score: 0.96 } : o));
  }
  const pick = chooseGoal(options, current, 0.12);
  e.brain.score = pick.score;
  e.brain.reason = `${sp.kind === 'predator' ? '捕食者' : '草食者'} utility：${pick.goal} ${pick.score.toFixed(2)}`;
  e.brain.nextThink = sim.time + 0.22 + sim.rng.next() * 0.08;
  if (pick.goal !== e.brain.goal) startGoal(sim, e, pick.goal);
}

function updateGeneric(sim: Sim, e: Entity, dt: number): void {
  const a = e.act;
  if (e.brain.goal === 'flank') {
    const prey = e.packPreyId ? sim.entities.get(e.packPreyId) : null;
    if (!prey || prey.dead || e.packUntil <= sim.time) {
      clearWolfPackPair(sim, e);
      finishAction(sim, e);
      return;
    }
    if (dist(e, prey) <= WOLF_PACK_CATCH_RANGE) {
      killPrey(sim, e, prey);
      clearWolfPackPair(sim, e);
      e.brain.targetId = null;
      finishAction(sim, e);
      return;
    }
    a.elapsed += dt;
    if (!e.move || !e.move.active || a.elapsed > 0.25) {
      const ft = flankTarget(sim, e);
      if (ft) {
        beginMove(sim, e, { x: ft.x, y: ft.y }, SPECIES[e.species].runSpeed);
        setAnim(e, 'run');
        a.elapsed = 0;
      } else {
        finishAction(sim, e);
      }
    }
    return;
  }
  if (e.brain.goal === 'threat') {
    clearMove(e);
    setAnim(e, 'threat');
    const tgt = e.threatTargetId ? sim.entities.get(e.threatTargetId) : null;
    if (tgt && !tgt.dead) e.facing = tgt.x >= e.x ? 1 : -1;
    return;
  }
  if (e.brain.goal === 'fear') {
    setAnim(e, 'fear');
    return;
  }
  if (e.brain.goal === 'submit') {
    setAnim(e, 'submit');
    return;
  }
  if (e.brain.goal === 'howl') {
    clearMove(e);
    const cub = e.age < matureAgeOf('wolf');
    setAnim(e, cub ? 'howl_practice' : 'howl');
    a.elapsed += dt;
    if (a.elapsed >= a.duration) finishAction(sim, e);
    return;
  }
  if (e.brain.goal === 'carcass') {
    const c = carcassFromBrain(sim, e);
    if (!c) { e.brain.targetId = null; finishAction(sim, e); return; }
    const sp = SPECIES[e.species];
    if (Math.hypot(e.x - c.x, e.y - c.y) > CARCASS_REACH) {
      if (!e.move || !e.move.active) {
        beginMove(sim, e, { x: c.x, y: c.y }, sp.walkSpeed * 1.15);
        setAnim(e, 'walk');
      }
      return;
    }
    clearMove(e);
    // old `_foxWillHold` / `_foxWillDefend`: a bold hungry fox contests a wolf or
    // rival fox over this carcass before any rob/steal flag is applied.
    if (e.species === 'wolf') {
      const fox = [...sim.entities.values()].find((o) => o !== e && !o.dead && o.species === 'fox'
        && Math.hypot(o.x - c.x, o.y - c.y) <= 2.9);
      if (fox && foxWillHold(sim, fox, e, c) && startDuel(sim, e, fox, 'carcass', c)) return;
    } else if (e.species === 'fox') {
      const wolf = wolfAtCarcass(sim, e, c, 2.9);
      if (wolf && foxWillHold(sim, e, wolf, c) && startDuel(sim, wolf, e, 'carcass', c)) return;
      const rival = foxAtCarcass(sim, e, c, 3.2).find((o) => foxWillDefend(sim, e, o, c));
      if (rival && startDuel(sim, e, rival, 'carcass', c)) return;
    }
    // Head-wolf priority (simplified old rank chain): a lower-ranked wolf waits
    // while the alpha is at the same carcass and still hungry. Full threat/submit
    // timers + defiance duel are still pending.
    if (e.species === 'wolf') {
      const alpha = [...sim.entities.values()].find((o) => o !== e && !o.dead && o.species === 'wolf'
        && o.rank < e.rank && Math.hypot(o.x - c.x, o.y - c.y) <= WOLF_RANK_WAIT_RADIUS && o.needs.energy < 98);
      if (alpha) {
        const alphaReady = alpha.needs.health >= 35 && alpha.needs.stamina >= 20 && sim.time >= alpha.threatCooldown;
        if (alphaReady) {
          if (wolfWillDefy(sim, e, alpha, c) && startDuel(sim, alpha, e, 'rank', c)) return;
          startWolfThreatSubmit(sim, alpha, e, c);
          return;
        }
        setAnim(e, 'idle');
        if (!c.shared && Math.hypot(e.x - alpha.x, e.y - alpha.y) < 4) {
          c.shared = true;
          sim.stats.ranks++;
          addEvent(sim, '头狼先低头进食，另一只狼在旁边安静守着——狼群里的顺序，一眼就能看出来。', 'rank');
        }
        return;
      }
    }
    if (c.firstEater == null) {
      c.firstEater = e.id;
      addEvent(sim, `${e.label}低下头，开始吃${SPECIES[c.species].label}的遗体。`, 'eat');
    }
    setAnim(e, 'eat');
    if (e.species === 'wolf' && c.ownerSpecies === 'fox' && !c.robbed) {
      c.robbed = true;
      sim.stats.robs++;
      addEvent(sim, '狼大步走上前，把正在进食的赤狐挤到一边，抢走了猎物——赤狐只能退到远处看着。', 'rob');
    } else if (e.species === 'fox' && c.ownerSpecies === 'wolf' && !c.stolen) {
      c.stolen = true;
      sim.stats.steals++;
      sim.stats.stolenMeat += STOLEN_MEAT_VALUE;
      c.meat = Math.max(0, c.meat - STEAL_MEAT);
      addEvent(sim, '赤狐趁着狼走开，偷偷凑到猎物旁叼走了一口——得手后立刻转身溜走。', 'steal');
    }
    const biteRate = e.species === 'wolf' ? WOLF_BITE_RATE : e.species === 'lynx' ? LYNX_RULES_V2.biteRate : FOX_BITE_RATE;
    const feedGain = e.species === 'wolf' ? WOLF_FEED_GAIN : e.species === 'lynx' ? LYNX_RULES_V2.feedGain : FOX_FEED_GAIN;
    c.meat = Math.max(0, c.meat - biteRate * dt);
    e.needs.energy = Math.min(100, e.needs.energy + feedGain * dt);
    e.needs.water = Math.min(100, e.needs.water + 2 * dt);
    if (c.meat <= 0 || e.needs.energy >= 99) {
      e.brain.targetId = null;
      finishAction(sim, e);
    }
    return;
  }
  if (e.brain.goal === 'dust') {
    a.elapsed += dt;
    if (sim.rainT > 0 || !sim.playerSand || a.elapsed >= 30) { finishAction(sim, e); return; }
    if (a.phase === 'move') {
      if (!e.move || !e.move.active) {
        clearMove(e); a.phase = 'do'; a.elapsed = 0; a.duration = 2.8; setAnim(e, 'play');
        const idn = Number((e.id.match(/(\d+)$/) || [0, '0'])[1]) || 0;
        e.dustCooldown = 28 + (idn % 5) * 4;
        sim.stats.dusts++;
        e.needs.stress = Math.max(0, e.needs.stress - 14);
        if (!sim.events.some((ev) => ev.kind === 'dust' && ev.text.includes('沙浴'))) addEvent(sim, '一只草兔在沙地上打了几个滚——沙浴。', 'dust');
      }
      return;
    }
    if (a.elapsed >= a.duration) finishAction(sim, e);
    return;
  }
  if (e.brain.goal === 'shelter') {
    a.elapsed += dt;
    if (sim.rainT <= 0 || a.elapsed >= 24) { finishAction(sim, e); return; }
    if (a.phase === 'move') {
      if (!e.move || !e.move.active) {
        clearMove(e); a.phase = 'do'; a.elapsed = 0; a.duration = 24; setAnim(e, 'rest');
        sim.stats.shelters++;
        if (!sim.events.some((ev) => ev.kind === 'shelter')) addEvent(sim, '下雨了，草兔钻到树丛底下躲雨。', 'shelter');
      }
    }
    return;
  }
  if (e.brain.goal === 'guard') {
    a.elapsed += dt;
    if (a.phase === 'move' && (!e.move || !e.move.active)) { clearMove(e); setAnim(e, 'guard'); }
    if (a.elapsed >= a.duration) finishAction(sim, e);
    return;
  }
  if (e.brain.goal === 'nurse') {
    a.elapsed += dt;
    if (a.elapsed >= a.duration) finishAction(sim, e);
    return;
  }
  if (e.brain.goal === 'idle') {
    a.elapsed += dt;
    if (a.elapsed >= a.duration) finishAction(sim, e);
    return;
  }
  if (a.phase === 'move') {
    if (!e.move || !e.move.active) {
      if (e.brain.goal === 'forage') {
        a.phase = 'do'; a.elapsed = 0; a.duration = 0; setAnim(e, 'eat');
      } else if (e.brain.goal === 'drink') {
        a.phase = 'do'; a.elapsed = 0; a.duration = 0; setAnim(e, 'drink');
      } else {
        finishAction(sim, e);
      }
    }
    return;
  }
  const rules = rulesFor(e);
  // old graze: energy += grazeGain (30/s) until the hysteresis target 84; eat event at most every 9s
  if (e.brain.goal === 'forage') {
    if (grassAt(sim, e.x, e.y) < 4) { finishAction(sim, e); return; }
    a.elapsed += dt;
    grazeAt(sim, e.x, e.y, dt);
    e.needs.energy = Math.min(100, e.needs.energy + rules.grazeGain * dt);
    if (sim.time - e.eatEventAt > 9) {
      e.eatEventAt = sim.time;
      addEvent(sim, `${e.label} 在草丛里低头啃草，草叶被一点点吃短了。`, 'eat');
    }
    if (e.needs.energy >= 84) finishAction(sim, e);
    return;
  }
  // old drink: water += drinkRate (40/s for rabbit) until 99
  if (e.brain.goal === 'drink') {
    a.elapsed += dt;
    e.needs.water = Math.min(100, e.needs.water + rules.drinkRate * dt);
    if (e.needs.water >= 99) {
      addEvent(sim, `${e.label} 喝完水`, 'drink');
      finishAction(sim, e);
    }
    return;
  }
  a.elapsed += dt;
  if (a.elapsed < a.duration) return;
    // lynx v2 night doze: +8 energy at the end; other species' doze is bench-only/legacy
    if (e.brain.goal === 'doze' && e.species === 'lynx') e.needs.energy = Math.min(100, e.needs.energy + LYNX_RULES_V2.dozeEnergyGain);
  finishAction(sim, e);
}

/* ------------------------------------------------------------------ */
/* Hunt: behaviour tree (Mistreevous)                                  */
/* ------------------------------------------------------------------ */

const HUNT_TREE = `root {
  selector {
    sequence {
      condition [HasPrey]
      selector {
        sequence {
          condition [InStrikeRange]
          action [Pounce]
        }
        action [Stalk]
      }
    }
    action [NoPrey]
  }
}`;

function makeHuntRuntime(sim: Sim, e: Entity): HuntRuntime {
  const sp = SPECIES[e.species];
  const agent: Record<string, (...args: unknown[]) => unknown> = {
    HasPrey: () => {
      const t = findPrey(sim, e);
      e.brain.targetId = t ? t.id : null;
      return !!t;
    },
    InStrikeRange: () => {
      const t = e.brain.targetId ? sim.entities.get(e.brain.targetId) : null;
      return !!t && !t.dead && dist(e, t) <= sp.strikeRange && e.pounceCooldown <= 0;
    },
    Stalk: () => {
      const t = e.brain.targetId ? sim.entities.get(e.brain.targetId) : null;
      if (!t || t.dead) return State.FAILED;
      if (dist(e, t) <= sp.strikeRange) return State.SUCCEEDED;
      e.act.phase = 'stalk';
      setAnim(e, e.species === 'wolf' ? 'run' : 'stalk');
      e.facing = t.x >= e.x ? 1 : -1;
      const rt = sim.hunts.get(e.id);
      if (!rt) return State.FAILED;
      const stale = sim.time - rt.lastPathAt > 0.35;
      const moved = Math.abs(t.x - rt.lastTargetX) + Math.abs(t.y - rt.lastTargetY) > 0.35;
      if (!e.move || !e.move.active || stale || moved) {
        // old wolf hunt is a sprint chase (5.1); fox stalks at 1.45.
        beginMove(sim, e, { x: t.x, y: t.y }, e.species === 'wolf' ? sp.runSpeed : sp.stalkSpeed);
        rt.lastPathAt = sim.time;
        rt.lastTargetX = t.x;
        rt.lastTargetY = t.y;
      }
      return State.RUNNING;
    },
    Pounce: () => {
      const t = e.brain.targetId ? sim.entities.get(e.brain.targetId) : null;
      if (!t || t.dead) return State.FAILED;
      if (e.act.phase !== 'pounce') {
        e.act.phase = 'pounce';
        e.act.elapsed = 0;
        clearMove(e);
        e.facing = t.x >= e.x ? 1 : -1;
        setAnim(e, 'pounce');
        // fox: old pounceChance 0.66 ± juvenile/alert/stamina [0.35, 0.86].
        // lynx: new-design v2 chance (0.72 ± alert/stamina/night) [0.40, 0.88].
        // wolf: deterministic placeholder for now.
        e.pounceHit = e.species === 'fox'
          ? sim.rng.next() < foxPounceChance(LEGACY_TRAITS.vulpes_vulpes.pounceChance, t.age, t.alertT, t.needs.stamina, matureAgeOf('rabbit'))
          : e.species === 'lynx'
            ? sim.rng.next() < lynxPounceChance(t.alertT, t.needs.stamina, isNightAt(sim.time))
            : true;
        addEvent(sim, `${e.label} 扑击！`, 'pounce');
      }
      const secs = oneShotSeconds(e.species, 'pounce') ?? 0.55;
      if (e.anim.elapsed < secs) return State.RUNNING;
      const d = dist(e, t);
      if (e.pounceHit && !t.dead && d <= sp.captureRange) {
        killPrey(sim, e, t);
        if (e.species === 'wolf') clearWolfPackPair(sim, e);
        e.brain.targetId = null;
        return State.SUCCEEDED;
      }
      e.act.phase = 'recover';
      e.act.elapsed = 0;
      setAnim(e, 'idle');
      if (e.species === 'fox') e.pounceCooldown = FOX_POUNCE_COOLDOWN; // old _pounceMiss cooldown
      else if (e.species === 'lynx') e.pounceCooldown = LYNX_RULES_V2.pounceCooldown;
      addEvent(sim, `${e.label} 扑空了`, 'miss');
      return State.FAILED;
    },
    NoPrey: () => State.FAILED,
  };

  const tree = new BehaviourTree(HUNT_TREE, agent, {
    getDeltaTime: () => FIXED_DT,
    random: () => sim.rng.next(),
  });
  return { tree, agent, lastPathAt: -99, lastTargetX: -999, lastTargetY: -999 };
}

/** Restore replay: rebuild Mistreevous trees for entities that were hunting. Trees restart from root (semantic restore). */
export function rehydrateHunts(sim: Sim): void {
  for (const e of sim.entities.values()) {
    if (!e.dead && e.brain.goal === 'hunt' && !sim.hunts.has(e.id)) sim.hunts.set(e.id, makeHuntRuntime(sim, e));
  }
}

function startHunt(sim: Sim, e: Entity): void {
  const sp = SPECIES[e.species];
  clearMove(e);
  e.huntT = 0; // old: a fresh stalk target resets huntT
  e.brain.targetId = null;
  e.act.kind = 'hunt';
  e.act.phase = 'stalk';
  e.act.elapsed = 0;
  e.act.duration = 0;
  setAnim(e, e.species === 'wolf' ? 'run' : 'stalk');

  // old `_thinkWolf`: recruit a nearby wolf into a 9s chase+flank pack.
  if (e.species === 'wolf' && !(e.packUntil > sim.time && e.packPreyId)) {
    const prey = findPrey(sim, e);
    const partner = prey ? findWolfPartner(sim, e) : null;
    if (prey && partner) {
      e.huntPreyId = prey.id; e.huntT = 0;
      e.packUntil = sim.time + WOLF_PACK_MAX_TIME;
      e.packPreyId = prey.id; e.packRole = 'chase'; e.packPartnerId = partner.id;
      partner.huntPreyId = prey.id; partner.huntT = 0;
      partner.packUntil = sim.time + WOLF_PACK_MAX_TIME;
      partner.packPreyId = prey.id; partner.packRole = 'flank'; partner.packPartnerId = e.id;
      partner.brain.nextThink = sim.time;
      sim.stats.packHunts++;
      addEvent(sim, '两只狼一前一后围了上去——一只追击，一只绕向草兔前方包抄！', 'pack');
    }
  }

  sim.hunts.set(e.id, makeHuntRuntime(sim, e));
  // throttle repeated "start hunting" log lines; old `_say` also gated its chatter
  const recent = sim.events.slice(-30).some((ev) => ev.kind === 'hunt' && ev.text.startsWith(e.label) && sim.time - ev.t < 4);
  if (!recent) addEvent(sim, `${e.label} 发现草兔，开始潜行追踪`, 'hunt');
}

function stepHunt(sim: Sim, e: Entity): void {
  const rt = sim.hunts.get(e.id);
  if (!rt) return;
  rt.tree.step();
  const st = rt.tree.getState();
  if (st === State.SUCCEEDED || st === State.FAILED) {
    sim.hunts.delete(e.id);
    e.brain.targetId = null;
    finishAction(sim, e);
  }
}

/** old `_thinkFox`: huntT > 7.5s → give up, clear target and take a 5.5s hunt rest. */
function abortFoxHunt(sim: Sim, e: Entity): void {
  if (sim.hunts.has(e.id)) sim.hunts.delete(e.id);
  clearMove(e);
  e.brain.targetId = null;
  e.huntT = 0;
  e.huntRestT = FOX_HUNT_REST_TIME;
  e.act.phase = 'do';
  finishAction(sim, e);
}

/* ------------------------------------------------------------------ */
/* Wolf pack: chase + flank, old `_thinkWolf` / `_findWolfPartner`     */
/* ------------------------------------------------------------------ */

function clearWolfPackState(e: Entity): void {
  e.packUntil = 0;
  e.packPreyId = null;
  e.packRole = null;
  e.packPartnerId = null;
  e.huntPreyId = null;
}

/** Clear both wolves' pack contract (after kill / give-up). */
function clearWolfPackPair(sim: Sim, e: Entity): void {
  const partner = e.packPartnerId ? sim.entities.get(e.packPartnerId) : null;
  clearWolfPackState(e);
  if (partner) clearWolfPackState(partner);
}

/** old `_findWolfPartner(a, 15)`: idle-ish wolf <96 energy, not already in a pack. */
function findWolfPartner(sim: Sim, e: Entity, radius = WOLF_PARTNER_RADIUS): Entity | null {
  let best: Entity | null = null;
  let bestD = radius;
  for (const o of sim.entities.values()) {
    if (o === e || o.dead || o.species !== 'wolf') continue;
    if (o.packUntil > sim.time) continue;
    if (o.brain.goal === 'hunt' || o.brain.goal === 'flank') continue;
    if (o.huntRestT > 0.25) continue;
    if (o.needs.energy >= 96) continue;
    const d = dist(e, o);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}

/** Flank point = prey + 2.6 tiles away from the chaser (old `_thinkWolf` flank branch). */
function flankTarget(sim: Sim, wolf: Entity): { x: number; y: number; prey: Entity } | null {
  if (!wolf.packPreyId) return null;
  const prey = sim.entities.get(wolf.packPreyId);
  if (!prey || prey.dead) return null;
  if (dist(wolf, prey) < WOLF_PACK_FLANK_OFFSET) return { x: prey.x, y: prey.y, prey };
  const chaser = wolf.packPartnerId ? sim.entities.get(wolf.packPartnerId) : null;
  let ix = prey.x, iy = prey.y;
  if (chaser && !chaser.dead && chaser !== wolf) {
    const dx = prey.x - chaser.x, dy = prey.y - chaser.y;
    const d = Math.hypot(dx, dy) || 1;
    ix = prey.x + (dx / d) * WOLF_PACK_FLANK_OFFSET;
    iy = prey.y + (dy / d) * WOLF_PACK_FLANK_OFFSET;
  }
  const p = sim.terrain.nearestWalkable(clamp(ix, 1.5, sim.terrain.cols - 1.5), clamp(iy, 2.5, sim.terrain.rows - 1.5));
  return { x: p.x, y: p.y, prey };
}

function startFlank(sim: Sim, e: Entity): void {
  clearMove(e);
  e.brain.goal = 'flank';
  e.brain.targetId = e.packPreyId;
  e.act.kind = 'flank';
  e.act.phase = 'move';
  e.act.elapsed = 0;
  e.act.duration = 0.3;
  setAnim(e, 'run');
  const ft = flankTarget(sim, e);
  if (ft) beginMove(sim, e, { x: ft.x, y: ft.y }, SPECIES[e.species].runSpeed);
  e.brain.nextThink = sim.time + 0.25;
  addEvent(sim, `${e.label} 从侧翼包抄草兔`, 'hunt');
}

/** old wolf give-up (8.5s solo / 9.5s pack) → both pack members rest 5.5s. */
function abortWolfHunt(sim: Sim, e: Entity): void {
  const partner = e.packPartnerId ? sim.entities.get(e.packPartnerId) : null;
  for (const w of [e, partner]) {
    if (!w || w.dead) continue;
    sim.hunts.delete(w.id);
    clearMove(w);
    w.brain.targetId = null;
    clearWolfPackState(w);
    w.huntT = 0;
    w.huntPreyId = null;
    w.huntRestT = WOLF_PACK_BREAK_REST;
    if (w.brain.goal === 'hunt' || w.brain.goal === 'flank') finishAction(sim, w);
    w.brain.nextThink = sim.time;
  }
}

/* ------------------------------------------------------------------ */
/* Movement + animation                                               */
/* ------------------------------------------------------------------ */

function moveEntity(sim: Sim, e: Entity, dt: number): void {
  if (!e.move || !e.move.active) return;
  const m = e.move;
  let budget = m.speed * dt;
  let moved = 0;
  let guard = 0;
  while (budget > 0 && m.index < m.path.length && guard++ < 32) {
    const target = m.path[m.index];
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.001 || d <= budget) {
      e.x = target.x;
      e.y = target.y;
      budget = Math.max(0, budget - d);
      moved += d;
      m.index++;
    } else {
      e.x += (dx / d) * budget;
      e.y += (dy / d) * budget;
      if (Math.abs(dx) > 0.001) e.facing = dx >= 0 ? 1 : -1;
      moved += budget;
      budget = 0;
    }
  }
  if (m.index >= m.path.length) m.active = false;
  if (moved > 0 && (e.anim.mode === 'walk' || e.anim.mode === 'run' || e.anim.mode === 'stalk')) {
    e.anim.distance += moved;
  }
}

function animMetaFor(e: Entity): AnimationMeta {
  if (e.species !== 'wolf') return LYNX_META;
  const mode = e.anim.mode as string;
  if (Object.prototype.hasOwnProperty.call(WOLF_ADULT_META.timing, mode)) return WOLF_ADULT_META as unknown as AnimationMeta;
  if (Object.prototype.hasOwnProperty.call(WOLF_CUB_META.timing, mode)) return WOLF_CUB_META as unknown as AnimationMeta;
  return WOLF_ADULT_META as unknown as AnimationMeta;
}

function stepAnimation(e: Entity, dt: number): void {
  const a = e.anim;
  a.elapsed += dt;
  const meta = animMetaFor(e);
  if ((a.mode as string) === 'nurse') { a.progress = 0; a.frame = Math.floor(a.elapsed * 5.0) % 16; return; }
  if (a.mode === 'pounce' || a.mode === 'fight_lunge') {
    const secs = oneShotSeconds(e.species, a.mode) ?? meta.timing[a.mode]?.seconds ?? 0.5;
    a.progress = clamp01(a.elapsed / secs);
  } else {
    a.progress = 0;
  }
  a.frame = frameFor(meta, a.mode, { elapsed: a.elapsed, distance: a.distance, progress: a.progress });
}

/* ------------------------------------------------------------------ */
/* Public step + debugging                                            */
/* ------------------------------------------------------------------ */

export function stepSim(sim: Sim, dt: number = FIXED_DT): void {
  sim.time += dt;
  sim.tick++;
  if (sim.rainT > 0) sim.rainT = Math.max(0, sim.rainT - dt);
  updateSeeds(sim, dt);
  updateFires(sim, dt);
  updateAsh(sim, dt);
  sim.grassRegrowAcc += dt;
  if (sim.grassRegrowAcc >= 1) {
    sim.grassRegrowAcc -= 1;
    const rate = sim.rainT > 0 ? GRASS_REGROW_RAIN_PER_SEC : GRASS_REGROW_PER_SEC;
    for (const [idx, g] of sim.grass) {
      const def = grassDefaultAt(sim, idx);
      if (g < def) sim.grass.set(idx, Math.min(def, g + rate));
    }
  }

  const list = Array.from(sim.world);
  for (const e of list) {
    if (e.dead) continue;
    e.age += dt;
    if (e.alertT > 0) e.alertT = Math.max(0, e.alertT - dt);
    if (e.alarmCooldown > 0) e.alarmCooldown = Math.max(0, e.alarmCooldown - dt);
  if (e.birthCooldown > 0) e.birthCooldown = Math.max(0, e.birthCooldown - dt);
  if (e.playCooldown > 0) e.playCooldown = Math.max(0, e.playCooldown - dt);
  if (e.dustCooldown > 0) e.dustCooldown = Math.max(0, e.dustCooldown - dt);
  if (e.guardCooldown > 0) e.guardCooldown = Math.max(0, e.guardCooldown - dt);
  if (e.nurseCooldown > 0) e.nurseCooldown = Math.max(0, e.nurseCooldown - dt);
    if (e.pounceCooldown > 0) e.pounceCooldown = Math.max(0, e.pounceCooldown - dt);
    if (e.threatCooldown > 0) e.threatCooldown = Math.max(0, e.threatCooldown - dt);
    if (e.submitCooldown > 0) e.submitCooldown = Math.max(0, e.submitCooldown - dt);
    if (e.fightCooldown > 0) e.fightCooldown = Math.max(0, e.fightCooldown - dt);
    if (e.threatT > 0) {
      e.threatT = Math.max(0, e.threatT - dt);
      if (e.threatT === 0 && e.brain.goal === 'threat') {
        e.threatTargetId = null;
        e.brain.targetId = null;
        e.brain.nextThink = sim.time + 0.12;
        finishAction(sim, e);
      }
    }
    if (e.submitT > 0) {
      e.submitT = Math.max(0, e.submitT - dt);
      if (e.submitT === 0 && e.brain.goal === 'submit') {
        e.threatId = null;
        e.submitCooldown = sim.time + 2.5;
        e.brain.nextThink = sim.time + 0.15;
        finishAction(sim, e);
      }
    }
    if (e.fearT > 0) {
      e.fearT = Math.max(0, e.fearT - dt);
      if (e.fearT === 0 && e.brain.goal === 'fear') {
        e.brain.nextThink = sim.time + 0.15;
        finishAction(sim, e);
      }
    }
    if (e.huntRestT > 0) e.huntRestT = Math.max(0, e.huntRestT - dt);
    if (e.species === 'fox' && e.brain.goal === 'hunt') {
      e.huntT += dt;
      if (e.huntT > FOX_HUNT_MAX_TIME) abortFoxHunt(sim, e);
    } else if (e.species === 'wolf' && (e.brain.goal === 'hunt' || e.brain.goal === 'flank')) {
      e.huntT += dt;
      const limit = e.packUntil > sim.time ? WOLF_PACK_GIVEUP_TIME : WOLF_HUNT_MAX_TIME;
      if (e.huntT > limit) abortWolfHunt(sim, e);
    }
    const rules = rulesFor(e);
    e.needs.energy = clamp(e.needs.energy - rules.energyRate * dt, 0, 100);
    e.needs.water = clamp(e.needs.water - rules.waterRate * dt, 0, 100);
    e.needs.stress = Math.max(0, e.needs.stress - (e.brain.goal === 'rest' || e.brain.goal === 'doze' ? 2.2 : 1.4) * dt);
  }

  for (const e of list) {
    if (e.dead) continue;
    if (e.fightWithId != null) continue;
    if (sim.time >= e.brain.nextThink) think(sim, e);
  }
  for (const e of list) {
    if (e.dead) continue;
    if (e.fightWithId != null) continue;
    if (e.brain.goal === 'hunt' && sim.hunts.has(e.id)) stepHunt(sim, e);
    else updateGeneric(sim, e, dt);
  }
  for (const e of list) {
    if (e.dead) continue;
    if (e.fightWithId != null) continue;
    moveEntity(sim, e, dt);
  }
  updateDuels(sim, dt);
  for (const e of list) {
    if (e.dead) continue;
    stepAnimation(e, dt);
  }
  for (const e of list) {
    if (!e.dead) continue;
    sim.entities.delete(e.id);
    sim.hunts.delete(e.id);
    sim.world.remove(e);
  }
}

/** Debug/test hook: force a goal, bypassing utility until the action completes. */
export function forceGoal(sim: Sim, id: string, goal: Goal): boolean {
  const e = sim.entities.get(id);
  if (!e || e.dead) return false;
  if (goal === 'hunt' && SPECIES[e.species].kind !== 'predator') return false;
  const old = sim.hunts.get(e.id);
  if (old) { sim.hunts.delete(e.id); clearMove(e); }
  startGoal(sim, e, goal);
  if (goal !== 'hunt') e.brain.nextThink = sim.time + 9999;
  return true;
}

/** Debug/test hook: set a need value (0–100). */
export function setNeed(sim: Sim, id: string, need: keyof Needs, value: number): boolean {
  const e = sim.entities.get(id);
  if (!e) return false;
  e.needs[need] = clamp(value, 0, 100);
  return true;
}
