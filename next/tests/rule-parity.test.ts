/**
 * L1 primitive parity between the old EcoWorld rules and the new prototype.
 * Only primitives that have actually been ported / kept are asserted equal;
 * everything else is tracked in docs/RULE_MAPPING.md (status + known differences).
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { BenchController } from '../src/game/bench';
import { LYNX_META } from '../src/game/meta';
import { Rng } from '../src/game/rng';
import { FIXED_DT } from '../src/game/sim';
import {
  LEGACY_TRAITS, GAME_DAY_SECONDS, DAY_START_MINUTES, THREAT_TIME, SUBMIT_TIME,
  THREAT_COOLDOWN, SUBMIT_AVOID_TIME, gameClockMinutes, formatGameClock, gamePhaseOf,
  isNightAt, windAt, dayLightOf, dayOf, stageOf, stageKeyOf, stageNoun, isRestWindow,
} from '../src/game/legacy';

const require = createRequire(import.meta.url);
const E = require('../../js/eco.js');

describe('old ↔ new primitive parity (only what has actually been ported)', () => {
  it('fixed simulation step: old DT = new FIXED_DT = 1/60s', () => {
    expect(E.DT).toBe(1 / 60);
    expect(FIXED_DT).toBe(E.DT);
  });

  it('Mulberry32 PRNG stream is bit-for-bit identical to the old engine', () => {
    for (const seed of [1, 7, 42, 20261221, 0xffffffff]) {
      const old = E.mulberry32(seed);
      const now = new Rng(seed);
      for (let i = 0; i < 24; i++) expect(now.next(), `seed ${seed} #${i}`).toBe(old());
    }
  });

  it('fox pounce duration 0.55s is kept in the new pounce timing metadata', () => {
    expect(E.TRAITS.vulpes_vulpes.pounceTime).toBe(0.55);
    expect(LYNX_META.timing.pounce.seconds).toBe(0.55);
    expect(LYNX_META.timing.pounce.kind).toBe('oneShot');
    expect(LYNX_META.timing.fight_lunge.kind).toBe('oneShot');
  });

  it('new one-shot bench ends at the same 0.55s boundary, then returns to idle', () => {
    const b = new BenchController();
    expect(b.setMode('pounce')).toBe(true);
    b.update(0.549);
    expect(b.mode).toBe('pounce');
    b.update(0.002);
    expect(b.mode).toBe('idle');
  });

  it('old game day length / rest and threat constants remain the reference (not yet ported)', () => {
    // These are documented in RULE_MAPPING.md as NOT YET ported; pinning them
    // here makes accidental reference changes visible before the port starts.
    expect(E.GAME_DAY_SECONDS).toBe(600);
    expect(E.THREAT_TIME).toBe(1.4);
    expect(E.SUBMIT_TIME).toBe(2.2);
    expect(E.THREAT_COOLDOWN).toBe(4.0);
    expect(E.SUBMIT_AVOID_TIME).toBe(7.0);
    expect(E.TRAITS.lepus_capensis.fleeRadius).toBe(6.2);
    expect(E.TRAITS.lepus_capensis.alarmRadius).toBe(7.0);
  });
});

describe('old ↔ new legacy reference helpers (time / clock / stage / weather)', () => {
  it('legacy trait tables are exact copies of old TRAITS (all three species, every field)', () => {
    expect(JSON.parse(JSON.stringify(LEGACY_TRAITS))).toEqual(JSON.parse(JSON.stringify(E.TRAITS)));
    expect(GAME_DAY_SECONDS).toBe(E.GAME_DAY_SECONDS);
    expect(DAY_START_MINUTES).toBe(360);
    expect([THREAT_TIME, SUBMIT_TIME, THREAT_COOLDOWN, SUBMIT_AVOID_TIME]).toEqual([E.THREAT_TIME, E.SUBMIT_TIME, E.THREAT_COOLDOWN, E.SUBMIT_AVOID_TIME]);
  });

  it('clock / phase / night / dayOf match old engine for a dense grid of times', () => {
    const times = [-1200, -601, -600, -1, 0, 0.5, 1, 7.3, 30, 60, 240, 270, 300, 330, 390, 420, 510, 600, 660, 720, 840, 900, 990, 1020, 1080, 1110, 1170, 1200, 1320, 1440, 1500, 3000, 20261221];
    for (const t of times) {
      expect(gameClockMinutes(t), 'clock ' + t).toBe(E.gameClockMinutes(t));
      expect(formatGameClock(t), 'format ' + t).toBe(E.formatGameClock(t));
      expect(gamePhaseOf(t), 'phase ' + t).toEqual(E.gamePhaseOf(t));
      expect(isNightAt(t), 'night ' + t).toBe(E.isNightAt(t));
      expect(dayOf(t), 'day ' + t).toBe(E.dayOf(t));
    }
  });

  it('wind / daylight curves match old engine (same formulas)', () => {
    for (const t of [0, 1.7, 30, 60, 123.4, 240, 500, 600, 900, 1020, 1440, 3000, 20261221]) {
      expect(windAt(t)).toEqual(E.windAt(t));
      expect(dayLightOf(t)).toEqual(E.dayLightOf(t));
    }
  });

  it('stageOf / stageKeyOf / stageNoun match old engine around all maturity boundaries', () => {
    for (const sp of ['lepus_capensis', 'vulpes_vulpes', 'canis_lupus'] as const) {
      const m = E.TRAITS[sp].mature;
      for (const age of [0, 1, m * 0.25 - 0.01, m * 0.25, m * 0.5 - 0.01, m * 0.5, m - 0.01, m, m + 1, 2000, 3600]) {
        expect(stageOf(age, sp), `${sp} stage @${age}`).toBe(E.stageOf(age, sp));
        expect(stageKeyOf(age, sp), `${sp} key @${age}`).toBe(E.stageKeyOf(age, sp));
        expect(stageNoun(sp, stageOf(age, sp)), `${sp} noun @${age}`).toBe(E.stageNoun(sp, E.stageOf(age, sp)));
      }
    }
  });

  it('rest window matches old _restWindow across species/time/energy (incl. wolf dusk energy gate)', () => {
    for (const sp of ['lepus_capensis', 'vulpes_vulpes', 'canis_lupus'] as const) {
      const oldSp = sp === 'lepus_capensis' ? 'lepus_capensis' : sp === 'vulpes_vulpes' ? 'vulpes_vulpes' : 'canis_lupus';
      for (const t of [0, 180, 300, 360, 600, 1000, 1020, 1079, 1080, 1100, 1169, 1170, 1500, 3000]) {
        for (const energy of [20, 55, 87.9, 88, 95]) {
          const oldVal = E.EcoWorld.prototype._restWindow.call({ time: t }, { species: oldSp, energy });
          expect(isRestWindow(sp, t, energy), `${sp} t=${t} e=${energy}`).toBe(oldVal);
        }
      }
    }
  });
});
