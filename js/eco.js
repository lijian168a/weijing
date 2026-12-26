/*!
 * 微境 Microcosm — 像素生态箱引擎（v0.3）
 * 顶视瓦片地图 + 连续坐标动物 + 动物间关系/互动。纯逻辑，无 DOM 依赖，可 Node 测试。MIT License。
 *
 * 核心互动（第一版）：
 *   兔群警报 / 母兔带崽、护崽 / 狐潜行与扑击 / 狼群合作围猎 / 狐狼争食、偷食 / 头狼先吃 / 幼兔玩耍
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.WeijingEco = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COLS = 96;
  const ROWS = 64;
  const EXPAND_COLS = 32; // 每次扩建向东 +32 列
  const EXPAND_ROWS = 16; // 每次扩建向南 +16 行
  const MAX_COLS = 160;
  const MAX_ROWS = 96;
  /** v0.10.0：可选原野地图（真实原型 = 呼伦贝尔 · 莫日格勒河，风格化重画）。 */
  const MAP_PRESETS = Object.freeze({
    fengqi: Object.freeze({
      id: 'fengqi', title: '风栖原野', short: '风栖原野', placeWord: '风栖原野', defaultName: '风栖原野',
      tag: '虚构', blurb: '湖 / 溪 / 林 / 草甸', where: '', note: '', defaultSize: 'standard',
    }),
    hulunbuir: Object.freeze({
      id: 'hulunbuir', title: '呼伦贝尔原野', full: '呼伦贝尔 · 莫日格勒河', short: '呼伦贝尔', placeWord: '呼伦贝尔原野', defaultName: '呼伦贝尔',
      tag: '真实原型', blurb: '莫日格勒河曲 / 呼伦湖 / 樟子松林 / 沙地',
      where: '内蒙古 · 呼伦贝尔市（陈巴尔虎旗—呼伦湖一带，约 49.5°N, 119.8°E）',
      note: '按真实地理气质风格化重画：莫日格勒河曲（“天下第一曲水”）、呼伦湖、大兴安岭西麓樟子松林、呼伦贝尔沙地；不是测绘地图。',
      focus: { x: 0.46, y: 0.43 }, defaultSize: 'grand',
    }),
  });
  /** v0.11.0：原野大小——标准 96×64，或 辽阔 320×200（64,000 格，约 10.4× 面积）。 */
  const MAP_SIZES = Object.freeze({
    standard: Object.freeze({
      id: 'standard', title: '标准 96×64', short: '标准', cols: 96, rows: 64, blurb: '6,144 格 · 当前尺寸',
      note: '标准 96×64 = 6,144 格；可再「扩建原野」到 160×96（+32×16 / 次）。',
    }),
    grand: Object.freeze({
      id: 'grand', title: '辽阔 320×200', short: '辽阔', cols: 320, rows: 200, blurb: '64,000 格 · 约 10.4× 面积',
      note: '辽阔 320×200 = 64,000 格，约为 96×64 的 10.4 倍（长宽约 3.2 倍）；起始即上限，不再显示扩建。',
    }),
  });
  const TILE_PX = 16;
  const DT = 1 / 60;
  /** 1 游戏日 = 10 现实分钟（60 秒 × 10）；1× 速度按真实时间 1:1 推进。 */
  const GAME_DAY_SECONDS = 600;

  /** 0 水 / 1 沙 / 2 草地 / 3 花甸 / 4 林地 / 5 焦土 */
  const TILE = Object.freeze({ WATER: 0, SAND: 1, GRASS: 2, MEADOW: 3, FOREST: 4, ASH: 5 });

  const PROP = Object.freeze({ TREE: 'tree', BUSH: 'bush', ROCK: 'rock', TUFT: 'tuft', FLOWER: 'flower' });
  const BLOCKING = { tree: true, bush: true, rock: true, tuft: false, flower: false };
  const BURNABLE_PROP = { tree: true, bush: true, tuft: true, flower: true };

  /**
   * v0.4 区域系统：地图上的每只动物都属于一个「区域」。
   * 区域不是装饰——它直接参与感知与追猎：
   *   · 密林 / 灌丛（cover）：草兔更难被赤狐发现（狐的发现距离 ×0.76）；
   *     草兔也更晚发现藏在里面的捕食者（被发现距离 ×0.83）。
   *   · 开阔地（open）：狼在追捕 / 包抄时速度 +12%；躲在遮蔽地形里 -10%。
   * 数值只影响区域相关行为，不改物种基础速度与捕食概率。
   */
  const ZONES = Object.freeze({
    water: Object.freeze({ key: 'water', name: '水面', cover: false, open: false, effect: '动物会来喝水；水里不能停留。' }),
    forest: Object.freeze({ key: 'forest', name: '密林', cover: true, open: false, effect: '遮蔽：狐更难发现草兔；草兔更晚发现捕食者；狼追击 −10%；下雨时草兔会来躲雨。' }),
    scrub: Object.freeze({ key: 'scrub', name: '灌丛', cover: true, open: false, effect: '遮蔽：狐更难发现草兔；草兔更晚发现捕食者；狼追击 −10%；下雨时草兔会来躲雨。' }),
    rock: Object.freeze({ key: 'rock', name: '岩石地', cover: false, open: true, effect: '没有遮蔽的开阔地：狼追击 +12%。' }),
    riparian: Object.freeze({ key: 'riparian', name: '水岸', cover: false, open: true, effect: '动物会来水边喝水；开阔地：狼追击 +12%。' }),
    meadow: Object.freeze({ key: 'meadow', name: '草甸', cover: false, open: true, effect: '草多，草兔爱在这里觅食；开阔地：狼追击 +12%。' }),
    sand: Object.freeze({ key: 'sand', name: '沙地', cover: false, open: true, effect: '草兔会来打滚沙浴；开阔地：狼追击 +12%。' }),
    open: Object.freeze({ key: 'open', name: '开阔草地', cover: false, open: true, effect: '开阔地：狼追击 +12%。' }),
  });

  const TRAITS = Object.freeze({
    lepus_capensis: Object.freeze({
      id: 'lepus_capensis',
      label: '草兔',
      kind: 'herbivore',
      speed: 2.05,
      sprint: 4.25,
      sense: 7.5,
      fleeRadius: 6.2,
      alarmRadius: 7.0,
      mature: 480, // 幼崽→成年约 8 现实分钟（1×）；青年/亚成年只缩放成年造型
      energyRate: 0.6,
      waterRate: 0.78,
      eatAt: 66,
      drinkAt: 60,
      drinkRate: 40,
      grazeGain: 30,
      grazeUse: 14,
      birthEnergy: 74,
      birthCooldown: 30,
    }),
    vulpes_vulpes: Object.freeze({
      id: 'vulpes_vulpes',
      label: '赤狐',
      kind: 'carnivore',
      speed: 2.35,
      stalkSpeed: 1.45,
      sprint: 4.9,
      sense: 11,
      huntAt: 80,
      energyRate: 0.62,
      waterRate: 0.55,
      drinkAt: 56,
      drinkRate: 36,
      pounceSpeed: 6.6,
      pounceTime: 0.55,
      pounceChance: 0.66,
      mature: 600, // 赤狐：约 10 现实分钟成年（1 个游戏日）
    }),
    canis_lupus: Object.freeze({
      id: 'canis_lupus',
      label: '狼',
      kind: 'carnivore',
      speed: 2.75,
      sprint: 5.1,
      sense: 12.5,
      huntAt: 80,
      energyRate: 0.55,
      waterRate: 0.5,
      drinkAt: 56,
      drinkRate: 34,
      mature: 720, // 狼：约 12 现实分钟成年（1.2 个游戏日）
    }),
  });

  const SPECIES_IDS = Object.freeze(['lepus_capensis', 'vulpes_vulpes', 'canis_lupus']);

  /** 8 个可观察的行为（与 UI 的「发现」图鉴共用 id）。 */
  const DISCOVERIES = Object.freeze([
    { id: 'alarm', name: '第一声警报', hint: '先亲手布置原野（铺沙 / 种草 / 下雨 / 火等），再看狐或狼靠近兔群，草兔跳脚报警。' },
    { id: 'mother', name: '母兔带崽', hint: '看幼兔跟着母兔，或看母兔挡在幼兔前面。' },
    { id: 'fox-stalk', name: '潜行者', hint: '看赤狐压低身体、慢慢靠近一只草兔。' },
    { id: 'fox-pounce', name: '一线之间', hint: '先见过「潜行者」，再看赤狐朝草兔扑上去（扑中、扑空都算）。' },
    { id: 'wolf-pack', name: '双狼围猎', hint: '先亲手放生至少一只狼，再让两只狼一起盯上同一只草兔。' },
    { id: 'contest', name: '争食者', hint: '先见过「一线之间」，再让狼和赤狐抢同一具猎物（抢走或偷吃都算）。' },
    { id: 'play', name: '幼兔的午后', hint: '先亲手放生过草兔、见过「母兔带崽」，再看两只幼兔在草地上追逐玩耍。' },
    { id: 'rank', name: '头狼先吃', hint: '先见过「争食者」，再让两只狼同挤一具猎物：看头狼低吼、年轻的狼退让。' },
  ]);

  /** v0.45.0：图鉴「它在原野里」——按物种过滤现有发现 / 行为统计（不新增数值；无数据的物种返回 null → UI 隐藏整块） */
  const GUIDE_BEHAVIORS = Object.freeze({
    lepus_capensis: Object.freeze([
      Object.freeze({ label: '兔群警报', discovery: 'alarm' }),
      Object.freeze({ label: '母兔护崽', discovery: 'mother' }),
      Object.freeze({ label: '沙地打滚', stat: 'dusts' }),
      Object.freeze({ label: '躲雨', stat: 'shelters' }),
      Object.freeze({ label: '幼兔玩耍', discovery: 'play' }),
      Object.freeze({ label: '兔群同向逃散', stat: 'alarmHerd' }),
    ]),
    vulpes_vulpes: Object.freeze([
      Object.freeze({ label: '潜行靠近', discovery: 'fox-stalk' }),
      Object.freeze({ label: '扑击', discovery: 'fox-pounce' }),
      Object.freeze({ label: '狐狼争食', discovery: 'contest' }),
      Object.freeze({ label: '偷吃一口', stat: 'steals' }),
      Object.freeze({ label: '结伴配对', stat: 'foxPairs' }),
      Object.freeze({ label: '守护巢域', stat: 'foxTerritory' }),
    ]),
    canis_lupus: Object.freeze([
      Object.freeze({ label: '双狼围猎', discovery: 'wolf-pack' }),
      Object.freeze({ label: '头狼先吃', discovery: 'rank' }),
      Object.freeze({ label: '狐狼争食', discovery: 'contest' }),
      Object.freeze({ label: '抢走狐的猎物', stat: 'robs' }),
      Object.freeze({ label: '顶替头狼', stat: 'rankChanges' }),
    ]),
  });
  /** 已发现 / 见过由当前存档的 discoveries + world.stats 计算；没有映射的物种返回 null。 */
  function guideBehaviorsOf(spId, discoveries, stats) {
    const defs = GUIDE_BEHAVIORS[spId];
    if (!defs || !defs.length) return null;
    const done = Array.isArray(discoveries) ? discoveries : [];
    const st = stats && typeof stats === 'object' ? stats : {};
    const items = defs.map((d) => ({
      label: d.label,
      seen: d.discovery ? done.includes(d.discovery) : (Number(st[d.stat] || 0) > 0),
    }));
    return { items, seen: items.filter((x) => x.seen).length, total: items.length };
  }

  /** v0.46.0 Phase1：地图尺度——96×64 = 1，320×200 = 2.5（上限）。领地 / 警戒半径都乘以它。 */
  function mapScaleOf(cols, rows) {
    const c = Number(cols) || 96, r = Number(rows) || 64;
    return Math.max(1, Math.min(2.5, Math.sqrt((c * r) / 6144)));
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash2(x, y) {
    let h = (x | 0) * 374761393 + (y | 0) * 668265263;
    h = (h ^ (h >>> 13)) * 1274126177;
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function stageOf(age, species) {
    const mature = (TRAITS[species] || TRAITS.lepus_capensis).mature || 480;
    if (age < mature * 0.25) return '幼崽';
    if (age < mature * 0.5) return '青年';
    if (age < mature) return '亚成年';
    return '成年';
  }

  /** 自然叫法：草兔幼崽 / 青年草兔 / 亚成年草兔 / 成年草兔。 */
  function stageNoun(species, stageLabel) {
    const label = (TRAITS[species] || {}).label || species;
    if (!stageLabel) return label;
    return stageLabel === '幼崽' ? `${label}幼崽` : `${stageLabel}${label}`;
  }

  /** 与 stageOf 对应的精灵图阶段：pup / young / subadult / adult。 */
  function stageKeyOf(age, species) {
    const mature = (TRAITS[species] || TRAITS.lepus_capensis).mature || 480;
    if (age < mature * 0.25) return 'pup';
    if (age < mature * 0.5) return 'young';
    if (age < mature) return 'subadult';
    return 'adult';
  }

  /** 第几天（从 1 开始）：1 个游戏日 = 600 秒（1× 下 10 现实分钟）。 */
  function dayOf(time) {
    return Math.floor(Math.max(0, time) / GAME_DAY_SECONDS) + 1;
  }

  /* ───────────────────────── v0.6 昼夜时间 ─────────────────────────
     1 游戏日 = 600 秒（1× 下 10 现实分钟）；一天从清晨 06:00 起算，
     24 小时循环：06:00 清晨 → 正午 → 18:00 黄昏 → 00:00 深夜 → 次日 06:00。 */
  const DAY_START_MINUTES = 6 * 60;
  function gameClockMinutes(time) {
    const t = ((time % GAME_DAY_SECONDS) + GAME_DAY_SECONDS) % GAME_DAY_SECONDS;
    return (DAY_START_MINUTES + (t / GAME_DAY_SECONDS) * 1440) % 1440;
  }
  function formatGameClock(time) {
    const m = Math.floor(gameClockMinutes(time) + 1e-6) % 1440;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm;
  }
  function gamePhaseOf(time) {
    const m = gameClockMinutes(time);
    if (m < 270) return { key: 'deepnight', label: '深夜' };  // 00:00–04:30
    if (m < 390) return { key: 'dawn', label: '清晨' };       // 04:30–06:30
    if (m < 660) return { key: 'morning', label: '上午' };    // 06:30–11:00
    if (m < 840) return { key: 'noon', label: '正午' };       // 11:00–14:00
    if (m < 1020) return { key: 'afternoon', label: '午后' }; // 14:00–17:00
    if (m < 1170) return { key: 'dusk', label: '黄昏' };      // 17:00–19:30
    return { key: 'night', label: '入夜' };                   // 19:30–24:00
  }
  function isNightAt(time) {
    const k = gamePhaseOf(time).key;
    return k === 'night' || k === 'deepnight';
  }
  /** v0.37.0 风场：随时间缓慢转向 / 变强变弱；返回单位风向（0=东，+y=南）与 0–1 风速。 */
  function windAt(time) {
    const t = time || 0;
    const angle = 0.55 + 0.9 * Math.sin(t / 43 + 0.4) + 0.35 * Math.sin(t / 17 + 1.1);
    const speed = Math.max(0, Math.min(1, 0.38 + 0.24 * Math.sin(t / 29 + 0.8) + 0.12 * Math.sin(t / 11 + 0.3)));
    return { angle, ux: Math.cos(angle), uy: Math.sin(angle), speed };
  }
  // 昼夜光线：[游戏内分钟, 暗度 0–1, 暖光 0–1]
  const DAY_LIGHT_STOPS = [
    [0, 0.52, 0], [270, 0.48, 0.03], [330, 0.30, 0.10], [390, 0.10, 0.13],
    [450, 0.02, 0.04], [510, 0, 0], [990, 0, 0], [1050, 0.05, 0.10],
    [1110, 0.13, 0.15], [1170, 0.32, 0.10], [1230, 0.46, 0.03], [1320, 0.52, 0], [1440, 0.52, 0],
  ];
  function dayLightOf(time) {
    const m = gameClockMinutes(time);
    let i = 0;
    while (i < DAY_LIGHT_STOPS.length - 2 && m >= DAY_LIGHT_STOPS[i + 1][0]) i++;
    const a = DAY_LIGHT_STOPS[i];
    const b = DAY_LIGHT_STOPS[i + 1];
    const f = (m - a[0]) / ((b[0] - a[0]) || 1);
    return {
      darkness: Math.round((a[1] + (b[1] - a[1]) * f) * 1000) / 1000,
      warm: Math.round((a[2] + (b[2] - a[2]) * f) * 1000) / 1000,
    };
  }

  /* ───────────────────────── v0.5 行为切片：健康 / 应激 / 自信 ─────────────────────────
     头狼—下级狼—同一具猎物：头狼低吼（threat）→ 下级低头退让（submit）→ 头狼先吃。
     这里只落一条最小垂直切片；不引入 fight / 受伤 / 完整发现节奏重做。 */
  const THREAT_TIME = 1.4;       // 头狼低吼威慑的时长（秒）
  const SUBMIT_TIME = 2.2;       // 下级低头退让 / 后退的时长（秒）
  const THREAT_COOLDOWN = 4.0;   // 同一只头狼两次威胁之间的冷却（秒；报告建议 2–4 秒）
  const SUBMIT_AVOID_TIME = 7.0; // 退让后暂时不再凑回这具残骸的时间（秒）
  const SIZE_SCORE = Object.freeze({ lepus_capensis: 28, vulpes_vulpes: 55, canis_lupus: 90 });

  function rankTitleOf(a) {
  if (!a || a.species !== 'canis_lupus') return '';
  const r = Math.max(0, a.rank == null ? 0 : a.rank | 0);
  return r === 0 ? '头狼' : r === 1 ? '副手' : r === 2 ? '群员' : '边缘成员';
}

function rankScoreOf(a) {
    if (a.species !== 'canis_lupus') return 50;
    if (a.rank === 0) return 100;
    return Math.max(20, 45 - (a.rank - 1) * 12);
  }

  /** 派生自信（不显示成条）：health .30 + stamina .20 + size .25 + rank .15 + ally .10 + boldness .10 */
  function confidenceOf(a, world) {
    if (!a) return 0;
    let allies = 0;
    if (world && world.animals) {
      for (const o of world.animals) {
        if (o === a || !o.alive || o.held || o.species !== a.species) continue;
        if (Math.hypot(o.x - a.x, o.y - a.y) <= 6.5) allies++;
      }
    }
    const allyScore = Math.min(100, 25 + allies * 40);
    const health = a.health == null ? 100 : a.health;
    const stamina = a.stamina == null ? 100 : a.stamina;
    const bold = a.boldness == null ? 50 : a.boldness;
    const score =
      health * 0.30 + stamina * 0.20 + (SIZE_SCORE[a.species] || 30) * 0.25 +
      rankScoreOf(a) * 0.15 + allyScore * 0.10 + bold * 0.10;
    return clamp(score, 0, 100);
  }

  /** v0.30.0：受伤影响行动——health<55 跛行减速，<35 更明显。 */
  function limpMulOf(a) {
    const h = a && a.health != null ? a.health : 100;
    if (h < 35) return 0.68;
    if (h < 55) return 0.82;
    return 1;
  }

  /** 情绪词：平静 / 警觉 / 紧张 / 愤怒 / 害怕（stress + intent，不单独做条）。 */
  function moodOf(a) {
    if (!a) return '平静';
    if (a.intent === 'threat' || a.intent === 'standoff' || a.intent === 'lunge' || a.intent === 'fight_clash') return '愤怒';
    if (a.intent === 'submit' || a.intent === 'flee' || a.intent === 'hurt' || a.intent === 'fear') return '害怕';
    if (a.alertT > 0 || a.intent === 'guard' || a.intent === 'wait') return '警觉';
    if ((a.stress || 0) >= 60) return '紧张';
    if ((a.stress || 0) >= 28) return '警觉';
    return '平静';
  }

  class EcoWorld {
    constructor(options = {}) {
      this.cols = options.cols || COLS;
      this.rows = options.rows || ROWS;
      this.seed = (options.seed == null ? 20261217 : options.seed) >>> 0;
      this.preset = options.preset === 'hulunbuir' ? 'hulunbuir' : 'fengqi';
      this.rng = mulberry32(this.seed);
      this.tiles = new Uint8Array(this.cols * this.rows);
      // 草量与焦土年龄需要小数累加（Uint8 会把每帧的小数截成 0）
      this.grass = new Float32Array(this.cols * this.rows);
      this.ashAge = new Float32Array(this.cols * this.rows);
      this.blocked = new Uint8Array(this.cols * this.rows);
      this.props = [];
      this.propMap = new Map();
      this.fires = [];
      this.animals = [];
      this.carcasses = [];
    this.seeds = []; // v0.38.0：随风飘的草籽 {x,y,vx,vy,life,ttl,src}
    this._seedAcc = 0;
    this._seedScan = 0;
      this.dying = [];
      this.events = [];
      this.tick = 0;
      this.time = 0;
      this.rainT = 0;
      this.rainClouds = []; // v0.39.0：雨云（归一化云心 + 半径；随风漂）
      this.wind = windAt(0); // v0.37.0：风场（_updateWeather 按世界时间刷新）
      this.playerSand = false; // v0.8.0：玩家铺过沙地后，草兔才会去沙浴（默认世界 / 旧存档保持原行为）
      this.playerTouched = false; // v0.17.0：玩家亲手放生 / 布置 / 下雨 / 火 / 铺沙等 → 部分发现才解锁
      this.playerActions = { rabbit: false, wolf: false, env: false }; // v0.25.0：更细门槛——放生过草兔 / 放生过狼 / 亲手布置过环境
      this.rabbitCap = options.rabbitCap || 12;
      this.maxAnimals = options.maxAnimals || 48;
      this._nextId = 1;
      this._nextPropId = 1;
      this._nextCarcassId = 1;
      this._lastEmit = {};
      this._lastAlarmAt = -99;
      this._skipInitialAnimals = options.animals === false;
      this.stats = {
        births: 0,
        predations: 0,
        deaths: {},
        alarms: 0,
        packHunts: 0,
        robs: 0,
        steals: 0,
        ranks: 0,
    rankChanges: 0, // v0.40.0：挑战者赢下头狼 → 狼群等级交换的次数
    foxPairs: 0, // v0.41.0：赤狐配对次数
    foxTerritory: 0, // v0.41.0：赤狐巢域防御次数
    foxAvoids: 0, // v0.46.0 Phase1：赤狐发现狼 → 警戒 / 绕开次数
    foxWolfHolds: 0, // v0.46.0 Phase1：赤狐在巢域对狼 threat 次数
    wolfCoreAlerts: 0, // v0.46.0 Phase1：狼察觉狐进入核心的警戒次数
    wolfTerritory: 0, // v0.46.0 Phase1：狼对核心内不走的狐发起 territory 对峙次数
    nightRests: 0, // v0.35.0：夜间伏栖次数
    dayRests: 0, // v0.47.0 Step 1：通用白天 / 饱食后歇息次数（夜间夜栖仍计 nightRests）
    nightHunts: 0, // v0.35.0：夜间狐狩猎思考次数
    seedsReleased: 0, // v0.38.0：随风飘出的草籽数
    seedsLanded: 0, // v0.38.0：成功扎根的草籽数
    alarmHerd: 0, // v0.36.0：听到警报后跟着朝同一方向逃的草兔数
        plays: 0,
        dusts: 0,
        shelters: 0,
        stolenMeat: 0,
        threats: 0,
        submits: 0,
        motherThreats: 0,
        motherHurts: 0,
        fights: 0,
        lunges: 0,
        hits: 0,
        misses: 0,
        wounds: 0,
      };
      if (options.snapshot) {
        this._loadSnapshot(options.snapshot);
      } else if (options.populate !== false) {
        this.generate(options.seed);
      }
    }

    /* ───────────────────────── 基础访问 ───────────────────────── */

    inBounds(x, y) {
      return x >= 0 && y >= 0 && x < this.cols && y < this.rows;
    }

    idx(x, y) {
      return y * this.cols + x;
    }

    get(x, y) {
      return this.inBounds(x, y) ? this.tiles[y * this.cols + x] : TILE.WATER;
    }

    setTile(x, y, type, grassAmt) {
      if (!this.inBounds(x, y)) return;
      const i = y * this.cols + x;
      this.tiles[i] = type;
      this.grass[i] = type === TILE.WATER || type === TILE.SAND || type === TILE.ASH ? 0 : grassAmt == null ? 70 : grassAmt;
      this.ashAge[i] = 0;
    }

    _propAt(x, y) {
      return this.propMap.get(y * this.cols + x) || null;
    }

    _addProp(kind, x, y, opts = {}) {
      if (!this.inBounds(x, y)) return null;
      const i = y * this.cols + x;
      if (this.tiles[i] === TILE.WATER) return null;
      if (this.propMap.has(i)) return null;
      if (opts.onlyOn && !opts.onlyOn.includes(this.tiles[i])) return null;
      const p = {
        id: this._nextPropId++,
        kind,
        x,
        y,
        variant: opts.variant == null ? (hash2(x * 7 + 3, y * 11 + 5) * 4) | 0 : opts.variant,
      };
      this.props.push(p);
      this.propMap.set(i, p);
      if (BLOCKING[kind]) this.blocked[i] = 1;
      return p;
    }

    _removePropAt(x, y) {
      const i = y * this.cols + x;
      const p = this.propMap.get(i);
      if (!p) return false;
      this.propMap.delete(i);
      this.blocked[i] = 0;
      const k = this.props.indexOf(p);
      if (k >= 0) this.props.splice(k, 1);
      return true;
    }

    _passable(x, y) {
      if (!this.inBounds(x, y)) return false;
      const i = y * this.cols + x;
      return this.tiles[i] !== TILE.WATER && !this.blocked[i];
    }

    _passableFloat(x, y) {
      return this._passable(Math.floor(x), Math.floor(y));
    }

    _tileOf(a) {
      return { x: clamp(Math.floor(a.x), 0, this.cols - 1), y: clamp(Math.floor(a.y), 0, this.rows - 1) };
    }

    /**
     * 区域判定：水 / 密林 / 灌丛 / 岩石地 / 水岸 / 草甸 / 沙地 / 开阔草地。
     * 以「最近 3×3 内的树/灌木/石头」与「2 格内有水」判定，纯函数、无缓存、不改世界。
     */
    zoneAt(x, y) {
      const tx = clamp(Math.floor(x), 0, this.cols - 1);
      const ty = clamp(Math.floor(y), 0, this.rows - 1);
      const t = this.tiles[ty * this.cols + tx];
      if (t === TILE.WATER) return ZONES.water;
      let nearWater = false;
      let nearTree = false;
      let nearBush = false;
      let nearRock = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const p = this._propAt(tx + dx, ty + dy);
          if (!p) continue;
          if (p.kind === PROP.TREE) nearTree = true;
          else if (p.kind === PROP.BUSH) nearBush = true;
          else if (p.kind === PROP.ROCK) nearRock = true;
        }
      }
      for (let dy = -2; dy <= 2 && !nearWater; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > 3) continue;
          const nx = tx + dx;
          const ny = ty + dy;
          if (!this.inBounds(nx, ny)) continue;
          if (this.tiles[ny * this.cols + nx] === TILE.WATER) { nearWater = true; break; }
        }
      }
      if (t === TILE.FOREST || nearTree) return ZONES.forest;
      if (nearBush) return ZONES.scrub;
      if (nearRock) return ZONES.rock;
      if (nearWater) return ZONES.riparian;
      if (t === TILE.MEADOW) return ZONES.meadow;
      if (t === TILE.SAND) return ZONES.sand;
      return ZONES.open;
    }

    /** 区域对「追捕 / 包抄」速度的倍率：狼在开阔地 +12%，在遮蔽地形 −10%；其他情况 1。 */
    pursuitSpeedMul(a, intent) {
      if (a.species === 'canis_lupus' && (intent === 'hunt' || intent === 'flank')) {
        const z = this.zoneAt(a.x, a.y);
        if (z.open) return 1.12;
        if (z.cover) return 0.9;
      }
      return 1;
    }

    /* ───────────────────────── 初始化地图 ───────────────────────── */

    _noise(x, y) {
      const fx = x / this.cols;
      const fy = y / this.rows;
      return (
        Math.sin(fx * 7.1 + 0.6 + Math.sin(fy * 5.3) * 0.7) * 0.36 +
        Math.sin(fy * 8.4 + 2.1 + Math.sin(fx * 6.7) * 0.8) * 0.28 +
        Math.sin((fx + fy) * 11.2 + 0.3) * 0.2 +
        hash2(x * 3 + 17, y * 5 + 29) * 0.16
      );
    }

    _pondDist(x, y, cx, cy, r, wobble) {
      const ang = Math.atan2(y - cy, x - cx);
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      return d - (Math.sin(ang * 3 + (wobble || 0)) + Math.sin(ang * 5 + 1.2)) * 0.55;
    }

    /* v0.10.0：真实原型——呼伦贝尔原野（莫日格勒河 / 呼伦湖 / 樟子松林 / 沙地，风格化重画） */
    _generateHulunbuir() {
      const { cols, rows } = this;
      const salt = this.seed % 997;
      const S = Math.max(0.75, Math.min(cols / 96, rows / 64));
      const h = (x, y, k) => hash2(x * 13 + 7 + (k || 0) * 5 + salt, y * 17 + 9 + (k || 0) * 3);
      const inEll = (u, v, cx, cy, rx, ry, wob, ph) => {
        const dx = (u - cx) / rx;
        const dy = (v - cy) / ry;
        const a = Math.atan2(dy, dx);
        const r = Math.hypot(dx, dy);
        const w = 1 + (wob || 0) * (0.6 * Math.sin(a * 3 + (ph || 0)) + 0.4 * Math.sin(a * 5 + 1.2 + (ph || 0)));
        return r < w;
      };
      // 1) 草原底色
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const r = h(x, y, 1);
          this.tiles[i] = TILE.GRASS;
          this.grass[i] = 62 + ((r * 28) | 0);
        }
      }
      // 2) 草甸（呼伦贝尔草原）
      const meadows = [
        [0.46, 0.48, 0.36, 0.31, 0.10, 0.3], [0.27, 0.33, 0.22, 0.20, 0.12, 1.7],
        [0.60, 0.55, 0.20, 0.16, 0.10, 2.4], [0.40, 0.17, 0.22, 0.11, 0.10, 3.1],
      ];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const u = (x + 0.5) / cols;
          const v = (y + 0.5) / rows;
          if (meadows.some((m) => inEll(u, v, m[0], m[1], m[2], m[3], m[4], m[5]))) {
            const i = y * cols + x;
            this.tiles[i] = TILE.MEADOW;
            this.grass[i] = 84 + ((h(x, y, 2) * 12) | 0);
          }
        }
      }
      // 3) 呼伦贝尔沙地
      const sands = [
        [0.39, 0.69, 0.16, 0.085, 0.14, 0.6], [0.67, 0.79, 0.14, 0.13, 0.14, 2.2],
        [0.56, 0.61, 0.075, 0.05, 0.18, 4.0], [0.30, 0.21, 0.05, 0.035, 0.20, 1.0],
      ];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const u = (x + 0.5) / cols;
          const v = (y + 0.5) / rows;
          if (sands.some((m) => inEll(u, v, m[0], m[1], m[2], m[3], m[4], m[5]))) {
            const i = y * cols + x;
            this.tiles[i] = TILE.SAND;
            this.grass[i] = 0;
          }
        }
      }
      // 4) 水面：呼伦湖（西南）、牛轭湖、莫日格勒河（横贯中北部的曲水）
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const u = (x + 0.5) / cols;
          const v = (y + 0.5) / rows;
          const i = y * cols + x;
          if (inEll(u, v, 0.19, 0.72, 0.145, 0.18, 0.14, 0.7) || inEll(u, v, 0.285, 0.625, 0.07, 0.065, 0.18, 2.0)) {
            this.tiles[i] = TILE.WATER;
            this.grass[i] = 0;
          }
        }
      }
      // 湖心小岛
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const u = (x + 0.5) / cols;
          const v = (y + 0.5) / rows;
          if (inEll(u, v, 0.162, 0.712, 0.022, 0.036, 0.15, 1.2)) {
            const i = y * cols + x;
            this.tiles[i] = TILE.MEADOW;
            this.grass[i] = 86;
          }
        }
      }
      const oxbows = [
        [0.63, 0.44, 0.032, 0.05], [0.43, 0.135, 0.038, 0.028], [0.30, 0.43, 0.028, 0.042],
        [0.74, 0.13, 0.028, 0.04], [0.50, 0.63, 0.028, 0.022],
      ];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const u = (x + 0.5) / cols;
          const v = (y + 0.5) / rows;
          if (oxbows.some((o) => inEll(u, v, o[0], o[1], o[2], o[3], 0.14, x + y * 0.7))) {
            const i = y * cols + x;
            this.tiles[i] = TILE.WATER;
            this.grass[i] = 0;
          }
        }
      }
      const riverV = (u) => 0.31 + 0.145 * Math.sin(u * 15.5 + 0.55) + 0.05 * Math.sin(u * 27.5 + 1.3);
      const riverW = Math.max(1.0, 1.15 * S);
      for (let x = 0; x < cols; x++) {
        const cy = riverV((x + 0.5) / cols) * rows;
        const y0 = Math.max(0, Math.floor(cy - riverW - 1));
        const y1 = Math.min(rows - 1, Math.ceil(cy + riverW + 1));
        for (let y = y0; y <= y1; y++) {
          if (Math.abs(y + 0.5 - cy) <= riverW) {
            const i = y * cols + x;
            this.tiles[i] = TILE.WATER;
            this.grass[i] = 0;
          }
        }
      }
      // 5) 大兴安岭西麓樟子松林带（东侧）+ 东南沙地樟子松林（红花尔基式）
      const forest = new Uint8Array(cols * rows);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (this.tiles[i] === TILE.WATER) continue;
          const u = (x + 0.5) / cols;
          const v = (y + 0.5) / rows;
          const beltLine = 0.862 + 0.048 * Math.sin(v * 5.5 + 0.8) + 0.025 * Math.sin(v * 13 + 2.1);
          const belt = u > beltLine - (h(x, y, 7) < 0.32 ? 0.03 : 0);
          const pine = inEll(u, v, 0.69, 0.79, 0.105, 0.105, 0.16, 1.9);
          const pineEdge = inEll(u, v, 0.69, 0.79, 0.145, 0.14, 0.13, 1.9) && h(x, y, 5) < 0.42;
          if (belt || pine || pineEdge) {
            this.tiles[i] = TILE.FOREST;
            this.grass[i] = Math.max(46, Math.min(78, this.grass[i] || 48));
            forest[i] = 1;
          }
        }
      }
      // 6) 岸线沙带（水边一圈；林带贴水处保留森林）
      const bank = new Uint8Array(cols * rows);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (this.tiles[i] === TILE.WATER || forest[i]) continue;
          let near = false;
          for (let dy = -1; dy <= 1 && !near; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (this.inBounds(nx, ny) && this.tiles[ny * cols + nx] === TILE.WATER) { near = true; break; }
            }
          }
          if (near) {
            this.tiles[i] = TILE.SAND;
            this.grass[i] = 0;
            bank[i] = 1;
          }
        }
      }
      // 7) 树石花草
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const t = this.tiles[i];
          if (t === TILE.WATER) continue;
          const r = h(x, y, 4);
          if (t === TILE.FOREST) {
            if (r < 0.30) this._addProp(PROP.TREE, x, y, { variant: (h(x, y, 6) * 3) | 0 });
            else if (r < 0.39) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.415) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.55) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.61) this._addProp(PROP.FLOWER, x, y);
          } else if (t === TILE.MEADOW) {
            if (r < 0.085) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.25) this._addProp(PROP.FLOWER, x, y);
            else if (r < 0.262) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.266) this._addProp(PROP.ROCK, x, y);
          } else if (t === TILE.GRASS) {
            if (r < 0.035) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.075) this._addProp(PROP.FLOWER, x, y);
            else if (r < 0.086) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.092) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.096) this._addProp(PROP.TREE, x, y, { variant: 2 });
          } else if (t === TILE.SAND) {
            if (r < 0.012) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.02) this._addProp(PROP.FLOWER, x, y);
            else if (r < 0.027) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.031) this._addProp(PROP.BUSH, x, y);
          }
        }
      }
      // 8) 河岸 / 湖岸的柳丛（离水 2 格内的草 / 草甸）
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (this.tiles[i] !== TILE.GRASS && this.tiles[i] !== TILE.MEADOW) continue;
          let near = false;
          for (let dy = -2; dy <= 2 && !near; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > 3) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (this.inBounds(nx, ny) && this.tiles[ny * cols + nx] === TILE.WATER) { near = true; break; }
            }
          }
          if (near && h(x, y, 8) < 0.16) this._addProp(PROP.BUSH, x, y);
        }
      }
      // 9) 几处岩石露头
      const rockSpots = [[0.845, 0.25, 0.05, 0.045], [0.32, 0.855, 0.05, 0.035], [0.105, 0.57, 0.065, 0.042], [0.92, 0.78, 0.04, 0.05]];
      for (const s of rockSpots) {
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            if (this.tiles[i] === TILE.WATER || this._propAt(x, y)) continue;
            const u = (x + 0.5) / cols;
            const v = (y + 0.5) / rows;
            if (!inEll(u, v, s[0], s[1], s[2], s[3], 0.16, x * 0.3)) continue;
            const r = h(x, y, 9);
            if (r < 0.42) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.58) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.68) this._addProp(PROP.FLOWER, x, y);
          }
        }
      }
      // 呼伦贝尔的天然沙地 / 沙带，本来就吸引草兔沙浴（真实原野直接启用）
      this.playerSand = true;
    }

    generate(seed) {
      if (seed != null) {
        this.seed = seed >>> 0;
        this.rng = mulberry32(this.seed);
      }
      if (this.preset === 'hulunbuir') {
        this._generateHulunbuir();
        return;
      }
      const { cols, rows } = this;
      const salt = this.seed % 1009;
      const saltW = (salt % 97) * 0.002;
      const inEllipse = (x, y, e, pad) => {
        const dx = (x + 0.5 - e.x) / e.rx;
        const dy = (y + 0.5 - e.y) / e.ry;
        const ang = Math.atan2(dy, dx);
        const wob = 1 + 0.09 * Math.sin(ang * 3 + (e.w || 0) + saltW) + 0.05 * Math.sin(ang * 5 + 1.2 + (e.w || 0));
        return Math.hypot(dx, dy) < wob * (pad == null ? 1 : pad);
      };
      const segDist = (px, py, x1, y1, x2, y2) => {
        const vx = x2 - x1;
        const vy = y2 - y1;
        const l2 = vx * vx + vy * vy;
        let t = l2 ? ((px - x1) * vx + (py - y1) * vy) / l2 : 0;
        t = clamp(t, 0, 1);
        return Math.hypot(px - (x1 + vx * t), py - (y1 + vy * t));
      };

      // 96×64 原野分区：中央草甸、西北 / 东南密林、东北林、西南树丛；
      // 大湖 + 小塘 + 从东北流下的小溪；西侧岩石地、三处灌丛、沙土小径。
      const meadows = [
        { x: cols * 0.45, y: rows * 0.5, rx: cols * 0.21, ry: rows * 0.21, w: 0.4 },
        { x: cols * 0.29, y: rows * 0.69, rx: cols * 0.1, ry: rows * 0.09, w: 1.8 },
        { x: cols * 0.52, y: rows * 0.16, rx: cols * 0.11, ry: rows * 0.08, w: 2.7 },
      ];
      const forests = [
        { x: cols * 0.155, y: rows * 0.25, rx: cols * 0.165, ry: rows * 0.185, w: 0.2 },
        { x: cols * 0.8, y: rows * 0.74, rx: cols * 0.155, ry: rows * 0.175, w: 1.4 },
        { x: cols * 0.84, y: rows * 0.15, rx: cols * 0.095, ry: rows * 0.095, w: 2.6 },
        { x: cols * 0.065, y: rows * 0.72, rx: cols * 0.06, ry: rows * 0.1, w: 1.1 },
      ];
      const ponds = [
        { x: cols * 0.65, y: rows * 0.61, rx: cols * 0.092, ry: rows * 0.112, w: 0.4 },
        { x: cols * 0.275, y: rows * 0.765, rx: cols * 0.048, ry: rows * 0.042, w: 2.1 },
      ];
      const stream = [
        [cols * 0.86, rows * 0.035], [cols * 0.815, rows * 0.105], [cols * 0.775, rows * 0.185],
        [cols * 0.74, rows * 0.265], [cols * 0.705, rows * 0.35], [cols * 0.675, rows * 0.45], [cols * 0.655, rows * 0.53],
      ];
      const streamAt = (x, y, pad) => {
        for (let i = 0; i < stream.length - 1; i++) {
          if (segDist(x + 0.5, y + 0.5, stream[i][0], stream[i][1], stream[i + 1][0], stream[i + 1][1]) < 1.25 + (pad || 0)) return true;
        }
        return false;
      };
      const nearPond = (x, y, pad) => ponds.some((p) => inEllipse(x, y, p, pad));
      const nearWater = (x, y, pad) => nearPond(x, y, pad) || streamAt(x, y, pad);

      // 1) 地形：草地 / 草甸 / 林地 / 水
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          let t = TILE.GRASS;
          if (meadows.some((m) => inEllipse(x, y, m))) t = TILE.MEADOW;
          if (forests.some((f) => inEllipse(x, y, f))) t = TILE.FOREST;
          if (nearPond(x, y) || streamAt(x, y)) t = TILE.WATER;
          this.tiles[i] = t;
          const g = hash2(x + 31 + salt, y + 17 + salt);
          this.grass[i] = t === TILE.MEADOW ? 84 + (g * 14) | 0 : t === TILE.FOREST ? 44 + (g * 26) | 0 : t === TILE.GRASS ? 68 + (g * 26) | 0 : 0;
        }
      }

      // 2) 沙岸：水边约 2 格宽；林地保持原样
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (this.tiles[i] === TILE.WATER || this.tiles[i] === TILE.FOREST) continue;
          if (nearWater(x, y, 1.24)) {
            this.tiles[i] = TILE.SAND;
            this.grass[i] = 0;
          }
        }
      }

      // 3) 沙土小径：从草甸通往大湖，再岔向小塘
      const stampTrail = (pts, width) => {
        for (let k = 0; k < pts.length - 1; k++) {
          const x1 = pts[k][0], y1 = pts[k][1], x2 = pts[k + 1][0], y2 = pts[k + 1][1];
          const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 1.5));
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const cx = x1 + (x2 - x1) * t;
            const cy = y1 + (y2 - y1) * t;
            for (let dy = -2; dy <= 2; dy++) {
              for (let dx = -2; dx <= 2; dx++) {
                if (dx * dx + dy * dy > width * width) continue;
                const nx = Math.round(cx) + dx;
                const ny = Math.round(cy) + dy;
                if (!this.inBounds(nx, ny)) continue;
                const ti = this.idx(nx, ny);
                if (this.tiles[ti] === TILE.WATER || this.tiles[ti] === TILE.FOREST) continue;
                this.tiles[ti] = TILE.SAND;
                this.grass[ti] = 0;
              }
            }
          }
        }
      };
      stampTrail([[cols * 0.4, rows * 0.585], [cols * 0.46, rows * 0.61], [cols * 0.51, rows * 0.63], [cols * 0.56, rows * 0.64], [cols * 0.61, rows * 0.645]], 0.95);
      stampTrail([[cols * 0.46, rows * 0.61], [cols * 0.405, rows * 0.66], [cols * 0.36, rows * 0.705], [cols * 0.32, rows * 0.75]], 0.85);

      // 4) 基础植被
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const t = this.tiles[i];
          if (t === TILE.WATER) continue;
          const r = hash2(x * 13 + 7 + salt, y * 17 + 9 + salt * 3);
          if (t === TILE.FOREST) {
            if (r < 0.21) this._addProp(PROP.TREE, x, y, { variant: (hash2(x + salt, y) * 3) | 0 });
            else if (r < 0.3) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.325) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.44) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.485) this._addProp(PROP.FLOWER, x, y);
          } else if (t === TILE.GRASS) {
            if (r < 0.035) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.07) this._addProp(PROP.FLOWER, x, y);
            else if (r < 0.075) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.081) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.085) this._addProp(PROP.TREE, x, y, { variant: 2 });
          } else if (t === TILE.MEADOW) {
            if (r < 0.07) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.2) this._addProp(PROP.FLOWER, x, y);
            else if (r < 0.208) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.214) this._addProp(PROP.ROCK, x, y);
          } else if (t === TILE.SAND) {
            if (r < 0.006) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.012) this._addProp(PROP.TUFT, x, y);
          }
        }
      }

      // 5) 灌丛 / 岩石地：让「区域」在画面上也有明显性格
      const scrubSpots = [
        { x: cols * 0.225, y: rows * 0.79, rx: 4.8, ry: 4.2 },
        { x: cols * 0.855, y: rows * 0.5, rx: 4.0, ry: 4.6 },
        { x: cols * 0.5, y: rows * 0.095, rx: 5.0, ry: 2.6 },
      ];
      for (const sp of scrubSpots) {
        for (let dy = -6; dy <= 6; dy++) {
          for (let dx = -6; dx <= 6; dx++) {
            const x = Math.round(sp.x) + dx;
            const y = Math.round(sp.y) + dy;
            if (!this.inBounds(x, y)) continue;
            if ((dx * dx) / (sp.rx * sp.rx) + (dy * dy) / (sp.ry * sp.ry) > 1) continue;
            const ti = this.idx(x, y);
            if (this.tiles[ti] === TILE.WATER || this.tiles[ti] === TILE.SAND) continue;
            if (this._propAt(x, y)) continue;
            const r = hash2(x * 7 + 5 + salt, y * 11 + 3);
            if (r < 0.44) this._addProp(PROP.BUSH, x, y);
            else if (r < 0.52) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.66) this._addProp(PROP.TUFT, x, y);
          }
        }
      }
      const rockSpots = [
        { x: cols * 0.735, y: rows * 0.43, rx: 4.8, ry: 3.6 },
        { x: cols * 0.36, y: rows * 0.115, rx: 3.4, ry: 2.6 },
      ];
      for (const sp of rockSpots) {
        for (let dy = -5; dy <= 5; dy++) {
          for (let dx = -6; dx <= 6; dx++) {
            const x = Math.round(sp.x) + dx;
            const y = Math.round(sp.y) + dy;
            if (!this.inBounds(x, y)) continue;
            if ((dx * dx) / (sp.rx * sp.rx) + (dy * dy) / (sp.ry * sp.ry) > 1) continue;
            const ti = this.idx(x, y);
            if (this.tiles[ti] === TILE.WATER || this.tiles[ti] === TILE.FOREST) continue;
            if (this._propAt(x, y)) continue;
            const r = hash2(x * 9 + 1 + salt, y * 5 + 7);
            if (r < 0.3) this._addProp(PROP.ROCK, x, y);
            else if (r < 0.42) this._addProp(PROP.TUFT, x, y);
            else if (r < 0.47) this._addProp(PROP.BUSH, x, y);
          }
        }
      }

      if (!this._skipInitialAnimals) this._populateInitial();
    }

    _clearBlocking(cx, cy, r) {
      for (const p of this.props.slice()) {
        if (!BLOCKING[p.kind]) continue;
        if (Math.hypot(p.x + 0.5 - cx, p.y + 0.5 - cy) <= r) this._removePropAt(p.x, p.y);
      }
    }

    _nearestOpenTile(cx, cy, maxR) {
      const tx = clamp(Math.round(cx), 0, this.cols - 1);
      const ty = clamp(Math.round(cy), 0, this.rows - 1);
      for (let r = 0; r <= (maxR || 8); r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const x = tx + dx;
            const y = ty + dy;
            if (this._passable(x, y)) return { x: x + 0.5, y: y + 0.5 };
          }
        }
      }
      return null;
    }

    _populateInitial() {
      // 96×64 原野：草兔一家在中央草甸；赤狐在林缘；两只狼在东北侧开阔地。
      // 出生点附近清掉挡路的树石，保证开局看得见、走得到。
      const spots = [
        [43.0, 32.4, 5.0], [39.2, 35.0, 4.6], [47.2, 30.6, 2.4], [35.2, 30.6, 2.5],
        [38.0, 31.0, 2.6], [52.5, 28.0, 2.6], [54.8, 30.2, 2.6],
      ];
      for (const s of spots) this._clearBlocking(s[0], s[1], s[2]);

      const ma = this.spawn('lepus_capensis', 43.0, 32.4, { sex: 'F', age: 620, energy: 82, water: 82 });
      if (ma) {
        this.spawn('lepus_capensis', 41.4, 33.0, { sex: 'F', age: 5, energy: 64, water: 80, motherId: ma.id });
        this.spawn('lepus_capensis', 44.7, 32.9, { sex: 'M', age: 6, energy: 64, water: 80, motherId: ma.id });
      }
      const mb = this.spawn('lepus_capensis', 39.2, 35.0, { sex: 'F', age: 570, energy: 82, water: 82 });
      if (mb) {
        this.spawn('lepus_capensis', 37.8, 35.5, { sex: 'M', age: 150, energy: 64, water: 80, motherId: mb.id });
        this.spawn('lepus_capensis', 40.6, 35.0, { sex: 'F', age: 160, energy: 64, water: 80, motherId: mb.id });
      }
      this.spawn('lepus_capensis', 47.2, 30.6, { sex: 'M', age: 720, energy: 80, water: 80 });
      this.spawn('lepus_capensis', 35.2, 30.6, { sex: 'F', age: 520, energy: 80, water: 80 });

      this.spawn('vulpes_vulpes', 38.0, 31.0, { sex: 'F', age: 680, energy: 68, water: 74 });
      this.spawn('canis_lupus', 52.5, 28.0, { sex: 'M', age: 780, energy: 68, water: 76, rank: 0 });
      this.spawn('canis_lupus', 54.8, 30.2, { sex: 'M', age: 630, energy: 68, water: 76, rank: 1 });
    }

    /* ───────────────────────── 动物创建 / 操作 ───────────────────────── */

    _newAnimal(species, x, y, opts = {}) {
      const tr = TRAITS[species];
      if (!tr) return null;
      const a = {
        id: this._nextId++,
        species,
        x,
        y,
        energy: opts.energy == null ? 76 : clamp(opts.energy, 1, 100),
        water: opts.water == null ? 78 : clamp(opts.water, 1, 100),
        stamina: opts.stamina == null ? 100 : clamp(opts.stamina, 0, 100),
        age: opts.age == null ? tr.mature + 80 : opts.age,
        sex: opts.sex || (this.rng() < 0.5 ? 'F' : 'M'),
        alive: true,
        held: false,
        intent: 'wander',
        think: 0.1 + this.rng() * 0.2,
        path: null,
        pathI: 0,
        tx: null,
        ty: null,
        moving: false,
        face: 1,
        walk: this.rng() * 4,
        motherId: opts.motherId == null ? null : opts.motherId,
        threatId: null,
        preyId: null,
        partnerId: null,
        mateId: null, // v0.41.0：赤狐配对对象
        mateUntil: 0,
        homeX: (species === 'vulpes_vulpes' || species === 'canis_lupus') ? x : null, // v0.41.0 赤狐巢域 / v0.46.0 狼群领地的出生点锚
        homeY: (species === 'vulpes_vulpes' || species === 'canis_lupus') ? y : null,
        wolfWarnId: null, // v0.46.0 Phase1：狼核心警告状态
        wolfWarnAt: 0,
        wolfWarnUntil: 0,
        wolfCoreCooldown: 0,
        wolfCoreSayAt: 0,
        foxWolfSayAt: 0,
        carcassId: null,
        alertT: 0,
        alarmCooldown: 0,
        pounceCooldown: 0,
        birthCooldown: 8 + this.rng() * 10,
        playCooldown: 0.3 + this.rng() * 1.4,
        playT: 0,
        dustT: 0,
        dustCooldown: 0,
        guardCooldown: 0,
        guardT: 0,
        yieldT: 0,
        avoidCarcassUntil: 0,
        packUntil: 0,
        packPreyId: null,
        packRole: null,
        packPartnerId: null,
        pounceT: 0,
        pounceHit: false,
        pounceX: 0,
        pounceY: 0,
        pounceLogged: false,
        stalkPreyId: null,
        huntPreyId: null,
        huntT: 0,
        huntRestT: 0,
        restT: 0, // v0.47.0：通用 rest 剩余时长（夜栖兔旧路径不用 restT）
        restKind: null, // 'day' | 'night'
        restReadyAt: 0, // v0.47.0：在对象建好后按 id 错开（4–10.4s）
        restSayAt: -99,
        eatEventAt: -99,
        // v0.5 行为切片：健康 / 应激 / 胆量（自信由 confidenceOf 派生，不单独存储）
        health: opts.health == null ? 100 : clamp(opts.health, 0, 100),
        lastHurtAt: -99, // v0.30.0：上次受伤的世界时间（>20s 后才开始自然恢复）
        fearT: 0, // v0.33.0：重伤败者的害怕缩身姿态计时
        fleeDirX: null, // v0.36.0：警报后共享的逃跑方向（单位向量）+ 有效截止时间
        fleeDirY: null,
        fleeDirT: -1,
        fightClashT: 0, // v0.34.0：lunge 命中瞬间的碰撞帧计时
        nurseT: 0, // v0.34.0：母兔伏下授乳计时
        nurseCooldown: 0,
        stress: opts.stress == null ? 0 : clamp(opts.stress, 0, 100),
        boldness: 50,
        threatT: 0,
        threatCooldown: 0,
        threatTargetId: null,
        submitT: 0,
        submitCooldown: 0,
        // v0.13.0：掠食者冲突 / 短暂打斗（threat → standoff → lunge → hurt → submit/flee）
        fightWithId: null,
        fightRole: null,
        fightKind: null,
        fightCarcassId: null,
        fightPhase: null,
        fightT: 0,
        fightRound: 0,
        fightHits: 0,
        fightHitLast: false,
        fightCooldown: 0,
        hurtT: 0,
        rank: opts.rank == null ? 0 : opts.rank,
        cause: null,
      };
      // 胆量用 id 的确定性散列（不消耗 this.rng，避免改变既有种子下的世界走向）
      a.boldness = opts.boldness == null ? 35 + ((a.id * 37 + 11) % 41) : clamp(opts.boldness, 0, 100);
      a.restReadyAt = opts.restReadyAt == null ? 4 + ((a.id * 7 + 3) % 9) * 0.8 : opts.restReadyAt;
      a.dustCooldown = opts.dustCooldown == null ? 3 + ((a.id * 7 + 3) % 10) : opts.dustCooldown;
      return a;
    }

    spawn(species, x, y, opts = {}) {
      const tr = TRAITS[species];
      if (!tr) return null;
      if (this.animals.length >= this.maxAnimals) return null;
      const counts = this.counts();
      if (species === 'lepus_capensis' && counts.lepus_capensis >= this.rabbitCap) return null;
      if (species === 'vulpes_vulpes' && counts.vulpes_vulpes >= 4) return null;
      if (species === 'canis_lupus' && counts.canis_lupus >= 6) return null;
      let px = x;
      let py = y;
      let tile = { x: Math.floor(px), y: Math.floor(py) };
      if (!this._passable(tile.x, tile.y)) {
        const open = this._nearestOpenTile(px, py, 8);
        if (!open) return null;
        px = open.x;
        py = open.y;
      }
      let rank = opts.rank;
      if (species === 'canis_lupus' && rank == null) rank = counts.canis_lupus;
      const a = this._newAnimal(species, px, py, Object.assign({}, opts, { rank: rank == null ? 0 : rank }));
      this.animals.push(a);
      return a;
    }

    removeAnimal(a) {
      if (!a || !a.alive) return false;
      a.alive = false;
      this.stats.deaths.removed = (this.stats.deaths.removed || 0) + 1;
      this._say('remove', 0.5, {
        type: 'removed',
        key: false,
        x: a.x,
        y: a.y,
        text: `你把一只${TRAITS[a.species].label}带离了这片草地。`,
      });
      this.animals = this.animals.filter((x) => x.alive);
      return true;
    }

    moveAnimal(a, x, y) {
      if (!a || !a.alive) return false;
      const tx = clamp(Math.floor(x), 0, this.cols - 1);
      const ty = clamp(Math.floor(y), 0, this.rows - 1);
      let px = x;
      let py = y;
      if (!this._passable(tx, ty)) {
        const open = this._nearestOpenTile(tx, ty, 8);
        if (!open) return false;
        px = open.x;
        py = open.y;
      }
      a.x = clamp(px, 0.3, this.cols - 0.3);
      a.y = clamp(py, 0.3, this.rows - 0.3);
      a.held = false;
      a.path = null;
      a.pathI = 0;
      a.think = 0.05;
      a.intent = 'wander';
      a.threatId = null;
      a.preyId = null;
      a.carcassId = null;
      a.alertT = 0;
      a.pounceT = 0;
      a.playT = 0;
      a.yieldT = 0;
      a.stalkPreyId = null;
      return true;
    }

    counts() {
      const c = { lepus_capensis: 0, vulpes_vulpes: 0, canis_lupus: 0 };
      for (const a of this.animals) if (a.alive && c[a.species] != null) c[a.species]++;
      return c;
    }

    ecoStats() {
      let grassTiles = 0;
      let waterTiles = 0;
      let lush = 0;
      for (let i = 0; i < this.tiles.length; i++) {
        if (this.tiles[i] === TILE.WATER) waterTiles++;
        else if (this.grass[i] >= 20) {
          grassTiles++;
          lush += this.grass[i];
        }
      }
      const c = this.counts();
      return {
        rabbits: c.lepus_capensis,
        foxes: c.vulpes_vulpes,
        wolves: c.canis_lupus,
        grassTiles,
        waterTiles,
        fires: this.fires.length,
        carcasses: this.carcasses.length,
        lush: grassTiles ? Math.round(lush / grassTiles) : 0,
      };
    }

    /* ───────────────────────── 玩家环境操作 ───────────────────────── */

    _inBrush(x, y, cx, cy, radius) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      return dx * dx + dy * dy <= radius * radius;
    }

    /** 涂地形：0 水 / 1 沙 / 2 草 / 3 花甸 / 4 林地。返回改动的格数。 */
    paintTerrain(type, cx, cy, radius) {
      if (type === TILE.SAND) this.playerSand = true;
      let changed = 0;
      const r = Math.max(0.8, radius || 1.5);
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(this.cols - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(this.rows - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (!this._inBrush(x, y, cx, cy, r)) continue;
          const i = y * this.cols + x;
          if (this.tiles[i] === type && type !== TILE.GRASS && type !== TILE.MEADOW && type !== TILE.FOREST) continue;
          const old = this.tiles[i];
          const wasProp = this._propAt(x, y);
          const isWater = type === TILE.WATER;
          // 不能被水淹没 / 覆盖的树与石头：一起清掉（种树区会再长）
          if (wasProp && (isWater || type === TILE.SAND || type === TILE.ASH || BLOCKING[wasProp.kind])) {
            this._removePropAt(x, y);
          }
          this.tiles[i] = type;
          this.ashAge[i] = 0;
          if (type === TILE.WATER) {
            this.grass[i] = 0;
            this.fires = this.fires.filter((f) => f.x !== x || f.y !== y);
          } else if (type === TILE.SAND || type === TILE.ASH) {
            this.grass[i] = 0;
          } else if (type === TILE.GRASS) this.grass[i] = Math.max(this.grass[i], 62);
          else if (type === TILE.MEADOW) this.grass[i] = Math.max(this.grass[i], 82);
          else if (type === TILE.FOREST) this.grass[i] = Math.max(this.grass[i], 48);
          if (old !== type) changed++;
        }
      }
      return changed;
    }

    addGrass(cx, cy, radius, amount) {
      let changed = 0;
      const r = Math.max(0.8, radius || 1.5);
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(this.cols - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(this.rows - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (!this._inBrush(x, y, cx, cy, r)) continue;
          const i = y * this.cols + x;
          const t = this.tiles[i];
          if (t === TILE.WATER || t === TILE.SAND || t === TILE.ASH) continue;
          if (this._propAt(x, y) && BLOCKING[this._propAt(x, y).kind]) continue;
          const before = this.grass[i];
          this.grass[i] = clamp(Math.round(before + (amount || 45)), 0, 100);
          if (this.grass[i] !== before) changed++;
          if (!this._propAt(x, y) && hash2(x + Math.floor(cx * 3), y + Math.floor(cy * 5)) < 0.16) {
            this._addProp(PROP.TUFT, x, y);
          }
        }
      }
      return changed;
    }

    placeProp(kind, cx, cy) {
      const x = clamp(Math.floor(cx), 0, this.cols - 1);
      const y = clamp(Math.floor(cy), 0, this.rows - 1);
      const t = this.tiles[y * this.cols + x];
      if (t === TILE.WATER) return { ok: false, reason: 'water' };
      const existing = this._propAt(x, y);
      if (existing) {
        if (BLOCKING[existing.kind]) return { ok: false, reason: 'occupied' };
        this._removePropAt(x, y);
      }
      if (kind === PROP.TREE) {
        if (t !== TILE.GRASS && t !== TILE.MEADOW && t !== TILE.FOREST) return { ok: false, reason: 'terrain' };
        // 树占两格视野，脚下保持可通行？这里让树干占一格，便于碰撞。
        return { ok: true, prop: this._addProp(PROP.TREE, x, y, { variant: (hash2(x, y) * 3) | 0 }) };
      }
      if (kind === PROP.BUSH) {
        if (t === TILE.SAND || t === TILE.ASH) return { ok: false, reason: 'terrain' };
        return { ok: true, prop: this._addProp(PROP.BUSH, x, y) };
      }
      if (kind === PROP.ROCK) {
        return { ok: true, prop: this._addProp(PROP.ROCK, x, y) };
      }
      return { ok: false, reason: 'kind' };
    }

    erase(cx, cy, radius) {
      let changed = 0;
      const r = Math.max(0.8, radius || 1.5);
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(this.cols - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(this.rows - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (!this._inBrush(x, y, cx, cy, r)) continue;
          if (this._propAt(x, y)) {
            this._removePropAt(x, y);
            changed++;
          }
          const i = y * this.cols + x;
          if (this.tiles[i] === TILE.ASH) {
            this.tiles[i] = TILE.GRASS;
            this.grass[i] = 35;
            this.ashAge[i] = 0;
            changed++;
          }
        }
      }
      const before = this.fires.length;
      this.fires = this.fires.filter((f) => !this._inBrush(f.x, f.y, cx, cy, r));
      changed += before - this.fires.length;
      if (changed) this._validateAnimalPositions();
      return changed;
    }

    _burnable(x, y) {
      const i = y * this.cols + x;
      const t = this.tiles[i];
      if (t === TILE.GRASS || t === TILE.MEADOW || t === TILE.FOREST) return true;
      const p = this.propMap.get(i);
      return !!(p && BURNABLE_PROP[p.kind]);
    }

    ignite(cx, cy, radius, life) {
      let n = 0;
      const r = Math.max(0.8, radius || 1.2);
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(this.cols - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(this.rows - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (!this._inBrush(x, y, cx, cy, r)) continue;
          if (this._igniteAt(x, y, life)) n++;
        }
      }
      return n;
    }

    _igniteAt(x, y, life) {
      if (!this.inBounds(x, y)) return false;
      const i = y * this.cols + x;
      if (this.fires.some((f) => f.x === x && f.y === y)) return false;
      if (!this._burnable(x, y)) return false;
      const prop = this._propAt(x, y);
      const t = this.tiles[i];
      if (t === TILE.GRASS || t === TILE.MEADOW || t === TILE.FOREST) {
        this.tiles[i] = TILE.ASH;
        this.grass[i] = 0;
        this.ashAge[i] = 0;
      }
      if (prop && BURNABLE_PROP[prop.kind]) this._removePropAt(x, y);
      const base = life == null ? 5.5 + this.rng() * 4 : life;
      this.fires.push({ x, y, t: base + (prop && prop.kind === PROP.TREE ? 1.5 : 0), max: base + 2, seed: this.rng() });
      return true;
    }

    startRain(seconds) {
      this.rainT = Math.max(this.rainT, seconds == null ? 24 : seconds);
    }

    stopRain() {
      this.rainT = 0;
    }

    /* ───────────────────────── 路径 / 移动 ───────────────────────── */

    _findPath(sx, sy, tx, ty) {
      const W = this.cols;
      const H = this.rows;
      if (!this.inBounds(sx, sy) || !this.inBounds(tx, ty)) return null;
      if (!this._passable(tx, ty)) return null;
      if (sx === tx && sy === ty) return [];
      const total = W * H;
      const prev = new Int32Array(total).fill(-2);
      const q = new Int32Array(total);
      let qh = 0;
      let qt = 0;
      const start = sy * W + sx;
      const goal = ty * W + tx;
      prev[start] = -1;
      q[qt++] = start;
      const dirs = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [1, 1], [1, -1], [-1, 1], [-1, -1],
      ];
      while (qh < qt) {
        const cur = q[qh++];
        if (cur === goal) break;
        const cx = cur % W;
        const cy = (cur / W) | 0;
        for (let d = 0; d < 8; d++) {
          const dx = dirs[d][0];
          const dy = dirs[d][1];
          const nx = cx + dx;
          const ny = cy + dy;
          if (!this._passable(nx, ny)) continue;
          if (dx !== 0 && dy !== 0) {
            if (!this._passable(cx + dx, cy) || !this._passable(cx, cy + dy)) continue;
          }
          const n = ny * W + nx;
          if (prev[n] !== -2) continue;
          prev[n] = cur;
          q[qt++] = n;
        }
      }
      if (prev[goal] === -2) return null;
      const path = [];
      let c = goal;
      while (c !== start) {
        path.push([c % W, (c / W) | 0]);
        c = prev[c];
      }
      path.reverse();
      return path;
    }

    _goToTile(a, tx, ty) {
      const t = this._tileOf(a);
      const path = this._findPath(t.x, t.y, clamp(tx, 0, this.cols - 1), clamp(ty, 0, this.rows - 1));
      if (!path || !path.length) {
        a.path = null;
        a.pathI = 0;
        return false;
      }
      a.path = path;
      a.pathI = 0;
      a.tx = tx;
      a.ty = ty;
      return true;
    }

    _pathToPoint(a, x, y) {
      const tx = clamp(Math.floor(x), 0, this.cols - 1);
      const ty = clamp(Math.floor(y), 0, this.rows - 1);
      return this._goToTile(a, tx, ty);
    }

    _fleeFrom(a, tx, ty) {
      const dx = a.x - tx;
      const dy = a.y - ty;
      const d = Math.hypot(dx, dy) || 1;
      const ux = dx / d;
      const uy = dy / d;
      let best = null;
      for (let k = 0; k < 10; k++) {
        const spread = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.42;
        const ang = Math.atan2(uy, ux) + spread;
        const want = 6.5;
        const nx = Math.round(a.x + Math.cos(ang) * want - 0.5);
        const ny = Math.round(a.y + Math.sin(ang) * want - 0.5);
        if (!this._passable(nx, ny)) continue;
        const path = this._findPath(Math.floor(a.x), Math.floor(a.y), nx, ny);
        if (path && path.length) {
          const score = path.length - Math.abs(spread) * 0.2;
          if (!best || score > best.score) best = { path, score, nx, ny };
        }
      }
      if (!best) {
        const nx = clamp(Math.round(a.x + ux * 3 - 0.5), 0, this.cols - 1);
        const ny = clamp(Math.round(a.y + uy * 3 - 0.5), 0, this.rows - 1);
        if (this._passable(nx, ny)) {
          const path = this._findPath(Math.floor(a.x), Math.floor(a.y), nx, ny);
          if (path && path.length) best = { path, nx, ny };
        }
      }
      if (best) {
        a.path = best.path;
        a.pathI = 0;
        a.tx = best.nx;
        a.ty = best.ny;
        return true;
      }
      a.path = null;
      return false;
    }

    /** 受威胁后只退开一小段（约 want 格），不是 6.5 格的逃跑；用于 submit 的低头让位。 */
    _backAwayFrom(a, tx, ty, want = 2.4) {
      const dx = a.x - tx;
      const dy = a.y - ty;
      const d = Math.hypot(dx, dy) || 1;
      const base = Math.atan2(dy, dx);
      const fromX = Math.floor(a.x);
      const fromY = Math.floor(a.y);
      for (let k = 0; k < 9; k++) {
        const spread = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.36;
        const ang = base + spread;
        const nx = clamp(Math.round(a.x + Math.cos(ang) * want - 0.5), 0, this.cols - 1);
        const ny = clamp(Math.round(a.y + Math.sin(ang) * want - 0.5), 0, this.rows - 1);
        if (!this._passable(nx, ny)) continue;
        if (Math.hypot(nx - tx, ny - ty) < want * 0.65) continue;
        const path = this._findPath(fromX, fromY, nx, ny);
        if (path && path.length) {
          a.path = path;
          a.pathI = 0;
          a.tx = nx;
          a.ty = ny;
          return true;
        }
      }
      a.path = null;
      a.pathI = 0;
      return false;
    }

    _moveAlong(a, dt, speed) {
      if (!a.path || a.pathI >= a.path.length) {
        a.moving = false;
        return false;
      }
      let remaining = speed * dt;
      let moved = 0;
      while (remaining > 0 && a.path && a.pathI < a.path.length) {
        const wp = a.path[a.pathI];
        const cx = wp[0] + 0.5;
        const cy = wp[1] + 0.5;
        const dx = cx - a.x;
        const dy = cy - a.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.05) {
          a.pathI++;
          continue;
        }
        if (dx !== 0) a.face = dx > 0 ? 1 : -1;
        const step = Math.min(remaining, d);
        a.x += (dx / d) * step;
        a.y += (dy / d) * step;
        remaining -= step;
        moved += step;
      }
      if (a.path && a.pathI >= a.path.length) {
        a.path = null;
        a.pathI = 0;
      }
      a.moving = moved > 0.001;
      if (a.moving) a.walk += moved * 5.5;
      return a.moving;
    }

    _validateAnimalPositions() {
      for (const a of this.animals) {
        if (!a.alive || a.held) continue;
        const t = this._tileOf(a);
        if (this._passable(t.x, t.y)) continue;
        const open = this._nearestOpenTile(a.x, a.y, 10);
        if (open) {
          a.x = open.x;
          a.y = open.y;
          a.path = null;
          a.pathI = 0;
          a.think = 0.05;
        }
      }
    }

    _adjacentWater(x, y) {
      const tx = Math.floor(x);
      const ty = Math.floor(y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = tx + dx;
          const ny = ty + dy;
          if (this.inBounds(nx, ny) && this.tiles[ny * this.cols + nx] === TILE.WATER) return true;
        }
      }
      return false;
    }

    _findGrass(a, tr) {
      const cx = Math.floor(a.x);
      const cy = Math.floor(a.y);
      const rx = Math.ceil(tr.sense);
      const list = [];
      const t0 = this._tileOf(a);
      for (let y = Math.max(0, cy - rx); y <= Math.min(this.rows - 1, cy + rx); y++) {
        for (let x = Math.max(0, cx - rx); x <= Math.min(this.cols - 1, cx + rx); x++) {
          if (this.tiles[y * this.cols + x] === TILE.WATER) continue;
          if (this.blocked[y * this.cols + x]) continue;
          const g = this.grass[y * this.cols + x];
          if (g < 12) continue;
          const dist = Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y);
          if (dist > tr.sense + 0.5) continue;
          list.push({ x, y, score: dist - g * 0.03 });
        }
      }
      list.sort((p, q) => p.score - q.score);
      for (let k = 0; k < Math.min(list.length, 8); k++) {
        const p = list[k];
        if (this._findPath(t0.x, t0.y, p.x, p.y)) return p;
      }
      return null;
    }

    _findWaterSpot(a) {
      const list = [];
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          if (this.tiles[y * this.cols + x] !== TILE.WATER) continue;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (!this._passable(nx, ny)) continue;
              const d = Math.hypot(nx + 0.5 - a.x, ny + 0.5 - a.y);
              list.push({ x: nx, y: ny, d });
            }
          }
        }
      }
      list.sort((p, q) => p.d - q.d);
      const t0 = this._tileOf(a);
      const seen = new Set();
      let checked = 0;
      for (const p of list) {
        const key = p.y * this.cols + p.x;
        if (seen.has(key)) continue;
        seen.add(key);
        if (this._findPath(t0.x, t0.y, p.x, p.y)) return { x: p.x, y: p.y };
        checked++;
        if (checked >= 24) break;
      }
      return null;
    }

    _isSandUnder(a) {
      const t = this._tileOf(a);
      return this.tiles[t.y * this.cols + t.x] === TILE.SAND;
    }

    /** 附近最近、可达的沙地（草兔沙浴用）；v0.8.0 */
    _findSand(a, maxR) {
      const r = maxR || 18;
      const cx = Math.floor(a.x);
      const cy = Math.floor(a.y);
      const t0 = this._tileOf(a);
      const list = [];
      for (let y = Math.max(0, cy - r); y <= Math.min(this.rows - 1, cy + r); y++) {
        for (let x = Math.max(0, cx - r); x <= Math.min(this.cols - 1, cx + r); x++) {
          const i = y * this.cols + x;
          if (this.tiles[i] !== TILE.SAND) continue;
          if (!this._passable(x, y)) continue;
          const d = Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y);
          if (d <= r) list.push({ x, y, d });
        }
      }
      list.sort((p, q) => p.d - q.d);
      for (let k = 0; k < Math.min(list.length, 12); k++) {
        const p = list[k];
        if (this._findPath(t0.x, t0.y, p.x, p.y)) return { x: p.x, y: p.y };
      }
      return null;
    }

    /** 附近最近、可达的遮蔽处（密林 / 树或灌木旁的格子；雨天躲雨用）；v0.8.0 */
    _findCover(a, maxR) {
      const r = maxR || 20;
      const t0 = this._tileOf(a);
      const seen = new Set();
      const list = [];
      const consider = (x, y) => {
        if (!this.inBounds(x, y) || !this._passable(x, y)) return;
        const k = y * this.cols + x;
        if (seen.has(k)) return;
        seen.add(k);
        const d = Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y);
        if (d <= r) list.push({ x, y, d });
      };
      const cx = Math.floor(a.x);
      const cy = Math.floor(a.y);
      for (let y = Math.max(0, cy - r); y <= Math.min(this.rows - 1, cy + r); y++) {
        for (let x = Math.max(0, cx - r); x <= Math.min(this.cols - 1, cx + r); x++) {
          if (this.tiles[y * this.cols + x] === TILE.FOREST) consider(x, y);
        }
      }
      for (const p of this.props) {
        if (p.kind !== PROP.TREE && p.kind !== PROP.BUSH) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) consider(p.x + dx, p.y + dy);
        }
      }
      list.sort((p, q) => p.d - q.d);
      for (let k = 0; k < Math.min(list.length, 12); k++) {
        const p = list[k];
        if (this._findPath(t0.x, t0.y, p.x, p.y)) return { x: p.x, y: p.y };
      }
      return null;
    }

    _nearestPredator(a, radius) {
      let best = null;
      let bestD = radius;
      for (const o of this.animals) {
        if (!o.alive || o === a) continue;
        const ot = TRAITS[o.species];
        if (!ot || ot.kind !== 'carnivore') continue;
        let d = Math.hypot(o.x - a.x, o.y - a.y);
        // 藏在密林 / 灌丛里的捕食者更晚被草兔发现
        if (this.zoneAt(o.x, o.y).cover) d *= 1.2;
        if (d < bestD) {
          bestD = d;
          best = o;
        }
      }
      return best;
    }

    _nearestPrey(a, tr, radius) {
      let best = null;
      let bestD = radius;
      for (const o of this.animals) {
        if (!o.alive || o.species !== 'lepus_capensis') continue;
        let d = Math.hypot(o.x - a.x, o.y - a.y);
        // 草兔躲进密林 / 灌丛时，赤狐更难发现它（狼不受此影响）
        if (a.species === 'vulpes_vulpes' && this.zoneAt(o.x, o.y).cover) d *= 1.32;
        if (d < bestD) {
          bestD = d;
          best = o;
        }
      }
      return best;
    }

    _nearestFire(a) {
      let best = null;
      let bestD = 7;
      for (const f of this.fires) {
        const d = Math.hypot(f.x + 0.5 - a.x, f.y + 0.5 - a.y);
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      }
      return best;
    }

    _youngOf(mother) {
      if (mother.species !== 'lepus_capensis') return [];
      return this.animals.filter((a) => a.alive && a.motherId === mother.id);
    }

    /** v0.14.0：幼兔是否正被母兔护着（母兔在旁 guard / threat）——狐 / 狼会因此顿住、不立刻扑。 */
    _guardedYoung(prey) {
      if (!prey || !prey.alive || prey.species !== 'lepus_capensis' || prey.motherId == null) return false;
      if (stageOf(prey.age, prey.species) !== '幼崽') return false;
      const mom = this._animalById(prey.motherId);
      if (!mom || !mom.alive || mom.species !== 'lepus_capensis') return false;
      if (Math.hypot(mom.x - prey.x, mom.y - prey.y) > 4.8) return false;
      // v0.22.0：护崽有代价——母兔太虚 / 受伤后挡不住，狐 / 狼不再顿住
      if (mom.health < 40 || mom.stamina < 12) return false;
      return mom.intent === 'guard' || mom.intent === 'threat';
    }

    /** v0.22.0：饿极了且胆大的捕食者会硬撞母兔一下（母兔受伤 / 耗体力，仍不致死）；正常狐狼仍被 warded。 */
    _tryMotherBump(predator, prey) {
      if (!predator || !prey || !prey.alive || prey.motherId == null) return false;
      const mom = this._animalById(prey.motherId);
      if (!mom || !mom.alive || mom.species !== 'lepus_capensis') return false;
      if (predator.energy > 30 || predator.boldness < 75 || predator.health < 60 || predator.stamina < 50) return false;
      if (this.time < (predator.motherBumpCooldown || 0)) return false;
      mom.health = Math.max(1, mom.health - 6);
      mom.lastHurtAt = this.time;
      mom.stamina = Math.max(0, mom.stamina - 12);
      mom.stress = Math.min(100, mom.stress + 12);
      mom.alertT = Math.max(mom.alertT, 1.6);
      mom.intent = 'hurt';
      mom.hurtT = 0.55;
      mom.path = null;
      mom.moving = false;
      mom.think = 0.6;
      predator.stamina = Math.max(0, predator.stamina - 8);
      predator.huntRestT = Math.max(predator.huntRestT || 0, 1.6);
      predator.motherBumpCooldown = this.time + 10;
      predator.think = 0.2;
      this.stats.motherHurts++;
      this._say('mother-hit', 5, {
        type: 'hit', key: true, x: mom.x, y: mom.y,
        text: `${TRAITS[predator.species].label}没有退开，硬撞了母兔一下——母兔被撞得侧了半步，还是挡在幼崽前面。`,
      });
      return true;
    }

    /* ───────────────────────── 事件 ───────────────────────── */

    _say(key, gap, ev) {
      if (gap > 0) {
        const last = this._lastEmit[key];
        if (last != null && this.time - last < gap) return false;
        this._lastEmit[key] = this.time;
      }
      ev.time = this.time;
      this.events.push(ev);
      return true;
    }

    drainEvents() {
      const ev = this.events;
      this.events = [];
      return ev;
    }

    _kill(a, cause) {
      if (!a || !a.alive) return;
      this._beginDying(a, cause);
    }

    /** v0.12.0：统一死亡管线——先进入 dying（0.55–0.9s），再生成物件；火烧不留可吃尸体。 */
    _beginDying(a, cause, opts = {}) {
      if (!a || !a.alive) return null;
      const label = TRAITS[a.species].label;
      const stage = stageKeyOf(a.age, a.species);
      const stageLabel = stageOf(a.age, a.species);
      const noun = stageNoun(a.species, stageLabel);
      const predator = opts.predator || null;
      a.alive = false;
      a.cause = cause;
      this.stats.deaths[cause] = (this.stats.deaths[cause] || 0) + 1;
      const dur = cause === 'predated' ? 0.9 : cause === 'fire' ? 0.55 : 0.8;
      const d = {
        id: a.id,
        species: a.species,
        stage,
        stageLabel,
        x: a.x,
        y: a.y,
        face: a.face || 1,
        cause,
        startedAt: this.time,
        t: 0,
        dur,
        predatorId: predator ? predator.id : null,
        ownerSpecies: predator ? predator.species : null,
      };
      this.dying.push(d);
      const text =
        cause === 'predated'
          ? `${noun}倒下了。`
          : cause === 'fire'
            ? `火舌卷过，一只${noun}没能逃出来。`
            : cause === 'starve'
              ? `一只${noun}饿死了。`
              : cause === 'thirst'
                ? `一只${noun}渴死了。`
                : `一只${noun}倒下了。`;
      this._say('death', 0.8, { type: 'death', key: true, x: a.x, y: a.y, text, species: a.species, stage, stageLabel, cause, predatorId: d.predatorId });
      return d;
    }

    _carcassMeatFor(species, stage) {
      const base = species === 'canis_lupus' ? 210 : species === 'vulpes_vulpes' ? 150 : 100;
      const mult = stage === 'pup' ? 0.45 : stage === 'young' ? 0.65 : stage === 'subadult' ? 0.85 : 1;
      return Math.max(20, Math.round(base * mult));
    }

    _updateDying(dt) {
      if (!this.dying.length) return;
      const done = [];
      for (const d of this.dying) {
        d.t += dt;
        if (d.t >= d.dur) done.push(d);
      }
      if (!done.length) return;
      this.dying = this.dying.filter((d) => d.t < d.dur);
      for (const d of done) this._finishDying(d);
    }

    _finishDying(d) {
      if (d.cause === 'fire') return; // 火烧只留焦土，不生成可吃的尸体
      const stage = d.stage || 'adult';
      const stageLabel = d.stageLabel || stageOf(0, d.species);
      const maxMeat = this._carcassMeatFor(d.species, stage);
      const c = {
        id: this._nextCarcassId++,
        species: d.species,
        stage,
        stageLabel,
        x: d.x,
        y: d.y,
        face: d.face || 1,
        meat: maxMeat,
        maxMeat,
        ownerId: d.predatorId != null ? d.predatorId : null,
        ownerSpecies: d.ownerSpecies || null,
        robbed: false,
        stolen: false,
        shared: false,
        age: 0,
        cause: d.cause,
        firstEat: null,
      };
      this.carcasses.push(c);
      if (d.cause === 'predated' && d.predatorId != null) {
        const pred = this._animalById(d.predatorId);
        if (pred && pred.alive) pred.think = Math.min(pred.think || 0, 0.06);
      }
    }

    _predate(pred, prey) {
      if (!pred || !prey || !prey.alive) return;
      const pLabel = TRAITS[pred.species].label;
      const vLabel = TRAITS[prey.species].label;
      const stageLabel = stageOf(prey.age, prey.species);
      const vName = stageNoun(prey.species, stageLabel);
      const catchText =
        pred.species === 'vulpes_vulpes'
          ? `赤狐扑中了！一只${vName}被按在了草地上——先别急，接下来要看它能不能安稳吃上一口。`
          : `狼追上了一只${vName}，把它按在了草地上。`;
      this._say('catch', 3, { type: 'catch', key: true, x: prey.x, y: prey.y, text: catchText, predator: pred.species, victim: prey.species, stage: stageLabel });
      this.stats.predations++;
      const d = this._beginDying(prey, 'predated', { predator: pred });
      const wait = d ? d.dur : 0.9;
      pred.face = prey.x < pred.x ? -1 : 1;
      // 咬住后先站在原地盯着，不立刻埋头吃；等猎物倒下、尸体出现后再靠近。
      pred.intent = 'guard';
      pred.guardT = wait;
      pred.think = wait + 0.12;
      pred.carcassId = null;
      pred.path = null;
      pred.pathI = 0;
      pred.pounceT = 0;
      pred.stalkPreyId = null;
      const packMate = pred.packPartnerId != null ? this._animalById(pred.packPartnerId) : null;
      pred.packUntil = 0;
      pred.packPreyId = null;
      pred.packRole = null;
      pred.packPartnerId = null;
      pred.huntT = 0;
      pred.huntRestT = 0;
      pred.huntPreyId = null;
      if (packMate) {
        packMate.packUntil = 0;
        packMate.packPreyId = null;
        packMate.packRole = null;
        packMate.packPartnerId = null;
        packMate.huntT = 0;
        packMate.huntPreyId = null;
      }
    }

    /* ───────────────────────── v0.13.0：掠食者冲突 / 短暂打斗 ─────────────────────────
     * 只做两种最小场景：狼 vs 狐争同一具猎物；头狼 vs 下级狼（下级不退）。
     * 大多数冲突仍停在 threat → submit（原逻辑保留）；只有满足“饿 + 胆大 + 有底气”的个体才进入 standoff → lunge。
     * 一次最多 2 次交锋；hit 只造成 health / stamina 下降（不直接死亡），有冷却与回避。
     */
    _wolfWillDefy(beta, alpha, c) {
      if (!beta || !alpha || !beta.alive || !alpha.alive) return false;
      if (beta.fightWithId != null || alpha.fightWithId != null) return false;
      if (this.time < beta.fightCooldown) return false;
      if (beta.health < 65 || beta.stamina < 55) return false;
      if (beta.energy > 55) return false;
      if (beta.boldness < 62) return false;
      if (beta.rank - alpha.rank > 2) return false;
      if (c && c.meat < 20) return false;
      if (confidenceOf(beta, this) < confidenceOf(alpha, this) - 14) return false;
      return true;
    }

    _foxWillHold(fox, wolf, c) {
      if (!fox || !wolf || !fox.alive || !wolf.alive || !c) return false;
      if (fox.fightWithId != null || wolf.fightWithId != null) return false;
      if (this.time < fox.fightCooldown) return false;
      if (fox.health < 68 || fox.stamina < 55) return false;
      if (fox.boldness < 62) return false;
      if (fox.energy > 55) return false;
      if (c.meat < 20) return false;
      if (Math.hypot(wolf.x - fox.x, wolf.y - fox.y) > 3.2) return false;
      return true;
    }

    _foxRivalNear(fox, c, r) {
      let best = null, bd = r;
      for (const o of this.animals) {
        if (o === fox || !o.alive || o.held || o.species !== 'vulpes_vulpes') continue;
        const d = Math.hypot(o.x - c.x, o.y - c.y);
        if (d <= bd) { bd = d; best = o; }
      }
      return best;
    }

    // v0.21.0：狐 vs 狐同类争食——两只都饿、胆大、有底气时才打；否则仍共食 / 旧逻辑。
    _foxWillDefend(fox, rival, c) {
      if (!fox || !rival || !fox.alive || !rival.alive || fox.id === rival.id) return false;
      if (fox.species !== 'vulpes_vulpes' || rival.species !== 'vulpes_vulpes') return false;
      if (fox.fightWithId != null || rival.fightWithId != null) return false;
      if (this.time < fox.fightCooldown || this.time < rival.fightCooldown) return false;
      if (fox.health < 62 || fox.stamina < 50 || rival.health < 62 || rival.stamina < 50) return false;
      if (fox.boldness < 62 || rival.boldness < 62) return false;
      if (rival.energy > 55) return false;
      if (c.meat < 20) return false;
      return true;
    }

    _clearDuelSide(a) {
      a.fightWithId = null;
      a.fightRole = null;
      a.fightKind = null;
      a.fightCarcassId = null;
      a.fightPhase = null;
      a.fightT = 0;
      a.fightRound = 0;
      a.fightHits = 0;
      a.fightHitLast = false;
      a.hurtT = 0;
    }

    _duelStart(attacker, defender, kind, carcassId) {
      if (!attacker || !defender || !attacker.alive || !defender.alive) return false;
      if (attacker.id === defender.id) return false;
      if (attacker.species === 'lepus_capensis' || defender.species === 'lepus_capensis') return false;
      if (attacker.fightWithId != null || defender.fightWithId != null) return false;
      if (this.time < attacker.fightCooldown || this.time < defender.fightCooldown) return false;
      const c = carcassId != null ? this.carcasses.find((x) => x.id === carcassId) : null;
      if (kind === 'carcass' && !c) return false;
      attacker.fightWithId = defender.id;
      defender.fightWithId = attacker.id;
      attacker.fightRole = 'attacker';
      defender.fightRole = 'defender';
      attacker.fightKind = kind;
      defender.fightKind = kind;
      attacker.fightCarcassId = c ? c.id : null;
      defender.fightCarcassId = c ? c.id : null;
      attacker.fightPhase = 'threat';
      defender.fightPhase = 'threat';
      attacker.fightT = 1.2;
      defender.fightT = 1.2;
      attacker.fightRound = 0;
      defender.fightRound = 0;
      attacker.fightHits = 0;
      defender.fightHits = 0;
      attacker.fightHitLast = false;
      defender.fightHitLast = false;
      for (const x of [attacker, defender]) {
        x.path = null;
        x.moving = false;
        x.think = 0.25;
        x.pounceT = 0;
        x.preyId = null;
        x.stalkPreyId = null;
        x.packUntil = 0;
        x.packPreyId = null;
        x.packRole = null;
        x.packPartnerId = null;
        x.huntT = 0;
        x.huntPreyId = null;
        x.submitT = 0;
        x.yieldT = 0;
        x.guardT = 0;
        x.restT = 0;
        x.restKind = null;
      }
      attacker.intent = 'threat';
      attacker.threatTargetId = defender.id;
      attacker.threatT = 1.2;
      attacker.threatCooldown = this.time + 8;
      attacker.carcassId = c ? c.id : null;
      attacker.stress = Math.min(100, attacker.stress + 6);
      defender.intent = 'standoff';
      defender.threatId = attacker.id;
      defender.carcassId = null;
      defender.stress = Math.min(100, defender.stress + 12);
      const text = kind === 'carcass'
        ? (attacker.species === defender.species
          ? `${TRAITS[attacker.species].label}压低身子，冲着另一只${TRAITS[defender.species].label}龇了龇牙——这具猎物它不肯让。${TRAITS[defender.species].label}也没有退开。`
          : `${TRAITS[attacker.species].label}压低身子，冲着${TRAITS[defender.species].label}龇了龇牙——这具猎物它不肯让。${TRAITS[defender.species].label}也没有退开。`)
        : kind === 'territory'
          ? (attacker.species === 'canis_lupus'
            ? '狼迎了上去，低吼一声——赤狐踏进了狼群的核心领地，得退到边界外。'
            : `赤狐压低身体，挡在巢域前低吼了一声——来者已经走进了它的核心领地。`)
          : '头狼压低喉咙低吼了一声——年轻的狼这次没有退，反而压低了身子。';
      this.stats.threats++;
      this.stats.fights++;
      this._say('duel-threat', 3.0, { type: 'threat', key: true, x: attacker.x, y: attacker.y, text });
      return true;
    }

    _duelStandoff(a, b) {
      a.fightPhase = 'standoff';
      b.fightPhase = 'standoff';
      a.fightT = 0.65;
      b.fightT = 0.65;
      a.intent = 'standoff';
      b.intent = 'standoff';
      this._say('duel-standoff', 2.0, {
        type: 'standoff',
        key: false,
        x: a.x,
        y: a.y,
        text: a.fightKind === 'rank' ? '两只狼在遗体旁僵住了，尾巴压低、喉咙里滚着低吼。' : (a.species === b.species ? `两只${TRAITS[a.species].label}都没有退开，身体压得更低，盯着对方。` : '狼和赤狐都没有退开，身体压得更低，盯着对方。'),
      });
    }

    _duelLungeResolve(a, b) {
      const chance = clamp(0.64 + (confidenceOf(a, this) - confidenceOf(b, this)) / 200 + (a.species === 'canis_lupus' && b.species === 'vulpes_vulpes' ? 0.12 : 0), 0.3, 0.92);
      const hit = this.rng() < chance;
      if (hit) {
        const dmg = a.species === 'canis_lupus' ? (b.species === 'vulpes_vulpes' ? 14 : 11) : 7;
        b.health = Math.max(1, b.health - dmg);
        b.lastHurtAt = this.time;
        a.fightClashT = 0.22;
        b.stamina = Math.max(0, b.stamina - 10);
        b.stress = Math.min(100, b.stress + 16);
        a.stamina = Math.max(0, a.stamina - 9);
        a.stress = Math.min(100, a.stress + 5);
        this.stats.hits++;
        this.stats.wounds++;
        a.fightHits = (a.fightHits || 0) + 1;
        this._say('duel-hit', 1.5, {
          type: 'hit',
          key: true,
          x: b.x,
          y: b.y,
          text: a.fightKind === 'rank' ? '头狼扑上来撞中了年轻的狼——年轻的狼被撞得歪向一边，退了半步。' : (a.species === 'vulpes_vulpes' ? '赤狐撞上了另一只赤狐——被撞的那只侧翻，起身后退了几步。' : '狼撞上了赤狐——赤狐被撞得侧翻，起身后退了几步。'),
        });
      } else {
        this.stats.misses++;
        a.stamina = Math.max(0, a.stamina - 6);
        this._say('duel-miss', 1.5, {
          type: 'fight-miss',
          key: true,
          x: a.x,
          y: a.y,
          text: a.fightKind === 'rank' ? '头狼扑了个空——年轻的狼往旁边一让，又站住了。' : (a.species === 'vulpes_vulpes' ? '赤狐的冲撞落空了——另一只赤狐往旁边一闪，仍守在猎物旁。' : '狼的冲撞落空了——赤狐往旁边一闪，仍守在猎物旁。'),
        });
      }
      a.fightHitLast = hit;
      b.fightHitLast = hit;
      a.fightPhase = 'hurt';
      b.fightPhase = 'hurt';
      a.fightT = 0.55;
      b.fightT = 0.55;
      a.intent = 'standoff';
      b.intent = hit ? 'hurt' : 'standoff';
      a.pounceT = 0;
    }

    _duelDefenderYields(a, b) {
      this._duelEnd(a, b);
    }

    _duelAttackerYields(a, b) {
      this._duelEnd(b, a);
    }

    _duelEnd(winner, loser) {
      if (!winner || !loser) return;
      const kind = winner.fightKind || loser.fightKind || 'carcass';
      const cid = winner.fightCarcassId != null ? winner.fightCarcassId : loser.fightCarcassId;
      const c = cid != null ? this.carcasses.find((x) => x.id === cid) : null;
      this._clearDuelSide(winner);
      this._clearDuelSide(loser);
      const now = this.time;
      const cool = 18 + ((winner.id * 7 + loser.id * 3) % 13);
      for (const x of [winner, loser]) {
        x.fightCooldown = now + cool;
        x.threatCooldown = Math.max(x.threatCooldown || 0, now + 8);
        x.submitCooldown = Math.max(x.submitCooldown || 0, now + 2);
        x.threatT = 0;
        x.threatTargetId = null;
        x.threatId = null;
        x.pounceT = 0;
        x.hurtT = 0;
        x.think = 0.18 + this.rng() * 0.08;
        x.path = null;
        x.moving = false;
      }
      winner.stress = Math.min(100, winner.stress + 4);
      loser.stress = Math.min(100, loser.stress + 14);
      const frightened = loser.health <= 72; // v0.33.0：重伤败者 → fear（轻伤仍 submit）；既有 86/89/93 不受影响
      loser.intent = frightened ? 'fear' : 'submit';
      loser.fearT = frightened ? 1.8 : 0;
      loser.submitT = kind === 'rank' ? SUBMIT_TIME : 1.8;
      loser.threatId = winner.id;
      loser.carcassId = null;
      loser.avoidCarcassUntil = now + (kind === 'rank' ? SUBMIT_AVOID_TIME : 6.0);
      loser.submitCooldown = now + loser.submitT + 2.5;
      this._backAwayFrom(loser, winner.x, winner.y, 2.4);
      this.stats.submits++;
      if (c) {
        winner.intent = 'carcass';
        winner.carcassId = c.id;
        this._pathToPoint(winner, c.x, c.y);
      } else {
        winner.intent = 'wander';
        winner.carcassId = null;
      }
      if (kind === 'rank') {
        if (winner.species === 'canis_lupus' && loser.species === 'canis_lupus' && winner.rank < loser.rank) {
          if (c && !c.shared) {
            c.shared = true;
            this.stats.ranks++;
            this._say('rank-chain', 6, {
              type: 'rank',
              discovery: 'rank',
              key: true,
              x: loser.x,
              y: loser.y,
              text: '年轻的狼低下头、退到一旁——同挤一具猎物时，这具猎物还是头狼先吃。',
            });
          } else {
            this._say('duel-submit', 4.0, { type: 'submit', key: true, x: loser.x, y: loser.y, text: '年轻的狼低下头，退到一旁，等着头狼吃完。' });
          }
        } else {
          // v0.40.0 狼群等级细化：挑战者（rank 更大）赢了 → 与头狼交换等级（新头狼），之后的进食优先权随之改变
          let promoted = false;
          if (winner.species === 'canis_lupus' && loser.species === 'canis_lupus' && winner.rank > loser.rank) {
            const wr = winner.rank;
            winner.rank = loser.rank;
            loser.rank = wr;
            promoted = true;
            this.stats.rankChanges = (this.stats.rankChanges || 0) + 1;
            if (c) c.shared = false;
          }
          this._say('duel-end', 4.0, { type: 'fight-end', key: true, x: winner.x, y: winner.y, text: promoted ? '年轻的狼顶住了头狼的冲击——它成了新的头狼，原来的头狼退到了一旁。' : '年轻的狼顶住了头狼的冲击——头狼退开了。' });
        }
      } else if (kind === 'territory') {
        this._say('duel-end', 4.0, { type: 'fight-end', key: true, x: winner.x, y: winner.y, text: winner.species === 'canis_lupus' ? '狼把赤狐赶出了核心领地——赤狐退到了边界外。' : `${TRAITS[winner.species].label}守住了巢域——来者退到了边界外。` });
      } else {
        this._say('duel-end', 4.0, { type: 'fight-end', key: true, x: winner.x, y: winner.y, text: `${TRAITS[winner.species].label}顶住了${winner.species === loser.species ? `另一只${TRAITS[loser.species].label}` : TRAITS[loser.species].label}的争抢，守住了这具猎物。` });
      }
    }

    _updateFights(dt) {
      for (const a of this.animals) {
        if (!a.alive || a.fightWithId == null || a.fightRole !== 'attacker') continue;
        const b = this._animalById(a.fightWithId);
        if (!b || !b.alive || b.fightWithId !== a.id) {
          this._clearDuelSide(a);
          if (b) this._clearDuelSide(b);
          if (a.alive) { a.intent = 'wander'; a.think = 0.1; a.path = null; a.threatTargetId = null; a.carcassId = null; }
          if (b && b.alive) { b.intent = 'wander'; b.think = 0.1; b.path = null; b.threatId = null; b.threatTargetId = null; b.carcassId = null; }
          continue;
        }
        a.fightT -= dt;
        b.fightT = a.fightT;
        if (a.fightPhase === 'threat') {
          a.intent = 'threat';
          a.threatTargetId = b.id;
          b.intent = 'standoff';
          if (a.fightT <= 0) {
            if (b.health <= 45 || b.stamina <= 30 || b.stress >= 82) this._duelDefenderYields(a, b);
            else this._duelStandoff(a, b);
          }
        } else if (a.fightPhase === 'standoff') {
          a.intent = 'standoff';
          b.intent = 'standoff';
          if (a.fightT <= 0) {
            a.fightPhase = 'lunge';
            b.fightPhase = 'lunge';
            a.fightT = 0.45;
            b.fightT = 0.45;
            a.intent = 'lunge';
            b.intent = 'standoff';
            a.pounceT = 0.45;
            this.stats.lunges++;
            this._say('duel-lunge', 2.0, {
              type: 'lunge',
              key: true,
              x: a.x,
              y: a.y,
              text: a.fightKind === 'rank' ? '头狼没有再多等，扑了上去。' : `${TRAITS[a.species].label}没有再等，低头撞了过去。`,
            });
          }
        } else if (a.fightPhase === 'lunge') {
          a.intent = 'lunge';
          b.intent = 'standoff';
          a.pounceT = Math.max(0, a.fightT);
          if (a.fightT <= 0) this._duelLungeResolve(a, b);
        } else if (a.fightPhase === 'hurt') {
          if (a.fightClashT > 0) { a.fightClashT = Math.max(0, a.fightClashT - dt); a.intent = 'fight_clash'; } else a.intent = 'standoff';
          b.intent = b.fightHitLast ? 'hurt' : 'standoff';
          if (a.fightT <= 0) {
            if (b.health <= 42 || b.stamina <= 24 || b.stress >= 82) { this._duelDefenderYields(a, b); return; }
            if (a.health <= 30 || a.stamina <= 14) { this._duelAttackerYields(a, b); return; }
            if (a.fightHitLast && confidenceOf(b, this) + 8 < confidenceOf(a, this)) { this._duelDefenderYields(a, b); return; }
            if (a.fightRound >= 1) {
              if (confidenceOf(b, this) <= confidenceOf(a, this)) this._duelDefenderYields(a, b);
              else this._duelAttackerYields(a, b);
              return;
            }
            a.fightRound = 1;
            b.fightRound = 1;
            a.fightPhase = 'standoff';
            b.fightPhase = 'standoff';
            a.fightT = 0.6;
            b.fightT = 0.6;
            a.intent = 'standoff';
            b.intent = 'standoff';
            this._say('duel-standoff2', 2.0, {
              type: 'standoff',
              key: false,
              x: a.x,
              y: a.y,
              text: a.fightKind === 'rank' ? '两只狼又顶在一起，谁也不肯先移开目光。' : '两头掠食者又顶在一起，谁都没有先退。',
            });
          }
        }
      }
    }

    _alarm(rabbit, threat) {
      if (rabbit.alarmCooldown > 0) return;
      if (this.time - this._lastAlarmAt < 2.6) return;
      this._lastAlarmAt = this.time;
      rabbit.alarmCooldown = 7.2;
      this.stats.alarms++;
      const pred = TRAITS[threat.species].label;
      rabbit.alertT = Math.max(rabbit.alertT, 2.2);
      rabbit.threatId = threat.id;
      // v0.36.0 兔群同向逃散：以告警兔相对威胁的远离方向为共享方向；附近草兔一起沿它逃 2.6s
      const ax = rabbit.x - threat.x, ay = rabbit.y - threat.y;
      const ad = Math.hypot(ax, ay) || 1;
      const ux = ax / ad, uy = ay / ad;
      const until = this.time + 2.6;
      rabbit.fleeDirX = ux; rabbit.fleeDirY = uy; rabbit.fleeDirT = until;
      this._say('alarm', 4.5, {
        type: 'alarm',
        discovery: 'alarm',
        key: true,
        x: rabbit.x,
        y: rabbit.y,
        text: `一只草兔发现了${pred}，跳脚报警——附近的草兔跟着朝同一个方向奔逃！`,
      });
      let herd = 0;
      for (const o of this.animals) {
        if (!o.alive || o.species !== 'lepus_capensis') continue;
        if (o === rabbit) continue;
        const d = Math.hypot(o.x - rabbit.x, o.y - rabbit.y);
        if (d <= 7.2) {
          o.alertT = Math.max(o.alertT, 2.0);
          o.threatId = threat.id;
          o.intent = 'flee';
          o.think = 0.02;
          o.fleeDirX = ux; o.fleeDirY = uy; o.fleeDirT = until;
          this._fleeFrom(o, o.x - ux * 6.5, o.y - uy * 6.5);
          herd++;
        }
      }
      if (herd) this.stats.alarmHerd = (this.stats.alarmHerd || 0) + herd;
    }

    _birth(mother) {
      mother.birthCooldown = TRAITS.lepus_capensis.birthCooldown;
      const n = this.rng() < 0.32 ? 2 : 1;
      let born = 0;
      for (let k = 0; k < n; k++) {
        const around = this._nearestOpenTile(mother.x + (this.rng() - 0.5) * 2.4, mother.y + (this.rng() - 0.5) * 2.0, 5);
        if (!around) continue;
        if (this.animals.length >= this.maxAnimals || this.counts().lepus_capensis >= this.rabbitCap) break;
        const baby = this._newAnimal('lepus_capensis', around.x, around.y, {
          age: 0,
          energy: 58,
          water: 80,
          motherId: mother.id,
          sex: this.rng() < 0.5 ? 'F' : 'M',
        });
        this.animals.push(baby);
        born++;
      }
      if (!born) return;
      this.stats.births += born;
      mother.intent = 'guard';
      mother.think = 0.2;
      this._say('birth', 3, {
        type: 'birth',
        key: true,
        x: mother.x,
        y: mother.y,
        text: born > 1 ? `母兔生下了 ${born} 只兔宝宝，低头把它们拢在身边。` : '一只草兔宝宝出生了，母兔低头舔了舔它。',
      });
    }

    _sayFollow(young, mother) {
      this._say('follow', 12, {
        type: 'follow',
        discovery: 'mother',
        key: true,
        x: young.x,
        y: young.y,
        text: '幼兔小跑着跟上母兔，一步也不肯落下。',
      });
    }

    _startPlay(a, b) {
      a.intent = 'play';
      b.intent = 'play';
      a.playT = 2.6;
      b.playT = 2.6;
      a.partnerId = b.id;
      b.partnerId = a.id;
      a.playCooldown = 14 + this.rng() * 6;
      b.playCooldown = 14 + this.rng() * 6;
      a.think = 0.2;
      b.think = 0.2;
      a.path = null;
      b.path = null;
      this.stats.plays++;
      this._say('play', 14, {
        type: 'play',
        discovery: 'play',
        key: true,
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        text: '两只幼兔互相追逐着蹦了起来，在草地上打了个滚。',
      });
    }

    /* ───────────────────────── v0.47.0 Step 1：通用歇息 _tryRest ───────────────────────── */
    _restWindow(a) {
      const m = gameClockMinutes(this.time);
      if (a.species === 'lepus_capensis') return m >= 360 && m < 1020; // 06:00–17:00 白天；夜间走旧夜栖
      if (a.species === 'vulpes_vulpes') return m >= 360 && m < 1020; // 狐狸白天歇息，夜里保持活跃
      if (a.species === 'canis_lupus') {
        if (m >= 360 && m < 1080) return true; // 06:00–18:00
        return m >= 1080 && m < 1170 && (a.energy || 0) >= 88; // 黄昏前吃饱也可歇息；夜里保持活跃
      }
      return false;
    }
    _restThreat(a) {
      const fire = this._nearestFire(a);
      if (fire) return fire;
      const sc = this._territoryScale();
      if (a.species === 'lepus_capensis') {
        const p = this._nearestPredator(a, 9.5);
        if (p && Math.hypot(p.x - a.x, p.y - a.y) <= 6.5) return p;
        return null;
      }
      if (a.species === 'vulpes_vulpes') {
        const atHome = a.homeX != null && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= 4 * sc;
        const w = this._nearestWolf(a, (atHome ? 10 : 8) * sc);
        if (w) return w;
        for (const o of this.animals) {
          if (o === a || !o.alive || o.held || o.species !== 'vulpes_vulpes' || o.id === a.mateId) continue;
          if (Math.hypot(o.x - a.x, o.y - a.y) <= 4 * sc) return o;
        }
        return null;
      }
      if (a.species === 'canis_lupus') {
        const ph = this._wolfPackHome();
        if (!ph) return null;
        for (const o of this.animals) {
          if (!o.alive || o.held || o.species !== 'vulpes_vulpes') continue;
          if (Math.hypot(o.x - ph.x, o.y - ph.y) <= 7 * sc) return o;
        }
        return null;
      }
      return null;
    }
    _nearCover(a, r) {
      const r2 = Math.ceil(r), cx = Math.floor(a.x), cy = Math.floor(a.y);
      for (let dy = -r2; dy <= r2; dy++) for (let dx = -r2; dx <= r2; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) continue;
        const z = this.zoneAt(x + 0.5, y + 0.5);
        if (z && z.cover) return true;
      }
      return false;
    }
    _restSafePlace(a) {
      const z = this.zoneAt(a.x, a.y);
      if (z && z.cover) return true; // 密林 / 灌丛
      const sc = this._territoryScale();
      if (a.species === 'lepus_capensis') return this._nearCover(a, 2.5); // 林缘 / 灌丛边，不在开阔地正中
      if (a.species === 'vulpes_vulpes') {
        if (a.homeX != null && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= 9 * sc) return true;
        return this._nearCover(a, 2.5);
      }
      if (a.species === 'canis_lupus') {
        const ph = this._wolfPackHome();
        if (ph && Math.hypot(a.x - ph.x, a.y - ph.y) <= 15 * sc) return true;
        return this._nearCover(a, 2.5);
      }
      return false;
    }
    _wakeRest(a, threat, natural) {
      a.intent = 'wander';
      a.path = null;
      a.moving = false;
      a.restKind = null;
      a.restT = 0;
      a.restReadyAt = this.time + 30 + ((a.id * 11 + 3) % 21); // 冷却 30–50s
      a.think = 0;
      a.alertT = Math.max(a.alertT || 0, 1.4);
      if (threat && threat.id != null) a.threatId = threat.id;
    }
    _tryRest(a) {
      const tr = TRAITS[a.species];
      if (a.intent === 'rest') {
        if (a.restKind === 'night') return false; // 夜栖兔旧逻辑继续接管
        if (a.restKind !== 'day') { a.restT = 0; a.intent = 'wander'; return false; }
        const threat = this._restThreat(a);
        if (threat || a.stress >= 48 || a.health < 25) { this._wakeRest(a, threat); return false; }
        if (a.restT <= 0 || !this._restWindow(a)) { this._wakeRest(a, null, true); return false; }
        a.path = null; a.moving = false; a.think = 0.55;
        return true;
      }
      if (this.time < 3 || this.time < (a.restReadyAt || 0)) return false;
      if (!this._restWindow(a)) return false;
      if (a.intent !== 'wander') return false;
      if (a.held || a.fightWithId != null) return false;
      if (a.packUntil > this.time || a.packPreyId != null || a.preyId != null || a.huntPreyId != null || a.stalkPreyId != null || a.carcassId != null) return false;
      if ((a.playT || 0) > 0 || (a.guardT || 0) > 0 || (a.nurseT || 0) > 0 || (a.fearT || 0) > 0 || (a.hurtT || 0) > 0 || (a.huntRestT || 0) > 0.25) return false;
      if ((a.energy || 0) < 55 || (a.water || 0) < 40 || (a.stress || 0) >= 35 || (a.health || 0) < 40) return false;
      if (this._restThreat(a)) return false;
      if (!this._restSafePlace(a)) return false;
      a.intent = 'rest';
      a.restKind = 'day';
      a.restT = 18 + ((a.id * 5 + 1) % 5); // 18–22s
      a.restReadyAt = this.time + a.restT + 35 + ((a.id * 11 + 3) % 21);
      a.path = null; a.moving = false;
      a.preyId = null; a.stalkPreyId = null; a.huntPreyId = null; a.carcassId = null;
      a.alertT = 0; a.threatId = null;
      a.think = 0.55;
      this.stats.dayRests = (this.stats.dayRests || 0) + 1;
      if (this.time >= (a.restSayAt || 0)) {
        a.restSayAt = this.time + 22;
        const text = a.species === 'vulpes_vulpes'
          ? '赤狐在树荫边伏了下来，尾巴贴着地，耳朵还竖着。'
          : a.species === 'canis_lupus'
            ? '狼在草坡上伏下歇息，前爪往前一伸，耳朵仍听着四周。'
            : '草兔把身子伏低，在灌丛边打了个盹。';
        this._say('rest', 10, { type: 'rest', key: false, x: a.x, y: a.y, text });
      }
      return true;
    }

    /* ───────────────────────── 动物思考 ───────────────────────── */

    _think(a) {
      const tr = TRAITS[a.species];
      a.think = 0.2 + this.rng() * 0.12;
      if (a.held) return;

      // 火：所有动物都躲
      const fire = this._nearestFire(a);
      if (fire) {
        if (!(a.intent === 'flee' && a.threatId == null)) {
          a.intent = 'flee';
          a.threatId = null;
          a.preyId = null;
          a.pounceT = 0;
          a.alertT = Math.max(a.alertT, 1.4);
          a.dustT = 0;
        }
        this._fleeFrom(a, fire.x + 0.5, fire.y + 0.5);
        return;
      }

      if (a.intent === 'guard' && a.guardT > 0 && a.species !== 'lepus_capensis') return;
      if (this._tryRest(a)) return; // v0.47.0 Step 1：通用歇息 / 醒来；夜栖兔旧路径在 _thinkRabbit 里保留
      if (a.species === 'lepus_capensis') this._thinkRabbit(a, tr);
      else if (a.species === 'vulpes_vulpes') this._thinkFox(a, tr);
      else this._thinkWolf(a, tr);
    }

    _thinkRabbit(a, tr) {
      // 玩耍中
      if (a.intent === 'play' && a.playT > 0) {
        const other = this._animalById(a.partnerId);
        if (other && other.alive) {
          const d = Math.hypot(other.x - a.x, other.y - a.y);
          if (d > 0.85) this._pathToPoint(a, other.x, other.y);
          else a.path = null;
          a.think = 0.22;
          return;
        }
        a.playT = 0;
      }

      // v0.35.0 夜栖兔：入夜 / 深夜，没有近处威胁 → 找块地方伏下歇息（不再四处觅食）；威胁靠近时恢复逃跑 / 护崽
      if (isNightAt(this.time) && a.intent !== 'play' && a.intent !== 'nurse' && !(a.intent === 'guard' && a.guardT > 0)) {
        const nightPred = this._nearestPredator(a, 9.5);
        if (!nightPred || Math.hypot(nightPred.x - a.x, nightPred.y - a.y) > 6.5) {
          if (a.intent !== 'rest') { a.intent = 'rest'; this.stats.nightRests = (this.stats.nightRests || 0) + 1; }
          a.restKind = 'night';
          a.restT = 0;
          a.path = null;
          a.moving = false;
          a.think = 1.0 + this.rng() * 0.8;
          return;
        }
      }

      const anyThreat = this._nearestPredator(a, 9.5);
      const anyDist = anyThreat ? Math.hypot(anyThreat.x - a.x, anyThreat.y - a.y) : Infinity;
      const nearThreat = anyThreat && anyDist <= tr.fleeRadius ? anyThreat : null;
      let threat = nearThreat;
      if (!threat && a.alertT > 0 && a.threatId != null) {
        const t2 = this._animalById(a.threatId);
        if (t2 && t2.alive) threat = t2;
      }
      const distThreat = threat ? Math.hypot(threat.x - a.x, threat.y - a.y) : Infinity;

      // 母兔护崽（在不太近、也不算太远的时候）
      if (anyThreat && a.sex === 'F' && a.guardCooldown <= 0 && anyDist > 4.4 && anyDist < 9.5) {
        const young = this._youngOf(a).filter((y) => Math.hypot(y.x - a.x, y.y - a.y) < 4.2);
        if (young.length) {
          a.threatId = anyThreat.id;
          a.guardCooldown = 11;
          a.guardT = 1.4;
          a.intent = 'guard';
          a.think = 0.22;
          a.stamina = Math.max(0, a.stamina - 3);
          a.stress = Math.min(100, a.stress + 4);
          const yx = young.reduce((s, y) => s + y.x, 0) / young.length;
          const yy = young.reduce((s, y) => s + y.y, 0) / young.length;
          // 站到幼兔与捕食者之间
          const gx = yx + (anyThreat.x - yx) * 0.32;
          const gy = yy + (anyThreat.y - yy) * 0.32;
          if (this._passable(Math.floor(gx), Math.floor(gy))) this._pathToPoint(a, gx, gy);
          else this._pathToPoint(a, yx, yy);
          this._say('guard', 12, {
            type: 'guard',
            discovery: 'mother',
            key: true,
            x: a.x,
            y: a.y,
            text: `一只${TRAITS[anyThreat.species].label}正在靠近幼兔——母兔挡在了前面，压低身子不肯退开。`,
          });
          return;
        }
      }

      // v0.14.0：母兔护崽升级——刚挡过一下、捕食者还在附近 → 跺脚警告（threat 1.2s），幼崽多争取时间
      if (anyThreat && a.sex === 'F' && a.guardCooldown > 0 && anyDist < 9.8 && a.threatCooldown <= 0 && a.intent !== 'threat') {
        const young = this._youngOf(a).filter((y) => Math.hypot(y.x - a.x, y.y - a.y) < 4.8);
        if (young.length) {
          a.intent = 'threat';
          a.threatTargetId = anyThreat.id;
          a.threatId = anyThreat.id;
          a.threatT = 1.2;
          a.threatCooldown = this.time + 9;
          a.guardT = 0;
          a.path = null;
          a.moving = false;
          a.think = 0.18;
          a.stamina = Math.max(0, a.stamina - 5);
          a.stress = Math.min(100, a.stress + 4);
          this.stats.motherThreats++;
          this._say('mother-threat', 3, {
            type: 'threat',
            key: true,
            x: a.x,
            y: a.y,
            text: `母兔压低身子，冲着${TRAITS[anyThreat.species].label}重重地跺了跺后腿——幼崽就在身后。`,
          });
          return;
        }
      }

      // v0.34.0：没有威胁、幼兔靠近、母兔状态好 → 伏下授乳 3.2s（冷却 55s）
      if (!anyThreat && a.sex === 'F' && a.nurseCooldown <= 0 && this.time > 18 && a.energy > 55 && a.water > 40 && a.health > 60) {
        const young = this._youngOf(a).filter((y) => Math.hypot(y.x - a.x, y.y - a.y) < 2.0);
        if (young.length) {
          a.intent = 'nurse';
          a.nurseT = 3.2;
          a.nurseCooldown = this.time + 55;
          a.path = null;
          a.moving = false;
          a.think = 0.3;
          return; // v0.34.0：授乳不写观察笔记（避免眨眼间刷掉旧事件）；只做姿态表现
        }
      }

      if (threat && (nearThreat || a.alertT > 0)) {
        if (nearThreat && a.alarmCooldown <= 0 && distThreat < tr.alarmRadius + 0.8) this._alarm(a, nearThreat);
        if (nearThreat) a.alertT = Math.max(a.alertT, 1.6);
        a.threatId = threat.id;
        a.intent = 'flee';
        a.preyId = null;
        a.partnerId = null;
        a.dustT = 0;
        // v0.36.0：警报后的共享方向仍有效 → 继续同一方向逃；否则按远离当前威胁逃
        if (a.fleeDirT > this.time && a.fleeDirX != null) this._fleeFrom(a, a.x - a.fleeDirX * 6.5, a.y - a.fleeDirY * 6.5);
        else this._fleeFrom(a, threat.x, threat.y);
        return;
      }

      if (a.intent === 'flee' && !threat) {
        a.intent = 'wander';
        a.threatId = null;
        a.path = null;
        a.think = 0.08;
      }
      if (a.alertT <= 0) a.threatId = null;

      // v0.8.0 环境回应：下雨 → 躲到树 / 灌木 / 密林下；晴天附近有沙地 → 沙浴。
      if (this.rainT > 0) {
        if (a.intent === 'dust') a.dustT = 0;
        if (this.zoneAt(a.x, a.y).cover) {
          if (a.intent !== 'shelter') {
            a.intent = 'shelter';
            a.path = null;
            a.moving = false;
            a.think = 0.3;
            this.stats.shelters = (this.stats.shelters || 0) + 1;
            this._say('shelter', 22, { type: 'shelter', key: false, x: a.x, y: a.y, text: '下雨了，草兔钻到树丛底下躲雨。' });
          }
          return;
        }
        if (a.intent === 'seekShelter' && a.path && a.pathI < a.path.length) return;
        const cover = this._findCover(a, 20);
        if (cover) {
          a.intent = 'seekShelter';
          a.path = null;
          if (this._goToTile(a, cover.x, cover.y)) { a.think = 0.3; return; }
        }
        if (a.intent === 'seekShelter') { a.intent = 'wander'; a.think = 0.08; }
      } else if (a.intent === 'shelter' || a.intent === 'seekShelter') {
        a.intent = 'wander';
        a.path = null;
        a.think = 0.08;
      }
      if (a.intent === 'dust' && a.dustT > 0) { a.path = null; a.moving = false; a.think = 0.22; return; }
      if (this.playerSand && a.dustT <= 0 && a.intent !== 'dust' && (a.dustCooldown || 0) <= 0 && a.energy > 45 && a.water > 40) {
        const sand = this._findSand(a, 18);
        if (sand) {
          a.intent = 'dust';
          a.path = null;
          if (this._goToTile(a, sand.x, sand.y)) { a.think = 0.25; return; }
          a.intent = 'wander';
        }
      }
      if (a.intent === 'dust' && a.dustT <= 0) {
        if (this._isSandUnder(a)) {
          a.dustT = 2.8;
          a.dustCooldown = 28 + (a.id % 5) * 4;
          a.path = null;
          a.moving = false;
          a.think = 0.22;
          this.stats.dusts = (this.stats.dusts || 0) + 1;
          a.stress = Math.max(0, a.stress - 14);
          this._say('dust', 10, { type: 'dust', key: false, x: a.x, y: a.y, text: '一只草兔在沙地上打了几个滚——沙浴。' });
          return;
        }
        if (a.path && a.pathI < a.path.length) return;
        a.intent = 'wander';
        a.think = 0.08;
      }

      // 幼兔：跟母兔 / 找同伴玩
      if (a.age < tr.mature) {
        if (a.playCooldown <= 0 && a.playT <= 0) {
          for (const o of this.animals) {
            if (o === a || !o.alive || o.species !== 'lepus_capensis' || o.age >= tr.mature) continue;
            if (o.playCooldown > 0 || o.intent === 'flee' || o.intent === 'play' || o.intent === 'held') continue;
            const dp = Math.hypot(o.x - a.x, o.y - a.y);
            if (dp < 2.8) {
              this._startPlay(a, o);
              return;
            }
          }
        }
        const mother = a.motherId != null ? this._animalById(a.motherId) : null;
        if (mother && mother.alive) {
          const d = Math.hypot(mother.x - a.x, mother.y - a.y);
          if (d < 4.5 && d > 1.25) this._sayFollow(a, mother);
          if (d > 1.4) {
            a.intent = 'follow';
            this._pathToPoint(a, mother.x, mother.y);
            return;
          }
        }
      }

      // 成年母兔生宝宝
      if (
        a.sex === 'F' &&
        a.age >= tr.mature &&
        a.energy >= tr.birthEnergy &&
        a.water >= 56 &&
        a.birthCooldown <= 0 &&
        this.animals.some((m) => m.alive && m !== a && m.species === 'lepus_capensis' && m.sex === 'M') &&
        this.counts().lepus_capensis < this.rabbitCap &&
        this.animals.length < this.maxAnimals
      ) {
        this._birth(a);
        return;
      }

      // 饿了找草
      const hungry = a.energy < (a.intent === 'graze' ? 84 : tr.eatAt);
      if (hungry) {
        const t = this._tileOf(a);
        const onGrass = this.grass[t.y * this.cols + t.x] >= 4 && this.tiles[t.y * this.cols + t.x] !== TILE.WATER;
        if (onGrass) {
          a.intent = 'graze';
          a.path = null;
          a.pathI = 0;
          return;
        }
        const spot = this._findGrass(a, tr);
        if (spot) {
          a.intent = 'graze';
          this._goToTile(a, spot.x, spot.y);
          return;
        }
      }

      // 渴了找水
      if (a.water < (a.intent === 'drink' ? 96 : tr.drinkAt)) {
        if (this._adjacentWater(a.x, a.y)) {
          a.intent = 'drink';
          a.path = null;
          a.pathI = 0;
          return;
        }
        const spot = this._findWaterSpot(a);
        if (spot) {
          a.intent = 'drink';
          this._goToTile(a, spot.x, spot.y);
          return;
        }
      }

      // 没事做：散步
      if (a.intent === 'wander' && a.path && a.pathI < a.path.length) return;
      a.intent = 'wander';
      const ang = this.rng() * Math.PI * 2;
      const dist = 2 + this.rng() * 4;
      const nx = clamp(Math.round(a.x + Math.cos(ang) * dist - 0.5), 0, this.cols - 1);
      const ny = clamp(Math.round(a.y + Math.sin(ang) * dist - 0.5), 0, this.rows - 1);
      if (this._passable(nx, ny)) this._goToTile(a, nx, ny);
      else {
        const open = this._nearestOpenTile(nx, ny, 4);
        if (open) this._goToTile(a, Math.floor(open.x), Math.floor(open.y));
      }
    }

    _territoryScale() {
      return mapScaleOf(this.cols, this.rows);
    }
    _wolfPackHome() {
      let sx = 0, sy = 0, n = 0;
      for (const w of this.animals) {
        if (!w.alive || w.species !== 'canis_lupus' || w.homeX == null) continue;
        sx += w.homeX; sy += w.homeY; n++;
      }
      return n ? { x: sx / n, y: sy / n } : null;
    }
    _nearestWolf(a, radius) {
      let best = null, bd = radius == null ? Infinity : radius;
      for (const o of this.animals) {
        if (o === a || !o.alive || o.held || o.species !== 'canis_lupus') continue;
        const d = Math.hypot(o.x - a.x, o.y - a.y);
        if (d <= bd) { bd = d; best = o; }
      }
      return best;
    }

    _thinkFox(a, tr) {
      // 退让中
      if (a.intent === 'yield' && a.yieldT > 0) {
        if (a.threatId != null) {
          const wolf = this._animalById(a.threatId);
          if (wolf && wolf.alive) this._fleeFrom(a, wolf.x, wolf.y);
          else a.path = null;
        }
        return;
      }
      if (a.huntRestT > 0) {
        // 刚追丢了，先喘口气
        if (a.intent === 'wander' && a.path && a.pathI < a.path.length) return;
        a.intent = 'wander';
        if (!a.path) {
          const ang = this.rng() * Math.PI * 2;
          const nx = clamp(Math.round(a.x + Math.cos(ang) * 4), 0, this.cols - 1);
          const ny = clamp(Math.round(a.y + Math.sin(ang) * 4), 0, this.rows - 1);
          if (this._passable(nx, ny)) this._goToTile(a, nx, ny);
        }
        return;
      }

      // v0.41.0 狐配对 / 巢域：成年异性赤狐靠近 → 结伴 45s（会互相跟随）；在自己的巢域中心附近遇到其他赤狐 → 守护巢域（threat → 短促对峙 / 退让）
      // 有残骸 / 饥饿时先按旧逻辑争食 / 捕猎，不被社交逻辑抢走（既有狐狐争食测试 / 自然链保持）
      const dyingNear = (this.dying || []).some((d) => Math.hypot(d.x - a.x, d.y - a.y) < 10);
      const carcassFree = !this._nearestCarcass(a, 9.5) && !dyingNear;
      const socialQuiet = carcassFree && a.energy >= tr.huntAt;

      // v0.46.0 Phase1 狐避狼：警戒半径 8×mapScale（在巢域内更敏感 10×）；有残骸时让位给旧争食逻辑
      if (carcassFree && a.fightWithId == null) {
        const scale = this._territoryScale();
        const foxCore = 4 * scale;
        const atHome = a.homeX != null && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= foxCore;
        const waryR = (atHome ? 10 : 8) * scale;
        const wolfNear = this._nearestWolf(a, waryR);
        if (wolfNear) {
          const dW = Math.hypot(wolfNear.x - a.x, wolfNear.y - a.y);
          a.alertT = Math.max(a.alertT, 1.8);
          a.threatId = wolfNear.id;
          const wolfInHome = atHome && Math.hypot(wolfNear.x - a.homeX, wolfNear.y - a.homeY) <= foxCore;
          if (wolfInHome && a.health >= 45 && a.stamina >= 30 && this.time >= (a.threatCooldown || 0)) {
            // 护巢：不逃，站定 threat 警告来狼（guard/threat 语义；不立刻互殴）
            a.intent = 'threat';
            a.threatTargetId = wolfNear.id;
            a.threatT = 1.4;
            a.threatCooldown = this.time + 5;
            a.path = null;
            a.moving = false;
            a.think = 0.15;
            a.face = wolfNear.x < a.x ? -1 : 1;
            this.stats.foxWolfHolds = (this.stats.foxWolfHolds || 0) + 1;
            if (this.time >= (a.foxWolfSayAt || 0)) {
              a.foxWolfSayAt = this.time + 12;
              this._say('fox-hold-wolf', 6, { type: 'fox-hold', key: false, x: a.x, y: a.y, text: '赤狐挡在巢域前，压低身子冲着狼低低地警告了一声。' });
            }
            return;
          }
          // 非巢域 / 太弱：alert 后绕开（不是 flee 狂奔）
          a.intent = 'avoid';
          a.think = 0.45;
          a.path = null;
          this._fleeFrom(a, wolfNear.x, wolfNear.y);
          if (this.time >= (a.foxWolfSayAt || 0) && dW <= waryR) {
            a.foxWolfSayAt = this.time + 14;
            this.stats.foxAvoids = (this.stats.foxAvoids || 0) + 1;
            this._say('fox-avoid-wolf', 5, { type: 'fox-avoid', key: false, x: a.x, y: a.y, text: '赤狐瞥见了狼，停下抬头，绕开了那片草地。' });
          }
          return;
        }
      }

      if (a.mateId != null) {
        const mate = this._animalById(a.mateId);
        if (!mate || !mate.alive || this.time >= (a.mateUntil || 0)) { a.mateId = null; a.mateUntil = 0; }
        else if (a.fightWithId == null) {
          const md = Math.hypot(mate.x - a.x, mate.y - a.y);
          if (md > 3.4) {
            a.intent = 'follow';
            this._pathToPoint(a, mate.x, mate.y);
            a.think = 0.45;
            a.preyId = null;
            a.carcassId = null;
            return;
          }
        }
      } else if (socialQuiet && a.sex && a.age >= tr.mature && this.time > 2 && a.health >= 65 && a.energy >= 45 && a.fightWithId == null) {
        let mate = null;
        for (const o of this.animals) {
          if (o === a || !o.alive || o.held || o.species !== 'vulpes_vulpes') continue;
          if (o.sex === a.sex || o.age < tr.mature || o.mateId != null || o.fightWithId != null) continue;
          if (o.health < 65 || o.energy < 45) continue;
          if (Math.hypot(o.x - a.x, o.y - a.y) <= 4.2) { mate = o; break; }
        }
        if (mate) {
          a.mateId = mate.id; a.mateUntil = this.time + 45;
          mate.mateId = a.id; mate.mateUntil = a.mateUntil;
          this.stats.foxPairs = (this.stats.foxPairs || 0) + 1;
          this._say('fox-pair', 8, { type: 'fox-pair', key: false, x: a.x, y: a.y, text: '两只赤狐在草坡上对望了一会儿，一前一后结伴走开了。' });
        }
      }
      if (carcassFree && a.homeX != null && this.time >= a.fightCooldown && a.health >= 50 && a.stamina >= 35 && a.boldness >= 45) {
        const foxCore = 4 * this._territoryScale();
        const dh = Math.hypot(a.x - a.homeX, a.y - a.homeY);
        if (dh <= foxCore) {
          let rival = null;
          for (const o of this.animals) {
            if (o === a || !o.alive || o.held || o.species !== 'vulpes_vulpes') continue;
            if (o.id === a.mateId) continue;
            if (o.health < 50 || o.stamina < 30 || this.time < o.fightCooldown) continue;
            if (Math.hypot(o.x - a.homeX, o.y - a.homeY) <= foxCore && Math.hypot(o.x - a.x, o.y - a.y) <= foxCore + 1.5) { rival = o; break; }
          }
          if (rival && this._duelStart(a, rival, 'territory', null)) { this.stats.foxTerritory = (this.stats.foxTerritory || 0) + 1; return; }
        }
      }

      // 附近有可吃的猎物残骸？
      const carcass = this._nearestCarcass(a, 9.5);
      if (carcass && this.time >= a.avoidCarcassUntil && a.energy < 98) {
        const nearWolf = this._wolfNear(carcass, 2.9);
        if (!nearWolf) {
          a.intent = 'carcass';
          a.carcassId = carcass.id;
          a.preyId = null;
          a.stalkPreyId = null;
          this._pathToPoint(a, carcass.x, carcass.y);
          return;
        }
      }
      if (a.intent === 'carcass' && (!carcass || this.time < a.avoidCarcassUntil)) {
        a.intent = 'wander';
        a.carcassId = null;
        a.path = null;
      }

      // 饿了 → 狩猎（v0.35.0 夜行狐：入夜 / 深夜更饿一点才停、嗅得更远）
      const nightFox = isNightAt(this.time);
      if (a.energy < tr.huntAt + (nightFox ? 10 : 0)) {
        if (nightFox) this.stats.nightHunts = (this.stats.nightHunts || 0) + 1;
        const prey = this._nearestPrey(a, tr, tr.sense * (nightFox ? 1.2 : 1));
        if (prey) {
          if (this._guardedYoung(prey)) {
            if (this._tryMotherBump(a, prey)) return;
            a.stalkPreyId = null;
            a.preyId = null;
            a.huntT = 0;
            a.huntRestT = 3.0;
            a.intent = 'wander';
            a.think = 0.2;
            a.path = null;
            a.moving = false;
            this._say('warded-fox', 5, {
              type: 'warded',
              key: false,
              x: a.x,
              y: a.y,
              text: '赤狐停住了脚步——母兔挡在幼崽前，没有让开。',
            });
            return;
          }
          const d = Math.hypot(prey.x - a.x, prey.y - a.y);
          if (a.stalkPreyId !== prey.id) {
            a.stalkPreyId = prey.id;
            a.huntT = 0;
            this._say('stalk', 9, {
              type: 'stalk',
              discovery: 'fox-stalk',
              key: true,
              x: a.x,
              y: a.y,
              text: '赤狐压低身体、放轻脚步，借着草色慢慢靠近一只草兔。',
            });
          }
          if (a.huntT > 7.5) {
            a.stalkPreyId = null;
            a.preyId = null;
            a.huntT = 0;
            a.huntRestT = 5.5;
            a.intent = 'wander';
            a.path = null;
            a.think = 0.1;
            return;
          }
          a.preyId = prey.id;
          a.carcassId = null;
          if (d <= 2.9 && a.pounceCooldown <= 0 && a.stamina > 8) {
            // 扑击开始
            a.intent = 'pounce';
            a.pounceT = tr.pounceTime;
            a.pounceX = prey.x;
            a.pounceY = prey.y;
            a.pounceLogged = false;
            let chance = tr.pounceChance;
            if (prey.age < TRAITS.lepus_capensis.mature) chance += 0.1;
            if (prey.alertT > 0) chance -= 0.1;
            if (prey.stamina < 25) chance += 0.08;
            a.pounceHit = this.rng() < clamp(chance, 0.35, 0.86);
            a.path = null;
            this._say('pounce', 6, {
              type: 'pounce',
              discovery: 'fox-pounce',
              key: true,
              x: a.x,
              y: a.y,
              text: '赤狐后腿一蹬，朝草兔猛地扑了上去！',
            });
            return;
          }
          a.intent = 'stalk';
          this._pathToPoint(a, prey.x, prey.y);
          return;
        }
        a.stalkPreyId = null;
        a.preyId = null;
        a.huntPreyId = null;
      } else {
        a.stalkPreyId = null;
        a.preyId = null;
        a.huntPreyId = null;
      }

      // 渴了喝水
      if (a.water < tr.drinkAt) {
        if (this._adjacentWater(a.x, a.y)) {
          a.intent = 'drink';
          a.path = null;
          return;
        }
        const spot = this._findWaterSpot(a);
        if (spot) {
          a.intent = 'drink';
          this._goToTile(a, spot.x, spot.y);
          return;
        }
      }

      if (a.intent === 'wander' && a.path && a.pathI < a.path.length) return;
      a.intent = 'wander';
      const ang = this.rng() * Math.PI * 2;
      const dist = 2 + this.rng() * 5;
      const nx = clamp(Math.round(a.x + Math.cos(ang) * dist - 0.5), 0, this.cols - 1);
      const ny = clamp(Math.round(a.y + Math.sin(ang) * dist - 0.5), 0, this.rows - 1);
      if (this._passable(nx, ny)) this._goToTile(a, nx, ny);
      else {
        const open = this._nearestOpenTile(nx, ny, 4);
        if (open) this._goToTile(a, Math.floor(open.x), Math.floor(open.y));
      }
    }

    _thinkWolf(a, tr) {
      // 威慑 / 退让是短时状态，不让常规思考把它们改掉；等计时结束由 _updateAnimal 接管
      if (a.intent === 'threat' || a.intent === 'submit') return;

      // v0.46.0 Phase1 狼护核心：无残骸时，狐进入狼群核心（7×mapScale）→ 狼 alert → 迎上去 / threat；狐退则结束，不退才短 territory 对峙
      const coreHome = this._wolfPackHome();
      const dyingNearCore = (this.dying || []).some((d) => Math.hypot(d.x - a.x, d.y - a.y) < 12);
      if (coreHome && !this._nearestCarcass(a, 12) && !dyingNearCore && !(a.packUntil > this.time) && a.health >= 50 && a.stamina >= 35 && a.fightWithId == null) {
        const coreR = 7 * this._territoryScale();
        let intruder = null, idist = Infinity;
        for (const o of this.animals) {
          if (!o.alive || o.held || o.species !== 'vulpes_vulpes') continue;
          if (Math.hypot(o.x - coreHome.x, o.y - coreHome.y) > coreR) continue;
          const d = Math.hypot(o.x - a.x, o.y - a.y);
          if (d < idist) { idist = d; intruder = o; }
        }
        if (intruder) {
          a.alertT = Math.max(a.alertT, 1.6);
          a.threatId = intruder.id;
          a.face = intruder.x < a.x ? -1 : 1;
          if (a.wolfWarnId === intruder.id && this.time < (a.wolfWarnUntil || 0)) {
            if (idist <= 5.2) {
              if (this._duelStart(a, intruder, 'territory', null)) {
                this.stats.wolfTerritory = (this.stats.wolfTerritory || 0) + 1;
                a.wolfWarnId = null; a.wolfWarnUntil = 0;
                return;
              }
            }
            // 继续迎上去（不追出核心）
            a.intent = 'wander';
            this._pathToPoint(a, intruder.x, intruder.y);
            a.think = 0.5;
            return;
          }
          if (this.time >= (a.wolfCoreCooldown || 0)) {
            a.wolfWarnId = intruder.id; a.wolfWarnAt = this.time; a.wolfWarnUntil = this.time + 4.5; a.wolfCoreCooldown = this.time + 2.5;
            this.stats.wolfCoreAlerts = (this.stats.wolfCoreAlerts || 0) + 1;
            a.path = null;
            if (idist <= 5.2) {
              a.intent = 'threat';
              a.threatTargetId = intruder.id;
              a.threatT = 1.4;
              a.threatCooldown = this.time + 5;
              a.moving = false;
              a.think = 0.15;
            } else {
              a.intent = 'wander';
              this._pathToPoint(a, intruder.x, intruder.y);
              a.think = 0.5;
            }
            if (this.time >= (a.wolfCoreSayAt || 0)) {
              a.wolfCoreSayAt = this.time + 12;
              this._say('wolf-core-alert', 6, { type: 'wolf-core', key: false, x: a.x, y: a.y, text: '狼抬起头，朝赤狐的方向迎了上去——它进了狼群的核心领地。' });
            }
            return;
          }
        } else if (a.wolfWarnId != null) { a.wolfWarnId = null; a.wolfWarnUntil = 0; }
      }
      // 继续合作围猎
      if (a.packUntil > this.time && a.packPreyId != null) {
        const prey = this._animalById(a.packPreyId);
        if (prey && prey.alive && Math.hypot(prey.x - a.x, prey.y - a.y) < 20) {
          if (a.huntT > 9.5) {
            const partner = this._animalById(a.packPartnerId);
            a.packUntil = 0;
            a.packPreyId = null;
            a.packRole = null;
            a.packPartnerId = null;
            a.huntT = 0;
            a.huntPreyId = null;
            a.huntRestT = 5.5;
            a.intent = 'wander';
            a.path = null;
            a.think = 0.08;
            if (partner && partner.alive) {
              partner.packUntil = 0;
              partner.packPreyId = null;
              partner.packRole = null;
              partner.packPartnerId = null;
              partner.huntT = 0;
              partner.huntPreyId = null;
              partner.think = 0;
            }
            return;
          }
          a.preyId = prey.id;
          a.carcassId = null;
          if (a.packRole === 'flank') {
            a.intent = 'flank';
            const chaser = this._animalById(a.packPartnerId);
            let ix = prey.x;
            let iy = prey.y;
            if (chaser && chaser.alive) {
              const dx = prey.x - chaser.x;
              const dy = prey.y - chaser.y;
              const d = Math.hypot(dx, dy) || 1;
              ix = prey.x + (dx / d) * 2.6;
              iy = prey.y + (dy / d) * 2.6;
            }
            // 已经够近，直接扑向猎物
            if (Math.hypot(prey.x - a.x, prey.y - a.y) < 2.6) {
              this._pathToPoint(a, prey.x, prey.y);
            } else {
              const tx = clamp(Math.floor(ix), 0, this.cols - 1);
              const ty = clamp(Math.floor(iy), 0, this.rows - 1);
              if (this._passable(tx, ty)) this._goToTile(a, tx, ty);
              else this._pathToPoint(a, prey.x, prey.y);
            }
          } else {
            a.intent = 'hunt';
            this._pathToPoint(a, prey.x, prey.y);
          }
          return;
        }
        a.packUntil = 0;
        a.packPreyId = null;
        a.packRole = null;
        a.packPartnerId = null;
      }

      // 残骸优先（比追猎省力）
      const carcass = this._nearestCarcass(a, 12);
      if (carcass && a.energy < 98 && this.time >= a.avoidCarcassUntil) {
        a.intent = 'carcass';
        a.carcassId = carcass.id;
        a.preyId = null;
        this._pathToPoint(a, carcass.x, carcass.y);
        return;
      }
      if (a.intent === 'carcass' && !carcass) {
        a.intent = 'wander';
        a.carcassId = null;
      }

      if (a.huntRestT > 0) {
        a.intent = 'wander';
        if (!a.path || a.pathI >= a.path.length) {
          const ang = this.rng() * Math.PI * 2;
          const nx = clamp(Math.round(a.x + Math.cos(ang) * 4), 0, this.cols - 1);
          const ny = clamp(Math.round(a.y + Math.sin(ang) * 4), 0, this.rows - 1);
          if (this._passable(nx, ny)) this._goToTile(a, nx, ny);
        }
        return;
      }

      if (a.energy < tr.huntAt) {
        const prey = this._nearestPrey(a, tr, tr.sense);
        if (prey) {
          if (this._guardedYoung(prey)) {
            if (this._tryMotherBump(a, prey)) return;
            a.huntPreyId = null;
            a.huntT = 0;
            a.huntRestT = 2.2;
            a.packUntil = 0;
            a.packPreyId = null;
            a.packRole = null;
            a.packPartnerId = null;
            a.preyId = null;
            a.stalkPreyId = null;
            a.intent = 'wander';
            a.think = 0.2;
            a.path = null;
            a.moving = false;
            this._say('warded-wolf', 6, {
              type: 'warded',
              key: false,
              x: a.x,
              y: a.y,
              text: '狼在母兔面前顿了一下，没有立刻扑向幼兔。',
            });
            return;
          }
          if (a.huntPreyId !== prey.id || (a.packPreyId != null && a.packPreyId !== prey.id)) {
            a.huntPreyId = prey.id;
            a.huntT = 0;
          }
          if (a.huntT > 8.5) {
            a.huntPreyId = null;
            a.huntT = 0;
            a.huntRestT = 5.5;
            a.intent = 'wander';
            a.path = null;
            a.think = 0.1;
            return;
          }
          // 尝试拉上另一只狼合作
          const partner = this._findWolfPartner(a, 15);
          if (partner) {
            a.packUntil = this.time + 9;
            a.packPreyId = prey.id;
            a.packRole = 'chase';
            a.packPartnerId = partner.id;
            partner.packUntil = this.time + 9;
            partner.packPreyId = prey.id;
            partner.packRole = 'flank';
            partner.packPartnerId = a.id;
            partner.think = 0;
            partner.intent = 'flank';
            partner.preyId = prey.id;
            partner.huntPreyId = prey.id;
            partner.huntT = 0;
            a.intent = 'hunt';
            a.preyId = prey.id;
            this.stats.packHunts++;
            this._say('pack', 10, {
              type: 'pack',
              discovery: 'wolf-pack',
              key: true,
              x: prey.x,
              y: prey.y,
              text: '两只狼一前一后围了上去——一只追击，一只绕向草兔前方包抄！',
            });
            this._pathToPoint(a, prey.x, prey.y);
            return;
          }
          a.intent = 'hunt';
          a.preyId = prey.id;
          this._pathToPoint(a, prey.x, prey.y);
          return;
        }
        a.preyId = null;
      }

      if (a.water < tr.drinkAt) {
        if (this._adjacentWater(a.x, a.y)) {
          a.intent = 'drink';
          a.path = null;
          return;
        }
        const spot = this._findWaterSpot(a);
        if (spot) {
          a.intent = 'drink';
          this._goToTile(a, spot.x, spot.y);
          return;
        }
      }

      if (a.intent === 'wander' && a.path && a.pathI < a.path.length) return;
      a.intent = 'wander';
      const ang = this.rng() * Math.PI * 2;
      const dist = 2 + this.rng() * 5;
      const nx = clamp(Math.round(a.x + Math.cos(ang) * dist - 0.5), 0, this.cols - 1);
      const ny = clamp(Math.round(a.y + Math.sin(ang) * dist - 0.5), 0, this.rows - 1);
      if (this._passable(nx, ny)) this._goToTile(a, nx, ny);
      else {
        const open = this._nearestOpenTile(nx, ny, 4);
        if (open) this._goToTile(a, Math.floor(open.x), Math.floor(open.y));
      }
    }

    _findWolfPartner(a, radius) {
      let best = null;
      let bestD = radius;
      for (const o of this.animals) {
        if (o === a || !o.alive || o.species !== 'canis_lupus') continue;
        if (o.held || o.packUntil > this.time) continue;
        if (o.intent === 'carcass' || o.intent === 'pounce' || o.intent === 'yield') continue;
        if (o.energy >= 96) continue;
        const d = Math.hypot(o.x - a.x, o.y - a.y);
        if (d < bestD) {
          bestD = d;
          best = o;
        }
      }
      return best;
    }

    _nearestCarcass(a, radius) {
      let best = null;
      let bestD = radius;
      for (const c of this.carcasses) {
        if (c.meat <= 0) continue;
        const d = Math.hypot(c.x - a.x, c.y - a.y);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      return best;
    }

    _wolfNear(carcass, radius) {
      for (const o of this.animals) {
        if (!o.alive || o.species !== 'canis_lupus') continue;
        if (Math.hypot(o.x - carcass.x, o.y - carcass.y) <= radius) return o;
      }
      return null;
    }

    confidenceOf(a) {
      return confidenceOf(a, this);
    }

    _animalById(id) {
      if (id == null) return null;
      for (const a of this.animals) if (a.id === id) return a;
      return null;
    }

    /* ───────────────────────── 更新：天气 / 火 / 种子 ───────────────────────── */

    _seedHash01(n) {
      const v = Math.sin((n || 0) * 12.9898 + 78.233) * 43758.5453;
      return v - Math.floor(v);
    }

    // v0.38.0 种子：茂盛草地顺风播籽 → 草籽随风飘 → 落在草地上扎根（下雨时必扎根、长得更多；晴天约 45%）
    _updateSeeds(dt) {
      const wind = this.wind || windAt(this.time);
      const raining = this.rainT > 0;
      this._seedAcc += dt * (0.7 + wind.speed * 1.3) * (raining ? 1.35 : 1);
      let guard = 0;
      while (this._seedAcc >= 1 && this.seeds.length < 28 && guard++ < 8) {
        this._seedAcc -= 1;
        let found = false;
        for (let n = 0; n < this.tiles.length; n++) {
          const i = (this._seedScan + n) % this.tiles.length;
          const t = this.tiles[i];
          if (t !== TILE.GRASS && t !== TILE.MEADOW && t !== TILE.FOREST) continue;
          if (this.grass[i] < 84) continue;
          const sx = (i % this.cols) + 0.35 + this._seedHash01(i * 3 + 1) * 0.3;
          const sy = Math.floor(i / this.cols) + 0.35 + this._seedHash01(i * 5 + 2) * 0.3;
          const spd = 1.2 + wind.speed * 2.3;
          this.seeds.push({
            x: sx, y: sy,
            vx: wind.ux * spd + (this._seedHash01(i + this.tick) - 0.5) * 0.45,
            vy: wind.uy * spd + (this._seedHash01(i * 7 + this.tick) - 0.5) * 0.45,
            life: 0, ttl: 1.5 + this._seedHash01(i * 11 + 4) * 1.3, src: i,
          });
          this.stats.seedsReleased = (this.stats.seedsReleased || 0) + 1;
          this._seedScan = (i + 1) % this.tiles.length;
          found = true;
          break;
        }
        if (!found) { this._seedScan = 0; break; }
      }
      if (!this.seeds.length) return;
      const next = [];
      for (const sd of this.seeds) {
        sd.life += dt;
        sd.x += sd.vx * dt;
        sd.y += sd.vy * dt;
        sd.vx *= 0.992; sd.vy *= 0.992;
        const tx = Math.floor(sd.x), ty = Math.floor(sd.y);
        const out = tx < 0 || ty < 0 || tx >= this.cols || ty >= this.rows;
        const land = out || sd.life >= sd.ttl;
        if (!land) { next.push(sd); continue; }
        if (out) continue;
        const i = ty * this.cols + tx;
        const t = this.tiles[i];
        if ((t === TILE.GRASS || t === TILE.MEADOW || t === TILE.FOREST) && this.grass[i] < 100) {
          const roll = this._seedHash01(i * 13 + Math.floor(this.time * 2.7));
          if (raining || roll < 0.45) {
            this.grass[i] = Math.min(100, this.grass[i] + (raining ? 14 : 9));
            this.stats.seedsLanded = (this.stats.seedsLanded || 0) + 1;
          }
        }
      }
      this.seeds = next;
    }

    _updateWeather(dt) {
      this.wind = windAt(this.time); // v0.37.0 风场：缓慢转向 / 时强时弱
      const raining = this.rainT > 0;
      // v0.39.0 雨云：每次下雨生成 4 团云（归一化 x/y + 半径），随风漂移；雨停云散
      if (raining) {
        if (!Array.isArray(this.rainClouds) || this.rainClouds.length !== 4) {
          this.rainClouds = [];
          for (let k = 0; k < 4; k++) {
            this.rainClouds.push({
              x: this._seedHash01(k * 7 + 1), y: 0.12 + this._seedHash01(k * 11 + 2) * 0.58,
              rx: 0.17 + this._seedHash01(k * 13 + 3) * 0.1, ry: 0.07 + this._seedHash01(k * 17 + 4) * 0.04,
            });
          }
        }
        const drift = 0.045 * (0.35 + this.wind.speed) * dt;
        for (const cl of this.rainClouds) {
          cl.x = ((cl.x + this.wind.ux * drift) % 1 + 1) % 1;
          cl.y = cl.y + this.wind.uy * drift * 0.55;
          if (cl.y < 0.02) cl.y = 0.98;
          if (cl.y > 0.98) cl.y = 0.02;
        }
      } else if (this.rainClouds && this.rainClouds.length) this.rainClouds = [];
      if (raining) this.rainT = Math.max(0, this.rainT - dt);
      const grow = (raining ? 3.4 : 0.95) * dt;
      for (let i = 0; i < this.tiles.length; i++) {
        const t = this.tiles[i];
        if (t === TILE.GRASS || t === TILE.MEADOW || t === TILE.FOREST) {
          if (this.grass[i] < 100) {
            const g = this.grass[i] + grow;
            this.grass[i] = g > 100 ? 100 : g;
          }
        } else if (t === TILE.ASH) {
          this.ashAge[i] = Math.min(255, this.ashAge[i] + dt * (raining ? 3.2 : 1));
          if (this.ashAge[i] >= 17) {
            this.tiles[i] = TILE.GRASS;
            this.grass[i] = 26;
            this.ashAge[i] = 0;
          }
        }
      }
    }

    _updateFires(dt) {
      if (!this.fires.length) return;
      const raining = this.rainT > 0;
      const nextFires = [];
      let killedSomething = false;
      for (const f of this.fires) {
        f.t -= dt * (raining ? 2.4 : 1);
        if (f.t > 0) {
          // 蔓延
          if (!raining && this.rng() < 0.016) {
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
            const d = dirs[(this.rng() * 8) | 0];
            const nx = f.x + d[0];
            const ny = f.y + d[1];
            if (this.inBounds(nx, ny) && this._burnable(nx, ny)) this._igniteAt(nx, ny);
          }
          nextFires.push(f);
        }
      }
      this.fires = nextFires;
      // 火中的动物
      for (const a of this.animals) {
        if (!a.alive) continue;
        for (const f of this.fires) {
          if (Math.hypot(f.x + 0.5 - a.x, f.y + 0.5 - a.y) < 0.95) {
            this._kill(a, 'fire');
            killedSomething = true;
            break;
          }
        }
      }
      if (killedSomething) this.animals = this.animals.filter((a) => a.alive);
    }

    _updateCarcasses(dt) {
      if (!this.carcasses.length) return;
      for (const c of this.carcasses) c.age += dt;
      this.carcasses = this.carcasses.filter((c) => c.meat > 0 && c.age < 85);
    }

    /* ───────────────────────── 更新：动物 ───────────────────────── */

    _updateAnimals(dt) {
      for (const a of this.animals.slice()) {
        if (!a.alive) continue;
        this._updateAnimal(a, dt);
      }
      this.animals = this.animals.filter((a) => a.alive);
    }

    _updateAnimal(a, dt) {
      if (!a.alive) return;
      const tr = TRAITS[a.species];
      if (a.held) {
        a.moving = false;
        a.path = null;
        a.think = 0.1;
        return;
      }
      a.age += dt;
      a.energy -= tr.energyRate * dt;
      a.water -= tr.waterRate * dt;
      if (a.energy <= 0) {
        this._kill(a, 'starve');
        return;
      }
      if (a.water <= 0) {
        this._kill(a, 'thirst');
        return;
      }
      // 火焰直接烧到
      for (const f of this.fires) {
        if (Math.hypot(f.x + 0.5 - a.x, f.y + 0.5 - a.y) < 0.9) {
          this._kill(a, 'fire');
          return;
        }
      }
      if (!this._passable(Math.floor(a.x), Math.floor(a.y))) {
        const open = this._nearestOpenTile(a.x, a.y, 10);
        if (open) {
          a.x = open.x;
          a.y = open.y;
          a.path = null;
          a.pathI = 0;
        }
      }

      // 计时器
      if (a.alertT > 0) a.alertT = Math.max(0, a.alertT - dt);
      if (a.alarmCooldown > 0) a.alarmCooldown = Math.max(0, a.alarmCooldown - dt);
      if (a.pounceCooldown > 0) a.pounceCooldown = Math.max(0, a.pounceCooldown - dt);
      if (a.birthCooldown > 0) a.birthCooldown = Math.max(0, a.birthCooldown - dt);
      if (a.playCooldown > 0) a.playCooldown = Math.max(0, a.playCooldown - dt);
      if (a.dustCooldown > 0) a.dustCooldown = Math.max(0, a.dustCooldown - dt);
      if (a.dustT > 0 && a.intent === 'dust') {
        a.dustT = Math.max(0, a.dustT - dt);
        if (a.dustT === 0) { a.intent = 'wander'; a.path = null; a.think = 0.08; }
      }
      if (a.guardCooldown > 0) a.guardCooldown = Math.max(0, a.guardCooldown - dt);
      if (a.guardT > 0) a.guardT = Math.max(0, a.guardT - dt);
      if (a.yieldT > 0) a.yieldT = Math.max(0, a.yieldT - dt);
      if (a.fearT > 0) a.fearT = Math.max(0, a.fearT - dt);
      if (a.nurseT > 0) a.nurseT = Math.max(0, a.nurseT - dt);
      if (a.nurseCooldown > 0) a.nurseCooldown = Math.max(0, a.nurseCooldown - dt);
      if (a.intent === 'nurse' && a.nurseT <= 0) { a.intent = 'wander'; a.think = 0.1; }
      if (a.huntRestT > 0) a.huntRestT = Math.max(0, a.huntRestT - dt);
      if (a.restT > 0) a.restT = Math.max(0, a.restT - dt);
      // v0.47.0：威胁 / 火 / 应激 / 时间窗变化 → 立刻醒（不等到下一次 think）
      if (a.intent === 'rest') {
        const restThreat = this._restThreat(a);
        if (restThreat || a.stress >= 48 || a.health < 25) this._wakeRest(a, restThreat);
        else if (a.restKind === 'day' && (a.restT <= 0 || !this._restWindow(a))) this._wakeRest(a, null, true);
      }
      if (a.threatT > 0) a.threatT = Math.max(0, a.threatT - dt);
      if (a.threatCooldown > 0) a.threatCooldown = Math.max(0, a.threatCooldown - dt);
      if (a.submitT > 0) a.submitT = Math.max(0, a.submitT - dt);
      if (a.submitCooldown > 0) a.submitCooldown = Math.max(0, a.submitCooldown - dt);
      if (a.fightCooldown > 0) a.fightCooldown = Math.max(0, a.fightCooldown - dt);
      if (a.hurtT > 0) a.hurtT = Math.max(0, a.hurtT - dt);
      if (a.stress > 0) a.stress = Math.max(0, a.stress - (a.intent === 'rest' || a.intent === 'dust' ? 2.2 : 1.4) * dt);
      // v0.30.0：受伤 20s 内不恢复；之后慢慢养回来（rest 更快）
      if (a.alive && a.health < 100 && a.fightWithId == null && a.lastHurtAt != null && a.lastHurtAt >= 0 && this.time - a.lastHurtAt > 20) {
        a.health = Math.min(100, a.health + (a.intent === 'rest' ? 0.5 : 0.25) * dt);
      }
      if (a.intent === 'stalk' || a.intent === 'pounce' || a.intent === 'hunt' || a.intent === 'flank') a.huntT += dt;
      if (a.playT > 0) {
        a.playT = Math.max(0, a.playT - dt);
        if (a.playT === 0) {
          a.partnerId = null;
          a.intent = 'wander';
          a.think = 0.05;
          a.path = null;
        }
      }

      // v0.13.0：正在决斗的双方由 _updateFights 驱动阶段；这里只负责面对对手 / 停下，不走普通思考
      if (a.fightWithId != null) {
        const opp = this._animalById(a.fightWithId);
        if (opp && opp.alive) a.face = opp.x < a.x ? -1 : 1;
        a.moving = false;
        a.path = null;
        return;
      }

      // v0.34.0：授乳中伏着不动
      if (a.intent === 'nurse' && a.nurseT > 0) {
        a.moving = false;
        a.path = null;
        return;
      }

      // v0.33.0：重伤败者的害怕缩身（fear 帧，1.8s）；原地不动
      if (a.intent === 'fear' && a.fearT > 0) {
        a.moving = false;
        a.path = null;
        return;
      }

      // v0.24.0：母兔被硬撞后的短暂受惊 / 硬直（0.55s，播 fight_hurt 帧），不跑普通思考
      if (a.intent === 'hurt' && a.hurtT > 0) {
        const pusher = a.threatId != null ? this._animalById(a.threatId) : null;
        if (pusher && pusher.alive) a.face = pusher.x < a.x ? -1 : 1;
        a.moving = false;
        a.path = null;
        return;
      }

      // 狐狸扑击：单独的短促突进
      if (a.intent === 'pounce' && a.pounceT > 0) {
        a.pounceT = Math.max(0, a.pounceT - dt);
        const dx = a.pounceX - a.x;
        const dy = a.pounceY - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const step = Math.min(d, tr.pounceSpeed * dt);
        a.x += (dx / d) * step;
        a.y += (dy / d) * step;
        if (dx !== 0) a.face = dx > 0 ? 1 : -1;
        a.moving = true;
        a.walk += step * 9;
        const prey = this._animalById(a.preyId);
        if (prey && prey.alive) {
          const pd = Math.hypot(prey.x - a.x, prey.y - a.y);
          if (pd < 1.05) {
            if (a.pounceHit) {
              this._predate(a, prey);
              return;
            }
            this._pounceMiss(a, prey);
            return;
          }
        }
        if (a.pounceT <= 0) {
          // 扑到猎物身边时，就算它已经窜出去半步，也可能被这一扑按住
          if (prey && prey.alive && a.pounceHit && Math.hypot(prey.x - a.x, prey.y - a.y) <= 2.3) {
            this._predate(a, prey);
            return;
          }
          if (prey && prey.alive) this._pounceMiss(a, prey);
          else {
            a.intent = 'wander';
            a.pounceCooldown = 2;
            a.think = 0.05;
            a.path = null;
          }
        }
        if (!prey || !prey.alive) {
          a.intent = 'wander';
          a.pounceCooldown = 2;
          a.think = 0.05;
          a.path = null;
        }
        return;
      }

      // 头狼低吼：站定、面向目标；威慑结束回到进食 / 闲逛
      if (a.intent === 'threat') {
        a.moving = false;
        a.path = null;
        const target = this._animalById(a.threatTargetId);
        if (target && target.alive) {
          a.face = target.x < a.x ? -1 : 1;
          if (a.threatT <= 0 || Math.hypot(target.x - a.x, target.y - a.y) > (a.species === 'lepus_capensis' ? 10 : 6.5)) a.threatT = 0;
        } else {
          a.threatT = 0;
        }
        if (a.threatT <= 0) {
          a.threatTargetId = null;
          a.threatId = null;
          a.intent = a.carcassId != null ? 'carcass' : 'wander';
          a.think = 0.1;
        }
        return;
      }

      if (a.intent === 'fear' && a.fearT <= 0) {
        a.intent = 'wander';
        a.think = 0.15;
        a.path = null;
        a.threatId = null;
        a.carcassId = null;
      }

      // 低头退让：沿退开路径走一小段；结束后先避开这具残骸几秒
      if (a.intent === 'submit' && a.submitT <= 0) {
        a.intent = 'wander';
        a.think = 0.15;
        a.path = null;
        a.threatId = null;
        a.carcassId = null;
        a.submitCooldown = this.time + 2.5;
      }

      // 思考
      a.think -= dt;
      if (a.think <= 0) this._think(a);

      // 移动
      const intent = a.intent;
      let speed = tr.speed;
      let sprinting = false;
      if (intent === 'flee' || intent === 'hunt' || intent === 'flank') {
        sprinting = true;
        speed = tr.sprint;
      } else if (intent === 'stalk') {
        speed = tr.stalkSpeed || tr.speed;
      } else if (intent === 'follow') {
        speed = tr.speed * 1.15;
      } else if (intent === 'carcass' || intent === 'play') {
        speed = tr.speed * 1.15;
      } else if (intent === 'avoid') {
        speed = tr.speed * 1.35;
      }
      if (sprinting) {
        if (a.stamina > 1) {
          a.stamina = Math.max(0, a.stamina - 15 * dt);
          if (a.stamina <= 0.5) speed = tr.speed;
        } else {
          speed = tr.speed;
        }
      } else if (intent !== 'pounce') {
        a.stamina = Math.min(100, a.stamina + (intent === 'wander' || intent === 'rest' ? 10 : 5) * dt);
      }
      // 区域影响：狼在开阔地追击 / 包抄更快，钻进密林 / 灌丛则慢下来
      speed *= this.pursuitSpeedMul(a, intent);
      if (intent !== 'pounce') speed *= limpMulOf(a); // v0.30.0 跛行：轻伤 0.82 / 重伤 0.68
      this._moveAlong(a, dt, speed);

      // 退让 / 低头的剩余时间里不进入进食 / 喝水 / 护崽
      if (a.intent === 'submit') return;

      // 静止类互动
      if (a.intent === 'graze') {
        const t = this._tileOf(a);
        const i = t.y * this.cols + t.x;
        if (this.tiles[i] !== TILE.WATER && this.grass[i] >= 1) {
          const gain = Math.min(tr.grazeGain * dt, 100 - a.energy);
          a.energy = Math.min(100, a.energy + gain);
          this.grass[i] = Math.max(0, this.grass[i] - tr.grazeUse * dt);
          a.moving = false;
          a.walk += dt * 2;
          if (this.time - a.eatEventAt > 9) {
            a.eatEventAt = this.time;
            this._say('eat', 12, {
              type: 'eat',
              key: false,
              x: a.x,
              y: a.y,
              text: `草兔在草丛里低头啃草，草叶被一点点吃短了。`,
            });
          }
        } else {
          a.think = 0;
        }
        return;
      }

      if (a.intent === 'drink') {
        if (this._adjacentWater(a.x, a.y)) {
          a.water = Math.min(100, a.water + tr.drinkRate * dt);
          a.moving = false;
          a.walk += dt * 1.4;
          if (a.water >= 99) {
            a.intent = 'wander';
            a.think = 0.2;
            a.path = null;
          }
        } else {
          a.think = 0;
        }
        return;
      }

      if (a.intent === 'dust' && a.dustT > 0) {
        a.moving = false;
        a.path = null;
        a.walk += dt * 2.0;
        return;
      }

      if (a.intent === 'shelter') {
        a.moving = false;
        return;
      }

      if (a.intent === 'guard' && a.guardT > 0) {
        a.moving = false;
        return;
      }

      // 进食残骸 & 争抢
      if (a.intent === 'carcass' || a.intent === 'wait') {
        const c = a.carcassId != null ? this.carcasses.find((x) => x.id === a.carcassId) : null;
        if (!c) {
          a.carcassId = null;
          a.intent = 'wander';
          a.think = 0.05;
          return;
        }
        const d = Math.hypot(c.x - a.x, c.y - a.y);
        if (d <= 1.15) {
          if (a.species === 'vulpes_vulpes') {
            const wolf = this._wolfNear(c, 2.9);
            if (wolf) {
              // 默认（饿得不够、胆子不够）仍按旧行为让开；只有“饿 + 胆大 + 有底气”的赤狐会护食对峙。
              if (this._foxWillHold(a, wolf, c) && this._duelStart(wolf, a, 'carcass', c.id)) return;
              if (a.intent !== 'yield') {
                a.intent = 'yield';
                a.yieldT = 2.8;
                a.threatId = wolf.id;
                a.avoidCarcassUntil = this.time + 5;
                a.think = 0.05;
                this._fleeFrom(a, wolf.x, wolf.y);
              }
              return;
            }
            const rival = this._foxRivalNear(a, c, 3.2);
            if (rival && this._foxWillDefend(a, rival, c) && this._duelStart(a, rival, 'carcass', c.id)) return;
            this._eatCarcass(a, c, dt);
            return;
          }
          if (a.species === 'canis_lupus') {
            // 头狼优先：旁边有地位更高的狼时等着
            let alpha = null;
            for (const o of this.animals) {
              if (o === a || !o.alive || o.species !== 'canis_lupus') continue;
              if (o.held) continue;
              if (o.rank < a.rank && Math.hypot(o.x - c.x, o.y - c.y) <= 2.2 && o.energy < 98) {
                alpha = o;
                break;
              }
            }
            if (alpha) {
              // v0.5 切片：头狼先低吼警告；下级评估后低头退让——不是一上来就咬。
              // 只有头狼还有底气（健康 / 体力 / 自信不弱）且冷却结束时才威慑；
              // 否则沿用「安静等着」的旧行为。
              const alphaReady =
                alpha.health >= 35 && alpha.stamina >= 20 &&
                this.time >= alpha.threatCooldown &&
                confidenceOf(alpha, this) >= confidenceOf(a, this) - 6;
              if (alphaReady) {
                // 默认仍按旧链 threat → submit；只有饿 + 胆大 + 有底气的年轻狼会不退，进入对峙 / 短暂打斗。
                if (this._wolfWillDefy(a, alpha, c) && this._duelStart(alpha, a, 'rank', c.id)) return;
                alpha.intent = 'threat';
                alpha.threatTargetId = a.id;
                alpha.threatT = THREAT_TIME;
                alpha.threatCooldown = this.time + THREAT_COOLDOWN;
                alpha.path = null;
                alpha.moving = false;
                alpha.think = 0.12;
                alpha.stress = Math.min(100, alpha.stress + 4);
                alpha.carcassId = c.id;

                a.intent = 'submit';
                a.submitT = SUBMIT_TIME;
                a.carcassId = null;
                a.threatId = alpha.id;
                a.path = null;
                a.moving = false;
                a.think = 0.05;
                a.stress = Math.min(100, a.stress + 22);
                a.submitCooldown = this.time + SUBMIT_TIME + 2.5;
                a.avoidCarcassUntil = this.time + SUBMIT_AVOID_TIME;
                this._backAwayFrom(a, alpha.x, alpha.y, 2.4);

                this.stats.threats++;
                this.stats.submits++;
                this._say('threat', 4.0, {
                  type: 'threat',
                  key: true,
                  x: alpha.x,
                  y: alpha.y,
                  text: '头狼压低喉咙低吼了一声，年轻的狼停住了脚步。',
                });
                if (!c.shared) {
                  c.shared = true;
                  this.stats.ranks++;
                  this._say('rank-chain', 6, {
                    type: 'rank',
                    discovery: 'rank',
                    key: true,
                    x: a.x,
                    y: a.y,
                    text: '年轻的狼低下头、退到一旁——同挤一具猎物时，这具猎物还是头狼先吃。',
                  });
                } else {
                  this._say('submit', 4.0, {
                    type: 'submit',
                    key: true,
                    x: a.x,
                    y: a.y,
                    text: '年轻的狼低下头，退到一旁，等着头狼吃完。',
                  });
                }
                return;
              }
              if (a.intent !== 'wait') {
                a.intent = 'wait';
                a.path = null;
                a.moving = false;
              }
              if (!c.shared && Math.hypot(a.x - alpha.x, a.y - alpha.y) < 4) {
                c.shared = true;
                this.stats.ranks++;
                this._say('rank', 12, {
                  type: 'rank',
                  discovery: 'rank',
                  key: true,
                  x: c.x,
                  y: c.y,
                  text: '头狼先低头进食，另一只狼在旁边安静守着——狼群里的顺序，一眼就能看出来。',
                });
              }
              return;
            }
            if (a.intent === 'wait') a.intent = 'carcass';
            this._eatCarcass(a, c, dt);
            return;
          }
        }
      }

      // 追捕
      if ((a.intent === 'hunt' || a.intent === 'flank') && a.preyId != null) {
        const prey = this._animalById(a.preyId);
        if (prey && prey.alive) {
          const d = Math.hypot(prey.x - a.x, prey.y - a.y);
          if (d < 1.0) {
            this._predate(a, prey);
            return;
          }
        } else {
          a.preyId = null;
          a.intent = 'wander';
          a.think = 0.05;
        }
      }
    }

    _pounceMiss(fox, prey) {
      if (!fox.pounceLogged) {
        fox.pounceLogged = true;
        this._say('foxmiss', 1.6, {
          type: 'miss',
          key: true,
          x: fox.x,
          y: fox.y,
          text: '赤狐扑了个空——草兔一个急转弯钻进了草丛，吓得蹦出去好远。',
        });
        if (prey && prey.alive) {
          prey.alertT = Math.max(prey.alertT, 2.4);
          prey.threatId = fox.id;
          prey.intent = 'flee';
          prey.think = 0.01;
          this._fleeFrom(prey, fox.x, fox.y);
        }
      }
      fox.pounceCooldown = 2.2;
      fox.pounceT = 0;
      fox.intent = 'wander';
      fox.think = 0.06;
      fox.preyId = null;
      fox.stalkPreyId = null;
      fox.path = null;
    }

    _eatCarcass(a, c, dt) {
      if (!c.firstEat) {
        c.firstEat = { by: a.id, at: this.time };
        const victim = stageNoun(c.species, c.stageLabel || '成年');
        this._say('feed', 3.5, {
          type: 'feed',
          key: false,
          x: c.x,
          y: c.y,
          text: `${TRAITS[a.species].label}低下头，开始吃${victim}的遗体。`,
        });
      }
      const rate = a.species === 'canis_lupus' ? 17 : 14;
      const gain = a.species === 'canis_lupus' ? 24 : 21;
      const bite = Math.min(c.meat, rate * dt);
      c.meat -= bite;
      a.energy = Math.min(100, a.energy + gain * dt);
      a.water = Math.min(100, a.water + 2 * dt);
      a.moving = false;
      a.walk += dt * 1.5;
      if (a.species === 'canis_lupus' && c.ownerSpecies === 'vulpes_vulpes' && !c.robbed) {
        c.robbed = true;
        this.stats.robs++;
        this._say('rob', 10, {
          type: 'rob',
          discovery: 'contest',
          key: true,
          x: c.x,
          y: c.y,
          text: '狼大步走上前，把正在进食的赤狐挤到一边，抢走了猎物——赤狐只能退到远处看着。',
        });
      }
      if (a.species === 'vulpes_vulpes' && c.ownerSpecies === 'canis_lupus' && !c.stolen) {
        c.stolen = true;
        this.stats.steals++;
        this.stats.stolenMeat += 18;
        c.meat = Math.max(0, c.meat - 16);
        this._say('steal', 10, {
          type: 'steal',
          discovery: 'contest',
          key: true,
          x: c.x,
          y: c.y,
          text: '赤狐趁着狼走开，偷偷凑到猎物旁叼走了一口——得手后立刻转身溜走。',
        });
      }
      if (c.meat <= 0) {
        a.intent = 'wander';
        a.carcassId = null;
        a.think = 0.1;
        a.path = null;
      } else if (a.energy >= 99) {
        a.intent = 'wander';
        a.carcassId = null;
        a.think = 0.1;
        a.path = null;
      }
    }

    /* ───────────────────────── 主循环 ───────────────────────── */

    step() {
      this.tick++;
      this.time += DT;
      this._updateWeather(DT);
      this._updateSeeds(DT);
      this._updateFires(DT);
      this._updateAnimals(DT);
      this._updateFights(DT);
      this._updateDying(DT);
      this._updateCarcasses(DT);
    }

    /* ───────────────────────── 快照 / 存档 ───────────────────────── */

    /**
     * v0.9.0：向东 +32 列 / 向南 +16 行扩建原野（最多 160×96）。
     * 旧区域的地形 / 草量 / 树石 / 火灾 / 动物全部原位保留；只在新增的东 / 南区域铺入新生成的地形与树石。
     * 新区域用派生 seed 生成（同尺寸同 seed 结果确定）；旧区域不会被覆盖。
     */
    expand(addCols, addRows) {
      const oldCols = this.cols;
      const oldRows = this.rows;
      // 辽阔原野（320×200）已经是最大尺寸：不允许把 >MAX 的图缩回 160×96。
      if (oldCols > MAX_COLS || oldRows > MAX_ROWS) return { ok: false, reason: 'max', cols: oldCols, rows: oldRows };
      const newCols = Math.min(MAX_COLS, oldCols + (addCols == null ? EXPAND_COLS : Math.max(1, Math.floor(addCols))));
      const newRows = Math.min(MAX_ROWS, oldRows + (addRows == null ? EXPAND_ROWS : Math.max(1, Math.floor(addRows))));
      if (newCols <= oldCols && newRows <= oldRows) return { ok: false, reason: 'max', cols: oldCols, rows: oldRows };
      const step = Math.max(1, Math.round((newCols - COLS) / EXPAND_COLS) || Math.round((newRows - ROWS) / EXPAND_ROWS) || 1);
      const fresh = new EcoWorld({ seed: (this.seed + 7919 * step) >>> 0, cols: newCols, rows: newRows, animals: false, preset: this.preset });
      const tiles = new Uint8Array(newCols * newRows);
      const grass = new Float32Array(newCols * newRows);
      const ashAge = new Float32Array(newCols * newRows);
      tiles.set(fresh.tiles);
      grass.set(fresh.grass);
      ashAge.set(fresh.ashAge);
      for (let y = 0; y < oldRows; y++) {
        for (let x = 0; x < oldCols; x++) {
          const oi = y * oldCols + x;
          const ni = y * newCols + x;
          tiles[ni] = this.tiles[oi];
          grass[ni] = this.grass[oi];
          ashAge[ni] = this.ashAge[oi];
        }
      }
      const props = this.props.map((p) => Object.assign({}, p));
      for (const p of fresh.props) {
        if (p.x >= oldCols || p.y >= oldRows) props.push(Object.assign({}, p, { id: this._nextPropId++ }));
      }
      this.cols = newCols;
      this.rows = newRows;
      this.tiles = tiles;
      this.grass = grass;
      this.ashAge = ashAge;
      this.props = props;
      this.propMap = new Map();
      this.blocked = new Uint8Array(newCols * newRows);
      for (const p of props) {
        this.propMap.set(p.y * this.cols + p.x, p);
        if (BLOCKING[p.kind]) this.blocked[p.y * this.cols + p.x] = 1;
      }
      return { ok: true, oldCols, oldRows, cols: newCols, rows: newRows };
    }

    snapshot() {
      return {
        v: 3,
        preset: this.preset || 'fengqi',
        cols: this.cols,
        rows: this.rows,
        seed: this.seed,
        tick: this.tick,
        time: this.time,
        rainT: this.rainT,
        rainClouds: (this.rainClouds || []).map((c) => Object.assign({}, c)),
        seeds: this.seeds.map((x) => Object.assign({}, x)),
        seedAcc: this._seedAcc,
        seedScan: this._seedScan,
        playerSand: !!this.playerSand,
      playerTouched: !!this.playerTouched,
      playerActions: Object.assign({}, this.playerActions),
        tiles: Array.from(this.tiles),
        grass: Array.from(this.grass),
        ashAge: Array.from(this.ashAge),
        props: this.props.map((p) => Object.assign({}, p)),
        fires: this.fires.map((f) => Object.assign({}, f)),
        animals: this.animals.map((a) => JSON.parse(JSON.stringify(a))),
        carcasses: this.carcasses.map((c) => Object.assign({}, c)),
        dying: this.dying.map((d) => Object.assign({}, d)),
        nextId: this._nextId,
        nextPropId: this._nextPropId,
        nextCarcassId: this._nextCarcassId,
        rabbitCap: this.rabbitCap,
        maxAnimals: this.maxAnimals,
        stats: JSON.parse(JSON.stringify(this.stats)),
      };
    }

    _loadSnapshot(s) {
      if (s.cols != null && s.rows != null) {
        this.cols = s.cols;
        this.rows = s.rows;
      }
      this.seed = s.seed >>> 0;
      this.preset = s.preset === 'hulunbuir' ? 'hulunbuir' : 'fengqi';
      this.rng = mulberry32(this.seed);
      this.tick = s.tick || 0;
      this.time = s.time || 0;
      this.rainT = s.rainT || 0;
      this.rainClouds = (s.rainClouds || []).map((c) => Object.assign({}, c));
      this.seeds = (s.seeds || []).map((x) => Object.assign({}, x));
      this._seedAcc = s.seedAcc || 0;
      this._seedScan = s.seedScan || 0;
      this.wind = windAt(this.time || 0);
      this.playerSand = s.playerSand === true;
      this.playerTouched = s.playerTouched === true;
      if (s.playerActions && typeof s.playerActions === 'object') {
        this.playerActions = { rabbit: s.playerActions.rabbit === true, wolf: s.playerActions.wolf === true, env: s.playerActions.env === true };
      } else if (this.playerTouched) {
        // 旧档迁移：v0.17–v0.24 只记了笼统 playerTouched，按“已经满足”处理，避免升级后倒退
        this.playerActions = { rabbit: true, wolf: true, env: true };
      } else {
        this.playerActions = { rabbit: false, wolf: false, env: false };
      }
      this.tiles = Uint8Array.from(s.tiles);
      this.grass = Float32Array.from(s.grass);
      this.ashAge = Float32Array.from(s.ashAge || new Array(s.tiles.length).fill(0));
      this.blocked = new Uint8Array(this.cols * this.rows);
      this.props = (s.props || []).map((p) => Object.assign({}, p));
      this.propMap = new Map();
      for (const p of this.props) {
        this.propMap.set(p.y * this.cols + p.x, p);
        if (BLOCKING[p.kind]) this.blocked[p.y * this.cols + p.x] = 1;
      }
      this.fires = (s.fires || []).map((f) => Object.assign({}, f));
      this.animals = (s.animals || []).map((a) => JSON.parse(JSON.stringify(a)));
      this.carcasses = (s.carcasses || []).map((c) => Object.assign({}, c));
      this.dying = (s.dying || []).map((d) => Object.assign({}, d));
      this._nextId = s.nextId || 1;
      this._nextPropId = s.nextPropId || 1;
      this._nextCarcassId = s.nextCarcassId || 1;
      this.rabbitCap = s.rabbitCap || 12;
      this.maxAnimals = s.maxAnimals || 48;
      this.stats = JSON.parse(JSON.stringify(s.stats || {}));
      this.stats.dusts = this.stats.dusts || 0;
      this.stats.shelters = this.stats.shelters || 0;
      for (const k of ['fights', 'lunges', 'hits', 'misses', 'wounds', 'motherThreats', 'motherHurts']) if (this.stats[k] == null) this.stats[k] = 0;
      for (const a of this.animals) {
        if (a.dustT == null) a.dustT = 0;
        if (a.dustCooldown == null) a.dustCooldown = 0;
        if (a.fightWithId === undefined) a.fightWithId = null;
        if (a.fightCooldown == null) a.fightCooldown = 0;
        if (a.fightPhase === undefined) a.fightPhase = null;
        if (a.fightRole === undefined) a.fightRole = null;
        if (a.fightKind === undefined) a.fightKind = null;
        if (a.fightT == null) a.fightT = 0;
        if (a.fightRound == null) a.fightRound = 0;
        if (a.hurtT == null) a.hurtT = 0;
      }
      this.events = [];
      this._lastEmit = {};
    }

    static fromSnapshot(s) {
      return new EcoWorld({ snapshot: s, populate: false });
    }
  }

  /* ───────────────────────── v0.11.0：存档体积压缩（辽阔 320×200 存档用） ─────────────────────────
   * 只在 localStorage 落盘时使用：世界快照仍保持数组结构（撤销 / 测试 / 读档照旧）。
   * tiles / ashAge → RLE；grass → 0..255 字节 + base64；props → 每件 3 字节（kind 3bit + variant 2bit + x 9bit + y 8bit）+ base64。
   */
  const PACK_KINDS = ['tree', 'bush', 'rock', 'tuft', 'flower'];
  function _rleEncode(bytes) {
    const parts = [];
    let i = 0;
    while (i < bytes.length) {
      const v = bytes[i];
      let j = i + 1;
      while (j < bytes.length && bytes[j] === v) j++;
      parts.push(v.toString(36) + ':' + (j - i).toString(36));
      i = j;
    }
    return parts.join(';');
  }
  function _rleDecode(str, len) {
    const out = new Uint8Array(len);
    if (typeof str !== 'string') return out;
    let p = 0;
    for (const tok of str.split(';')) {
      if (!tok) continue;
      const k = tok.indexOf(':');
      if (k < 0) continue;
      const v = parseInt(tok.slice(0, k), 36) || 0;
      const n = parseInt(tok.slice(k + 1), 36) || 0;
      const end = Math.min(len, p + n);
      out.fill(v, p, end);
      p = end;
      if (p >= len) break;
    }
    return out;
  }
  function _bytesToB64(bytes) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    if (typeof btoa === 'function') return btoa(s);
    return Buffer.from(s, 'binary').toString('base64');
  }
  function _b64ToBytes(str) {
    let bin;
    if (typeof atob === 'function') bin = atob(str || '');
    else bin = Buffer.from(str || '', 'base64').toString('binary');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function packSnapshot(snap) {
    if (!snap || snap._packed) return snap;
    if (!Array.isArray(snap.tiles) || !Array.isArray(snap.grass) || !Array.isArray(snap.props)) return snap;
    const cols = snap.cols;
    const rows = snap.rows;
    if (cols > 512 || rows > 255 || snap.tiles.length !== cols * rows) return snap;
    const pb = new Uint8Array(snap.props.length * 3);
    for (let i = 0; i < snap.props.length; i++) {
      const p = snap.props[i];
      const code = PACK_KINDS.indexOf(p.kind);
      if (code < 0 || p.x > 511 || p.y > 255) return snap;
      const v = (code & 7) | ((p.variant & 3) << 3) | ((p.x & 511) << 5) | ((p.y & 255) << 14);
      pb[i * 3] = v & 255;
      pb[i * 3 + 1] = (v >> 8) & 255;
      pb[i * 3 + 2] = (v >> 16) & 255;
    }
    const gb = new Uint8Array(snap.grass.length);
    for (let i = 0; i < snap.grass.length; i++) gb[i] = Math.max(0, Math.min(255, Math.round(snap.grass[i] || 0)));
    const ab = new Uint8Array(snap.ashAge ? snap.ashAge.length : 0);
    for (let i = 0; i < ab.length; i++) ab[i] = Math.max(0, Math.min(255, Math.round(snap.ashAge[i] || 0)));
    return Object.assign({}, snap, {
      _packed: 1,
      tiles: _rleEncode(Uint8Array.from(snap.tiles)),
      grass: _bytesToB64(gb),
      ashAge: _rleEncode(ab),
      props: _bytesToB64(pb),
    });
  }
  function unpackSnapshot(pk) {
    if (!pk || pk._packed !== 1) return pk;
    const cols = pk.cols;
    const rows = pk.rows;
    const out = Object.assign({}, pk);
    delete out._packed;
    out.tiles = Array.from(_rleDecode(pk.tiles, cols * rows));
    out.grass = Array.from(_b64ToBytes(pk.grass));
    out.ashAge = Array.from(_rleDecode(pk.ashAge, cols * rows));
    const pb = _b64ToBytes(pk.props);
    const props = [];
    for (let i = 0; i + 2 < pb.length; i += 3) {
      const v = pb[i] | (pb[i + 1] << 8) | (pb[i + 2] << 16);
      props.push({
        id: props.length + 1,
        kind: PACK_KINDS[v & 7] || 'tuft',
        x: (v >> 5) & 511,
        y: (v >> 14) & 255,
        variant: (v >> 3) & 3,
      });
    }
    out.props = props;
    out.nextPropId = Math.max(Number(out.nextPropId) || 0, props.length + 1);
    return out;
  }

  return {
    COLS,
    ROWS,
    EXPAND_COLS,
    EXPAND_ROWS,
    MAX_COLS,
    MAX_ROWS,
    MAP_PRESETS,
    MAP_SIZES,
    packSnapshot,
    unpackSnapshot,
    TILE_PX,
    DT,
    GAME_DAY_SECONDS,
    TILE,
    PROP,
    ZONES,
    TRAITS,
    SPECIES_IDS,
    DISCOVERIES,
    GUIDE_BEHAVIORS,
    guideBehaviorsOf,
    mapScaleOf,
    EcoWorld,
    stageOf,
    stageNoun,
    stageKeyOf,
    dayOf,
    DAY_START_MINUTES,
    gameClockMinutes,
    formatGameClock,
    gamePhaseOf,
    isNightAt,
    windAt,
    dayLightOf,
    confidenceOf,
    rankTitleOf,
    limpMulOf,
    moodOf,
    THREAT_TIME,
    SUBMIT_TIME,
    THREAT_COOLDOWN,
    SUBMIT_AVOID_TIME,
    mulberry32,
    hash2,
    clamp,
  };
});
