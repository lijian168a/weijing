/**
 * Data-driven frame rules — the same contract as the v0.48 atlas metadata.
 *
 * distance: frame = floor(walkedTiles / tilesPerCycle * 16) % 16
 * one-shot: frame = clamp(floor(progress * 16), 0, 15)   (never wraps)
 * loop:     frame = floor(elapsedSeconds * fps) % 16
 *
 * The rules are pure functions so they can be unit-tested without a browser,
 * independent of the renderer (PixiJS), the ECS (Miniplex) and the AI.
 */

export const FRAME_COUNT = 16;

export type ActionMode =
  | 'idle'
  | 'walk'
  | 'run'
  | 'eat'
  | 'alert'
  | 'stalk'
  | 'pounce'
  | 'guard'
  | 'threat'
  | 'submit'
  | 'fight_lunge'
  | 'fight_hurt'
  | 'drink'
  | 'rest'
  | 'play'
  | 'fear'
  | 'fight_clash'
  | 'doze'
  | 'nurse'
  // 幼崽专属 4 动作（独立幼崽图集 cub.png 的行；成年 18 行图集没有这 4 行）
  | 'suckle'
  | 'nuzzle'
  | 'play_pounce'
  | 'tumble'
  // 狼新模型专属：成年 howl（灰狼图集 19 行）／幼崽 howl_practice（狼幼崽图集 17 行）
  | 'howl'
  | 'howl_practice';

export type TimingKind = 'loop' | 'distance' | 'oneShot';

export interface TimingEntry {
  kind: TimingKind;
  fps?: number;
  tilesPerCycle?: number;
  speedTilesPerSec?: number;
  fpsAtFull?: number;
  cycleSecondsAtFull?: number;
  seconds?: number;
  frameRule?: string;
}

export interface AnimationMeta {
  actionOrder: ActionMode[];
  timing: Record<ActionMode, TimingEntry>;
  oneShotModes: ActionMode[];
  distanceModes: ActionMode[];
  fixedFps: Record<string, number>;
}

export interface FrameInput {
  /** seconds in the current action / mode */
  elapsed: number;
  /** walked world tiles in the current movement leg */
  distance: number;
  /** 0..1 progress for one-shot actions */
  progress: number;
}

export function frameFor(meta: AnimationMeta, mode: ActionMode, input: FrameInput): number {
  const timing = meta.timing[mode];
  if (!timing) return 0;
  if (timing.kind === 'distance') {
    const tiles = Math.max(0, input.distance);
    const perCycle = Math.max(0.001, timing.tilesPerCycle || 2);
    return Math.floor((tiles / perCycle) * FRAME_COUNT) % FRAME_COUNT;
  }
  if (timing.kind === 'oneShot') {
    const p = Math.min(1, Math.max(0, input.progress));
    return Math.min(FRAME_COUNT - 1, Math.floor(p * FRAME_COUNT));
  }
  const fps = Math.max(0.001, timing.fps || 5);
  return Math.floor(Math.max(0, input.elapsed) * fps) % FRAME_COUNT;
}

/** How long (in seconds) one loop takes at the given timing; useful for UI copy. */
export function cycleSecondsFor(entry: TimingEntry): number {
  if (entry.kind === 'distance') return entry.cycleSecondsAtFull || 0;
  if (entry.kind === 'oneShot') return entry.seconds || 0;
  return FRAME_COUNT / (entry.fps || 5);
}


/**
 * 各物种成年（性成熟）所需游戏秒 = 成长值 100 的年龄。
 * v0.49.16 起 1 游戏日 = 24 现实分钟（主循环 ×5/12），1 现实月 ≈ 1 现实分钟 ≈ 25 游戏秒 @1×；
 * 按现实性成熟年龄差异重标定（比例仍为 5 : 10 : 24 : 24 个月，现实时长不变）：
 *   草兔 5 个月 → 125s；赤狐 10 个月 → 250s；灰狼 24 个月 → 600s；猞猁 24 个月 → 600s。
 * 成长速度（成长值/游戏秒）：草兔 0.8 / 赤狐 0.4 / 灰狼 0.1667 / 猞猁 0.1667。
 */
export const STAGE_MATURE_AGE: Record<string, number> = { rabbit: 125, fox: 250, wolf: 600, lynx: 600 };
export function stageScaleForAge(species: string, age: number): number {
  const m = STAGE_MATURE_AGE[species] ?? 480;
  if (age < m * 0.25) return 0.55;
  if (age < m * 0.5) return 0.78;
  if (age < m) return 0.9;
  return 1;
}
