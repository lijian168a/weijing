/**
 * L0 / L2 baseline: freeze what the CURRENT Weijing rules do on two fixed scenarios.
 *
 * The fixture is produced from `projects/weijing/js/eco.js @ 1ba4d39` (the current
 * old engine) by `node tools/gen-rule-golden.cjs`. It is the reference that any
 * Utility-AI / behaviour-tree port has to match or explicitly account for.
 *
 * If this test fails, the old engine or the scenario harness changed. Do not
 * "update the fixture" unless you are intentionally changing the reference rules.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cases = require('../tools/old-rule-cases.cjs');
const golden = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/old-rule-golden.json', import.meta.url)), 'utf8'));

describe('old-rule characterization (frozen reference @ 1ba4d39)', () => {
  it('reproduces the golden fixture byte-for-byte (deterministic scenarios)', () => {
    const now = cases.runAll();
    expect(now).toEqual(golden);
  });

  it('scenario A covers a broad rule mixture: alarm, pack hunt, pounce, kill, feed, steal, rest, mother guard', () => {
    const ev = golden.scenarios[0].result.eventTypes;
    for (const key of ['alarm', 'pack', 'stalk', 'pounce', 'catch', 'death', 'eat', 'feed', 'steal', 'rest', 'guard', 'threat', 'warded']) {
      expect(ev[key], 'missing old-rule event: ' + key).toBeGreaterThan(0);
    }
    expect(golden.scenarios[0].result.discoveries).toEqual(expect.arrayContaining(['alarm', 'mother', 'fox-stalk', 'fox-pounce', 'wolf-pack', 'contest']));
  });

  it('scenario B covers the wolf/fox duel + territory rules (threat → standoff → lunge → hit → fight-end)', () => {
    const ev = golden.scenarios[1].result.eventTypes;
    for (const key of ['alarm', 'wolf-core', 'threat', 'standoff', 'lunge', 'hit', 'fight-end']) {
      expect(ev[key], 'missing duel event: ' + key).toBeGreaterThan(0);
    }
  });

  it('controlled scenarios cover rabbit daily (eat/rest) and a fox hunt with misses (alarm/stalk/pounce/catch)', () => {
    const daily = golden.scenarios[2].result;
    expect(daily.eventTypes.eat).toBeGreaterThan(0);
    expect(daily.eventTypes.rest).toBeGreaterThan(0);
    expect(daily.stats.dayRests).toBeGreaterThan(0);
    expect(daily.counts).toEqual({ lepus_capensis: 3, vulpes_vulpes: 0, canis_lupus: 0 });
    const hunt = golden.scenarios[3].result;
    for (const key of ['alarm', 'stalk', 'pounce', 'miss', 'catch', 'death', 'feed']) {
      expect(hunt.eventTypes[key], 'missing fox-hunt event: ' + key).toBeGreaterThan(0);
    }
    expect(hunt.counts).toEqual({ lepus_capensis: 2, vulpes_vulpes: 1, canis_lupus: 0 });
    expect(hunt.discoveries).toEqual(expect.arrayContaining(['alarm', 'fox-stalk', 'fox-pounce']));
  });

  it('snapshot hash is stable across two independent runs (same seed + same ticks)', () => {
    const a = cases.runFengqiDefault();
    const b = cases.runFengqiDefault();
    expect(a.snapshotHash).toBe(b.snapshotHash);
    expect(a.snapshotHash).toHaveLength(16);
    expect(a.snapshotHash).toBe(golden.scenarios[0].result.snapshotHash);
  });
});
