/**
 * 旧版 EcoWorld 的“规则参考值”与时间 / 阶段纯函数（移植起点）。
 *
 * 来源：projects/weijing/js/eco.js @ 1ba4d39（v0.48.0）。
 * 这里的数值、公式是**迁移基准**，不是重新调参；tests/rule-parity.test.ts
 * 会拿它们与旧引擎逐项比对（TRAITS 全字段、时钟/阶段/风/昼夜函数）。
 *
 * 注意：本文件只是把参考值收进新工程，供后续 Utility/BT 迁移使用；
 * 新原型 `sim.ts` 目前**还没有**全部改用这些值（差异表见 docs/RULE_MAPPING.md）。
 */

export type LegacySpecies = 'lepus_capensis' | 'vulpes_vulpes' | 'canis_lupus';
export type OldStageKey = 'pup' | 'young' | 'subadult' | 'adult';

export const GAME_DAY_SECONDS = 600;
export const DAY_START_MINUTES = 6 * 60;
export const THREAT_TIME = 1.4;
export const SUBMIT_TIME = 2.2;
export const THREAT_COOLDOWN = 4.0;
export const SUBMIT_AVOID_TIME = 7.0;
export const ALARM_COOLDOWN = 7.2;
export const ALARM_SHARED_TIME = 2.6;
export const ALARM_MIN_INTERVAL = 2.6;
export const ALARM_HERD_RADIUS = 7.2;
export const FOX_HUNT_MAX_TIME = 7.5;
export const FOX_HUNT_REST_TIME = 5.5;
export const FOX_POUNCE_COOLDOWN = 2.2;
export const PREDATOR_HIDE_COVER = 1.2;
export const FOX_PREY_HIDE_COVER = 1.32;
export const WOLF_HUNT_MAX_TIME = 8.5;
export const WOLF_PACK_MAX_TIME = 9.0;
export const WOLF_PACK_GIVEUP_TIME = 9.5;
export const WOLF_PACK_BREAK_REST = 5.5;
export const WOLF_PARTNER_RADIUS = 15;
export const WOLF_PACK_MAX_DIST = 20;
export const WOLF_PACK_FLANK_OFFSET = 2.6;
export const WOLF_PACK_CATCH_RANGE = 1.0;
export const CARCASS_NOTICE_RADIUS = 12;
export const CARCASS_REACH = 1.15;
export const WOLF_BITE_RATE = 17;
export const FOX_BITE_RATE = 14;
export const WOLF_FEED_GAIN = 24;
export const FOX_FEED_GAIN = 21;
export const WOLF_RANK_WAIT_RADIUS = 2.2;
export const STEAL_MEAT = 16;
export const STOLEN_MEAT_VALUE = 18;
export const WOLF_CORE_RADIUS = 7;
export const WOLF_CORE_WARN_TIME = 4.5;
export const WOLF_CORE_COOLDOWN = 2.5;
export const WOLF_CORE_THREAT_RANGE = 5.2;
export const WOLF_CORE_SAY_GAP = 12;
export const FOX_HOME_RADIUS = 4;
export const FOX_WARY_RADIUS = 8;
export const FOX_HOME_WARY_RADIUS = 10;
export const FOX_HOME_THREAT_COOLDOWN = 5;
export const FOX_AVOID_SPEED_MUL = 1.35;
export const FOX_AVOID_MIN_HEALTH = 45;
export const FOX_AVOID_MIN_STAMINA = 30;
export const FOX_WOLF_SAY_GAP = 14;

/** 旧 `mapScaleOf`: 96×64 = 1；320×200 = 2.5 上限；60×36 向下夹到 1。 */
export function mapScaleOf(cols: number, rows: number): number {
  const c = Number(cols) || 96, r = Number(rows) || 64;
  return Math.max(1, Math.min(2.5, Math.sqrt((c * r) / 6144)));
}

export const LEGACY_TRAITS = {
  lepus_capensis: {
    id: 'lepus_capensis', label: '草兔', kind: 'herbivore',
    speed: 2.05, sprint: 4.25, sense: 7.5, fleeRadius: 6.2, alarmRadius: 7,
    mature: 480, energyRate: 0.6, waterRate: 0.78, eatAt: 66, drinkAt: 60,
    drinkRate: 40, grazeGain: 30, grazeUse: 14, birthEnergy: 74, birthCooldown: 30,
  },
  vulpes_vulpes: {
    id: 'vulpes_vulpes', label: '赤狐', kind: 'carnivore',
    speed: 2.35, stalkSpeed: 1.45, sprint: 4.9, sense: 11, huntAt: 80,
    energyRate: 0.62, waterRate: 0.55, drinkAt: 56, drinkRate: 36,
    pounceSpeed: 6.6, pounceTime: 0.55, pounceChance: 0.66, mature: 600,
  },
  canis_lupus: {
    id: 'canis_lupus', label: '狼', kind: 'carnivore',
    speed: 2.75, sprint: 5.1, sense: 12.5, huntAt: 80,
    energyRate: 0.55, waterRate: 0.5, drinkAt: 56, drinkRate: 34, mature: 720,
  },
} as const;

export type LegacyTrait = (typeof LEGACY_TRAITS)[LegacySpecies];

export function matureOf(species: LegacySpecies): number {
  return (LEGACY_TRAITS[species] || LEGACY_TRAITS.lepus_capensis).mature || 480;
}

/** 旧 stageOf：按年龄分 幼崽 / 青年 / 亚成年 / 成年。 */
export function stageOf(age: number, species: LegacySpecies): string {
  const mature = matureOf(species);
  if (age < mature * 0.25) return '幼崽';
  if (age < mature * 0.5) return '青年';
  if (age < mature) return '亚成年';
  return '成年';
}

/** 旧 stageKeyOf：pup / young / subadult / adult（与精灵阶段对应）。 */
export function stageKeyOf(age: number, species: LegacySpecies): OldStageKey {
  const mature = matureOf(species);
  if (age < mature * 0.25) return 'pup';
  if (age < mature * 0.5) return 'young';
  if (age < mature) return 'subadult';
  return 'adult';
}

export function stageNoun(species: LegacySpecies, stageLabel: string): string {
  const label = (LEGACY_TRAITS[species] || {}).label || species;
  if (!stageLabel) return label;
  return stageLabel === '幼崽' ? `${label}幼崽` : `${stageLabel}${label}`;
}

/** 第几天（从 1 开始）：1 个游戏日 = 600 游戏秒（冻结基准；next 运行时主循环 ×5/12，1× 下 24 现实分钟）。 */
export function dayOf(time: number): number {
  return Math.floor(Math.max(0, time) / GAME_DAY_SECONDS) + 1;
}

export function gameClockMinutes(time: number): number {
  const t = ((time % GAME_DAY_SECONDS) + GAME_DAY_SECONDS) % GAME_DAY_SECONDS;
  return (DAY_START_MINUTES + (t / GAME_DAY_SECONDS) * 1440) % 1440;
}

export function formatGameClock(time: number): string {
  const m = Math.floor(gameClockMinutes(time) + 1e-6) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm;
}

export function gamePhaseOf(time: number): { key: string; label: string } {
  const m = gameClockMinutes(time);
  if (m < 270) return { key: 'deepnight', label: '深夜' };
  if (m < 390) return { key: 'dawn', label: '清晨' };
  if (m < 660) return { key: 'morning', label: '上午' };
  if (m < 840) return { key: 'noon', label: '正午' };
  if (m < 1020) return { key: 'afternoon', label: '午后' };
  if (m < 1170) return { key: 'dusk', label: '黄昏' };
  return { key: 'night', label: '入夜' };
}

export function isNightAt(time: number): boolean {
  const k = gamePhaseOf(time).key;
  return k === 'night' || k === 'deepnight';
}

/** 旧风场：返回单位风向角与 0–1 风速；公式与 eco.js 完全一致。 */
export function windAt(time: number): { angle: number; ux: number; uy: number; speed: number } {
  const t = time || 0;
  const angle = 0.55 + 0.9 * Math.sin(t / 43 + 0.4) + 0.35 * Math.sin(t / 17 + 1.1);
  const speed = Math.max(0, Math.min(1, 0.38 + 0.24 * Math.sin(t / 29 + 0.8) + 0.12 * Math.sin(t / 11 + 0.3)));
  return { angle, ux: Math.cos(angle), uy: Math.sin(angle), speed };
}

// 昼夜光线：[游戏内分钟, 暗度 0–1, 暖光 0–1]
const DAY_LIGHT_STOPS: ReadonlyArray<[number, number, number]> = [
  [0, 0.52, 0], [270, 0.48, 0.03], [330, 0.30, 0.10], [390, 0.10, 0.13],
  [450, 0.02, 0.04], [510, 0, 0], [990, 0, 0], [1050, 0.05, 0.10],
  [1110, 0.13, 0.15], [1170, 0.32, 0.10], [1230, 0.46, 0.03], [1320, 0.52, 0], [1440, 0.52, 0],
];

export function dayLightOf(time: number): { darkness: number; warm: number } {
  const m = gameClockMinutes(time);
  let i = 0;
  while (i < DAY_LIGHT_STOPS.length - 2 && m >= DAY_LIGHT_STOPS[i + 1][0]) i++;
  const a = DAY_LIGHT_STOPS[i];
  const b = DAY_LIGHT_STOPS[i + 1];
  const f = (m - a[0]) / ((b[0] - a[0]) || 1);
  return {
    darkness: Math.round((a[1] + (b[1] - a[1]) * f) * 1000) / 1000,
    warm: Math.round((a[2] + (b[2] - a[2]) * f) * 1000) / 1000,
  };
}

/** v0.47 `_restWindow` 的完整条件（狼的黄昏段还要求 energy ≥ 88）。 */
export function isRestWindow(species: LegacySpecies, time: number, energy: number): boolean {
  const m = gameClockMinutes(time);
  if (species === 'lepus_capensis' || species === 'vulpes_vulpes') return m >= 360 && m < 1020;
  if (species === 'canis_lupus') {
    if (m >= 360 && m < 1080) return true;
    return m >= 1080 && m < 1170 && energy >= 88;
  }
  return false;
}

/**
 * 旧 `_thinkFox` 的扑击命中率（L3093–3105）：
 *   base pounceChance 0.66
 *   +0.10 if prey age < rabbit mature
 *   -0.10 if prey.alertT > 0
 *   +0.08 if prey.stamina < 25
 *   clamp to [0.35, 0.86]
 * 只有狐用这个概率；猞猁/狼没有旧基线（新 BT 暂按必中处理）。
 */
/** preyMatureAge 默认取旧基准 480；next 运行时传入 growth.matureAgeOf('rabbit')（v0.49.16 起为 125s）。 */
export function foxPounceChance(base: number, preyAge: number, preyAlertT: number, preyStamina: number, preyMatureAge: number = LEGACY_TRAITS.lepus_capensis.mature): number {
  let chance = base;
  if (preyAge < preyMatureAge) chance += 0.10;
  if (preyAlertT > 0) chance -= 0.10;
  if (preyStamina < 25) chance += 0.08;
  return Math.max(0.35, Math.min(0.86, chance));
}

/** 旧 `_nearestPredator`: a predator in cover is noticed 20% later (distance ×1.2). */
export function predatorCoverDistance(raw: number, predatorInCover: boolean): number {
  return raw * (predatorInCover ? PREDATOR_HIDE_COVER : 1);
}

/** 旧 `_nearestPrey`: for fox only, a rabbit in cover is 32% harder to notice (distance ×1.32). */
export function foxPreyCoverDistance(raw: number, preyInCover: boolean): number {
  return raw * (preyInCover ? FOX_PREY_HIDE_COVER : 1);
}
