import { fnv1a } from './rng';
import type { Sim } from './sim';

const r = (v: number, digits = 6): number => Number(v.toFixed(digits));

/**
 * Deterministic, plain-JSON snapshot of the whole simulation.
 * Same seed + same tick count → byte-identical snapshot hash.
 * This is the foundation for save files and replay/debug reproduction.
 */
export function snapshotSim(sim: Sim) {
  const entities = Array.from(sim.entities.values())
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => ({
      id: e.id, species: e.species, label: e.label, sex: e.sex, mateId: e.mateId, mateUntil: r(e.mateUntil, 3), motherId: e.motherId, birthCooldown: r(e.birthCooldown, 3), playCooldown: r(e.playCooldown, 3), dustCooldown: r(e.dustCooldown ?? 0, 3), guardCooldown: r(e.guardCooldown, 3), nurseCooldown: r(e.nurseCooldown, 3), howlCooldown: r(e.howlCooldown ?? 0, 3),
      x: r(e.x), y: r(e.y), age: r(e.age, 3), facing: e.facing,
      needs: {
        energy: r(e.needs.energy, 3), water: r(e.needs.water, 3), health: r(e.needs.health, 3),
        stress: r(e.needs.stress, 3), stamina: r(e.needs.stamina, 3),
      },
      restReadyAt: r(e.restReadyAt, 3), eatEventAt: r(e.eatEventAt, 3),
      alertT: r(e.alertT, 3), alarmCooldown: r(e.alarmCooldown, 3), threatId: e.threatId,
      fleeDirX: e.fleeDirX == null ? null : r(e.fleeDirX, 4), fleeDirY: e.fleeDirY == null ? null : r(e.fleeDirY, 4), fleeDirT: r(e.fleeDirT, 3),
      pounceCooldown: r(e.pounceCooldown, 3), pounceHit: e.pounceHit,
      huntT: r(e.huntT, 3), huntRestT: r(e.huntRestT, 3),
      rank: e.rank,
      threatT: r(e.threatT, 3), threatTargetId: e.threatTargetId, threatCooldown: r(e.threatCooldown, 3),
      submitT: r(e.submitT, 3), submitCooldown: r(e.submitCooldown, 3), avoidCarcassUntil: r(e.avoidCarcassUntil, 3),
      homeX: e.homeX == null ? null : r(e.homeX, 3), homeY: e.homeY == null ? null : r(e.homeY, 3),
      wolfWarnId: e.wolfWarnId, wolfWarnAt: r(e.wolfWarnAt, 3), wolfWarnUntil: r(e.wolfWarnUntil, 3),
      wolfCoreCooldown: r(e.wolfCoreCooldown, 3), wolfCoreSayAt: r(e.wolfCoreSayAt, 3), foxWolfSayAt: r(e.foxWolfSayAt, 3),
      boldness: e.boldness, fightWithId: e.fightWithId, fightRole: e.fightRole, fightKind: e.fightKind,
      fightCarcassId: e.fightCarcassId, fightPhase: e.fightPhase, fightT: r(e.fightT, 3),
      fightRound: e.fightRound, fightHits: e.fightHits, fightHitLast: e.fightHitLast, fightCooldown: r(e.fightCooldown, 3),
      fearT: r(e.fearT, 3),
      packUntil: r(e.packUntil, 3), packPreyId: e.packPreyId, packRole: e.packRole,
      packPartnerId: e.packPartnerId, huntPreyId: e.huntPreyId,
      brain: {
        goal: e.brain.goal, score: r(e.brain.score, 4), nextThink: r(e.brain.nextThink, 4),
        targetId: e.brain.targetId,
      },
      act: { kind: e.act.kind, phase: e.act.phase, elapsed: r(e.act.elapsed, 4), duration: r(e.act.duration, 4) },
      anim: { mode: e.anim.mode, elapsed: r(e.anim.elapsed, 4), distance: r(e.anim.distance, 4), progress: r(e.anim.progress, 4), frame: e.anim.frame },
      move: e.move ? { index: e.move.index, active: e.move.active, speed: r(e.move.speed, 4), path: e.move.path.map((p) => [r(p.x), r(p.y)]) } : null,
    }));
  const grass = Array.from(sim.grass.entries()).sort((a, b) => a[0] - b[0]).map(([i, g]) => [i, r(g, 2)]);
  const seeds = sim.seeds.map((sd) => ({ x: r(sd.x, 2), y: r(sd.y, 2), vx: r(sd.vx, 2), vy: r(sd.vy, 2), life: r(sd.life, 3), ttl: r(sd.ttl, 2), src: sd.src }));
  const fires = sim.fires.map((f) => ({ x: f.x, y: f.y, t: r(f.t, 2), max: f.max }));
  const burnt = [...sim.burnt].sort((a, b) => a - b);
  const paintedSand = [...sim.paintedSand].sort((a, b) => a - b);
  const paintedForest = [...sim.paintedForest].sort((a, b) => a - b);
  const ashAge = Array.from(sim.ashAge.entries()).sort((a, b) => a[0] - b[0]).map(([i, a]) => [i, r(a, 2)]);
  const carcasses = sim.carcasses.map((c) => ({
    id: c.id, species: c.species, age: r(c.age, 3), x: r(c.x), y: r(c.y),
    meat: r(c.meat, 3), maxMeat: c.maxMeat, ownerId: c.ownerId, ownerSpecies: c.ownerSpecies,
    robbed: c.robbed, stolen: c.stolen, shared: c.shared, firstEater: c.firstEater,
  }));
  const stats = Object.fromEntries(Object.entries(sim.stats).sort(([a], [b]) => a.localeCompare(b)));
  return { version: 1, seed: sim.seed, tick: sim.tick, time: r(sim.time, 4), rngState: sim.rng.state >>> 0, entities, carcasses, grass, grassRegrowAcc: r(sim.grassRegrowAcc, 4), rainT: r(sim.rainT, 3), seeds, seedAcc: r(sim.seedAcc, 3), seedScan: sim.seedScan, fires, burnt, ashAge, paintedSand, paintedForest, playerSand: sim.playerSand, stats };
}

export function snapshotJson(sim: Sim): string {
  return JSON.stringify(snapshotSim(sim));
}

export function snapshotHash(sim: Sim): string {
  return fnv1a(snapshotJson(sim));
}
