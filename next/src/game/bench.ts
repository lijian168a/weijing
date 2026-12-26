/**
 * 动作测试台 — pure frame selection state.
 * Lynx adult: 18 actions from public/assets/lynx/adult.json (v0.48 meta).
 * Lynx cub:   16 actions from the independent cub atlas public/assets/lynx/cub.json (15 actions + doze).
 * Wolf adult: 19 actions from public/assets/wolf/adult.json (18 legacy rows + howl).
 * Wolf cub:   17 actions from public/assets/wolf/cub.json (11 shared + doze + 4 cub-only + howl_practice).
 * Uses the exact same animation.frameFor() rules as the live simulation.
 */
import { frameFor, type ActionMode, type AnimationMeta } from './animation';
import { LYNX_META, ACTION_ORDER } from './meta';
import { CUB_META, CUB_ACTION_ORDER } from './cub';
import { WOLF_ADULT_META, WOLF_CUB_META, WOLF_ADULT_ACTION_ORDER, WOLF_CUB_ACTION_ORDER } from './wolf';
import { SPECIES } from './species';

export type BenchStage = 'adult' | 'cub';
export type BenchSpecies = 'lynx' | 'wolf';
export type BenchMode = 'auto' | ActionMode;

/** Stage → atlas meta / action list (adult 18 rows vs cub 16 rows; wolf adult 19 rows vs cub 17 rows). */
export function benchMetaFor(stage: BenchStage, species: BenchSpecies = 'lynx'): AnimationMeta {
  if (species === 'wolf') return (stage === 'cub' ? WOLF_CUB_META : WOLF_ADULT_META) as unknown as AnimationMeta;
  return (stage === 'cub' ? CUB_META : LYNX_META) as unknown as AnimationMeta;
}
export function benchActionsFor(stage: BenchStage, species: BenchSpecies = 'lynx'): ActionMode[] {
  if (species === 'wolf') return stage === 'cub' ? WOLF_CUB_ACTION_ORDER : WOLF_ADULT_ACTION_ORDER;
  return stage === 'cub' ? CUB_ACTION_ORDER : ACTION_ORDER;
}

const AUTO = { idle: 2.0, walk: 2.6, idleR: 0.5, run: 1.4, idleEnd: 1.8 };
const AUTO_TOTAL = AUTO.idle + AUTO.walk + AUTO.idleR + AUTO.run + AUTO.idleEnd;
const HALF_SPAN = 3.2;

export interface BenchFrame {
  mode: ActionMode;
  frame: number;
  x: number; // offset from anchor, tiles
  facing: 1 | -1;
  kind: 'auto' | 'loop' | 'distance' | 'oneShot';
  progress: number;
  walked: number;
  elapsed: number;
  stage: BenchStage;
}

export class BenchController {
  mode: BenchMode = 'auto';
  stage: BenchStage = 'adult';
  species: BenchSpecies = 'lynx';
  /** time in the current action (seconds of simulation time) */
  t = 0;
  autoT = 0;

  /** Switch lynx / wolf showcase species; resets to adult + auto cycle. */
  setSpecies(species: BenchSpecies): boolean {
    if (species !== 'lynx' && species !== 'wolf') return false;
    if (species === this.species) return true;
    this.species = species;
    this.stage = 'adult';
    this.mode = 'auto';
    this.t = 0;
    this.autoT = 0;
    return true;
  }

  /** Switch adult/cub atlas; resets to the auto cycle. */
  setStage(stage: BenchStage): boolean {
    if (stage !== 'adult' && stage !== 'cub') return false;
    if (stage === this.stage) return true;
    this.stage = stage;
    this.mode = 'auto';
    this.t = 0;
    this.autoT = 0;
    return true;
  }

  setMode(mode: BenchMode): boolean {
    if (mode !== 'auto' && !(mode in benchMetaFor(this.stage, this.species).timing)) return false;
    this.mode = mode;
    this.t = 0;
    if (mode === 'auto') this.autoT = 0;
    return true;
  }

  /** Advance by simulated seconds (already scaled by speed; paused = no call). */
  update(dt: number): void {
    if (dt <= 0) return;
    if (this.mode === 'auto') {
      this.autoT = (this.autoT + dt) % AUTO_TOTAL;
      return;
    }
    this.t += dt;
    const tm = benchMetaFor(this.stage, this.species).timing[this.mode];
    if (tm.kind === 'oneShot') {
      // One-shot: play frames 0..15 once, then settle into idle (never wrap to frame 0).
      if (this.t >= (tm.seconds ?? 0.5)) {
        this.mode = 'idle';
        this.t = 0;
      }
    }
  }

  frame(): BenchFrame {
    if (this.mode === 'auto') return this.autoFrame();
    const mode = this.mode;
    const meta = benchMetaFor(this.stage, this.species);
    const tm = meta.timing[mode];
    if (tm.kind === 'distance') {
      const span = HALF_SPAN * 2;
      const total = (tm.speedTilesPerSec ?? 2.46) * this.t;
      const ph = total % (2 * span);
      const dir = ph <= span ? 1 : -1;
      const walked = ph <= span ? ph : 2 * span - ph;
      return {
        mode, frame: frameFor(meta, mode, { elapsed: this.t, distance: walked, progress: 0 }),
        x: -HALF_SPAN + walked, facing: dir,
        kind: 'distance', progress: 0, walked, elapsed: this.t, stage: this.stage,
      };
    }
    if (tm.kind === 'oneShot') {
      const secs = tm.seconds ?? 0.5;
      const progress = Math.min(1, this.t / secs);
      return {
        mode, frame: frameFor(meta, mode, { elapsed: this.t, distance: 0, progress }),
        x: 0, facing: -1, kind: 'oneShot', progress, walked: 0, elapsed: this.t, stage: this.stage,
      };
    }
    return {
      mode, frame: frameFor(meta, mode, { elapsed: this.t, distance: 0, progress: 0 }),
      x: 0, facing: -1, kind: 'loop', progress: 0, walked: 0, elapsed: this.t, stage: this.stage,
    };
  }

  private autoFrame(): BenchFrame {
    const p = this.autoT;
    const meta = benchMetaFor(this.stage, this.species);
    let mode: ActionMode = 'idle';
    let i = 0;
    let dir: 1 | -1 = -1;
    let walked = 0;
    let elapsed = p;
    let x = -HALF_SPAN;
    if (p < AUTO.idle) {
      mode = 'idle'; elapsed = p; x = -HALF_SPAN; dir = -1;
    } else if (p < AUTO.idle + AUTO.walk) {
      mode = 'walk'; elapsed = p - AUTO.idle;
      walked = elapsed * SPECIES[this.species].walkSpeed; i = 1;
      x = -HALF_SPAN + (walked / (AUTO.walk * SPECIES[this.species].walkSpeed)) * HALF_SPAN * 2;
      dir = 1;
    } else if (p < AUTO.idle + AUTO.walk + AUTO.idleR) {
      mode = 'idle'; elapsed = p - AUTO.idle - AUTO.walk; x = HALF_SPAN; dir = 1;
    } else if (p < AUTO.idle + AUTO.walk + AUTO.idleR + AUTO.run) {
      mode = 'run'; elapsed = p - AUTO.idle - AUTO.walk - AUTO.idleR; i = 2;
      walked = elapsed * SPECIES[this.species].runSpeed;
      x = HALF_SPAN - (walked / (AUTO.run * SPECIES[this.species].runSpeed)) * HALF_SPAN * 2;
      dir = -1;
    } else {
      mode = 'idle'; elapsed = p - AUTO.idle - AUTO.walk - AUTO.idleR - AUTO.run; x = -HALF_SPAN; dir = -1;
    }
    return {
      mode,
      frame: frameFor(meta, mode, { elapsed: i === 1 || i === 2 ? elapsed : elapsed, distance: walked, progress: 0 }),
      x, facing: dir,
      kind: 'auto', progress: 0, walked, elapsed, stage: this.stage,
    };
  }
}

export { AUTO, AUTO_TOTAL, HALF_SPAN, ACTION_ORDER };
