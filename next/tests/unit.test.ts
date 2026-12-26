import { describe, expect, it } from 'vitest';
import { frameFor } from '../src/game/animation';
import { LYNX_META, ACTION_ORDER } from '../src/game/meta';
import { Rng, fnv1a } from '../src/game/rng';
import { createTerrain } from '../src/game/grid';
import {
  LYNX_META as META,
} from '../src/game/meta';
import {
  chooseGoal, responseCurve, scoreConsiderations, scorePredator, scoreRabbit,
  clamp01,
} from '../src/game/utility';
import {
  createSim, stepSim, forceGoal, getEntity, setNeed, WORLD_SPEC, FIXED_DT,
  aliveEntities,
} from '../src/game/sim';
import { snapshotHash, snapshotSim } from '../src/game/snapshot';
import { BenchController } from '../src/game/bench';

describe('animation frame rules (data driven from v0.48 meta)', () => {
  it('walks 16 frames over 2.0 tiles; 16 frames over 3.0 for run; stalk 2.0', () => {
    expect(META.timing.walk.tilesPerCycle).toBe(2.0);
    expect(frameFor(META, 'walk', { elapsed: 0, distance: 0, progress: 0 })).toBe(0);
    expect(frameFor(META, 'walk', { elapsed: 0, distance: 0.125, progress: 0 })).toBe(1);
    expect(frameFor(META, 'walk', { elapsed: 0, distance: 0.999, progress: 0 })).toBe(7);
    expect(frameFor(META, 'walk', { elapsed: 0, distance: 1.0, progress: 0 })).toBe(8);
    expect(frameFor(META, 'walk', { elapsed: 0, distance: 2.0, progress: 0 })).toBe(0);
    expect(frameFor(META, 'walk', { elapsed: 0, distance: 3.2, progress: 0 })).toBe(9); // 3.2/2*16=25.6 → 9
    expect(frameFor(META, 'run', { elapsed: 0, distance: 1.5, progress: 0 })).toBe(8);
    expect(frameFor(META, 'stalk', { elapsed: 0, distance: 1.0, progress: 0 })).toBe(8);
  });

  it('pounce / fight_lunge are one-shot: flat 16-frame progress, clamped at 15', () => {
    expect(frameFor(META, 'pounce', { elapsed: 0, distance: 0, progress: 0 })).toBe(0);
    expect(frameFor(META, 'pounce', { elapsed: 0, distance: 0, progress: 0.5 })).toBe(8);
    expect(frameFor(META, 'pounce', { elapsed: 0, distance: 0, progress: 0.999 })).toBe(15);
    expect(frameFor(META, 'pounce', { elapsed: 0, distance: 0, progress: 1 })).toBe(15);
    expect(frameFor(META, 'fight_lunge', { elapsed: 0, distance: 0, progress: 0.5 })).toBe(8);
  });

  it('fixed fps loops follow floor(elapsed × fps) % 16 and stay in range', () => {
    expect(frameFor(META, 'eat', { elapsed: 0.25, distance: 0, progress: 0 })).toBe(Math.floor(0.25 * 9.5));
    expect(frameFor(META, 'eat', { elapsed: 1.0, distance: 0, progress: 0 })).toBe(Math.floor(1.0 * 9.5));
    expect(frameFor(META, 'idle', { elapsed: 3.3, distance: 0, progress: 0 })).toBe(Math.floor(3.3 * 5) % 16);
    expect(frameFor(META, 'doze', { elapsed: 3.3, distance: 0, progress: 0 })).toBe(Math.floor(3.3 * 3.125) % 16);
    expect(frameFor(META, 'rest', { elapsed: 2.0, distance: 0, progress: 0 })).toBe(Math.floor(2.0 * 3.2));
    for (const mode of ACTION_ORDER) {
      for (const t of [0, 0.3, 1.7, 9.9]) {
        const f = frameFor(META, mode, { elapsed: t, distance: t * 2.46, progress: clamp01(t / 0.55) });
        expect(f).toBeGreaterThanOrEqual(0);
        expect(f).toBeLessThan(16);
      }
    }
  });
});

describe('deterministic PRNG', () => {
  it('same seed -> same stream; state snapshot restores exactly', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    for (let i = 0; i < 20; i++) expect(a.next()).toBe(b.next());
    const st = a.snapshot();
    const n1 = [a.next(), a.next()];
    a.restore(st);
    expect([a.next(), a.next()]).toEqual(n1);
    expect(new Rng(1).next()).not.toBe(new Rng(2).next());
    expect(fnv1a('hello')).toBe('4f9f2cab');
  });
});

describe('A* pathfinding around the pond', () => {
  const terrain = createTerrain(WORLD_SPEC);

  it('finds a walkable path from left of pond to right of pond', () => {
    const path = terrain.findPath({ x: 6, y: 18 }, { x: 31, y: 18 });
    expect(path.length).toBeGreaterThan(10);
    for (const p of path) expect(terrain.isWalkable(p.x, p.y)).toBe(true);
    // no node inside the pond
    for (const p of path) {
      const dx = (p.x - WORLD_SPEC.pond.cx) / WORLD_SPEC.pond.rx;
      const dy = (p.y - WORLD_SPEC.pond.cy) / WORLD_SPEC.pond.ry;
      expect(dx * dx + dy * dy).toBeGreaterThan(1);
    }
    // detour: path length is longer than a direct straight line
    const last = path[path.length - 1];
    expect(last.x).toBeCloseTo(31, 4);
    expect(last.y).toBeCloseTo(18, 4);
  });

  it('snaps blocked endpoints to walkable tiles and handles identical tiles', () => {
    const snap = terrain.nearestWalkable(18, 18); // pond centre
    expect(terrain.isWalkable(snap.x, snap.y)).toBe(true);
    const path = terrain.findPath({ x: 18, y: 18 }, { x: 30, y: 18 });
    expect(path.length).toBeGreaterThan(0);
    expect(terrain.isWalkable(path[0].x, path[0].y)).toBe(true);
    expect(terrain.findPath({ x: 4.2, y: 4.2 }, { x: 4.2, y: 4.2 }).length).toBe(1);
  });
});

describe('utility AI (IAUS-inspired)', () => {
  it('response curves clamp to 0..1 and apply gain', () => {
    for (const c of ['linear', 'quadratic', 'inverseQuadratic', 'smoothstep', 'logistic'] as const) {
      expect(responseCurve(0, c)).toBeGreaterThanOrEqual(0);
      expect(responseCurve(1, c)).toBeLessThanOrEqual(1);
      expect(responseCurve(-2, c)).toBe(responseCurve(0, c));
      expect(responseCurve(5, c)).toBe(responseCurve(1, c));
    }
    expect(responseCurve(0.5, 'quadratic')).toBeCloseTo(0.25);
    expect(scoreConsiderations([{ value: 0.5, curve: 'linear' }, { value: 0.5, curve: 'linear' }])).toBeCloseTo(0.25);
  });

  it('hungry rabbit chooses forage; threatened rabbit chooses flee', () => {
    const rules = { eatAt: 66, drinkAt: 60, huntAt: 80 };
    const hungry = scoreRabbit({ needs: { energy: 20, water: 95, health: 100, stress: 0, stamina: 100 }, threat: 0, preyAvailable: false, rules, canRest: false, currentGoal: null, age: 500 });
    expect(
      hungry.slice().sort((a, b) => b.score - a.score)[0].goal,
    ).toBe('forage');
    const scared = scoreRabbit({ needs: { energy: 20, water: 95, health: 100, stress: 0, stamina: 100 }, threat: 0.9, preyAvailable: false, rules, canRest: false, currentGoal: null, age: 500 });
    expect(scared.slice().sort((a, b) => b.score - a.score)[0].goal).toBe('flee');
  });

  it('hungry predator hunts only when prey is available; rest is gated by canRest', () => {
    const rules = { eatAt: 66, drinkAt: 60, huntAt: 80 };
    const hungry = { energy: 20, water: 95, health: 100, stress: 0, stamina: 100 };
    const hunt = scorePredator({ needs: hungry, threat: 0, preyAvailable: true, rules, canRest: false });
    expect(hunt.slice().sort((a, b) => b.score - a.score)[0].goal).toBe('hunt');
    const noPrey = scorePredator({ needs: hungry, threat: 0, preyAvailable: false, rules, canRest: false });
    expect(noPrey.slice().sort((a, b) => b.score - a.score)[0].goal).not.toBe('hunt');
    const rest = scoreRabbit({ needs: { energy: 90, water: 90, health: 100, stress: 0, stamina: 100 }, threat: 0, preyAvailable: false, rules, canRest: true, currentGoal: 'wander', age: 500 });
    expect(rest.slice().sort((a, b) => b.score - a.score)[0].goal).toBe('rest');
  });

  it('hysteresis keeps the current goal when scores are close (anti-flapping)', () => {
    const opts = [
      { goal: 'wander' as const, score: 0.50 },
      { goal: 'forage' as const, score: 0.57 },
    ];
    expect(chooseGoal(opts, 'wander', 0.12).goal).toBe('wander');
    expect(chooseGoal(opts, 'wander', 0.05).goal).toBe('forage');
    expect(chooseGoal(opts, null, 0.12).goal).toBe('forage');
  });
});

describe('deterministic simulation core', () => {
  it('same seed + same ticks -> identical snapshot hash; seeds differ', () => {
    const a = createSim(20261221);
    const b = createSim(20261221);
    for (let i = 0; i < 480; i++) { stepSim(a, FIXED_DT); stepSim(b, FIXED_DT); }
    expect(snapshotHash(a)).toBe(snapshotHash(b));
    expect(snapshotHash(a)).toHaveLength(8);
    const c = createSim(7);
    for (let i = 0; i < 480; i++) stepSim(c, FIXED_DT);
    expect(snapshotHash(c)).not.toBe(snapshotHash(a));
  });

  it('needs decay and animals act; snapshot is JSON-serialisable', () => {
    const sim = createSim(42);
    const before = getEntity(sim, 'rabbit-1')!.needs.energy;
    for (let i = 0; i < 240; i++) stepSim(sim, FIXED_DT);
    expect(getEntity(sim, 'rabbit-1')!.needs.energy).toBeLessThan(before);
    const snap = snapshotSim(sim);
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
    expect(snap.entities.length).toBeGreaterThan(0);
    expect(snap.tick).toBe(240);
    expect(sim.events.length).toBeGreaterThan(0);
  });

  it('lynx hunt via behaviour tree: stalking → one-shot pounce 0..15 → kill → carcass feeding → rabbit removed', () => {
    const sim = createSim(20261221);
    const lynx = getEntity(sim, 'lynx')!;
    const rabbit = getEntity(sim, 'rabbit-1')!;
    lynx.x = rabbit.x - 2.0; lynx.y = rabbit.y; // inside strike range (2.2)
    setNeed(sim, 'lynx', 'energy', 15);
    setNeed(sim, 'lynx', 'water', 95);
    setNeed(sim, 'rabbit-1', 'energy', 95);
    setNeed(sim, 'rabbit-1', 'water', 95);
    forceGoal(sim, 'lynx', 'hunt');
    const seenPounce: number[] = [];
    let sawKill = false;
    let sawEat = false;
    for (let i = 0; i < 60 * 8; i++) {
      stepSim(sim, FIXED_DT);
      const e = getEntity(sim, 'lynx');
      if (!e) break;
      if (e.anim.mode === 'pounce') seenPounce.push(e.anim.frame);
      if (e.anim.mode === 'eat') sawEat = true;
      if (sim.events.some((ev) => ev.kind === 'kill')) sawKill = true;
      if (sawKill && sawEat && e.brain.goal === 'idle') break;
    }
    expect(sawKill).toBe(true);
    expect(sawEat).toBe(true);
    expect(seenPounce.length).toBeGreaterThan(4);
    expect(seenPounce[0]).toBeGreaterThanOrEqual(0);
    expect(Math.max(...seenPounce)).toBe(15);
    for (let i = 1; i < seenPounce.length; i++) expect(seenPounce[i]).toBeGreaterThanOrEqual(seenPounce[i - 1]);
    expect(getEntity(sim, 'rabbit-1')).toBeUndefined();
    expect(aliveEntities(sim).some((e) => e.id === 'rabbit-1')).toBe(false);
    expect(getEntity(sim, 'lynx')!.needs.energy).toBeGreaterThan(50);
  });

  it('stalking moves toward prey and uses distance-driven frames', () => {
    const sim = createSim(99);
    const lynx = getEntity(sim, 'lynx')!;
    const rabbit = getEntity(sim, 'rabbit-3')!;
    lynx.x = rabbit.x - 6; lynx.y = rabbit.y;
    setNeed(sim, 'lynx', 'energy', 20);
    setNeed(sim, 'lynx', 'water', 95);
    setNeed(sim, 'rabbit-3', 'energy', 95); setNeed(sim, 'rabbit-3', 'water', 95);
    const startX = lynx.x;
    forceGoal(sim, 'lynx', 'hunt');
    let stalkFrames = new Set<number>();
    for (let i = 0; i < 120; i++) {
      stepSim(sim, FIXED_DT);
      const e = getEntity(sim, 'lynx')!;
      if (e.anim.mode === 'stalk') stalkFrames.add(e.anim.frame);
    }
    expect(getEntity(sim, 'lynx')!.x).toBeGreaterThan(startX);
    expect(stalkFrames.size).toBeGreaterThan(1);
    // frames still respect the distance rule
    const e = getEntity(sim, 'lynx')!;
    if (e.anim.mode === 'stalk') {
      expect(e.anim.frame).toBe(frameFor(META, 'stalk', { elapsed: e.anim.elapsed, distance: e.anim.distance, progress: 0 }));
    }
  });
});

describe('bench controller (18 modes)', () => {
  it('distance modes use distance-driven frames and real displacement', () => {
    const b = new BenchController();
    expect(b.setMode('walk')).toBe(true);
    expect(b.frame().frame).toBe(0);
    b.update(0.125 / 2.46);
    expect(b.frame().walked).toBeCloseTo(0.125, 4);
    expect(b.frame().frame).toBe(1);
    b.update(2.6);
    expect(b.frame().x).toBeGreaterThan(0);
    expect(b.frame().frame).toBeGreaterThanOrEqual(0);
    expect(b.setMode('run')).toBe(true);
    b.update(1.4);
    expect(b.frame().walked).toBeCloseTo(6.4, 2);
    expect(b.setMode('stalk')).toBe(true);
    b.update(3.2);
    expect(b.frame().walked).toBeCloseTo(2.0, 2);
    expect(b.frame().frame).toBe(0);
  });

  it('pounce and fight_lunge play once then fall back to idle (never loop frame 0)', () => {
    for (const mode of ['pounce', 'fight_lunge'] as const) {
      const b = new BenchController();
      expect(b.setMode(mode)).toBe(true);
      const seconds = LYNX_META.timing[mode].seconds ?? 0.5;
      const frames: number[] = [];
      for (let t = 0; t < seconds * 0.98; t += 0.01) {
        frames.push(b.frame().frame);
        b.update(0.01);
      }
      expect(Math.max(...frames)).toBeGreaterThanOrEqual(14);
      for (let i = 1; i < frames.length; i++) expect(frames[i]).toBeGreaterThanOrEqual(frames[i - 1]);
      b.update(0.05);
      expect(b.mode).toBe('idle');
      expect(b.frame().mode).toBe('idle');
    }
  });

  it('auto cycle: idle → walk → idle → run → idle, then loops', () => {
    const b = new BenchController();
    expect(b.frame().mode).toBe('idle');
    b.update(2.05);
    expect(b.frame().mode).toBe('walk');
    b.update(2.6);
    expect(b.frame().mode).toBe('idle');
    b.update(0.5);
    expect(b.frame().mode).toBe('run');
    b.update(1.4);
    expect(b.frame().mode).toBe('idle');
    b.update(1.8);
    expect(b.frame().mode).toBe('idle');
    expect(b.autoT).toBeLessThan(0.06);
  });

  it('unknown mode / nurse mode is rejected', () => {
    const b = new BenchController();
    expect(b.setMode('nurse' as never)).toBe(false);
    expect(b.setMode('auto')).toBe(true);
  });
});
