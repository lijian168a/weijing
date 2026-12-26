/** M1.3e/M2d discovery gallery derivation (all 8 now observable; mother/play hints note guard/nurse still pending). */
import { describe, expect, it } from 'vitest';
import { DISCOVERY_DEFS, DISCOVERY_PREREQS, deriveDiscoveries } from '../src/game/discoveries';
import type { SimEvent } from '../src/game/sim';

const ev = (kind: SimEvent['kind'], text: string): SimEvent => ({ id: 1, t: 1, kind, text });

describe('M1.3e · discoveries', () => {
  it('defines 8 old ids; mother/play are observable (mother hint includes follow/guard/nurse)', () => {
    expect(DISCOVERY_DEFS.length).toBe(8);
    expect(DISCOVERY_DEFS.every((d) => d.available)).toBe(true);
    expect(DISCOVERY_DEFS.find((d) => d.id === 'mother')?.hint).toContain('伏下授乳');
    expect(DISCOVERY_DEFS.find((d) => d.id === 'play')?.available).toBe(true);
  });

  it('derives all 8 ids from events+stats (mother via follow, play via play event); empty stays empty', () => {
    expect([...deriveDiscoveries([], {})]).toEqual([]);
    const set = deriveDiscoveries([
      ev('alarm', '一只草兔发现了赤狐，跳脚报警'), ev('hunt', '赤狐 发现草兔，开始潜行追踪'), ev('pounce', '赤狐 扑击！'),
      ev('pack', '两只狼一前一后围了上去'), ev('threat', '两只掠食者都压低了身子，谁也不肯让出这具猎物。'),
      ev('rank', '年轻的狼低下头、退到一旁'), ev('follow', '草兔 #4 小跑着跟上母兔，一步也不肯落下。'),
      ev('play', '两只幼兔互相追逐着蹦了起来，在草地上打了个滚。'),
    ], {});
    expect([...set].sort()).toEqual(['alarm', 'contest', 'fox-pounce', 'fox-stalk', 'mother', 'play', 'rank', 'wolf-pack']);
    // contest is gated behind fox-pounce→fox-stalk in old v0.16 chain; robs alone unlocks only alarm + wolf-pack
    expect([...deriveDiscoveries([], { packHunts: 1, robs: 1, alarms: 1 })].sort()).toEqual(['alarm', 'wolf-pack']);
    expect([...deriveDiscoveries([ev('guard', '母兔挡在了前面')], {})]).toEqual(['mother']);
    expect([...deriveDiscoveries([ev('nurse', '母兔伏下身子')], {})]).toEqual(['mother']);
  });

  it('old v0.16 prerequisite chains: pounce needs stalk; contest needs pounce; rank needs contest; play needs mother', () => {
    const ch = (a: string, b: string) => [ev(a as any, b)];
    const onlyPounce = deriveDiscoveries([ev('pounce', '赤狐 扑击！')], {});
    expect(onlyPounce.has('fox-pounce')).toBe(false);
    expect([...deriveDiscoveries([ev('hunt', '赤狐 发现草兔，开始潜行追踪'), ev('pounce', '赤狐 扑击！')], {})].sort()).toEqual(['fox-pounce', 'fox-stalk']);
    expect(deriveDiscoveries([ev('pounce', '赤狐 扑击！'), ev('threat', '谁也不肯让出这具猎物')], {}).has('contest')).toBe(false);
    expect(deriveDiscoveries([ev('play', '两只幼兔打了个滚')], {}).has('play')).toBe(false);
    expect([...deriveDiscoveries([ev('follow', '幼兔跟上母兔'), ev('play', '两只幼兔打了个滚')], {})].sort()).toEqual(['mother', 'play']);
    expect(DISCOVERY_PREREQS.rank).toEqual(['contest']);
    expect(DISCOVERY_PREREQS.contest).toEqual(['fox-pounce']);
    expect(DISCOVERY_PREREQS['fox-pounce']).toEqual(['fox-stalk']);
    expect(DISCOVERY_PREREQS.play).toEqual(['mother']);
  });
});
