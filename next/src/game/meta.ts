import raw from '../../public/assets/lynx/adult.json';
import type { AnimationMeta, ActionMode, TimingEntry } from './animation';

/** The v0.48 adult atlas metadata is our single source of truth for timings. */
export interface LynxAtlasMeta extends AnimationMeta {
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
  rowOf: Record<ActionMode, number>;
  content: Record<ActionMode, { x: number; y: number; w: number; h: number }>;
  versions: Record<ActionMode, string>;
  entityDisplayByMode: Record<ActionMode, [number, number]>;
  modes: Record<ActionMode, number>;
}

export const LYNX_META = raw as unknown as LynxAtlasMeta;
export const ACTION_ORDER: ActionMode[] = LYNX_META.actionOrder;

export function timingOf(mode: ActionMode): TimingEntry {
  return LYNX_META.timing[mode];
}

export const ACTION_LABELS: Record<string, string> = {
  auto: '自动循环',
  idle: '待机',
  walk: '行走',
  run: '奔跑',
  eat: '进食',
  alert: '警觉',
  stalk: '潜行',
  pounce: '扑击',
  guard: '护卫',
  nurse: '哺乳',
  threat: '威吓',
  submit: '退让',
  fight_lunge: '战斗突进',
  fight_hurt: '受伤',
  drink: '喝水',
  rest: '小憩',
  play: '玩耍',
  fear: '恐惧',
  fight_clash: '缠斗',
  doze: '浅眠',
  // 幼崽专属动作（独立幼崽图集 cub.png；成年图集无这些行）
  suckle: '吃奶',
  nuzzle: '蹭母',
  play_pounce: '练习扑',
  tumble: '翻滚/绊倒',
  // 狼新模型专属动作（灰狼成年 19 行图集 / 狼幼崽 17 行图集）
  howl: '嚎叫',
  howl_practice: '小嚎叫',
};
