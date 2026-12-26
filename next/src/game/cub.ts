/**
 * 猞猁幼崽独立图集（public/assets/lynx/cub.png + cub.json）。
 *
 * 幼崽是独立造型 + 独立 16 行图集（15 个动作 + doze），**不是**成年图按年龄缩放。
 *  - 成年 18 行图集（adult.png）保持不变（含 stalk/pounce/guard/threat/fight_lunge/fight_clash，缺 nurse）。
 *  - 幼崽图集没有成年独有动作的行；生态模拟若把幼崽的 anim.mode 设成成年独有动作名，
 *    渲染层按 CUB_FALLBACK_MODE 映射到幼崽动作（**只影响画哪一行，不改模拟规则/动作名/帧进度**）。
 *  - 分界：成长值 < 25（= age < mature * 0.25；猞猁 mature 600 → <150s），与 growth.ts 的幼崽段一致。
 */
import raw from '../../public/assets/lynx/cub.json';
import {
  STAGE_MATURE_AGE, stageScaleForAge,
  type ActionMode, type AnimationMeta, type TimingEntry,
} from './animation';
import { GROWTH_STAGE_CUTS } from './growth';

export interface CubAtlasMeta extends AnimationMeta {
  cellW: number;
  cellH: number;
  cols: number;
  rows: number;
  ax: number;
  ay: number;
  footY: number;
  renderScale: number;
  displayCellW: number;
  displayCellH: number;
  rowOf: Record<string, number>;
  content: Record<string, { x: number; y: number; w: number; h: number }>;
  modes: Record<string, number>;
  versions: Record<string, string>;
  entityDisplayByMode: Record<string, [number, number]>;
  cubOnlyModes: string[];
  adultOnlyFallback: Record<string, string>;
}

export const CUB_META = raw as unknown as CubAtlasMeta;
export const CUB_ACTION_ORDER: ActionMode[] = CUB_META.actionOrder as ActionMode[];
export const CUB_ONLY_MODES = CUB_META.cubOnlyModes;

/** 猞猁幼崽年龄上限（秒）= 成长值 25：< 150s 用独立幼崽图集；>= 150s 回到成年图集（青年/亚成年仍沿用原缩放近似）。 */
export const LYNX_CUB_MAX_AGE = (STAGE_MATURE_AGE.lynx * GROWTH_STAGE_CUTS.cub) / 100;

/** 成年独有动作 / nurse → 幼崽图集可画的行（仅渲染映射）。 */
export const CUB_FALLBACK_MODE: Record<string, ActionMode> = {
  stalk: 'walk',
  pounce: 'play_pounce',
  guard: 'alert',
  threat: 'alert',
  fight_lunge: 'play_pounce',
  fight_clash: 'tumble',
  nurse: 'suckle',
};

export function isLynxCub(age: number): boolean {
  return age < LYNX_CUB_MAX_AGE;
}

/** 把任意动作名落到幼崽图集的一行；幼崽没有的动作按 fallback 映射，未知 → idle。 */
export function cubModeFor(mode: ActionMode | string): ActionMode {
  if (Object.prototype.hasOwnProperty.call(CUB_META.timing, mode)) return mode as ActionMode;
  return CUB_FALLBACK_MODE[mode] ?? 'idle';
}

export function cubTimingOf(mode: ActionMode | string): TimingEntry | undefined {
  return (CUB_META.timing as Record<string, TimingEntry>)[mode];
}

export interface CubRenderPick {
  /** true = 画独立幼崽图集（lynx_cub） */
  cub: boolean;
  /** 实际绘制用的图集行名（cub=true 时为映射后的幼崽动作） */
  mode: ActionMode;
  /** 精灵缩放：幼崽图集 1（图集本身 0.5× 显示）；其余沿用年龄缩放近似 */
  scale: number;
}

/**
 * 选图规则（纯函数，可单测）：
 *  - 猞猁且 age < 360（成长值 <25）→ 独立幼崽图集，缩放 1，动作名按 cubModeFor 映射；
 *  - 其余（成年猞猁、青年/亚成年、兔/狐/狼）→ 原逻辑（成年/legacy 图集 + stageScaleForAge）。
 */
export function cubRenderPick(species: string, age: number, mode: ActionMode): CubRenderPick {
  if (species === 'lynx' && isLynxCub(age)) {
    return { cub: true, mode: cubModeFor(mode), scale: 1 };
  }
  return { cub: false, mode, scale: stageScaleForAge(species, age) };
}
