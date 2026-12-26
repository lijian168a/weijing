import './style.css';
import { BenchController, benchActionsFor, benchMetaFor, type BenchFrame, type BenchMode, type BenchSpecies, type BenchStage } from './game/bench';
import type { ActionMode } from './game/animation';
import { cycleSecondsFor } from './game/animation';
import { ACTION_LABELS, ACTION_ORDER, LYNX_META } from './game/meta';
import { CUB_META, isLynxCub } from './game/cub';
import { WOLF_ADULT_META, WOLF_CUB_META, isWolfCub } from './game/wolf';
import { GROWTH_MAX, growthDisplay, growthOfEntity, matureAgeOf } from './game/growth';
import {
  FIXED_DT, aliveEntities, createSim, forceGoal, getEntity, setNeed, stageOfEntity, stepSim, startRain, stopRain, igniteNear, paintSand, paintForest, eraseAt,
  type Entity, type Sim,
} from './game/sim';
import { formatGameClock, gamePhaseOf } from './game/legacy';
import { PLAYBACK_SCALE, SEASON_DAYS, SEASON_SECONDS, REAL_MINUTES_PER_GAME_DAY, formatSeason, seasonOf } from './game/season';
import { snapshotHash } from './game/snapshot';
import { SPECIES, type SpeciesId } from './game/species';
import type { Goal } from './game/utility';
import { TILE as TILE_PX } from './render/camera';
import { saveSim, restoreSim, saveSlot, loadSlot, listSlotMeta, parseSaveText, saveAuto, loadAuto, clearSlot, SAVE_SLOTS } from './game/save';
import { importLegacyText } from './game/legacy-save';
import { spawnAnimal } from './game/sim';
import { DISCOVERY_DEFS, deriveDiscoveries } from './game/discoveries';
import { BENCH_ANCHOR, StageRenderer, type RenderOptions } from './render/stage';

type View = 'eco' | 'bench';
const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed')) || 20261221;
// Default entry is now the real 320×200 呼伦贝尔 world; ?scenario=demo keeps the 60×36 lab arena for tests/bench.
const rawScenario = params.get('scenario');
const ENTRY = params.get('entry') === '1';
const SCENARIO = rawScenario === 'lynx' ? 'lynx-showcase'
  : rawScenario === 'demo' ? 'demo'
    : 'hulunbuir';
const GOAL_LABELS: Record<string, string> = {
  idle: '观察', wander: '游荡', forage: '觅食', drink: '喝水', rest: '休息', doze: '浅眠',
  flee: '逃跑', hunt: '捕猎', flank: '包抄', carcass: '进食残骸', threat: '威慑', submit: '退让', fear: '恐惧', play: '玩耍', follow: '跟随', guard: '护崽', nurse: '哺乳', shelter: '躲雨', dust: '沙浴', howl: '嚎叫',
};
const SPECIES_ORDER: SpeciesId[] = ['lynx', 'rabbit', 'fox', 'wolf'];

let sim: Sim = createSim(SEED, SCENARIO);
let bench = new BenchController();
let view: View = 'eco';
let paused = false;
let speed = 1;
let selectedId = 'lynx';
let followId: string | null = null;
let discovered = new Set<string>();
let acc = 0;
let lastNow = performance.now();
let lastUi = 0;
let lastRender = 0;
let lastAutoAt = 0;
interface TerrainUndo { tiles: Uint8Array; grass: Map<number, number>; paintedSand: number[]; paintedForest: number[]; burnt: number[]; ashAge: Map<number, number>; fires: Sim['fires']; playerSand: boolean; }
let undoStack: TerrainUndo[] = [];
function pushTerrainUndo(): void {
  if (!sim.terrain.tiles) return;
  undoStack.push({ tiles: Uint8Array.from(sim.terrain.tiles), grass: new Map(sim.grass), paintedSand: [...sim.paintedSand], paintedForest: [...sim.paintedForest], burnt: [...sim.burnt], ashAge: new Map(sim.ashAge), fires: sim.fires.map((f) => ({ ...f })), playerSand: sim.playerSand });
  if (undoStack.length > 20) undoStack.shift();
}
function undoLastTerrain(): void {
  const u = undoStack.pop();
  if (!u) { byId('hudSave').textContent = '没有可撤销的地形操作'; return; }
  if (sim.terrain.tiles) sim.terrain.tiles.set(u.tiles);
  sim.grass = u.grass; sim.paintedSand = u.paintedSand; sim.paintedForest = u.paintedForest; sim.burnt = u.burnt; sim.ashAge = u.ashAge; sim.fires = u.fires; sim.playerSand = u.playerSand;
  renderAll(); updateUi(true);
  byId('hudSave').textContent = `已撤销地形操作（还可撤销 ${undoStack.length} 次）`;
}
const PREFS_KEY = 'weijing.next.prefs.v1';
let prefs: { autosave: boolean; notesHidden: boolean } = { autosave: true, notesHidden: false };
let installPrompt: any = null;
window.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); installPrompt = ev; const b = document.getElementById('btnInstall'); if (b) b.hidden = false; });
window.addEventListener('appinstalled', () => { installPrompt = null; const b = document.getElementById('btnInstall'); if (b) b.hidden = true; const h = document.getElementById('hudSave'); if (h) h.textContent = '已安装为应用'; });
try { const rawPrefs = globalThis.localStorage?.getItem(PREFS_KEY); if (rawPrefs) Object.assign(prefs, JSON.parse(rawPrefs)); } catch { /* ignore */ }
function savePrefs(): void { try { globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ } }
function renderEntrySlots(): void {
  const el = document.getElementById('entrySlots'); if (!el) return;
  const meta = listSlotMeta(SCENARIO);
  el.innerHTML = meta.map((m) => `<div class="entry-slot ${m.exists ? '' : 'empty'}"><span>槽 ${m.slot} · ${m.exists ? `T+${(m.time ?? 0).toFixed(1)}s · ${m.animals ?? 0} 只` : '空'}</span>${m.exists ? `<button type="button" class="mini-link" data-entry-load="${m.slot}">读档</button><button type="button" class="mini-link" data-entry-del="${m.slot}">删除</button>` : ''}</div>`).join('');
}

function applyNotesPref(): void {
  const log = byId('eventLog');
  log.hidden = !!prefs.notesHidden;
  byId('btnNotesToggle').textContent = prefs.notesHidden ? '展开' : '收起';
  byId('btnNotesToggle').setAttribute('aria-expanded', String(!prefs.notesHidden));
}
let fps = 60;
let stage: StageRenderer;
let benchGridBuilt = false;

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function select(id: string): void {
  const e = sim.entities.get(id);
  if (!e || e.dead) return;
  if (view === 'bench' && id !== benchEntityId()) return;
  selectedId = id;
  if (followId != null) followId = id;
  updateUi(true);
}

function currentBenchFrame(): BenchFrame | null {
  return view === 'bench' ? bench.frame() : null;
}

/** 测试台当前展示的实体：灰狼测试台选 'wolf'（无狼场景退回猞猁）。 */
function benchEntityId(): string {
  if (bench.species === 'wolf' && sim.entities.has('wolf')) return 'wolf';
  return 'lynx';
}

const renderOpts: RenderOptions = {
  view, benchFrame: null, selectedId, onSelect: (id) => select(id),
  world: SCENARIO === 'hulunbuir' ? 'hulunbuir' : 'meadow',
  focus: SCENARIO === 'hulunbuir' ? { x: 147.2, y: 86 } : undefined,
};

function renderAll(): void {
  renderOpts.view = view;
  renderOpts.selectedId = selectedId;
  renderOpts.benchId = benchEntityId();
  renderOpts.benchFrame = currentBenchFrame();
  if (view === 'eco' && followId != null) {
    const fe = sim.entities.get(followId);
    if (fe && !fe.dead) stage.setCamera({ cx: fe.x, cy: fe.y });
    else followId = null;
  }
  stage.render(sim);
}

function formatT(t: number): string {
  return `T+${t.toFixed(1)}s`;
}

function setView(next: View): void {
  if (view === next) return;
  view = next;
  if (view === 'bench') followId = null;
  acc = 0;
  paused = false;
  if (view === 'bench') selectedId = benchEntityId();
  syncViewUi();
  renderAll();
  updateUi(true);
}

function syncViewUi(): void {
  byId('tabEco').classList.toggle('active', view === 'eco');
  byId('tabBench').classList.toggle('active', view === 'bench');
  byId('ecoPanel').hidden = view !== 'eco';
  byId('benchPanel').hidden = view !== 'bench';
}

function setBench(mode: BenchMode): void {
  if (view !== 'bench') setView('bench');
  if (!bench.setMode(mode)) return;
  paused = false;
  syncPauseUi();
  updateUi(true);
}

function cycleSpeed(): void {
  speed = speed === 1 ? 2 : speed === 2 ? 0.5 : 1;
  byId<HTMLButtonElement>('btnSpeed').textContent = `${speed}×`;
  updateUi(true);
}

function togglePause(): void {
  paused = !paused;
  syncPauseUi();
  updateUi(true);
}

const EVENT_KIND_LABELS: Record<string, string> = { hunt: '捕猎', pounce: '扑击', kill: '捕杀', miss: '扑空', eat: '进食', drink: '饮水', rest: '休息', flee: '逃跑', alarm: '警报', pack: '狼群', rank: '等级', threat: '威慑', submit: '退让', standoff: '对峙', lunge: '突进', hit: '命中', 'fight-miss': '落空', 'fight-end': '战斗结束', rob: '抢食', steal: '偷食', 'wolf-core': '领地', birth: '出生', follow: '跟随', play: '玩耍', nurse: '哺乳', guard: '护崽', shelter: '躲雨', dust: '沙浴', howl: '嚎叫', info: '信息' };

function closeInfo(): void { byId('infoModal').hidden = true; }

function openInfo(kind: 'story' | 'help' | 'discover' | 'settings'): void {
  const modal = byId('infoModal');
  const body = byId('infoBody');
  byId('infoTitle').textContent = kind === 'story' ? '今日故事' : kind === 'discover' ? '发现图鉴' : kind === 'settings' ? '设置' : '操作与机制';
  if (kind === 'story') {
    const evs = sim.events.slice().reverse();
    const stats: Array<[string, number]> = [
      ['捕杀', sim.stats.predations], ['狼群包抄', sim.stats.packHunts], ['警报', sim.stats.alarms],
      ['威胁', sim.stats.threats], ['退让', sim.stats.submits], ['决斗', sim.stats.fights],
      ['狐配对', sim.stats.foxPairs], ['狼领地', sim.stats.wolfTerritory], ['狐巢域', sim.stats.foxTerritory],
    ];
    body.innerHTML = `<p>${escapeHtml(formatGameClock(sim.time))} · ${escapeHtml(gamePhaseOf(sim.time).label)} · ${escapeHtml(formatSeason(sim.time, true))} · seed ${SEED} · ${SCENARIO}</p>
      <div class="stat-grid">${stats.map(([k, v]) => `<span>${escapeHtml(k)} <b>${v}</b></span>`).join('')}</div>
      <h3>最近事件（最多 60 条）</h3>
      <ul>${evs.map((ev) => `<li><span class="ev-t">T+${ev.t.toFixed(1)}s</span><span class="ev-kind">${escapeHtml(EVENT_KIND_LABELS[ev.kind] || ev.kind)}</span>${escapeHtml(ev.text)}</li>`).join('') || '<li>还没有事件。</li>'}</ul>`;
  } else if (kind === 'discover') {
    const availableCount = DISCOVERY_DEFS.filter((d) => d.available).length;
    body.innerHTML = `<p>已发现 <b>${discovered.size}</b> / 8 · 当前规则可触发 ${availableCount} 项；其余 ${8 - availableCount} 项等待母兔/幼崽规则迁移（不是已实现）。</p>
      <ul class="disc-list">${DISCOVERY_DEFS.map((d) => {
        const on = discovered.has(d.id);
        return `<li class="disc-item ${on ? 'on' : 'off'}"><b>${on ? '●' : '○'} ${escapeHtml(d.name)}</b> <span>${on ? '已发现' : d.available ? '未发现' : '待规则迁移'}</span><div>${escapeHtml(d.hint)}</div></li>`;
      }).join('')}</ul>`;
  } else if (kind === 'settings') {
    body.innerHTML = `<h3>自动存档</h3><label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="prefAutosave" ${prefs.autosave ? 'checked' : ''}/> 每 15 秒 / 离页自动写入独立自动槽（不覆盖 3 个手动槽）</label><p class="warn">关闭后，定时自动存档与离页保存都会跳过；手动存档 / 读档 / 导出 / 续玩旧自动档仍可用。</p><h3>当前</h3><ul><li>场景：${SCENARIO} · seed ${SEED}</li><li>发现：${discovered.size}/8 · 实体：${aliveEntities(sim).length}</li><li>本机自动档：${loadAuto(SCENARIO) ? '有' : '无'}</li></ul><h3>说明</h3><ul><li>此设置仅保存在本机 localStorage（weijing.next.prefs.v1）。</li><li>PWA 离线：在线首访并受控 reload 后，断网仍可打开；暂无双版本升级提示。</li></ul>`;
  } else {
    body.innerHTML = `<h3>快捷键</h3><ul>
        <li><kbd>空格</kbd> 暂停 / 继续</li>
        <li><kbd>F</kbd> 跟随选中的动物（再按 / <kbd>Esc</kbd> 取消） · <kbd>G</kbd> 聚焦选中动物</li>
        <li><kbd>滚轮</kbd> 缩放（1×–13.2×） · <kbd>拖动</kbd> 平移画布</li>
      </ul>
      <h3>玩法</h3><ul>
        <li>点画布上的动物或右侧列表选中；右侧卡片显示目标、动画帧、位置、四项需求与成长值。</li>
        <li><b>成长值</b>（0–100）= 年龄 ÷ 该物种成年所需年龄 × 100（草兔 125s / 赤狐 250s / 灰狼 600s / 猞猁 600s，按现实性成熟 5/10/24/24 个月标定，1 现实月 ≈ 1 现实分钟 ≈ 25 游戏秒 @1×）。分界：<b>幼崽 &lt; 25</b>、青年 25–&lt; 50、亚成年 50–&lt; 100、成年 100；猞猁成长值 &lt; 25（&lt; 150s）用独立幼崽图集 cub.png。成长值由年龄推导，不单独存档。</li>
        <li><b>季节与游戏时间</b>：1 游戏日 = 24 现实分钟（1×，600 游戏秒 × 主循环 5/12 播放倍率）；<b>${SEASON_DAYS} 游戏日 / 季</b>（= ${SEASON_SECONDS} 游戏秒 = 72 现实分钟），春夏秋冬轮回，一年 12 游戏日 = 288 现实分钟。季节只影响色调 / 粒子 / 时钟标签（视觉先行，不改草量与繁殖等平衡数值），由游戏时间派生、不单独存档。</li>
        <li>顶部：暂停 / 速度 / 存档 / 读档 / 3 个存档槽 / 导出 / 导入 / 导入旧档 / 放生 / 故事 / 帮助 / 重开。</li>
        <li>放生：选择物种后点「放生」，会在镜头中心附近落在最近可走地。</li>
        <li>存档：3 个本机槽（按场景分开）；导出为 JSON 文件，导入时可恢复同一场景的文件；旧版「导入旧档」只读旧版 localStorage。</li>
        <li>动作测试台（右上 tab）可切「成年 / 幼崽」图集：成年 18 动作 + doze，幼崽 15 动作 + doze；真实地图下同样 6× 近景。</li>
      </ul>
      <h3>当前迁移状态（诚实说明）</h3><div class="warn">这是 next 运行时：真实 320×200 世界、6 动物、新规则、相机、放生、存读档与部分旧规则已迁。旧版编辑器、发现/图鉴/故事归档、天气/火/播种、完整环境系统、母兔幼崽、完整旧档迁移与旧 448 E2E 等价仍待补；地形/物件为过渡绘制，旧三只仍是 1× 美术。旧版入口仍保留，尚未切换正式入口。</div>`;
  }
  modal.hidden = false;
}

function toggleFollow(): void {
  if (view !== 'eco') return;
  if (followId != null) {
    followId = null;
    byId('hudSave').textContent = '已取消跟随';
  } else {
    const e = sim.entities.get(selectedId);
    if (!e || e.dead) return;
    followId = selectedId;
    stage.setCamera({ cx: e.x, cy: e.y });
    byId('hudSave').textContent = `跟随中 · ${e.label}`;
  }
  renderAll();
  updateUi(true);
}

function focusSelected(): void {
  if (view !== 'eco') return;
  followId = null;
  const e = sim.entities.get(selectedId);
  if (!e) return;
  stage.setCamera({ cx: e.x, cy: e.y });
  renderAll();
  updateUi(true);
  byId('hudSave').textContent = `聚焦 · ${e.label}`;
}

let netEventOffline: boolean | null = null;
function syncNet(): void {
  const off = netEventOffline ?? !navigator.onLine;
  const el = byId('hudNet');
  el.textContent = off ? '离线' : '在线';
  el.classList.toggle('paused', off);
}

function bindKeys(): void {
  window.addEventListener('online', () => { netEventOffline = false; syncNet(); });
  window.addEventListener('offline', () => { netEventOffline = true; syncNet(); });
  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (!byId('infoModal').hidden) { if (ev.key === 'Escape') closeInfo(); return; }
    const t = ev.target as HTMLElement | null;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    const k = ev.key.toLowerCase();
    if (k === ' ') { ev.preventDefault(); togglePause(); }
    else if (k === 'f') toggleFollow();
    else if (k === 'g') focusSelected();
    else if (k === 'escape') { followId = null; updateUi(true); }
  });
}

function syncPauseUi(): void {
  const b = byId<HTMLButtonElement>('btnPause');
  b.textContent = paused ? '继续' : '暂停';
  b.classList.toggle('primary', !paused);
}

function rediscover(sv: { discoveries?: string[] }): Set<string> {
  const out = new Set<string>(sv.discoveries ?? []);
  for (const id of deriveDiscoveries(sim.events, sim.stats)) out.add(id);
  return out;
}

function resetSim(): void {
  undoStack = [];
  sim = createSim(SEED, SCENARIO);
  followId = null;
  discovered = new Set();
  if (stage) stage.resetCamera(sim);
  const benchStage = bench.stage;
  const benchSpecies = bench.species;
  bench = new BenchController();
  acc = 0;
  paused = false;
  selectedId = 'lynx';
  bench.setSpecies(benchSpecies);
  bench.setStage(benchStage);
  if (view === 'bench') bench.setMode('auto');
  syncPauseUi();
  renderAll();
  updateUi(true);
}

function benchMeta() {
  return benchMetaFor(bench.stage, bench.species);
}

function benchStageTag(): string {
  return (bench.species === 'wolf' ? '灰狼 · ' : '猞猁 · ') + (bench.stage === 'cub' ? '幼崽 · ' : '');
}

function benchTimingText(mode: BenchMode): string {
  if (mode === 'auto') return 'idle 2.0s → walk 2.6s → idle 0.5s → run 1.4s → idle 1.8s';
  const t = benchMeta().timing[mode as ActionMode];
  if (!t) return '（当前图集无此动作）';
  if (t.kind === 'distance') return `按距离 ${t.tilesPerCycle} 格/轮 · ${t.speedTilesPerSec} 格/s ≈ ${t.fpsAtFull}fps`;
  if (t.kind === 'oneShot') return `一次性 ${t.seconds}s（不循环，播完回 idle）`;
  return `${t.fps} fps 循环 · 16 帧 ${cycleSecondsFor(t).toFixed(2)}s`;
}

function renderBenchGrid(): void {
  const grid = byId('benchGrid');
  const meta = benchMeta();
  const wolf = bench.species === 'wolf';
  const adultN = wolf ? WOLF_ADULT_META.rows : 18;
  const cubN = wolf ? WOLF_CUB_META.rows : 16;
  const title = byId('benchTitle');
  if (title) title.textContent = `${wolf ? '灰狼' : '猞猁'} 成年 ${adultN} ｜ 幼崽 ${cubN}`;
  const adultBtn = byId('benchStage').querySelector<HTMLButtonElement>('button[data-bench-stage="adult"] small');
  if (adultBtn) adultBtn.textContent = `adult.png · ${adultN} 行`;
  const cubBtn = byId('benchStage').querySelector<HTMLButtonElement>('button[data-bench-stage="cub"] small');
  if (cubBtn) cubBtn.textContent = `cub.png · ${wolf ? '独立幼崽图集 17 行' : '独立幼崽图集 16 行'}`;
  const auto = '<button type="button" class="bench-btn auto" data-bench="auto"><b>自动循环</b><small>idle → walk → idle → run → idle</small></button>';
  const items = benchActionsFor(bench.stage, bench.species).map((m) => {
    const t = meta.timing[m];
    const tag = t.kind === 'distance' ? `${t.tilesPerCycle}格/轮` : t.kind === 'oneShot' ? `一次性 ${t.seconds}s` : `${t.fps}fps`;
    return `<button type="button" class="bench-btn" data-bench="${m}" title="${escapeHtml(ACTION_LABELS[m])} · ${escapeHtml(benchTimingText(m))}"><b>${escapeHtml(ACTION_LABELS[m] || m)}</b><small>${m} · ${tag}</small></button>`;
  }).join('');
  grid.innerHTML = auto + items;
  syncBenchUi();
}

function setBenchStage(stage: BenchStage): void {
  if (!bench.setStage(stage)) return;
  renderBenchGrid();
  paused = false;
  syncPauseUi();
  updateUi(true);
}

function setBenchSpecies(species: BenchSpecies): void {
  if (!bench.setSpecies(species)) return;
  selectedId = benchEntityId();
  renderBenchGrid();
  paused = false;
  syncPauseUi();
  updateUi(true);
}

function buildBenchGrid(): void {
  if (benchGridBuilt) return;
  const grid = byId('benchGrid');
  grid.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest('button[data-bench]') as HTMLButtonElement | null;
    if (btn?.dataset.bench) setBench(btn.dataset.bench as BenchMode);
  });
  byId('benchStage').addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest('button[data-bench-stage]') as HTMLButtonElement | null;
    if (btn?.dataset.benchStage) setBenchStage(btn.dataset.benchStage as BenchStage);
  });
  const speciesBox = byId('benchSpecies');
  if (speciesBox) speciesBox.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest('button[data-bench-species]') as HTMLButtonElement | null;
    if (btn?.dataset.benchSpecies) setBenchSpecies(btn.dataset.benchSpecies as BenchSpecies);
  });
  benchGridBuilt = true;
  renderBenchGrid();
}

function syncBenchUi(): void {
  const grid = byId('benchGrid');
  grid.querySelectorAll<HTMLButtonElement>('button[data-bench]').forEach((b) => {
    const on = view === 'bench' && b.dataset.bench === bench.mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  byId('benchStage').querySelectorAll<HTMLButtonElement>('button[data-bench-stage]').forEach((b) => {
    const on = b.dataset.benchStage === bench.stage;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  byId('benchSpecies')?.querySelectorAll<HTMLButtonElement>('button[data-bench-species]').forEach((b) => {
    const on = b.dataset.benchSpecies === bench.species;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function updateBenchInfo(): void {
  const el = byId('benchInfo');
  if (view !== 'bench') return;
  const f = bench.frame();
  let text: string;
  const stageTag = benchStageTag();
  if (bench.mode === 'auto') {
    text = `<b>${stageTag}自动循环</b> · ${f.mode} · frame_${String(f.frame).padStart(2, '0')}`;
  } else {
    const t = benchMeta().timing[bench.mode as ActionMode];
    const fr = `frame_${String(f.frame).padStart(2, '0')} / 15`;
    if (t.kind === 'distance') {
      text = `<b>${stageTag}${bench.mode}</b>（按距离） · 已走 ${f.walked.toFixed(2)} 格 · ${fr}`;
    } else if (t.kind === 'oneShot') {
      text = `<b>${stageTag}${bench.mode}</b>（一次性 ${t.seconds}s） · ${Math.round(f.progress * 100)}% · ${fr} → 播完回 idle`;
    } else {
      text = `<b>${stageTag}${bench.mode}</b>（${t.fps} fps 循环） · ${fr}`;
    }
    text += `<br><span>${escapeHtml(benchTimingText(bench.mode))}</span>`;
  }
  el.innerHTML = text;
  syncBenchUi();
}

function selectedCardHtml(e: Entity | undefined): string {
  if (!e) return '<div class="sel-desc">选择一只动物查看它的 needs / 当前动作。</div>';
  const sp = SPECIES[e.species];
  const need = (label: string, cls: string, v: number) =>
    `<div class="need-row"><span>${label}</span><div class="need-track"><div class="need-fill ${cls}" style="width:${Math.round(v * 100)}%"></div></div><em>${Math.round(v * 100)}%</em></div>`;
  const benchSel = view === 'bench' && e.id === benchEntityId() ? bench.frame() : null;
  if (benchSel) {
    const t = bench.mode === 'auto' ? null : benchMeta().timing[bench.mode as ActionMode];
    const desc = bench.mode === 'auto'
      ? '自动循环 idle→walk→idle→run→idle；与生态模拟共用同一套 frameFor()。'
      : `${benchTimingText(bench.mode)}${t ? ` · ${bench.mode}` : ''}`;
    return `<div class="selected-card bench-selected">
      <div class="sel-head"><b>${escapeHtml(e.label)}</b><i>${escapeHtml(sp.latin)}</i><span class="sel-state">测试台 · ${escapeHtml(benchStageTag())}${escapeHtml(ACTION_LABELS[benchSel.mode] || benchSel.mode)}</span></div>
      <div class="sel-desc">${escapeHtml(desc)}</div>
      <div class="need-row"><span>当前帧</span><div class="need-track"><div class="need-fill" style="width:${Math.round((benchSel.frame + 1) / 16 * 100)}%"></div></div><em>${String(benchSel.frame).padStart(2, '0')}/15</em></div>
      ${need('能量', '', e.needs.energy / 100)}${need('水分', 'thirst', e.needs.water / 100)}${need('健康', 'energy', e.needs.health / 100)}${need('松弛', 'stress', 1 - e.needs.stress / 100)}
      <div class="sel-meta"><span>${benchSel.kind === 'distance' ? `walked ${benchSel.walked.toFixed(2)} 格` : `t ${benchSel.elapsed.toFixed(2)}s`}</span><span>方向 ${benchSel.facing > 0 ? '→' : '←'}</span><span>PixiJS sprite · ${bench.species === 'wolf' ? 'wolf/' : ''}${bench.stage === 'cub' ? 'cub.png 独立幼崽图集' : 'adult.png'} · 160×96 → 0.5×</span></div>
    </div>`;
  }
  const desc = `目标：${GOAL_LABELS[e.brain.goal] || e.brain.goal} → 动画 ${ACTION_LABELS[e.anim.mode] || e.anim.mode} · ${e.brain.reason}`;
  const growth = growthOfEntity(e);
  const metaBits = [
    `stage ${stageOfEntity(e)} · 成长值 ${growthDisplay(growth)} / ${GROWTH_MAX}`,
    `age ${e.age.toFixed(0)}s（成年 ${matureAgeOf(e.species)}s）`,
    `frame_${String(e.anim.frame).padStart(2, '0')} / 15`,
    `x ${e.x.toFixed(1)} · y ${e.y.toFixed(1)}`,
    e.brain.targetId ? `target ${e.brain.targetId}` : '',
    e.act.phase,
  ].filter(Boolean);
  return `<div class="selected-card">
    <div class="sel-head"><b>${escapeHtml(e.label)}</b><i>${escapeHtml(sp.latin)}</i><span class="sel-state">${escapeHtml(ACTION_LABELS[e.anim.mode] || e.anim.mode)}</span></div>
    <div class="sel-desc">${escapeHtml(desc)}</div>
    ${need('能量', '', e.needs.energy / 100)}${need('水分', 'thirst', e.needs.water / 100)}${need('健康', 'energy', e.needs.health / 100)}${need('松弛', 'stress', 1 - e.needs.stress / 100)}
    <div class="sel-meta">${metaBits.map((b) => `<span>${escapeHtml(b)}</span>`).join('')}</div>
  </div>`;
}

function updateUi(force = false): void {
  const live = aliveEntities(sim);
  const counts: Record<SpeciesId, number> = { lynx: 0, rabbit: 0, fox: 0, wolf: 0 };
  for (const e of live) counts[e.species]++;
  const ecoLabel = SCENARIO === 'hulunbuir' ? '呼伦贝尔原野' : SCENARIO === 'lynx-showcase' ? '猞猁主场' : '生态模拟';
  byId('hudView').textContent = view === 'eco' ? (paused ? `${ecoLabel} · 暂停` : ecoLabel) : (paused ? '动作测试台 · 暂停' : '动作测试台');
  byId('hudView').classList.toggle('paused', paused);
  byId('hudSeed').textContent = `seed ${SEED}`;
  byId('hudFps').textContent = `${Math.round(fps)} fps · ${speed}×`;
  byId('hudZoom').textContent = `${Math.round(stage.getCamera().zoom * 100)}%`;
  const rainChip = byId('hudRain');
  rainChip.hidden = sim.rainT <= 0;
  if (sim.rainT > 0) rainChip.textContent = `雨 ${Math.ceil(sim.rainT)}s`;
  document.querySelector('.stage-frame')?.classList.toggle('raining', sim.rainT > 0);
  for (const id of deriveDiscoveries(sim.events, sim.stats)) discovered.add(id);
  byId('hudDiscover').textContent = `发现 ${discovered.size}/8`;
  const season = seasonOf(sim.time);
  byId('hudSeason').textContent = `${season.label} · 第 ${season.dayInSeason} 日`;
  byId('hudSeason').title = `${formatSeason(sim.time, true)} · ${season.en} · ${season.mood} · 3 游戏日/季`;
  byId('ecoClock').textContent = `${formatSeason(sim.time)} · ${formatGameClock(sim.time)} ${gamePhaseOf(sim.time).label} · ${formatT(sim.time)}`;
  byId('metricTick').textContent = String(sim.tick);
  byId('metricTime').textContent = `${sim.time.toFixed(1)}s`;
  byId('metricHash').textContent = snapshotHash(sim);
  byId('metricEntities').textContent = String(live.length);

  // ensure selection alive
  if (!getEntity(sim, selectedId) || getEntity(sim, selectedId)?.dead) selectedId = 'lynx';
  const sel = getEntity(sim, selectedId);

  // species counts
  const countsEl = byId('speciesCounts');
  countsEl.innerHTML = SPECIES_ORDER.map((sp) => {
    const def = SPECIES[sp];
    return `<div class="count-tile ${counts[sp] === 0 ? 'zero' : ''}"><b>${counts[sp]}</b><span>${def.label}</span></div>`;
  }).join('');

  // entity list
  const list = byId('entityList');
  list.innerHTML = live.map((e) => {
    const color = SPECIES[e.species].accent;
    const mode = view === 'bench' && e.id === benchEntityId() ? bench.frame().mode : e.anim.mode;
    return `<button type="button" class="entity-btn ${e.id === selectedId ? 'active' : ''}" data-entity="${e.id}"><span class="dot" style="background:${color}"></span><span class="ename">${escapeHtml(e.label)}</span><span class="emode">${escapeHtml(mode)}</span></button>`;
  }).join('');

  // selected card
  byId('selectedCard').innerHTML = selectedCardHtml(sel);

  // event log
  const evs = sim.events.slice(-5).reverse();
  byId('eventLog').innerHTML = evs.length
    ? evs.map((ev) => `<div class="ev ${ev.kind}"><time>${formatT(ev.t)}</time><span class="ev-dot"></span><span>${escapeHtml(ev.text)}</span></div>`).join('')
    : '<div class="ev empty">等待第一个事件…</div>';

  // bench panel
  if (view === 'bench') {
    updateBenchInfo();
  } else {
    syncBenchUi();
  }
}

function bindUi(): void {
  byId('btnPause').addEventListener('click', togglePause);
  byId('btnSpeed').addEventListener('click', cycleSpeed);
  byId('btnReset').addEventListener('click', resetSim);
  byId<HTMLSelectElement>('scenarioSelect').addEventListener('change', (ev) => {
    const val = (ev.target as HTMLSelectElement).value;
    try { if (prefs.autosave) saveAuto(SCENARIO, saveSim(sim, SCENARIO, Date.now(), [...discovered])); } catch { /* ignore */ }
    const url = new URL(window.location.href);
    if (val === 'hulunbuir') url.searchParams.delete('scenario'); else url.searchParams.set('scenario', val);
    window.location.href = url.toString();
  });
  byId('btnSave').addEventListener('click', doSave);
  byId('btnLoad').addEventListener('click', doLoad);
  byId('btnAuto').addEventListener('click', doLoadAuto);
  byId('btnClear').addEventListener('click', doClearSlot);
  byId('btnRain').addEventListener('click', () => { if (sim.rainT > 0) stopRain(sim); else startRain(sim, 24); });
  byId('btnUndo').addEventListener('click', undoLastTerrain);
  byId('btnTools').addEventListener('click', (ev) => { ev.stopPropagation(); const p = byId('toolPanel'); const sp = byId('spawnPanel'); sp.hidden = true; byId('btnSpawn').setAttribute('aria-expanded', 'false'); p.hidden = !p.hidden; byId('btnTools').setAttribute('aria-expanded', String(!p.hidden)); });
  document.addEventListener('click', (ev) => { const t = ev.target as HTMLElement; if (!t.closest('#toolMenu')) { byId('toolPanel').hidden = true; byId('btnTools').setAttribute('aria-expanded', 'false'); } if (!t.closest('#spawnMenu')) { byId('spawnPanel').hidden = true; byId('btnSpawn').setAttribute('aria-expanded', 'false'); } });
  byId('btnErase').addEventListener('click', () => {
    const xf = stage.getTransform(); if (!xf) return;
    pushTerrainUndo();
    const n = eraseAt(sim, xf.cx, xf.cy, 1);
    if (n === 0) undoStack.pop();
    renderAll(); updateUi(true);
    byId('hudSave').textContent = n > 0 ? `已恢复草地 ${n} 格` : '这里没有可擦除的改动';
  });
  byId('btnForest').addEventListener('click', () => {
    const xf = stage.getTransform(); if (!xf) return;
    pushTerrainUndo();
    const n = paintForest(sim, xf.cx, xf.cy, 1);
    if (n === 0) undoStack.pop();
    renderAll(); updateUi(true);
    byId('hudSave').textContent = n > 0 ? `已种下 ${n} 格树丛（可躲雨/遮蔽）` : '这里种不了树（水/已有树/不可走）';
  });
  byId('btnSand').addEventListener('click', () => {
    const xf = stage.getTransform(); if (!xf) return;
    pushTerrainUndo();
    const n = paintSand(sim, xf.cx, xf.cy, 1);
    if (n === 0) undoStack.pop();
    renderAll(); updateUi(true);
    byId('hudSave').textContent = n > 0 ? `已铺沙 ${n} 格（草兔会来沙浴）` : '这里铺不了沙（水/沙/不可走）';
  });
  byId('btnFire').addEventListener('click', () => {
    const xf = stage.getTransform();
    if (!xf) return;
    pushTerrainUndo();
    const ok = igniteNear(sim, xf.cx, xf.cy, 6);
    if (!ok) undoStack.pop();
    renderAll(); updateUi(true);
    byId('hudSave').textContent = ok ? '已点燃草地（5.5s，雨天 2.4× 烧尽）' : '这里烧不着（水/沙/灰/正在烧）';
  });
  byId('btnNotesToggle').addEventListener('click', () => { prefs.notesHidden = !prefs.notesHidden; savePrefs(); applyNotesPref(); });
  byId('toolPanel').addEventListener('click', () => { byId('toolPanel').hidden = true; byId('btnTools').setAttribute('aria-expanded', 'false'); });
  window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { byId('toolPanel').hidden = true; byId('btnTools').setAttribute('aria-expanded', 'false'); byId('spawnPanel').hidden = true; byId('btnSpawn').setAttribute('aria-expanded', 'false'); } });
  byId('btnEntryStart').addEventListener('click', () => { byId('entryScreen').hidden = true; paused = false; syncPauseUi(); updateUi(true); });
  byId('entrySlots').addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!b) return;
    if (b.dataset.entryLoad) { byId<HTMLSelectElement>('saveSlot').value = b.dataset.entryLoad; doLoad(); byId('entryScreen').hidden = true; }
    else if (b.dataset.entryDel) { clearSlot(SCENARIO, Number(b.dataset.entryDel)); refreshSlotOptions(); renderEntrySlots(); const any = !!loadAuto(SCENARIO) || listSlotMeta(SCENARIO).some((m) => m.exists); byId<HTMLButtonElement>('btnEntryContinue').disabled = !any; byId('hudSave').textContent = `已删除槽 ${b.dataset.entryDel}`; }
  });
  byId('btnEntryContinue').addEventListener('click', () => {
    if (loadAuto(SCENARIO)) doLoadAuto(); else if (listSlotMeta(SCENARIO).some((m) => m.exists)) doLoad();
    byId('entryScreen').hidden = true;
  });
  byId('btnLegacy').addEventListener('click', doImportLegacy);
  byId('btnLegacyFile').addEventListener('click', () => byId<HTMLInputElement>('legacyFile').click());
  byId<HTMLInputElement>('legacyFile').addEventListener('change', (ev) => {
    const input = ev.target as HTMLInputElement; const file = input.files?.[0];
    if (file) void doImportLegacyFile(file);
    input.value = '';
  });
  byId('btnSpawn').addEventListener('click', (ev) => { ev.stopPropagation(); const sp = byId('spawnPanel'); const tp = byId('toolPanel'); tp.hidden = true; byId('btnTools').setAttribute('aria-expanded', 'false'); sp.hidden = !sp.hidden; byId('btnSpawn').setAttribute('aria-expanded', String(!sp.hidden)); });
  byId('spawnPanel').addEventListener('click', (ev) => { const b = (ev.target as HTMLElement).closest('button[data-spawn]') as HTMLButtonElement | null; if (!b?.dataset.spawn) return; byId('spawnPanel').hidden = true; byId('btnSpawn').setAttribute('aria-expanded', 'false'); doSpawn(b.dataset.spawn as SpeciesId); });
  byId('btnExport').addEventListener('click', doExportSave);
  byId('btnStory').addEventListener('click', () => openInfo('story'));
  byId('btnDiscover').addEventListener('click', () => openInfo('discover'));
  byId('btnHelp').addEventListener('click', () => openInfo('help'));
  byId('btnSettings').addEventListener('click', () => openInfo('settings'));
  byId('btnInstall').addEventListener('click', async () => { if (!installPrompt) return; const p = installPrompt; installPrompt = null; byId('btnInstall').hidden = true; try { await p.prompt(); } catch { /* ignore */ } });
  byId('infoBody').addEventListener('change', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.id === 'prefAutosave') { prefs.autosave = t.checked; savePrefs(); byId('hudSave').textContent = `自动存档：${prefs.autosave ? '开' : '关'}`; }
  });
  byId('infoClose').addEventListener('click', closeInfo);
  byId('infoModal').addEventListener('click', (ev) => { if (ev.target === byId('infoModal')) closeInfo(); });
  byId('btnImport').addEventListener('click', () => byId<HTMLInputElement>('importFile').click());
  byId<HTMLInputElement>('importFile').addEventListener('change', (ev) => {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void doImportSaveFile(file);
    input.value = '';
  });
  byId('tabEco').addEventListener('click', () => setView('eco'));
  byId('tabBench').addEventListener('click', () => setView('bench'));
  byId('entityList').addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest('button[data-entity]') as HTMLButtonElement | null;
    if (b?.dataset.entity) select(b.dataset.entity);
  });
}

function doSave(): void {
  const slot = currentSlot();
  saveSlot(SCENARIO, saveSim(sim, SCENARIO, Date.now(), [...discovered]), slot);
  byId('hudSave').textContent = `已存档 槽 ${slot} · T+${sim.time.toFixed(1)}s`;
  refreshSlotOptions();
}

function doClearSlot(): void {
  const slot = currentSlot();
  clearSlot(SCENARIO, slot);
  refreshSlotOptions();
  byId('hudSave').textContent = `已清空槽 ${slot}`;
}

function doLoad(): void {
  const slot = currentSlot();
  const sv = loadSlot(SCENARIO, slot);
  if (!sv) { byId('hudSave').textContent = '本机无存档'; return; }
  sim = restoreSim(sv);
  discovered = rediscover(sv);
  followId = null;
  stage.resetCamera(sim);
  acc = 0;
  paused = true;
  if (!sim.entities.has(selectedId)) selectedId = sim.entities.has('lynx') ? 'lynx' : ([...sim.entities.keys()][0] ?? 'lynx');
  syncPauseUi();
  renderAll();
  updateUi(true);
  byId('hudSave').textContent = `已读档 槽 ${slot} · T+${sim.time.toFixed(1)}s`;
}

/** M3g: continue from the separate autosave slot (never overwrites manual slots). */
function doLoadAuto(): void {
  const sv = loadAuto(SCENARIO);
  if (!sv) { byId('hudSave').textContent = '本机没有自动存档'; return; }
  sim = restoreSim(sv);
  discovered = rediscover(sv);
  followId = null;
  stage.resetCamera(sim);
  acc = 0;
  paused = true;
  if (!sim.entities.has(selectedId)) selectedId = sim.entities.has('lynx') ? 'lynx' : ([...sim.entities.keys()][0] ?? 'lynx');
  syncPauseUi();
  renderAll();
  updateUi(true);
  byId('hudSave').textContent = `已续玩自动存档 · T+${sim.time.toFixed(1)}s`;
}

function currentSlot(): number {
  const el = byId<HTMLSelectElement>('saveSlot');
  return Math.max(1, Math.min(SAVE_SLOTS, Number(el.value) || 1));
}

function refreshSlotOptions(): void {
  const sel = byId<HTMLSelectElement>('saveSlot');
  const cur = currentSlot();
  sel.innerHTML = listSlotMeta(SCENARIO).map((m) => `<option value="${m.slot}">槽 ${m.slot} · ${m.exists ? `T+${(m.time ?? 0).toFixed(1)}s · ${m.animals ?? 0}只` : '空'}</option>`).join('');
  sel.value = String(cur);
}

async function doImportSaveFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    const sv = parseSaveText(text);
    if (sv.scenario !== SCENARIO) { byId('hudSave').textContent = `存档场景不匹配（${sv.scenario} ≠ ${SCENARIO}）`; return; }
    sim = restoreSim(sv);
    discovered = rediscover(sv);
    followId = null;
    stage.resetCamera(sim);
    acc = 0;
    paused = true;
    if (!sim.entities.has(selectedId)) selectedId = sim.entities.has('lynx') ? 'lynx' : ([...sim.entities.keys()][0] ?? 'lynx');
    syncPauseUi();
    renderAll();
    updateUi(true);
    byId('hudSave').textContent = `已导入存档文件 · T+${sim.time.toFixed(1)}s`;
  } catch (err) {
    byId('hudSave').textContent = `导入存档失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

function doExportSave(): void {
  const sv = saveSim(sim, SCENARIO, Date.now(), [...discovered]);
  const blob = new Blob([JSON.stringify(sv)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `weijing-next-${SCENARIO}-T${sim.time.toFixed(1)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  byId('hudSave').textContent = `已导出存档文件 T+${sim.time.toFixed(1)}s`;
}

/** M3b: read-only import of old weijing.eco.saves.v1 (newest compatible 320×200 hulunbuir), never deletes old data. */
function doImportLegacy(): void {
  if (SCENARIO !== 'hulunbuir') {
    byId('hudSave').textContent = '请先用默认呼伦贝尔场景再导入旧档';
    return;
  }
  let raw: string | null = null;
  try { raw = globalThis.localStorage?.getItem('weijing.eco.saves.v1') ?? null; } catch { /* storage unavailable */ }
  if (!raw) { byId('hudSave').textContent = '未找到旧版存档（weijing.eco.saves.v1）'; return; }
  applyLegacyRaw(raw);
}

/** Shared by localStorage import and old-save JSON file import (read-only). */
function applyLegacyRaw(raw: string): void {
  try {
    const { save, report } = importLegacyText(raw);
    if (view !== 'eco') view = 'eco';
    sim = restoreSim(save);
    discovered = rediscover(save);
    followId = null;
    stage.resetCamera(sim);
    acc = 0;
    paused = true;
    selectedId = sim.entities.has('lynx') ? 'lynx' : ([...sim.entities.keys()][0] ?? 'lynx');
    syncViewUi();
    syncPauseUi();
    renderAll();
    updateUi(true);
    const el = byId('hudSave');
    el.textContent = `已导入旧档 ${report.importedAnimals} 只动物`;
    el.title = report.warnings.join('\n');
  } catch (err) {
    byId('hudSave').textContent = `旧档导入失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

async function doImportLegacyFile(file: File): Promise<void> {
  if (SCENARIO !== 'hulunbuir') { byId('hudSave').textContent = '请先用默认呼伦贝尔场景再导入旧档文件'; return; }
  try { applyLegacyRaw(await file.text()); } catch { byId('hudSave').textContent = '读取旧档文件失败'; }
}


/** M1.3b · release an animal near the current camera centre (lands on nearest walkable tile). */
function doSpawn(species: SpeciesId): void {
  const xf = stage.getTransform();
  if (!xf) return;
  const e = spawnAnimal(sim, species, xf.cx + sim.rng.range(-1.8, 1.8), xf.cy + sim.rng.range(-1.8, 1.8));
  selectedId = e.id;
  followId = null;
  syncPauseUi();
  renderAll();
  updateUi(true);
  byId('hudSave').textContent = `已放生 ${e.label}`;
}

/** M1.2a camera: wheel zoom + drag-pan on the Pixi canvas (touch/pointer drag supported). */
function bindCamera(): void {
  const canvas = stage.canvas;
  let drag: { x: number; y: number; cx: number; cy: number } | null = null;
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; zoom: number } | null = null;
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    stage.zoomBy((ev as WheelEvent).deltaY < 0 ? 1.12 : 1 / 1.12);
    renderAll();
    updateUi(true);
  }, { passive: false });
  canvas.addEventListener('pointerdown', (ev) => {
    const pe = ev as PointerEvent;
    if (pe.pointerType !== 'touch' && pe.button !== 0) return;
    pointers.set(pe.pointerId, { x: pe.clientX, y: pe.clientY });
    if (pointers.size === 1) {
      drag = { x: pe.clientX, y: pe.clientY, cx: stage.getCamera().cx, cy: stage.getCamera().cy };
      pinch = null;
    } else if (pointers.size === 2) {
      drag = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom: stage.getCamera().zoom };
    }
  });
  window.addEventListener('pointermove', (ev) => {
    const pe = ev as PointerEvent;
    if (pointers.has(pe.pointerId)) pointers.set(pe.pointerId, { x: pe.clientX, y: pe.clientY });
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      stage.setCamera({ zoom: pinch.zoom * (d / pinch.d) });
      renderAll();
      updateUi(true);
      return;
    }
    if (!drag) return;
    const xf = stage.getTransform();
    if (!xf) return;
    const pxPerTile = TILE_PX * xf.scale;
    stage.setCamera({
      cx: drag.cx - (pe.clientX - drag.x) / pxPerTile,
      cy: drag.cy - (pe.clientY - drag.y) / pxPerTile,
    });
    renderAll();
  });
  const release = (ev: PointerEvent) => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) drag = null;
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
}

function loop(now: number): void {
  const raw = Math.min(0.08, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;
  if (!paused) {
    // 播放倍率只作用于生态世界（1 游戏日 = 24 现实分钟）；动作测试台按真实秒 1:1 播放动画，
    // 仅受 0.5×/1×/2× 速度按钮影响，便于观察逐帧动作。
    const realDt = raw * speed;
    if (view === 'eco') {
      acc += realDt * PLAYBACK_SCALE;
      let guard = 0;
      while (acc >= FIXED_DT && guard++ < 24) {
        stepSim(sim, FIXED_DT);
        acc -= FIXED_DT;
      }
      if (guard >= 24) acc = 0;
    } else {
      bench.update(realDt);
    }
  }
  // Fixed 60Hz render target: on 120–180Hz displays we don't waste frames or
  // inflate the reported FPS; headless Chromium also runs rAF unthrottled.
  if (now - lastRender >= 1000 / 61) {
    const since = Math.max(0.001, (now - lastRender) / 1000);
    fps = lastRender === 0 ? 60 : fps * 0.9 + (1 / since) * 0.1;
    lastRender = now;
    renderAll();
  }
  if (now - lastUi > 100) {
    updateUi(true);
    lastUi = now;
  }
  if (prefs.autosave && !paused && view === 'eco' && now - lastAutoAt > 15000) {
    lastAutoAt = now;
    saveAuto(SCENARIO, saveSim(sim, SCENARIO, Date.now(), [...discovered]));
  }
  requestAnimationFrame(loop);
}

async function boot(): Promise<void> {
  buildBenchGrid();
  bindUi();
  bindKeys();
  syncViewUi();
  syncPauseUi();
  const host = byId('stage');
  try {
    stage = await StageRenderer.create(host, renderOpts);
  } catch (err) {
    host.innerHTML = `<div style="padding:24px;color:#3a231b;background:#f7e5d2;font-family:monospace">PixiJS 初始化失败：${escapeHtml(String(err))}</div>`;
    throw err;
  }
  bindCamera();
  refreshSlotOptions();
  syncNet();
  applyNotesPref();
  if (ENTRY) {
    const canContinue = !!loadAuto(SCENARIO) || listSlotMeta(SCENARIO).some((m) => m.exists);
    byId('entryScreen').hidden = false;
    renderEntrySlots();
    byId<HTMLButtonElement>('btnEntryContinue').disabled = !canContinue;
    byId('entryNote').textContent = canContinue ? '本机有自动档或手动存档，可继续上次观察。' : '本机还没有存档；开始后会自动记录观察进度。';
    paused = true;
    syncPauseUi();
  }
  byId('btnRain').hidden = false;
  byId<HTMLSelectElement>('scenarioSelect').value = SCENARIO === 'lynx-showcase' ? 'lynx' : SCENARIO;
  byId('hudSave').textContent = loadAuto(SCENARIO) ? '检测到自动存档，可点「续玩」' : listSlotMeta(SCENARIO).some((m) => m.exists) ? '本机有存档' : '未存档';
  window.addEventListener('pagehide', () => { if (!prefs.autosave) return; try { saveAuto(SCENARIO, saveSim(sim, SCENARIO, Date.now(), [...discovered])); } catch { /* ignore */ } });
  (window as any).__WEIJING_LAB__ = {
    getState: () => ({
      seed: SEED, scenario: SCENARIO, view, paused, speed, fps: Number(fps.toFixed(1)),
      camera: { ...stage.getCamera(), transform: stage.getTransform() },
      time: Number(sim.time.toFixed(3)), tick: sim.tick, carcasses: sim.carcasses.length,
      clock: formatGameClock(sim.time), phase: gamePhaseOf(sim.time).label,
      season: seasonOf(sim.time), seasonLabel: formatSeason(sim.time, true),
      playbackScale: PLAYBACK_SCALE, realMinutesPerGameDay: REAL_MINUTES_PER_GAME_DAY, seasonDays: SEASON_DAYS, seasonSeconds: SEASON_SECONDS,
      stats: { ...sim.stats },
      snapshotHash: snapshotHash(sim), selectedId, followId, discoveries: [...discovered], prefs: { ...prefs }, rainT: sim.rainT, fires: sim.fires.length, burntTiles: sim.burnt.length, playerSand: sim.playerSand, paintedSand: sim.paintedSand.length, paintedForest: sim.paintedForest.length,
      entities: aliveEntities(sim).map((e) => ({
        id: e.id, species: e.species, label: e.label, sex: e.sex,
        x: Number(e.x.toFixed(2)), y: Number(e.y.toFixed(2)), facing: e.facing,
        age: Number(e.age.toFixed(1)), growth: Number(growthOfEntity(e).toFixed(1)), matureAge: matureAgeOf(e.species), stage: stageOfEntity(e),
        atlas: e.species === 'lynx' ? (isLynxCub(e.age) ? 'lynx_cub' : 'lynx') : e.species === 'wolf' ? (isWolfCub(e.age) ? 'wolf_cub' : 'wolf') : (SPECIES[e.species].legacySprite || 'lepus_capensis'),
        needs: {
          energy: Number(e.needs.energy.toFixed(3)), water: Number(e.needs.water.toFixed(3)),
          health: Number(e.needs.health.toFixed(3)), stress: Number(e.needs.stress.toFixed(3)),
          stamina: Number(e.needs.stamina.toFixed(3)),
        },
        goal: e.brain.goal, goalScore: Number(e.brain.score.toFixed(3)), targetId: e.brain.targetId,
        mode: e.anim.mode, frame: e.anim.frame, animElapsed: Number(e.anim.elapsed.toFixed(3)),
        animDistance: Number(e.anim.distance.toFixed(3)), progress: Number(e.anim.progress.toFixed(3)),
        actPhase: e.act.phase,
      })),
      events: sim.events.slice(-12).map((ev) => ({ ...ev })),
      bench: { mode: bench.mode, stage: bench.stage, frame: view === 'bench' ? bench.frame() : null },
      benchAnchor: BENCH_ANCHOR,
      actionOrder: benchActionsFor(bench.stage, bench.species),
    }),
    getMeta: () => LYNX_META,
    getCubMeta: () => CUB_META,
    setView: (v: View) => setView(v),
    setBenchMode: (m: BenchMode) => setBench(m),
    setBenchStage: (s: BenchStage) => { setBenchStage(s); return bench.stage; },
    setBenchSpecies: (s: BenchSpecies) => { setBenchSpecies(s); return bench.species; },
    getWolfMeta: () => ({ adult: WOLF_ADULT_META, cub: WOLF_CUB_META }),
    forceGoal: (id: string, goal: Goal) => { const ok = forceGoal(sim, id, goal); renderAll(); updateUi(true); return ok; },
    setNeed: (id: string, need: 'energy' | 'water' | 'health' | 'stress' | 'stamina', v: number) => { const ok = setNeed(sim, id, need, v); updateUi(true); return ok; },
    step: (seconds: number) => {
      const n = Math.max(0, Math.round(seconds / FIXED_DT));
      for (let i = 0; i < n; i++) stepSim(sim, FIXED_DT);
      acc = 0;
      renderAll();
      updateUi(true);
      return { tick: sim.tick, time: sim.time, snapshotHash: snapshotHash(sim) };
    },
    select: (id: string) => select(id),
    spawn: (species: SpeciesId, x: number, y: number, age?: number) => { const e = spawnAnimal(sim, species, x, y, age === undefined ? {} : { age }); renderAll(); updateUi(true); return e.id; },
    setSpeed: (v: number) => { speed = v; byId<HTMLButtonElement>('btnSpeed').textContent = `${speed}×`; updateUi(true); },
    pause: (v?: boolean) => { paused = v === undefined ? !paused : !!v; syncPauseUi(); updateUi(true); },
    reset: () => resetSim(),
    autosaveNow: () => { saveAuto(SCENARIO, saveSim(sim, SCENARIO, Date.now(), [...discovered])); return { time: sim.time, tick: sim.tick }; },
    getCamera: () => ({ ...stage.getCamera(), transform: stage.getTransform() }),
    setCamera: (patch: { zoom?: number; cx?: number; cy?: number }) => { stage.setCamera(patch); renderAll(); updateUi(true); return stage.getCamera(); },
    zoomBy: (factor: number) => { stage.zoomBy(factor); renderAll(); updateUi(true); return stage.getCamera(); },
    panByTiles: (dx: number, dy: number) => { stage.panByTiles(dx, dy); renderAll(); updateUi(true); return stage.getCamera(); },
    resetCamera: () => { stage.resetCamera(sim); renderAll(); updateUi(true); return stage.getCamera(); },
    toJSON: () => ({ note: 'debug API: getState(), setView(), setBenchMode(), forceGoal(), setNeed(), step(), select()', seed: SEED }),
  };
  updateUi(true);
  lastNow = performance.now();
  requestAnimationFrame(loop);
  document.documentElement.dataset.labReady = '1';
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      let reloading = false;
      const announce = () => { if (reg.waiting) byId('btnUpdate').hidden = false; };
      announce();
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) announce(); });
      });
      byId('btnUpdate').addEventListener('click', () => { reg.waiting?.postMessage({ type: 'SKIP_WAITING' }); });
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
    } catch { /* offline unsupported */ }
  });
}

boot().catch((err) => {
  console.error('LAB boot failed', err);
  document.documentElement.dataset.labError = String(err);
});
