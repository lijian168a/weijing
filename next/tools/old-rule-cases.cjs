#!/usr/bin/env node
/**
 * Characterization harness for the CURRENT Weijing rules (projects/weijing/js/eco.js).
 *
 * These scenarios are the behavioural reference ("what the old rules actually do
 * for a given seed") that any new utility / behaviour-tree port must be compared
 * against. They do not import or depend on the Pixi prototype.
 *
 * Run standalone to write/refresh tests/fixtures/old-rule-golden.json:
 *   node tools/gen-rule-golden.cjs
 */
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const E = require(path.join(__dirname, '..', '..', 'js', 'eco.js'));

function hashSnapshot(snap) {
  return crypto.createHash('sha256').update(JSON.stringify(snap)).digest('hex').slice(0, 16);
}

function countBy(list, keyFn) {
  const out = {};
  for (const item of list) {
    const k = keyFn(item);
    if (k == null) continue;
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function summarize(w, events, marks) {
  const nonZeroStats = Object.fromEntries(Object.entries(w.stats).filter(([, v]) => typeof v === 'number' && v > 0).sort(([a], [b]) => a.localeCompare(b)));
  return {
    seed: w.seed,
    tick: w.tick,
    time: w.time,
    counts: w.counts(),
    intents: countBy(w.animals, (a) => a.intent),
    eventTypes: Object.fromEntries(Object.entries(countBy(events, (e) => e.type)).sort(([a], [b]) => a.localeCompare(b))),
    discoveries: [...new Set(events.map((e) => e.discovery).filter(Boolean))].sort(),
    stats: nonZeroStats,
    marks,
    snapshotHash: hashSnapshot(w.snapshot()),
  };
}

function freshFlat(seed) {
  const w = new E.EcoWorld({ seed, populate: false });
  for (let y = 0; y < w.rows; y++) for (let x = 0; x < w.cols; x++) w.setTile(x, y, E.TILE.GRASS, 80);
  return w;
}

/** A. Default 风栖原野, seed 7, 20s — rich multi-species interaction mixture. */
function runFengqiDefault() {
  const w = new E.EcoWorld({ seed: 7 });
  const events = [];
  const marks = [];
  for (let i = 0; i < 1200; i++) {
    w.step();
    if ((i + 1) % 60 === 0) {
      events.push(...w.drainEvents());
      marks.push({ t: (i + 1) / 60, counts: w.counts() });
    }
  }
  return summarize(w, events, marks);
}

/** B. Flat test arena — controlled 3 rabbits + fox + wolf; exercises wolf/fox duel, alarm, territory. */
function runFlatDuel() {
  const w = freshFlat(42);
  w.playerTouched = true;
  w.spawn('lepus_capensis', 20.5, 16.5, { sex: 'F', age: 500, energy: 78, water: 80 });
  w.spawn('lepus_capensis', 24.5, 18.5, { sex: 'M', age: 520, energy: 80, water: 80 });
  w.spawn('lepus_capensis', 28.5, 14.5, { sex: 'F', age: 500, energy: 80, water: 80 });
  w.spawn('vulpes_vulpes', 32.5, 16.5, { sex: 'M', age: 680, energy: 62, water: 70 });
  w.spawn('canis_lupus', 38.5, 18.5, { sex: 'M', age: 780, energy: 62, water: 70 });
  const events = [];
  const marks = [];
  for (let i = 0; i < 900; i++) {
    w.step();
    if ((i + 1) % 180 === 0) {
      events.push(...w.drainEvents());
      marks.push({ t: (i + 1) / 60, counts: w.counts() });
    }
  }
  events.push(...w.drainEvents());
  return summarize(w, events, marks);
}

/**
 * C. Rabbit daily — flat arena + a small forest patch (cover), 3 adult females,
 * no predators. Exercises eat (graze), rest, dayRests and seed drift.
 */
function runRabbitDaily() {
  const w = freshFlat(101);
  w.playerTouched = true;
  for (let y = 15; y <= 18; y++) for (let x = 24; x <= 27; x++) w.setTile(x, y, E.TILE.FOREST, 70);
  w.spawn('lepus_capensis', 20.5, 16.5, { age: 500, sex: 'F', energy: 72, water: 68 });
  w.spawn('lepus_capensis', 24.5, 18.5, { age: 500, sex: 'F', energy: 68, water: 72 });
  w.spawn('lepus_capensis', 28.5, 14.5, { age: 500, sex: 'F', energy: 76, water: 64 });
  const events = [];
  const marks = [];
  for (let i = 0; i < 1440; i++) {
    w.step();
    if ((i + 1) % 180 === 0) {
      events.push(...w.drainEvents());
      marks.push({ t: (i + 1) / 60, counts: w.counts() });
    }
  }
  events.push(...w.drainEvents());
  return summarize(w, events, marks);
}

/**
 * D. Fox hunt — flat arena, 3 adult rabbits + 1 adult male fox at 35.5,18.5.
 * Seed 233 gives all of: alarm, stalk ×3, pounce ×3, miss ×2, catch ×1,
 * death ×1, feed ×1 (a deterministic hunt-with-misses control).
 */
function runFoxHunt() {
  const w = freshFlat(233);
  w.playerTouched = true;
  w.spawn('lepus_capensis', 30.5, 18.5, { age: 500, sex: 'F', energy: 80, water: 80 });
  w.spawn('lepus_capensis', 31.5, 17.5, { age: 500, sex: 'F', energy: 80, water: 80 });
  w.spawn('lepus_capensis', 34.5, 19.5, { age: 500, sex: 'F', energy: 80, water: 80 });
  w.spawn('vulpes_vulpes', 35.5, 18.5, { sex: 'M', age: 680, energy: 60, water: 75 });
  const events = [];
  const marks = [];
  for (let i = 0; i < 1800; i++) {
    w.step();
    if ((i + 1) % 180 === 0) {
      events.push(...w.drainEvents());
      marks.push({ t: (i + 1) / 60, counts: w.counts() });
    }
  }
  events.push(...w.drainEvents());
  return summarize(w, events, marks);
}

/** Frozen constants + PRNG stream to detect accidental drift in the old rules. */
function primitives() {
  const T = E.TRAITS;
  const rng = E.mulberry32(7);
  return {
    DT: E.DT,
    GAME_DAY_SECONDS: E.GAME_DAY_SECONDS,
    THREAT_TIME: E.THREAT_TIME,
    SUBMIT_TIME: E.SUBMIT_TIME,
    THREAT_COOLDOWN: E.THREAT_COOLDOWN,
    SUBMIT_AVOID_TIME: E.SUBMIT_AVOID_TIME,
    pounceTime: T.vulpes_vulpes.pounceTime,
    pounceChance: T.vulpes_vulpes.pounceChance,
    speeds: {
      rabbit: { speed: T.lepus_capensis.speed, sprint: T.lepus_capensis.sprint, sense: T.lepus_capensis.sense, fleeRadius: T.lepus_capensis.fleeRadius, alarmRadius: T.lepus_capensis.alarmRadius },
      fox: { speed: T.vulpes_vulpes.speed, stalkSpeed: T.vulpes_vulpes.stalkSpeed, sprint: T.vulpes_vulpes.sprint, sense: T.vulpes_vulpes.sense },
      wolf: { speed: T.canis_lupus.speed, sprint: T.canis_lupus.sprint, sense: T.canis_lupus.sense },
    },
    mature: { rabbit: T.lepus_capensis.mature, fox: T.vulpes_vulpes.mature, wolf: T.canis_lupus.mature },
    prng7: Array.from({ length: 8 }, () => rng()),
    discoveryIds: E.DISCOVERIES.map((d) => d.id),
  };
}

function runAll() {
  return {
    version: 1,
    engine: 'projects/weijing/js/eco.js @ 1ba4d39',
    referenceDate: '2026-12-21',
    primitives: primitives(),
    scenarios: [
      { id: 'fengqi-seed7-20s', description: '默认风栖原野 seed 7; 1200 steps; 60Hz', result: runFengqiDefault() },
      { id: 'flat-duel-seed42-15s', description: '平地 3 兔 + 狐 + 狼; seed 42; 900 steps; 60Hz', result: runFlatDuel() },
      { id: 'rabbit-daily-seed101-24s', description: '平地 + 4×4 密林遮蔽；3 只成年母兔；seed 101；1440 steps；无捕食者', result: runRabbitDaily() },
      { id: 'fox-hunt-seed233-30s', description: '平地 3 兔 + 1 狐（35.5,18.5）；seed 233；1800 steps', result: runFoxHunt() },
    ],
  };
}

module.exports = { E, runAll, runFengqiDefault, runFlatDuel, primitives, summarize, hashSnapshot };
