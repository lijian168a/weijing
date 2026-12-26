/**
 * Utility AI — an IAUS-inspired (Infinite Axis Utility System) scorer.
 *
 * References:
 *  - Dave Mark & Mike Lewis, GDC AI Summit 2015, Infinite Axis Utility System.
 *  - Dave Mark, "Behavioral Mathematics for Game AI" (2009).
 *  - Wikipedia: Utility system (game AI) — history: Sims / IAUS.
 *
 * Phase-1 migration: the considerations now read the SAME 0–100 needs and
 * thresholds as the old EcoWorld (`energy < eatAt`, `water < drinkAt`,
 * `energy < huntAt`, hysteresis windows 84/96, rest gates). Response curves
 * and hysteresis remain the new organisation; the constants are old.
 */

export type Needs = {
  /** old `energy` (0–100): satiety/energy; graze restores it, decays by species.energyRate */
  energy: number;
  /** old `water` (0–100): hydration; drink restores at species.drinkRate */
  water: number;
  health: number;
  /** old `stress` (0–100): lower is better; rest/dust reduce it */
  stress: number;
  stamina: number;
};

export type Goal = 'flee' | 'forage' | 'drink' | 'rest' | 'doze' | 'hunt' | 'flank' | 'carcass' | 'threat' | 'submit' | 'fear' | 'play' | 'follow' | 'guard' | 'nurse' | 'shelter' | 'dust' | 'wander' | 'howl';

export interface GoalScore {
  goal: Goal;
  score: number;
}

export interface NeedRules {
  eatAt: number;
  drinkAt: number;
  huntAt: number;
}

export interface ScoreContext {
  needs: Needs;
  /** 0..1 fear pressure from nearby predators (1 = about to be caught) */
  threat: number;
  /** whether a prey is inside this predator's detection radius */
  preyAvailable: boolean;
  rules: NeedRules;
  /** old `_tryRest`: window + cooldown + energy/water/health/stress + safe place + no threat */
  canRest: boolean;
  /** current brain goal (old hysteresis: graze until 84, drink until 96) */
  currentGoal?: Goal | null;
  /** old `age` in seconds; play is only for young rabbits */
  age?: number;
}

export type CurveName = 'linear' | 'quadratic' | 'inverseQuadratic' | 'smoothstep' | 'logistic';

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export const clamp100 = (v: number): number => Math.max(0, Math.min(100, v));

/** IAUS-style response curves: map 0..1 input to 0..1 output. */
export function responseCurve(value: number, curve: CurveName, gain = 1): number {
  const x = clamp01(value);
  switch (curve) {
    case 'quadratic': return x * x;
    case 'inverseQuadratic': return 1 - (1 - x) * (1 - x);
    case 'smoothstep': return x * x * (3 - 2 * x);
    case 'logistic': return 1 / (1 + Math.exp(-gain * 8 * (x - 0.5)));
    default: return x;
  }
}

/** A consideration = a normalized value, a response curve and a weight; product = action utility. */
export function scoreConsiderations(items: Array<{ value: number; curve?: CurveName; gain?: number; weight?: number }>): number {
  let score = 1;
  for (const item of items) {
    const v = responseCurve(item.value, item.curve ?? 'linear', item.gain ?? 1);
    score *= v * (item.weight ?? 1);
  }
  return clamp01(score);
}

/** How far a 0–100 need is below a threshold (old: eatAt 66 / drinkAt 60 etc). */
export function urgencyBelow(value: number, threshold: number): number {
  return clamp01((threshold - value) / Math.max(1, threshold));
}

/**
 * Rabbit / herbivore goal scores. Ordering mirrors old `_thinkRabbit`:
 * threat flee > rest (when `_tryRest` already passed) > hungry graze > thirsty drink >
 * young play > wander. Threshold windows use old hysteresis: grazing continues to 84,
 * drinking continues to 96.
 */
export function scoreRabbit(ctx: ScoreContext): GoalScore[] {
  const { energy, water } = ctx.needs;
  const fear = clamp01(ctx.threat);
  const calm = 1 - fear;
  const forageAt = ctx.currentGoal === 'forage' ? 84 : ctx.rules.eatAt;
  const drinkAt = ctx.currentGoal === 'drink' ? 96 : ctx.rules.drinkAt;
  const hungry = energy < forageAt;
  const thirsty = water < drinkAt;
  const forage = hungry ? 0.78 + 0.16 * urgencyBelow(energy, forageAt) : 0;
  const drink = thirsty ? 0.70 + 0.16 * urgencyBelow(water, drinkAt) : 0;
  return [
    { goal: 'flee', score: fear > 0.04 ? clamp01(0.62 + 0.78 * fear) : 0 },
    { goal: 'forage', score: forage * (1 - 0.25 * fear) },
    { goal: 'drink', score: drink * (1 - 0.2 * fear) },
    { goal: 'rest', score: ctx.canRest ? 0.97 : 0 },
    { goal: 'doze', score: 0 }, // doze 是 v0.48 可选扩展动作，旧 EcoWorld 没有 doze 规则
    { goal: 'play', score: ctx.age != null && ctx.age < 480 ? 0.22 * calm * (1 - Math.max(hungry ? 0.6 : 0, thirsty ? 0.6 : 0)) : 0 },
    { goal: 'wander', score: 0.2 + 0.04 * calm },
  ];
}

/**
 * Lynx / fox / wolf goal scores. Phase-1 simplifies predator priorities to
 * hunt (energy < huntAt) > drink (water < drinkAt) > wander; rest/pack/territory
 * rules from old `_thinkFox` / `_thinkWolf` are still pending (canRest=false).
 */
export function scorePredator(ctx: ScoreContext): GoalScore[] {
  const { energy, water } = ctx.needs;
  const hunt = ctx.preyAvailable && energy < ctx.rules.huntAt ? 0.82 + 0.12 * urgencyBelow(energy, ctx.rules.huntAt) : 0;
  const drink = water < ctx.rules.drinkAt ? 0.68 + 0.12 * urgencyBelow(water, ctx.rules.drinkAt) : 0;
  return [
    { goal: 'hunt', score: hunt },
    { goal: 'drink', score: drink },
    { goal: 'rest', score: ctx.canRest ? 0.9 : 0 },
    { goal: 'doze', score: 0 },
    { goal: 'play', score: 0.12 * clamp01(1 - urgencyBelow(energy, ctx.rules.huntAt) - urgencyBelow(water, ctx.rules.drinkAt)) },
    { goal: 'wander', score: 0.2 },
  ];
}

/**
 * Pick the highest-scoring goal, but keep the current goal while it is within
 * `hysteresis` of the best score (IAUS-style commitment / anti-flapping).
 */
export function chooseGoal(options: GoalScore[], current: Goal | null, hysteresis = 0.12): GoalScore {
  const sorted = options
    .map((o, i) => ({ ...o, i }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const top = sorted[0];
  if (current) {
    const cur = sorted.find((o) => o.goal === current);
    if (cur && cur.score >= top.score - hysteresis) return { goal: cur.goal, score: cur.score };
  }
  return { goal: top.goal, score: top.score };
}
