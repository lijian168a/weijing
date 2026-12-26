/**
 * 季节系统（Season，v0.49.16）：由 sim.time 派生的视觉/氛围口径。
 *
 * 时间基准：
 *  - GAME_DAY_SECONDS = 600 游戏秒（legacy.ts 冻结，1 个昼夜不变，rule-parity 不破）。
 *  - 1 游戏日 = 24 现实分钟（1×）= 1440 现实秒 ⇒ 主循环播放倍率 PLAYBACK_SCALE = 600 / 1440 = 5/12。
 *    即 1× 下 1 现实秒推进 5/12 游戏秒；昼夜仍 600 游戏秒，只是现实体感放慢 2.4×。
 *  - 1 现实月 ≈ 1 现实分钟 = 25 游戏秒（1×）⇒ 成长速度同步重标定：
 *    草兔 125s / 赤狐 250s / 灰狼 600s / 猞猁 600s（见 animation.ts STAGE_MATURE_AGE）。
 *  - 3 游戏日 / 季 = 1800 游戏秒 / 季（= 72 现实分钟）；四季 = 12 游戏日 = 288 现实分钟（4.8 现实小时）。
 *
 * 设计约束（与 growth.ts 一致）：
 *  - 纯派生指标，不落盘、不进快照：只由 sim.time 计算，存档 / snapshotHash / 规则数值都不变。
 *  - 第一期「视觉先行」：只提供季节色调、粒子、文案与时钟标签；不改草量、繁殖、捕食或任何平衡数值。
 */
import { GAME_DAY_SECONDS } from './legacy';

/** 1 游戏日对应的现实分钟数（1×）。 */
export const REAL_MINUTES_PER_GAME_DAY = 24;
/** 主循环播放倍率：600 游戏秒 / (24 × 60 现实秒) = 5/12。 */
export const PLAYBACK_SCALE = GAME_DAY_SECONDS / (REAL_MINUTES_PER_GAME_DAY * 60);

/** 每季的游戏日数。 */
export const SEASON_DAYS = 3;
/** 一季的游戏秒数。 */
export const SEASON_SECONDS = SEASON_DAYS * GAME_DAY_SECONDS;
/** 一整年（四季）的游戏日数 / 游戏秒数。 */
export const DAYS_PER_YEAR = SEASON_DAYS * 4;
export const YEAR_SECONDS = DAYS_PER_YEAR * GAME_DAY_SECONDS;

export type SeasonKey = 'spring' | 'summer' | 'autumn' | 'winter';

export interface SeasonVisual {
  key: SeasonKey;
  label: string;
  en: string;
  /** 全屏色调叠加色（0xRRGGBB）与不透明度；夏为基准不加色。 */
  tint: number;
  tintAlpha: number;
  /** 地面底图 tint（让草地本身换季，增强反差）。 */
  groundTint: number;
  /** 季节粒子颜色列表。 */
  particles: readonly number[];
  /** 粒子几何：'petal' 花瓣/花粉，'leaf' 落叶，'snow' 雪，'mote' 浮尘。 */
  particleKind: 'petal' | 'leaf' | 'snow' | 'mote';
  /** 粒子数量。 */
  particleCount: number;
  /** 一句话氛围文案。 */
  mood: string;
}

export const SEASONS: readonly SeasonVisual[] = [
  {
    key: 'spring', label: '春', en: 'SPRING',
    tint: 0xc9efaf, tintAlpha: 0.10, groundTint: 0xf0ffe0,
    particles: [0xfff2c4, 0xffd9e2, 0xf6ffd0], particleKind: 'petal', particleCount: 26,
    mood: '返青 · 花粉与新生',
  },
  {
    key: 'summer', label: '夏', en: 'SUMMER',
    tint: 0xffe9a8, tintAlpha: 0.03, groundTint: 0xffffff,
    particles: [0xfff0a8, 0xf7f3c0], particleKind: 'mote', particleCount: 16,
    mood: '草盛 · 暖阳与骤雨',
  },
  {
    key: 'autumn', label: '秋', en: 'AUTUMN',
    tint: 0xe8a24a, tintAlpha: 0.12, groundTint: 0xffe0a0,
    particles: [0xd9742f, 0xe8a83c, 0xb85a24], particleKind: 'leaf', particleCount: 34,
    mood: '金黄 · 落叶与长风',
  },
  {
    key: 'winter', label: '冬', en: 'WINTER',
    tint: 0xeaf4ff, tintAlpha: 0.40, groundTint: 0xf2f8ff,
    particles: [0xffffff, 0xe8f3ff], particleKind: 'snow', particleCount: 60,
    mood: '枯白 · 薄雪与静野',
  },
] as const;

export interface SeasonInfo {
  key: SeasonKey;
  label: string;
  en: string;
  /** 季节序号 0–3（春 0 / 夏 1 / 秋 2 / 冬 3）。 */
  index: number;
  /** 第几年（从 1 开始）。 */
  year: number;
  /** 季内第几日（1–SEASON_DAYS）。 */
  dayInSeason: number;
  /** 年内第几日（1–DAYS_PER_YEAR）。 */
  dayOfYear: number;
  /** 氛围文案。 */
  mood: string;
}

/** 由游戏时间派生季节信息（纯函数、不落盘）。第 1 日 = 第 1 年 · 春 · 第 1 日。 */
export function seasonOf(time: number): SeasonInfo {
  const t = Math.max(0, Number(time) || 0);
  // +1e-6 吸收 108000 次 FIXED_DT 累加的浮点误差（远小于 1/60 的步进粒度）
  const dayIndex = Math.floor((t + 1e-6) / GAME_DAY_SECONDS); // 0-based 游戏日
  const year = Math.floor(dayIndex / DAYS_PER_YEAR) + 1;
  const dayOfYear = (dayIndex % DAYS_PER_YEAR) + 1;
  const index = Math.floor(dayIndex / SEASON_DAYS) % 4;
  const dayInSeason = (dayIndex % SEASON_DAYS) + 1;
  const s = SEASONS[index];
  return { key: s.key, label: s.label, en: s.en, index, year, dayInSeason, dayOfYear, mood: s.mood };
}

/** 供 HUD / 帮助弹窗使用的短标签，如「春 · 第 1 日」或「第 1 年 · 春 · 第 2 日」。 */
export function formatSeason(time: number, withYear = false): string {
  const s = seasonOf(time);
  return withYear
    ? `第 ${s.year} 年 · ${s.label} · 第 ${s.dayInSeason} 日`
    : `${s.label} · 第 ${s.dayInSeason} 日`;
}
