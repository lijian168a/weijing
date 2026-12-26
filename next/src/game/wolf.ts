/**
 * 灰狼新模型图集（public/assets/wolf/adult.png + adult.json / cub.png + cub.json）。
 *
 * 由 scripts/gen_wolf_atlas.py 生成（SDF 2× 像素骨骼渲染 → 160×96 格、0.5× 显示、锚点 80/94）：
 *  - 成年：19 行 = 旧 18 行契约（idle..nurse）+ 狼专属 howl 嚎叫；
 *  - 幼崽：独立造型（大头短腿蓝眼）+ 17 行 = 共有 11 + doze + 幼崽独有 4（suckle/nuzzle/play_pounce/tumble）+ howl_practice 小嚎叫；
 *  - 分界：成长值 < 25（= age < mature * 0.25；灰狼 mature 600 → < 150s），与 growth.ts 的幼崽段一致；
 *  - 成年独有动作在幼崽图集按 WOLF_CUB_FALLBACK_MODE 映射（只影响画哪一行，不改模拟规则/动作名/帧进度）：
 *    stalk→walk / pounce,fight_lunge→play_pounce / guard,threat→alert / fight_clash→tumble / nurse→suckle / howl→howl_practice。
 */
import adultRaw from '../../public/assets/wolf/adult.json';
import cubRaw from '../../public/assets/wolf/cub.json';
import {
  STAGE_MATURE_AGE, stageScaleForAge,
  type ActionMode, type AnimationMeta, type TimingEntry,
} from './animation';
import { GROWTH_STAGE_CUTS } from './growth';

export interface WolfAtlasMeta extends AnimationMeta {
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
  entityBBoxByMode: Record<string, [number, number, number, number]>;
  extraModes?: string[];
  cubOnlyModes?: string[];
  adultOnlyFallback?: Record<string, string>;
}

export const WOLF_ADULT_META = adultRaw as unknown as WolfAtlasMeta;
export const WOLF_CUB_META = cubRaw as unknown as WolfAtlasMeta;
export const WOLF_ADULT_ACTION_ORDER: ActionMode[] = WOLF_ADULT_META.actionOrder as ActionMode[];
export const WOLF_CUB_ACTION_ORDER: ActionMode[] = WOLF_CUB_META.actionOrder as ActionMode[];
export const WOLF_CUB_ONLY_MODES = WOLF_CUB_META.cubOnlyModes ?? [];

/** 狼幼崽年龄上限（秒）= 成长值 25：< 150s 用独立幼崽图集；>= 150s 用成年图集 + 年龄缩放近似。 */
export const WOLF_CUB_MAX_AGE = (STAGE_MATURE_AGE.wolf * GROWTH_STAGE_CUTS.cub) / 100;

/** 成年独有动作 → 幼崽图集可画的行（仅渲染映射，含 howl→howl_practice）。 */
export const WOLF_CUB_FALLBACK_MODE: Record<string, ActionMode> = {
  stalk: 'walk',
  pounce: 'play_pounce',
  guard: 'alert',
  threat: 'alert',
  fight_lunge: 'play_pounce',
  fight_clash: 'tumble',
  nurse: 'suckle',
  howl: 'howl_practice',
};

export function isWolfCub(age: number): boolean {
  return age < WOLF_CUB_MAX_AGE;
}

/** 把任意动作名落到狼幼崽图集的一行；幼崽没有的动作按 fallback 映射，未知 → idle。 */
export function wolfCubModeFor(mode: ActionMode | string): ActionMode {
  if (Object.prototype.hasOwnProperty.call(WOLF_CUB_META.timing, mode)) return mode as ActionMode;
  return WOLF_CUB_FALLBACK_MODE[mode] ?? 'idle';
}

export function wolfTimingOf(mode: ActionMode | string, cub = false): TimingEntry | undefined {
  return ((cub ? WOLF_CUB_META : WOLF_ADULT_META).timing as Record<string, TimingEntry>)[mode];
}

export interface WolfRenderPick {
  /** true = 画独立幼崽图集（wolf_cub） */
  cub: boolean;
  /** 实际绘制用的图集行名（cub=true 时为映射后的幼崽动作） */
  mode: ActionMode;
  /** 精灵缩放：幼崽图集 1（图集本身 0.5× 显示）；其余沿用年龄缩放近似 */
  scale: number;
}

/**
 * 选图规则（纯函数，可单测）：
 *  - 灰狼且 age < 150（成长值 <25）→ 独立幼崽图集 wolf_cub，缩放 1，动作名按 wolfCubModeFor 映射；
 *  - 其余（成年狼、青年/亚成年、兔/狐/猞猁）→ 原逻辑（成年/legacy 图集 + stageScaleForAge）。
 */
export function wolfRenderPick(species: string, age: number, mode: ActionMode): WolfRenderPick {
  if (species === 'wolf' && isWolfCub(age)) {
    return { cub: true, mode: wolfCubModeFor(mode), scale: 1 };
  }
  return { cub: false, mode, scale: stageScaleForAge(species, age) };
}
