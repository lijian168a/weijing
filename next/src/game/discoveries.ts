/**
 * M1.3e · discovery gallery (derived from real next-sim events/stats).
 * 6 ids were observable first; M2d adds birth/young-follow/play → mother & play become observable.
 * M2e adds mother guard (intercept) + nurse (3.2s crouch) → mother hint covers all three; jump/guard/nurse events unlock mother.
 */
import type { SimEvent } from './sim';

export interface DiscoveryDef { id: string; name: string; hint: string; available: boolean }
export const DISCOVERY_DEFS: DiscoveryDef[] = [
  { id: 'alarm', name: '第一声警报', hint: '草兔发现狐或狼靠近，跳脚报警。', available: true },
  { id: 'mother', name: '母兔带崽', hint: '看幼兔跟上母兔、母兔挡在幼兔前、或伏下授乳。', available: true },
  { id: 'fox-stalk', name: '潜行者', hint: '赤狐压低身体，开始潜行追踪草兔。', available: true },
  { id: 'fox-pounce', name: '一线之间', hint: '赤狐朝草兔扑上去（扑中、扑空都算）。', available: true },
  { id: 'wolf-pack', name: '双狼围猎', hint: '两只狼一前一后围向同一只草兔。', available: true },
  { id: 'contest', name: '争食者', hint: '狼和赤狐抢同一具猎物（护食/抢食/偷吃都算）。', available: true },
  { id: 'play', name: '幼兔的午后', hint: '两只幼兔在草地上互相追逐、打了个滚。', available: true },
  { id: 'rank', name: '头狼先吃', hint: '两只狼同挤一具猎物时，头狼低吼、年轻的狼退让。', available: true },
];

type StatsLike = Partial<Record<string, number>>;

/** old v0.16 discovery chains: 潜行者→一线之间→争食者→头狼先吃；母兔带崽→幼兔的午后 */
export const DISCOVERY_PREREQS: Record<string, string[]> = {
  'fox-pounce': ['fox-stalk'], contest: ['fox-pounce'], rank: ['contest'], play: ['mother'],
};

/** Derive observed discoveries from the current sim events/stats (events are last ≤60 in next Sim). */
export function deriveDiscoveries(events: SimEvent[], stats: StatsLike): Set<string> {
  const out = new Set<string>();
  if ((stats.alarms ?? 0) > 0) out.add('alarm');
  if ((stats.packHunts ?? 0) > 0) out.add('wolf-pack');
  if ((stats.ranks ?? 0) > 0) out.add('rank');
  if (((stats.robs ?? 0) + (stats.steals ?? 0)) > 0) out.add('contest');
  for (const ev of events) {
    if (ev.kind === 'alarm') out.add('alarm');
    if (ev.kind === 'pack') out.add('wolf-pack');
    if (ev.kind === 'rank') out.add('rank');
    if (ev.kind === 'rob' || ev.kind === 'steal') out.add('contest');
    if (ev.kind === 'hunt' && ev.text.includes('赤狐')) out.add('fox-stalk');
    if (ev.kind === 'pounce' && ev.text.includes('赤狐')) out.add('fox-pounce');
    if (ev.kind === 'threat' && ev.text.includes('谁也不肯让出这具猎物')) out.add('contest');
    if (ev.kind === 'follow' || ev.kind === 'guard' || ev.kind === 'nurse' || (ev.kind === 'threat' && ev.text.includes('母兔压低身子'))) out.add('mother');
    if (ev.kind === 'play') out.add('play');
  }
  // apply old v0.16 prerequisites (definition order guarantees prereq-before-dependent)
  const chained = new Set<string>();
  for (const d of DISCOVERY_DEFS) {
    if (!out.has(d.id)) continue;
    if ((DISCOVERY_PREREQS[d.id] ?? []).every((p) => chained.has(p))) chained.add(d.id);
  }
  return chained;
}
