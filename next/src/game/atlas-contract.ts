/**
 * 微境 · 图集 / 动作契约（lab 侧冻结版，2026-12-21）
 *
 * 为什么要有它：换 2× 同款画风时，只有“同契约重绘”才不影响规则。
 * 这里把现在两套资产的硬约束、每物种 timing、阶段覆盖与替换流程写成代码，
 * `tests/atlas-contract.test.ts` 会对照真实 JSON/PNG 校验。
 *
 * 注意：本文件是 lab 的冻结基线，不是已并入旧版美术管线的正式格式。
 */
import type { SpeciesId } from './species';

export const CONTRACT_VERSION = 1;
export const ATLAS_CONTRACT_VERSION = CONTRACT_VERSION;
export const ATLAS_COLS = 16;
export const ATLAS_ROWS = 18;
export const FRAMES_PER_MODE = 16;

export type ContractStage = 'adult' | 'pup';
export type OneShotMode = 'pounce' | 'fight_lunge';

export const LYNX_ACTIONS = [
  'idle', 'walk', 'run', 'eat', 'alert', 'stalk', 'pounce', 'guard', 'threat', 'submit',
  'fight_lunge', 'fight_hurt', 'drink', 'rest', 'play', 'fear', 'fight_clash', 'doze',
] as const;

/** legacy 1× 三物种的 18 动作（有 nurse、无 doze）；与旧 sprites.json 一致。 */
export const LEGACY_ACTIONS = [
  'idle', 'walk', 'run', 'eat', 'alert', 'stalk', 'pounce', 'guard', 'threat', 'submit',
  'fight_lunge', 'fight_hurt', 'drink', 'rest', 'play', 'fear', 'fight_clash', 'nurse',
] as const;

export interface LegacyStageCells {
  sheet: string;
  cellW: number;
  cellH: number;
  ax: number;
  ay: number;
  sourceW: number;
  sourceH: number;
  frames: number;
}

export interface LegacySpeciesContract {
  oldSpecies: 'lepus_capensis' | 'vulpes_vulpes' | 'canis_lupus';
  stages: Record<ContractStage, LegacyStageCells>;
}

export const LEGACY_ATLAS_CONTRACT: Record<'rabbit' | 'fox' | 'wolf', LegacySpeciesContract> = {
  rabbit: {
    oldSpecies: 'lepus_capensis',
    stages: {
      adult: { sheet: 'lepus_capensis-adult.png', cellW: 46, cellH: 32, ax: 23, ay: 30, sourceW: 30, sourceH: 22, frames: 288 },
      pup: { sheet: 'lepus_capensis-pup.png', cellW: 36, cellH: 24, ax: 18, ay: 22, sourceW: 20, sourceH: 14, frames: 288 },
    },
  },
  fox: {
    oldSpecies: 'vulpes_vulpes',
    stages: {
      adult: { sheet: 'vulpes_vulpes-adult.png', cellW: 62, cellH: 41, ax: 31, ay: 39, sourceW: 46, sourceH: 31, frames: 288 },
      pup: { sheet: 'vulpes_vulpes-pup.png', cellW: 52, cellH: 32, ax: 26, ay: 30, sourceW: 36, sourceH: 22, frames: 288 },
    },
  },
  wolf: {
    oldSpecies: 'canis_lupus',
    stages: {
      adult: { sheet: 'canis_lupus-adult.png', cellW: 84, cellH: 54, ax: 42, ay: 52, sourceW: 67, sourceH: 44, frames: 288 },
      pup: { sheet: 'canis_lupus-pup.png', cellW: 58, cellH: 34, ax: 29, ay: 32, sourceW: 41, sourceH: 24, frames: 288 },
    },
  },
};

/** 旧版只有 adult/pup 两套图；young/subadult 用缩放系数。 */
export const LEGACY_STAGE_SCALE = { young: 0.78, subadult: 0.9 } as const;
export const LEGACY_ADULT_AGE = { lepus_capensis: 480, vulpes_vulpes: 600, canis_lupus: 720 } as const;

export const LYNX_CELL = {
  cellW: 160, cellH: 96, sourceW: 116, sourceH: 76, padX: 22, padY: 20,
  cols: 16, rows: 18, renderScale: 0.5, displayW: 80, displayH: 48,
  ax: 80, ay: 94, footY: 94,
} as const;

/** 猞猁当前只冻结了 adult（成年 18 行图集）；幼崽有独立图集 cub.png（见 LYNX_CUB_*），pup/young/subadult 仍无独立图。 */
export const LYNX_STAGES: readonly ContractStage[] = ['adult'];
export const LYNX_STAGE_POLICY = 'adult 18 行图集；幼崽独立图集 cub.png（16 行：15 动作 + doze，成长值 <25 / <150s 使用）；young/subadult 仍用成年图缩放近似；母兽 nurse 仍不接';
export const LYNX_MISSING_MODES = ['nurse'] as const;

/**
 * 猞猁幼崽独立图集（public/assets/lynx/cub.png + cub.json）。
 * 与成年 18 行图集分开：16 行 × 16 帧、每格 160×96、锚点 80/94、0.5× 显示；
 * 含 4 个幼崽专属动作（suckle/nuzzle/play_pounce/tumble），不含成年独有 6 动作与 nurse。
 */
export const LYNX_CUB_ACTIONS = [
  'idle', 'walk', 'run', 'eat', 'alert', 'drink', 'rest', 'doze', 'play', 'fear', 'submit', 'fight_hurt',
  'suckle', 'nuzzle', 'play_pounce', 'tumble',
] as const;
export const LYNX_CUB_ONLY_ACTIONS = ['suckle', 'nuzzle', 'play_pounce', 'tumble'] as const;
export const LYNX_CUB_ROWS = 16;
export const LYNX_CUB_CELL = {
  cellW: 160, cellH: 96, cols: 16, rows: 16, renderScale: 0.5, displayW: 80, displayH: 48,
  ax: 80, ay: 94, footY: 94,
} as const;
export const LYNX_CUB_STAGE_POLICY = '猞猁成长值 <25（age < 150s）用独立幼崽图集 cub.png（不缩放成年图）；成年独有动作在渲染层映射（stalk→walk / pounce,fight_lunge→play_pounce / guard,threat→alert / fight_clash→tumble / nurse→suckle），模拟规则动作名不变';

/**
 * 灰狼新模型图集（public/assets/wolf/adult.png + adult.json / cub.png + cub.json）。
 * 与猞猁同族契约：160×96 格 × 16 帧、锚点 80/94、0.5× 显示；
 *  - 成年 19 行 = 旧 18 行契约（idle..nurse）+ 狼专属 howl 嚎叫；
 *  - 幼崽 17 行 = 共有 11 + doze + 幼崽独有 4（suckle/nuzzle/play_pounce/tumble）+ howl_practice 小嚎叫；
 *  - 成长值 <25（age < 150s）走 wolf/cub.png；成年独有动作在渲染层按 adultOnlyFallback 映射（含 howl→howl_practice）。
 */
export const WOLF_ADULT_ACTIONS = [
  'idle', 'walk', 'run', 'eat', 'alert', 'stalk', 'pounce', 'guard', 'threat', 'submit',
  'fight_lunge', 'fight_hurt', 'drink', 'rest', 'play', 'fear', 'fight_clash', 'nurse', 'howl',
] as const;
export const WOLF_CUB_ACTIONS = [
  'idle', 'walk', 'run', 'eat', 'alert', 'drink', 'rest', 'doze', 'play', 'fear', 'submit', 'fight_hurt',
  'suckle', 'nuzzle', 'play_pounce', 'tumble', 'howl_practice',
] as const;
export const WOLF_CUB_ONLY_ACTIONS = ['suckle', 'nuzzle', 'play_pounce', 'tumble'] as const;
export const WOLF_ADULT_ROWS = 19;
export const WOLF_CUB_ROWS = 17;
export const WOLF_CELL = {
  cellW: 160, cellH: 96, cols: 16, renderScale: 0.5, displayW: 80, displayH: 48,
  ax: 80, ay: 94, footY: 94,
} as const;
export const WOLF_STAGE_POLICY = '灰狼成长值 <25（age < 150s）用独立幼崽图集 wolf/cub.png（不缩放成年图）；成年独有动作在渲染层映射（stalk→walk / pounce,fight_lunge→play_pounce / guard,threat→alert / fight_clash→tumble / nurse→suckle / howl→howl_practice），模拟规则动作名不变；成年图集追加 howl 行（第 19 行）';

/**
 * 每物种 one-shot 时长表（新 Sim 的动作时长与帧进度统一读这里）。
 *
 * 来源：
 *  - lynx: v0.48 预览 meta（pounce 0.55 / fight_lunge 0.46）。
 *  - fox: pounce 0.55 = 旧 EcoWorld `TRAITS.vulpes_vulpes.pounceTime`；fight_lunge 暂用 v0.48 meta。
 *  - wolf: 旧无 pounceTime；0.55 是当前 BT 占位（待狼规则定稿/新 meta）。
 *  - rabbit: pounce 不使用；fight_lunge 占位。
 *
 * 将来换 2× 图集时：**每个物种必须给自己的 meta 值**，不能继续共用 `LYNX_META`。
 */
export const ONE_SHOT_SECONDS: Record<SpeciesId, Partial<Record<OneShotMode, number>>> = {
  lynx: { pounce: 0.55, fight_lunge: 0.46 },
  rabbit: { fight_lunge: 0.46 },
  fox: { pounce: 0.55, fight_lunge: 0.46 },
  wolf: { pounce: 0.55, fight_lunge: 0.46 },
};

export const ONE_SHOT_SOURCE: Record<SpeciesId, Record<OneShotMode, string>> = {
  lynx: { pounce: 'lynx meta (v0.48 preview)', fight_lunge: 'lynx meta (v0.48 preview)' },
  rabbit: { pounce: 'unused (rabbit is prey)', fight_lunge: 'v0.48 meta fallback (legacy 1× has no timing json)' },
  fox: { pounce: 'old TRAITS.vulpes_vulpes.pounceTime', fight_lunge: 'v0.48 meta fallback' },
  wolf: { pounce: 'wolf meta (new atlas, v1)', fight_lunge: 'wolf meta (new atlas, v1)' },
};
export const ONE_SHOT_SOURCES = ONE_SHOT_SOURCE;

export function oneShotSeconds(species: SpeciesId, mode: OneShotMode): number | undefined {
  return ONE_SHOT_SECONDS[species]?.[mode];
}

/** 将图集数据校验/替换时要守住的字段；新增可选动作不算 breaking。 */
export const CONTRACT_INVARIANTS = {
  actionIdStable: '动作 ID 与语义不变（旧 18 动作用同一组名字；lynx 的 doze 额外，nurse 缺省）',
  grid: `${ATLAS_COLS}×${ATLAS_ROWS}，每动作 ${FRAMES_PER_MODE} 帧；新增动作追加行，不改既有行号`,
  stageKeys: 'adult / pup（旧三只）；young / subadult 由 adult/pup 缩放。猞猁只有 adult',
  anchors: '各物种 cellW/H、ax/ay、sourceW/H、footY 以本文件/实际 JSON 为准；2× 重绘要提供新锚点',
  timing: '每物种独立 timing；循环 fps、distance tilesPerCycle、oneShot seconds 不得跨物种隐式共用',
  saves: '存档/快照只引用 species/action/stage 字符串，不引用 PNG 路径；改文件名可以，改 key 不行',
} as const;
