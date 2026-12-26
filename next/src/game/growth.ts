/**
 * 成长值（Growth，0–100）：把 age 按「该物种成年所需年龄」归一化后的玩家口径。
 *
 *   growth = clamp(age / matureAge * 100, 0, 100)
 *
 * 设计约束：
 *  - 派生指标，不落盘、不进快照：存档 / snapshot hash / 规则数值都不变；只由 age 计算。
 *  - 阶段分界统一为：幼崽 < 25、青年 25–< 50、亚成年 50–< 100、成年 = 100。
 *    分界比例与旧 stageOf 相同（mature×0.25 / ×0.5 / ×1），但 mature 自 v0.49.15 起按物种差异标定：
 *    草兔 125s / 赤狐 250s / 灰狼 600s / 猞猁 600s（见 animation.ts STAGE_MATURE_AGE）。
 *  - 猞猁幼崽图集阈值：成长值 < 25（= age < 150s）→ cub.png。
 */
import { STAGE_MATURE_AGE } from './animation';

export const GROWTH_MAX = 100;

/** 阶段分界（成长值，左闭右开；成年 = 100）。 */
export const GROWTH_STAGE_CUTS = { cub: 25, young: 50, subadult: 100 } as const;

export type GrowthStage = '幼崽' | '青年' | '亚成年' | '成年';

export const GROWTH_STAGE_LABELS: readonly GrowthStage[] = ['幼崽', '青年', '亚成年', '成年'];

/** 该物种成年所需年龄（秒）。未知物种按 480s 兜底（与旧 stageScaleForAge 一致）。 */
export function matureAgeOf(species: string): number {
  return STAGE_MATURE_AGE[species] ?? 480;
}

/** 成长值：0–100 浮点，未满 0 按 0、超过成年封顶 100。 */
export function growthOfAge(species: string, age: number): number {
  if (!(age > 0)) return 0;
  const mature = matureAgeOf(species);
  if (!(mature > 0)) return GROWTH_MAX;
  return Math.min(GROWTH_MAX, (age / mature) * GROWTH_MAX);
}

/** 实体成长值（只看 species + age）。 */
export function growthOfEntity(e: { species: string; age: number }): number {
  return growthOfAge(e.species, e.age);
}

/** 按成长值判定阶段。 */
export function stageForGrowth(growth: number): GrowthStage {
  if (growth < GROWTH_STAGE_CUTS.cub) return '幼崽';
  if (growth < GROWTH_STAGE_CUTS.young) return '青年';
  if (growth < GROWTH_STAGE_CUTS.subadult) return '亚成年';
  return '成年';
}

/** UI 显示用整数：向下取整，避免 24.9 显示成 25 却仍标幼崽；恰好 100 显示 100。 */
export function growthDisplay(growth: number): number {
  const g = Math.max(0, Math.min(GROWTH_MAX, growth));
  return Math.floor(g + 1e-9);
}

/** 该物种达到某阶段所需年龄（秒），便于文案与测试。 */
export function ageAtGrowth(species: string, growth: number): number {
  return (matureAgeOf(species) * growth) / GROWTH_MAX;
}
