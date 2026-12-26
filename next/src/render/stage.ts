/**
 * PixiJS 8 renderer — replaces the hand-rolled canvas 2D drawing layer.
 * Data (ECS) stays authoritative; this class only reads entity state and
 * chooses the right atlas frame. The atlas timings still come from the same
 * v0.48 meta JSON (distance / one-shot / fixed fps).
 */
import {
  Application, Assets, Container, Graphics, Rectangle, Sprite, Texture,
} from 'pixi.js';
import type { ActionMode } from '../game/animation';
import { stageScaleForAge } from '../game/animation';
import { LYNX_META, ACTION_ORDER } from '../game/meta';
import { CUB_META, CUB_ACTION_ORDER, cubRenderPick, isLynxCub } from '../game/cub';
import { WOLF_ADULT_META, WOLF_CUB_META, WOLF_ADULT_ACTION_ORDER, WOLF_CUB_ACTION_ORDER, wolfRenderPick, isWolfCub, type WolfAtlasMeta } from '../game/wolf';
import { SEASONS, seasonOf } from '../game/season';
import { sunOf, ambientOf } from '../game/light';
import type { BenchFrame } from '../game/bench';
import type { Entity, Sim } from '../game/sim';
import { SPECIES, type SpeciesId } from '../game/species';
import { paintHulunbuirGround, HULUNBUIR_RAW, GROUND_SEED } from '../world/hulunbuir-ground';
import { hash2 } from '../world/terrain-noise';
import { hulunbuirTiles } from '../game/hulunbuir';
import {
  cameraTransform, defaultZoomFor, maxZoomFor, CAMERA_DEFAULT_ZOOM, CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM, TILE, VIEW_W, VIEW_H,
  type CameraState, type CameraTransform,
} from './camera';

export const BENCH_ANCHOR = { x: 30, y: 19.2 };
/** 幼崽独立图集的影子/选中圈缩放（影子几何沿用 160×96 格位的 rx16/ry5.5，幼崽内容仅约 40 宽 → 0.45×）。 */
export const CUB_SHADOW_SCALE = 0.45;
/** 喝水时视觉上退到岸边（右上方）半个身位（tile 单位）：让四肢踩在岸边湿土而非水里，纯视觉不改 sim 坐标/存档。 */
export const DRINK_BANK_OFFSET = { x: 1.0, y: -0.62 };
/** 水面倒影横向波纹切片数。 */
const REFLECT_STRIPS = 5;

/** 水体动力学缓存（一次性构建）：每格水流方向、离岸深度、陆格距水距离。 */
interface HydroField {
  /** 水流方向（单位向量，沿河道指向下游）。 */
  fx: Float32Array;
  fy: Float32Array;
  /** 水格离岸深度（0=陆/未访问，1=贴岸水格，越大越靠河心）。 */
  dist: Uint8Array;
  /** 陆格距最近水格的距离（0=非陆，1..=距水格数）。 */
  landDist: Uint8Array;
}

interface FrameSet {
  frames: Record<string, Texture[]>;
  anchorX: number;
  anchorY: number;
  scale: number;
  shadow: { rx: number; ry: number };
}

interface EntityView {
  container: Container;
  sprite: Sprite;
  /** 爪底接触阴影：四只爪子正下方各一团深橄榄绿/深棕柔和暗斑（+ 身体底面淡影，恒定咬合地面）。 */
  shadow: Graphics;
  /** 剪影投影：随全局太阳角度实时旋转、压扁、变透明度（落在地面/岸边）。 */
  castShadow: Graphics;
  /** 水面倒影容器：靠近水边/喝水时可见，垂直翻转 + 横向微扭曲、彩色半透明，并被水面遮罩裁切。 */
  reflection: Container;
  reflectionStrips: Sprite[];
  /** 整只动物的翻转倒影（靠近水边非喝水时使用）。 */
  reflectionFull: Sprite;
  /** 水面裁切遮罩：只保留附近水格区域，让倒影严格落在水面内。 */
  reflectionMask: Graphics;
  /** 倒影遮罩缓存键（实体像素位置 + 水格锚点变化时才重建）。 */
  reflMaskKey: string;
  ring: Graphics;
  species: SpeciesId;
  lastKey: string;
  /** 阴影基础尺寸（未随太阳偏移前），供方向光照时换算。 */
  shadowBase: { rx: number; ry: number };
  /** 四只爪子落点（容器本地坐标，基于 shadowBase）。 */
  paws: Array<{ x: number; y: number }>;
  /** 当前是否在低头喝水（用于收短投影，避免整片影子压到水面）。 */
  drinking: boolean;
}

/** 取纹理「头+前胸」区域（图集左侧 46% 宽）横向切片，供倒影逐条波纹扭曲；按纹理缓存。 */
function reflectionStrips(tex: Texture, cache: WeakMap<Texture, Texture[]>): Texture[] {
  const hit = cache.get(tex);
  if (hit) return hit;
  const fr = tex.frame;
  const headW = Math.max(6, Math.round(fr.width * 0.46));
  const strips: Texture[] = [];
  for (let k = 0; k < REFLECT_STRIPS; k++) {
    const y0 = Math.round((k / REFLECT_STRIPS) * fr.height);
    const y1 = Math.round(((k + 1) / REFLECT_STRIPS) * fr.height);
    const t = new Texture({ source: tex.source, frame: new Rectangle(fr.x, fr.y + y0, headW, Math.max(1, y1 - y0)) });
    t.source.scaleMode = 'nearest';
    strips.push(t);
  }
  cache.set(tex, strips);
  return strips;
}

/** 旋转椭圆的多边形近似（Pixi Graphics.ellipse 不支持旋转参数），用于方向投影的冠影轮廓。 */
function ellipsePath(g: Graphics, cx: number, cy: number, rx: number, ry: number, rot: number): void {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const px = Math.cos(a) * rx, py = Math.sin(a) * ry;
    const x = cx + px * cos - py * sin;
    const y = cy + px * sin + py * cos;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
}

/** 压扁椭圆的局部圆弧（Pixi Graphics.ellipse 不支持起止角），用于石/芦苇周围的水花弧与折射波纹。 */
function ellipseArc(g: Graphics, cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, seg = 10): void {
  for (let i = 0; i <= seg; i++) {
    const a = a0 + (a1 - a0) * (i / seg);
    const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
}

export interface RenderOptions {
  view: 'eco' | 'bench';
  benchFrame: BenchFrame | null;
  /** bench 展示的实体 id（默认猞猁 'lynx'；灰狼测试台为 'wolf'） */
  benchId?: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** real-map scenario: paint the 320×200 hulunbuir ground instead of the 60×36 meadow placeholder */
  world?: 'meadow' | 'hulunbuir';
  /** initial/reset camera target (tile units); defaults to map centre */
  focus?: { x: number; y: number };
}

export class StageRenderer {
  private app: Application;
  private root: Container;
  private world: Container;
  private views = new Map<string, EntityView>();
  private atlases: Record<string, FrameSet> = {};
  private options: RenderOptions;
  private camera: CameraState = { zoom: CAMERA_DEFAULT_ZOOM, cx: 0, cy: 0 };
  private cameraReady = false;
  private lastTransform: CameraTransform | null = null;
  private zoomMax = CAMERA_MAX_ZOOM;
  private fireLayer!: Graphics;
  private liveLayer!: Graphics;
  private cloudLayer!: Graphics;
  private castLayer!: Graphics;
  private lightLayer!: Graphics;
  private warmLayer!: Graphics;
  private rainLayer!: Graphics;
  private seasonLayer!: Graphics;
  private seasonTintLayer!: Graphics;
  private groundBg: Sprite | null = null;
  /** 会投长影的道具（树/灌木/石）坐标缓存，一次性构建，供方向投影复用。 */
  private shadowCasters: Array<{ x: number; y: number; r: number }> = [];
  /** 原始水陆 tile 图（只读缓存，供波光/涟漪/倒影查水格；sim 的地形副本另算）。 */
  private waterTiles: Uint8Array | null = null;
  /** 倒影头胸切片纹理缓存（按整帧纹理复用，避免每帧新建 Texture）。 */
  private stripCache = new WeakMap<Texture, Texture[]>();
  /** 水体动力学缓存（流向/离岸深度/距水距离），首次绘制溪流光学层时构建。 */
  private hydro: HydroField | null = null;
  /** 随风轻摆的草尖位置（稀疏取样，低开销）。 */
  private swayTufts: Array<{ x: number; y: number; phase: number }> = [];
  private carcassLayer!: Container;
  private carcassViews = new Map<number, { container: Container; sprite: Sprite; ring: Graphics }>();

  private constructor(app: Application, root: Container, world: Container, atlases: Record<string, FrameSet>, options: RenderOptions) {
    this.app = app;
    this.root = root;
    this.world = world;
    this.atlases = atlases;
    this.options = options;
  }

  static async create(host: HTMLElement, options: RenderOptions): Promise<StageRenderer> {
    const app = new Application();
    await app.init({
      width: VIEW_W,
      height: VIEW_H,
      background: '#7da765',
      antialias: false,
      autoDensity: true,
      resolution: Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)),
      preference: 'webgl',
    });
    app.ticker.stop(); // our own fixed-step loop drives the sim & render
    app.canvas.style.display = 'block';
    app.canvas.style.width = '100%';
    app.canvas.style.height = 'auto';
    app.canvas.style.imageRendering = 'auto'; // 平滑缩放：去大像素锯齿，与细腻博物学插画质感一致
    host.appendChild(app.canvas);

    const atlases = await loadAtlases();
    const world = new Container();
    app.stage.addChild(world);
    let bg: Sprite;
    if (options.world === 'hulunbuir') {
      const ground = paintHulunbuirGround();
      const groundTex = Texture.from(ground);
      groundTex.source.scaleMode = 'linear'; // 细腻博物学插画质感：平滑放大，与猞猁 2× 细像素半写实路线一致（去马赛克颗粒感）
      bg = new Sprite(groundTex);
      bg.width = HULUNBUIR_RAW.cols * TILE;
      bg.height = HULUNBUIR_RAW.rows * TILE;
    } else {
      const bgTexture = await Assets.load<Texture>('/assets/world/meadow.png');
      bgTexture.source.scaleMode = 'nearest';
      bg = new Sprite(bgTexture);
      bg.width = VIEW_W;
      bg.height = VIEW_H;
    }
    world.addChild(bg);
    // 季节地面色调：紧贴地面之上、实体之下，只染地形不冲淡动物精灵
    const seasonTintLayer = new Graphics();
    seasonTintLayer.label = 'season-tint';
    world.addChild(seasonTintLayer);
    const fireLayer = new Graphics();
    fireLayer.label = 'fire';
    world.addChild(fireLayer);

    // 方向投影层（树/灌木随太阳角度投连片长影，世界空间，地面之上、实体之下）
    const castLayer = new Graphics();
    castLayer.label = 'cast';
    world.addChild(castLayer);

    // 动态层（云影 + 水面流动，世界空间，位于地面之上、实体之下）：由 sim.time 派生，低开销
    const liveLayer = new Graphics();
    liveLayer.label = 'live';
    world.addChild(liveLayer);

    // 季节粒子（屏幕空间，位于世界之上、雨之下）：由 sim.time 派生，只影响视觉
    const seasonLayer = new Graphics();
    seasonLayer.label = 'season';
    app.stage.addChild(seasonLayer);

    const rainLayer = new Graphics();
    rainLayer.label = 'rain';
    app.stage.addChild(rainLayer);

    // 全场景昼夜光照调制（Canvas Modulate，屏幕空间最顶层，multiply 混合统一地面/道具/动物）
    const lightLayer = new Graphics();
    lightLayer.label = 'light';
    lightLayer.blendMode = 'multiply';
    app.stage.addChild(lightLayer);

    // 黄金时刻暖光（additive）：低角度阳光的金色叠加层
    const warmLayer = new Graphics();
    warmLayer.label = 'warm';
    warmLayer.blendMode = 'add';
    app.stage.addChild(warmLayer);

    const carcassLayer = new Container();
    carcassLayer.label = 'carcasses';
    world.addChild(carcassLayer);

    const entityLayer = new Container();
    entityLayer.sortableChildren = true;
    entityLayer.label = 'entities';
    world.addChild(entityLayer);

    // 云影层（世界空间，实体之上、光照调制之下）：让云影同时扫过地面、道具与动物，破除静态背景感
    const cloudLayer = new Graphics();
    cloudLayer.label = 'cloud';
    world.addChild(cloudLayer);

    const renderer = new StageRenderer(app, world, entityLayer, atlases, options);
    renderer.cloudLayer = cloudLayer;
    renderer.fireLayer = fireLayer;
    renderer.liveLayer = liveLayer;
    renderer.castLayer = castLayer;
    renderer.lightLayer = lightLayer;
    renderer.warmLayer = warmLayer;
    renderer.seasonLayer = seasonLayer;
    renderer.seasonTintLayer = seasonTintLayer;
    renderer.groundBg = bg;
    renderer.rainLayer = rainLayer;
    renderer.carcassLayer = carcassLayer;
    // 只缓存树/灌木/石头（会投方向长影的立体道具），按 tile 坐标
    renderer.shadowCasters = (HULUNBUIR_RAW.props as Array<[string, number, number, number]>)
      .filter(([kind]) => kind === 'tree' || kind === 'bush' || kind === 'rock')
      .map(([kind, px, py]: [string, number, number, number]) => ({ x: px + 0.5, y: py + 0.45, r: kind === 'tree' ? 0.42 : kind === 'bush' ? 0.3 : 0.22 }));
    // 随风轻摆的草尖：稀疏取样（每 3 丛取 1），可见范围内逐帧摆动，低开销
    renderer.swayTufts = (HULUNBUIR_RAW.props as Array<[string, number, number, number]>)
      .filter(([kind, px, py]) => kind === 'tuft' && ((px * 7 + py * 13) % 3 === 0))
      .map(([, px, py]: [string, number, number, number]) => ({ x: px + 0.5, y: py + 0.5, phase: (px * 1.7 + py * 2.3) }));
    return renderer;
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas as HTMLCanvasElement;
  }

  setOptions(options: RenderOptions): void {
    this.options = options;
  }

  getCamera(): CameraState {
    return { ...this.camera };
  }

  getTransform(): CameraTransform | null {
    return this.lastTransform ? { ...this.lastTransform } : null;
  }

  /** Set zoom/centre explicitly; centre is clamped in cameraTransform() against the map. */
  setCamera(patch: Partial<CameraState>): CameraState {
    if (typeof patch.zoom === 'number' && Number.isFinite(patch.zoom)) {
      this.camera.zoom = Math.max(CAMERA_MIN_ZOOM, Math.min(this.zoomMax, patch.zoom));
    }
    if (typeof patch.cx === 'number' && Number.isFinite(patch.cx)) this.camera.cx = patch.cx;
    if (typeof patch.cy === 'number' && Number.isFinite(patch.cy)) this.camera.cy = patch.cy;
    this.cameraReady = true;
    return this.getCamera();
  }

  zoomBy(factor: number): CameraState {
    return this.setCamera({ zoom: this.camera.zoom * factor });
  }

  panByTiles(dx: number, dy: number): CameraState {
    return this.setCamera({ cx: this.camera.cx + dx, cy: this.camera.cy + dy });
  }

  resetCamera(sim: Sim): CameraState {
    this.zoomMax = maxZoomFor(sim.terrain.cols, sim.terrain.rows);
    this.camera = this.defaultCamera(sim);
    this.cameraReady = true;
    this.lastTransform = cameraTransform(sim.terrain.cols, sim.terrain.rows, this.camera, this.options.view);
    return this.getCamera();
  }

  private updateCarcasses(sim: Sim): void {
    const live = new Set<number>();
    for (const c of sim.carcasses) {
      if (c.meat <= 0) continue;
      live.add(c.id);
      let v = this.carcassViews.get(c.id);
      const ratio = Math.max(0, Math.min(1, c.meat / Math.max(1, c.maxMeat)));
      if (!v) {
        const key = c.species === 'lynx' ? 'lynx' : c.species === 'wolf' ? 'wolf' : (SPECIES[c.species].legacySprite || 'lepus_capensis');
        const fs = this.atlases[key] || this.atlases.lepus_capensis;
        const container = new Container();
        const ring = new Graphics(); // dark blood/ground patch
        ring.ellipse(0, 2, 13, 5).fill({ color: 0x3a1e18, alpha: 0.38 });
        const sprite = new Sprite(fs?.frames.fear?.[0] || fs?.frames.idle?.[0]);
        sprite.anchor.set(fs.anchorX, fs.anchorY);
        sprite.rotation = (c.id % 2 === 0 ? 1 : -1) * (Math.PI / 2.15);
        sprite.tint = 0xcbb8a6;
        sprite.alpha = 1;
        container.addChild(ring, sprite);
        this.carcassLayer.addChild(container);
        v = { container, sprite, ring };
        this.carcassViews.set(c.id, v);
      }
      const fs = this.atlases[c.species === 'lynx' ? 'lynx' : c.species === 'wolf' ? 'wolf' : (SPECIES[c.species].legacySprite || 'lepus_capensis')] || this.atlases.lepus_capensis;
      const base = (fs?.scale || 1) * 0.95;
      const sc = base * (0.62 + 0.38 * ratio);
      v.sprite.scale.set(sc, sc);
      const fall = Math.max(0, Math.min(1, (sim.time - (c.bornAt ?? sim.time - 9)) / 0.9));
      v.sprite.rotation = (c.id % 2 === 0 ? 1 : -1) * (Math.PI / 2.15) * fall;
      v.sprite.alpha = (0.55 + 0.4 * ratio) * (0.35 + 0.65 * fall);
      v.container.position.set(Math.round(c.x * TILE), Math.round(c.y * TILE));
      v.container.zIndex = Math.round(c.y * TILE);
      v.ring.alpha = 0.35 + 0.35 * ratio;
      v.ring.scale.set(0.7 + 0.3 * ratio);
    }
    for (const [id, v] of this.carcassViews) {
      if (!live.has(id)) { v.container.destroy({ children: true }); this.carcassViews.delete(id); }
    }
  }

  render(sim: Sim): void {
    if (!this.cameraReady) {
      this.zoomMax = maxZoomFor(sim.terrain.cols, sim.terrain.rows);
      this.camera = this.defaultCamera(sim);
      this.cameraReady = true;
    }
    // Camera sits on the outer root so both the baked ground and entities share one transform.
    // Bench centres its demo animal at BENCH_ANCHOR (the 320×200 map would otherwise leave it off-centre/tiny).
    const activeCamera = this.options.view === 'bench'
      ? { ...this.camera, cx: BENCH_ANCHOR.x, cy: BENCH_ANCHOR.y }
      : this.camera;
    const xf = cameraTransform(sim.terrain.cols, sim.terrain.rows, activeCamera, this.options.view);
    this.lastTransform = xf;
    this.root.scale.set(xf.scale);
    this.root.position.set(Math.round(xf.originX), Math.round(xf.originY));
    const live = new Set<string>();
    for (const e of sim.entities.values()) {
      live.add(e.id);
      let view = this.views.get(e.id);
      if (!view) {
        view = this.createView(e);
        this.views.set(e.id, view);
        this.world.addChild(view.container);
      }
      let x = e.x;
      let y = e.y;
      let facing: 1 | -1 = e.facing;
      let mode: ActionMode = e.anim.mode;
      let frame = e.anim.frame;
      // Atlas selection: adult lynx / legacy species keep the old rules; lynx cubs (<150s / growth <25) draw the
      // independent cub atlas (cub.png, 16 rows); the bench can force either atlas for the showcase lynx.
      let atlasKey = this.atlasKey(e);
      let drawMode: ActionMode = mode;
      let stageScale = stageScaleForAge(e.species, e.age);
      let shadowScale = stageScale;
      const benchId = this.options.benchId ?? 'lynx';
      const benchFrame = this.options.view === 'bench' && e.id === benchId ? this.options.benchFrame : null;
      if (benchFrame) {
        x = BENCH_ANCHOR.x + benchFrame.x;
        y = BENCH_ANCHOR.y;
        facing = benchFrame.facing;
        mode = benchFrame.mode;
        frame = benchFrame.frame;
        const wolfBench = e.species === 'wolf';
        if (benchFrame.stage === 'cub') {
          atlasKey = wolfBench ? 'wolf_cub' : 'lynx_cub';
          drawMode = mode;
          stageScale = 1;
          shadowScale = CUB_SHADOW_SCALE;
        } else {
          atlasKey = wolfBench ? 'wolf' : 'lynx';
          drawMode = mode;
          stageScale = stageScaleForAge(e.species, e.age);
          shadowScale = stageScale;
        }
      } else {
        if (e.species === 'wolf') {
          const pick = wolfRenderPick(e.species, e.age, mode);
          if (pick.cub) {
            atlasKey = 'wolf_cub';
            drawMode = pick.mode;
            stageScale = pick.scale;
            shadowScale = CUB_SHADOW_SCALE;
          }
        } else {
          const pick = cubRenderPick(e.species, e.age, mode);
          if (pick.cub) {
            atlasKey = 'lynx_cub';
            drawMode = pick.mode;
            stageScale = pick.scale;
            shadowScale = CUB_SHADOW_SCALE;
          }
        }
      }
      // 喝水时视觉上往右上方草地岸边微调半个身位：四肢落在岸边湿土上（纯视觉偏移，不改 sim 坐标/存档）
      const drinking = !benchFrame && e.brain.goal === 'drink' && e.act.phase === 'do';
      view.drinking = drinking;
      if (drinking) {
        x += DRINK_BANK_OFFSET.x;
        y += DRINK_BANK_OFFSET.y;
      }
      const fs = this.atlases[atlasKey];
      const textures = fs?.frames[drawMode] || fs?.frames.idle;
      const tex = textures?.[frame] || textures?.[0];
    const key = `${atlasKey}:${drawMode}:${frame}:${facing}:${x.toFixed(3)}:${y.toFixed(3)}:${stageScale.toFixed(2)}:${shadowScale.toFixed(2)}:${this.options.selectedId === e.id}`;
      if (view.lastKey !== key) {
        view.lastKey = key;
        if (tex) view.sprite.texture = tex;
        view.sprite.scale.x = fs.scale * stageScale * (facing > 0 ? -1 : 1);
        view.sprite.scale.y = fs.scale * stageScale;
        view.shadow.scale.set(shadowScale);
        view.castShadow.scale.set(shadowScale);
        view.ring.scale.set(shadowScale);
        view.container.position.set(Math.round(x * TILE), Math.round(y * TILE));
        view.container.zIndex = Math.round(y * TILE);
        view.ring.visible = this.options.selectedId === e.id;
      }
    }
    for (const [id, view] of this.views) {
      if (!live.has(id)) {
        view.container.destroy({ children: true });
        this.views.delete(id);
      }
    }
    this.updateEntityShadows(sim);
    this.updateReflections(sim);
    this.updateCarcasses(sim);
    this.fireLayer.clear();
    const cols = sim.terrain.cols;
    for (const idx of sim.paintedForest) {
      const tx = idx % cols, ty = Math.floor(idx / cols);
      this.fireLayer.rect(tx * TILE, ty * TILE, TILE, TILE).fill({ color: 0x2c5738, alpha: 0.62 });
      this.fireLayer.circle(tx * TILE + TILE / 2, ty * TILE + TILE * 0.42, TILE * 0.34).fill({ color: 0x1f4329, alpha: 0.8 });
    }
    for (const idx of sim.paintedSand) {
      const tx = idx % cols, ty = Math.floor(idx / cols);
      this.fireLayer.rect(tx * TILE, ty * TILE, TILE, TILE).fill({ color: 0xd9c48c, alpha: 0.95 });
    }
    for (const idx of sim.burnt) {
      const tx = idx % cols, ty = Math.floor(idx / cols);
      this.fireLayer.rect(tx * TILE, ty * TILE, TILE, TILE).fill({ color: 0x34271f, alpha: 0.8 });
    }
    for (const f of sim.fires) {
      this.fireLayer.circle((f.x + 0.5) * TILE, (f.y + 0.5) * TILE, TILE * 0.55).fill({ color: 0xf08a2e, alpha: 0.9 });
      this.fireLayer.circle((f.x + 0.5) * TILE, (f.y + 0.4) * TILE, TILE * 0.28).fill({ color: 0xffe08a, alpha: 0.95 });
    }
    for (const sd of sim.seeds) this.fireLayer.circle(sd.x * TILE, sd.y * TILE, 1.6).fill({ color: 0xf2e3a4, alpha: 0.95 });
    this.rainLayer.clear();
    if (sim.rainT > 0) {
      const t = sim.time;
      for (let i = 0; i < 70; i++) {
        const h1 = Math.abs(Math.sin((i + 1) * 12.9898 + Math.floor(t * 11) * 4.1)) % 1;
        const h2 = Math.abs(Math.sin((i + 3) * 78.233 + Math.floor(t * 13) * 2.7)) % 1;
        const x = h1 * VIEW_W, y = h2 * VIEW_H;
        this.rainLayer.moveTo(x, y).lineTo(x - 5, y + 14).stroke({ color: 0xc6dcec, width: 1, alpha: 0.42 });
      }
    }
    this.renderCastShadows(sim);
    this.renderLive(sim);
    this.renderStreamFlow(sim);
    this.renderWaterFeedback(sim);
    this.renderSeason(sim);
    this.renderCloud(sim); // 实体之上：云影扫过地面、道具与动物
    this.renderLight(sim);
    this.app.renderer.render(this.app.stage);
  }

  destroy(): void {
    this.app.destroy(true, { children: true });
  }

  /** 方向投影：树/灌木/石头按太阳角度投连片长影（像素硬边，不落盘、只画可见范围）。 */
  private renderCastShadows(sim: Sim): void {
    const g = this.castLayer;
    g.clear();
    if (this.options.view === 'bench' || !this.lastTransform) return;
    const sun = sunOf(sim.time);
    if (sun.daylight < 0.05) return; // 夜间无太阳投影
    const xf = this.lastTransform;
    const cols = sim.terrain.cols, rows = sim.terrain.rows;
    const x0 = xf.cx - xf.viewCols / 2 - 3, x1 = xf.cx + xf.viewCols / 2 + 3;
    const y0 = xf.cy - xf.viewRows / 2 - 3, y1 = xf.cy + xf.viewRows / 2 + 3;
    // 随全局太阳角度实时旋转 + 拉长/缩短：正午短影，晨昏长影（方向取 sunOf 的投影向量）
    const len = 13 * sun.length;
    const alpha = 0.18 + 0.14 * sun.daylight;
    const ang = Math.atan2(sun.dy, sun.dx);
    const dx = sun.dx, dy = sun.dy;
    let drew = false;
    for (const c of this.shadowCasters) {
      if (c.x < x0 || c.x > x1 || c.y < y0 || c.y > y1) continue;
      // 影子从树干根部（物体下缘）起算，避免盖住自身树冠
      const bx = c.x * TILE, by = c.y * TILE + c.r * TILE * 0.5;
      const rad = c.r * TILE;
      const reach = len * (c.r / 0.42);
      if (c.r > 0.35) {
        // 树冠影：沿投影方向 2 个逐渐偏移、缩小的椭圆，拼出冠影轮廓
        for (let k = 0; k < 2; k++) {
          const f = 0.34 + k * 0.4;
          const ox = bx + dx * reach * f;
          const oy = by + dy * reach * f;
          const rr = rad * (0.52 - k * 0.16);
          ellipsePath(g, ox, oy, rr * 1.15, rr * 0.72, ang);
        }
      } else {
        // 灌木/石头：短而宽的贴地影
        ellipsePath(g, bx + dx * rad * 0.6, by + dy * rad * 0.6, rad * 0.7, rad * 0.44, ang);
      }
      drew = true;
    }
    if (drew) g.fill({ color: 0x16281c, alpha });
  }

  /** 全场景环境光（multiply 冷暖色温 + additive 黄金时刻暖光）：按时间轴渐变，地面/道具/动物统一受光。 */
  private renderLight(sim: Sim): void {
    const g = this.lightLayer;
    const gw = this.warmLayer;
    g.clear();
    gw.clear();
    if (this.options.view === 'bench') return;
    const amb = ambientOf(sim.time);
    const col = (Math.round(amb.r * 255) << 16) | (Math.round(amb.g * 255) << 8) | Math.round(amb.b * 255);
    g.rect(0, 0, VIEW_W, VIEW_H).fill({ color: col, alpha: 1 });
    // 黄金时刻：日出/黄昏叠加一层暖橙光（additive），比单纯压暗更像真实低角度阳光
    const warmA = Math.max(0, Math.min(1, amb.warm)) * 0.22;
    if (warmA > 0.01) gw.rect(0, 0, VIEW_W, VIEW_H).fill({ color: 0xff9c3a, alpha: warmA });
  }

  /** 动物阴影：① 四只爪子正下方各一团深橄榄绿/深棕柔和接触暗斑（恒定咬合地面，与太阳无关）② 随全局太阳角度实时旋转、压扁、变透明度的剪影投影。 */
  private updateEntityShadows(sim: Sim): void {
    if (this.options.view === 'bench') return;
    const sun = sunOf(sim.time);
    const day = sun.daylight;
    const castA = 0.1 + 0.16 * day; // 剪影投影：半透明，夜间几乎不可见
    const ang = Math.atan2(sun.dy, sun.dx); // 实时投影方向角（晨左下 → 正午正下 → 昏右下）
    const dx = sun.dx, dy = sun.dy;
    const lenK = sun.length; // 0.6（正午短影）.. 2.1（晨昏长影）
    for (const view of this.views.values()) {
      const b = view.shadowBase;
      // 1) 爪底接触阴影：四爪各一团（三层同心椭圆出柔边，内芯深橄榄绿/深棕，叠合约 60%–75%），叠在身体底面淡影上
      const c = view.shadow;
      c.clear();
      c.ellipse(0, b.ry * 0.12, b.rx * 0.94, b.ry * 0.96).fill({ color: 0x232b14, alpha: 0.16 }); // 底面淡影，把四团连成整体
      for (const p of view.paws) {
        c.ellipse(p.x, p.y, b.rx * 0.36, b.ry * 0.62).fill({ color: 0x2a2f18, alpha: 0.28 });
        c.ellipse(p.x, p.y, b.rx * 0.27, b.ry * 0.52).fill({ color: 0x222813, alpha: 0.3 });
        c.ellipse(p.x, p.y, b.rx * 0.17, b.ry * 0.38).fill({ color: 0x1c2210, alpha: 0.35 });
      }
      // 2) 剪影投影：沿太阳投影方向旋转、压扁（低角度更扁更长）、透明度随太阳高度变化
      const cs = view.castShadow;
      cs.clear();
      const reach = b.rx * (0.36 + 0.42 * lenK) * (view.drinking ? 0.9 : 1);
      const ox = dx * reach, oy = dy * reach * 0.72;
      const longR = b.rx * (1.12 + 0.3 * lenK); // 沿影长方向拉伸
      const shortR = b.ry * (1.12 - 0.16 * lenK); // 垂直影长方向压扁
      const aMul = Math.max(0.72, 1.12 - 0.16 * lenK); // 长影略淡、短影略浓
      ellipsePath(cs, ox, oy, longR * 1.16, shortR * 1.22, ang); cs.fill({ color: 0x16220f, alpha: castA * 0.3 * aMul });
      ellipsePath(cs, ox, oy, longR * 0.98, shortR * 0.96, ang); cs.fill({ color: 0x16220f, alpha: castA * 0.42 * aMul });
      ellipsePath(cs, ox, oy, longR * 0.76, shortR * 0.68, ang); cs.fill({ color: 0x16220f, alpha: castA * 0.48 * aMul });
    }
  }

  /** 水面倒影：靠近水边或喝水时，垂直翻转 + 横向微扭曲的彩色半透明倒影，被水面遮罩裁切在水格内（纯视觉、由 sim.time 派生）。 */
  private updateReflections(sim: Sim): void {
    const t = sim.time;
    const tiles = this.waterTiles ?? (this.waterTiles = hulunbuirTiles());
    const cols = sim.terrain.cols, rows = sim.terrain.rows;
    const bench = this.options.view === 'bench';
    for (const e of sim.entities.values()) {
      const view = this.views.get(e.id);
      if (!view) continue;
      const drinking = !bench && !e.dead && e.brain.goal === 'drink' && e.act.phase === 'do';
      const anchor = bench || e.dead ? null : this.drinkWaterAnchor(e, drinking, tiles, cols, rows);
      const near = anchor && (drinking || anchor.dist <= 2.6); // 喝水触水或靠近水边 2.6 tile 内
      if (!near || !anchor) { view.reflection.visible = false; continue; }
      const refl = view.reflection;
      const tex = view.sprite.texture;
      const fw = tex.frame.width, fh = tex.frame.height;
      const sx = view.sprite.scale.x, sy = -Math.abs(view.sprite.scale.y) * (drinking ? 0.5 : 0.6);
      const phase = e.id.length * 1.7;
      // 落点：喝水时在嘴部触水点；靠近水边时落在最近水格中心并再往水里推 5px，让翻转倒影完整落在水面内
      const wdx = anchor.wx - e.x, wdy = anchor.wy - e.y;
      const wl = Math.hypot(wdx, wdy) || 1;
      const rx = drinking ? anchor.cx : anchor.wx * TILE + (wdx / wl) * 9;
      const ry = drinking ? anchor.cy : anchor.wy * TILE + (wdy / wl) * 9;
      refl.visible = true;
      refl.position.set(rx - view.container.x, ry - view.container.y);
      refl.rotation = 0; // 保持竖直翻转（上下镜像），不做整体旋转
      refl.alpha = (drinking ? 0.24 : 0.34) + 0.05 * Math.sin(t * 2.2 + phase);
      // 水面裁切遮罩：只保留附近 ±4 tile 的水格（容器局部坐标），实体移动/换水格时才重建
      const ax = Math.floor(anchor.wx), ay = Math.floor(anchor.wy);
      const mk = `${view.container.x}|${view.container.y}|${ax}|${ay}`;
      if (view.reflMaskKey !== mk) {
        view.reflMaskKey = mk;
        const m = view.reflectionMask;
        m.clear();
        const cx0 = view.container.x, cy0 = view.container.y;
        for (let yy = Math.max(0, ay - 4); yy <= Math.min(rows - 1, ay + 4); yy++) {
          for (let xx = Math.max(0, ax - 4); xx <= Math.min(cols - 1, ax + 4); xx++) {
            if (tiles[yy * cols + xx] !== 0) continue;
            m.rect(xx * TILE - cx0, yy * TILE - cy0, TILE, TILE);
          }
        }
        m.fill({ color: 0xffffff, alpha: 1 });
      }
      if (drinking) {
        // 喝水：只映探出岸边的头+前胸，5 条横带逐条左右错位模拟波纹
        view.reflectionFull.visible = false;
        const strips = reflectionStrips(tex, this.stripCache);
        const headW = strips[0].frame.width;
        const axn = view.sprite.anchor.x * fw / headW, ayn = view.sprite.anchor.y;
        for (let k = 0; k < strips.length; k++) {
          const sp = view.reflectionStrips[k];
          sp.visible = true;
          sp.texture = strips[k];
          sp.anchor.set(axn, 0);
          sp.scale.set(sx, sy);
          sp.x = Math.sin(t * 2.6 + k * 0.85 + phase) * (0.6 + k * 0.42);
          sp.y = (strips[k].frame.y - tex.frame.y - ayn * fh) * sy;
        }
      } else {
        // 靠近水边：整只动物竖直翻转倒影（以自身中心为轴）+ 整片横向微摇摆（skew 近似波纹扭曲）
        for (const sp of view.reflectionStrips) sp.visible = false;
        const full = view.reflectionFull;
        full.visible = true;
        full.texture = tex;
        full.anchor.set(0.5, 0.5);
        full.scale.set(sx, sy);
        full.x = Math.sin(t * 2.4 + phase) * 0.55;
        full.y = 0;
        full.skew.x = Math.sin(t * 1.7 + phase * 0.7) * 0.035;
      }
    }
  }

  /** 云影：世界空间、实体之上，缓慢扫过地面/道具/动物，让整幅画面一起明暗起伏。 */
  private renderCloud(sim: Sim): void {
    const g = this.cloudLayer;
    g.clear();
    if (this.options.view === 'bench' || !this.lastTransform) return;
    const cols = sim.terrain.cols, rows = sim.terrain.rows;
    const t = sim.time;
    const mapW = cols * TILE, mapH = rows * TILE;
    const amb = ambientOf(sim.time);
    const vis = 0.35 + 0.65 * amb.cloud; // 云影可见度：白天明显，夜里很淡
    // 几片缓慢向东南漂移的云影，多层同心近似柔边；实体之上，故动物被扫过时一起变暗
    for (let i = 0; i < 5; i++) {
      const speed = 2.2 + i * 0.6;
      const cx = ((i * 0.29 * mapW + t * speed) % (mapW + 900)) - 450;
      const cy = ((i * 0.37 * mapH + t * speed * 0.45) % (mapH + 700)) - 350;
      const rx = 175 + i * 52, ry = 98 + i * 28;
      g.ellipse(cx, cy, rx, ry).fill({ color: 0x102820, alpha: 0.05 * vis });
      g.ellipse(cx, cy, rx * 0.72, ry * 0.72).fill({ color: 0x102820, alpha: 0.06 * vis });
      g.ellipse(cx, cy, rx * 0.44, ry * 0.44).fill({ color: 0x102820, alpha: 0.05 * vis });
    }
  }

  /** 水面流动波光 + 岸边白沫 + 风摆草尖：仅视觉，由 sim.time 派生（不落盘、可复现），只画可见范围。 */
  private renderLive(sim: Sim): void {
    const g = this.liveLayer;
    g.clear();
    if (this.options.view === 'bench' || !this.lastTransform) return;
    const xf = this.lastTransform;
    const cols = sim.terrain.cols, rows = sim.terrain.rows;
    const t = sim.time;
    const tiles = this.waterTiles ?? (this.waterTiles = hulunbuirTiles());
    const x0 = Math.max(0, Math.floor(xf.cx - xf.viewCols / 2) - 1);
    const x1 = Math.min(cols - 1, Math.ceil(xf.cx + xf.viewCols / 2) + 1);
    const y0 = Math.max(0, Math.floor(xf.cy - xf.viewRows / 2) - 1);
    const y1 = Math.min(rows - 1, Math.ceil(xf.cy + xf.viewRows / 2) + 1);

    // 水面：仅保留贴岸极细白沫（把水与岸咬合）；顺流高光丝/水流丝缕/焦散/Fresnel 由 renderStreamFlow 负责
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (tiles[y * cols + x] !== 0) continue;
        if (((x + y) & 1) !== 0) continue; // 隔格采样，控制绘制量
        const s = Math.sin(x * 0.7 + y * 1.3 + t * 1.4);
        const px = x * TILE + ((t * 3 + x * 5) % (TILE - 3));
        const py = y * TILE + 3 + ((y * 7) % 5);
        const nearShore = (x > 0 && tiles[y * cols + x - 1] !== 0) || (x < cols - 1 && tiles[y * cols + x + 1] !== 0)
          || (y > 0 && tiles[(y - 1) * cols + x] !== 0) || (y < rows - 1 && tiles[(y + 1) * cols + x] !== 0);
        if (nearShore && s > 0.15) {
          g.moveTo(px, py + 2).lineTo(px + 2.5 + s * 1.2, py + 2).stroke({ color: 0xeaf7f6, width: 0.8, alpha: 0.09 + 0.06 * s });
        }
      }
    }

    // 风摆草尖：可见范围内稀疏草丛，顶端随时间轻轻左右摆，破静态背景感
    const bx0 = x0 * TILE, bx1 = (x1 + 1) * TILE, by0 = y0 * TILE, by1 = (y1 + 1) * TILE;
    const sway = Math.sin(t * 1.9) * 1.6;
    for (const c of this.swayTufts) {
      const px = c.x * TILE, py = c.y * TILE;
      if (px < bx0 || px > bx1 || py < by0 || py > by1) continue;
      const w = sway + Math.sin(t * 2.3 + c.phase) * 1.1;
      g.moveTo(px, py + 1).quadraticCurveTo(px + w * 0.3, py - 3, px + w, py - 6).stroke({ color: 0x9dc96c, width: 0.8, alpha: 0.28 });
    }
  }

  /** 构建水体动力学缓存：离岸深度（BFS）、陆格距水距离（BFS）、沿河道的水流方向（平滑水掩膜梯度切向）。 */
  private buildHydro(tiles: Uint8Array, cols: number, rows: number): HydroField {
    const N = cols * rows;
    const dist = new Uint8Array(N);
    const landDist = new Uint8Array(N);
    const q = new Int32Array(N);
    // 1) 水格离岸深度：紧邻陆格的水格 = 1，向河心 BFS 递增（封顶 8）
    let head = 0, tail = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (tiles[i] !== 0) continue;
        const adj = (x > 0 && tiles[i - 1] !== 0) || (x < cols - 1 && tiles[i + 1] !== 0)
          || (y > 0 && tiles[i - cols] !== 0) || (y < rows - 1 && tiles[i + cols] !== 0);
        if (adj) { dist[i] = 1; q[tail++] = i; }
      }
    }
    while (head < tail) {
      const i = q[head++];
      const d = dist[i];
      if (d >= 8) continue;
      const x = i % cols, y = (i / cols) | 0;
      if (x > 0 && tiles[i - 1] === 0 && dist[i - 1] === 0) { dist[i - 1] = d + 1; q[tail++] = i - 1; }
      if (x < cols - 1 && tiles[i + 1] === 0 && dist[i + 1] === 0) { dist[i + 1] = d + 1; q[tail++] = i + 1; }
      if (y > 0 && tiles[i - cols] === 0 && dist[i - cols] === 0) { dist[i - cols] = d + 1; q[tail++] = i - cols; }
      if (y < rows - 1 && tiles[i + cols] === 0 && dist[i + cols] === 0) { dist[i + cols] = d + 1; q[tail++] = i + cols; }
    }
    // 2) 陆格距水距离：紧邻水格的陆格 = 1，向陆地 BFS 递增（封顶 6）
    head = 0; tail = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (tiles[i] === 0) continue;
        const adj = (x > 0 && tiles[i - 1] === 0) || (x < cols - 1 && tiles[i + 1] === 0)
          || (y > 0 && tiles[i - cols] === 0) || (y < rows - 1 && tiles[i + cols] === 0);
        if (adj) { landDist[i] = 1; q[tail++] = i; }
      }
    }
    while (head < tail) {
      const i = q[head++];
      const d = landDist[i];
      if (d >= 6) continue;
      const x = i % cols, y = (i / cols) | 0;
      if (x > 0 && tiles[i - 1] !== 0 && landDist[i - 1] === 0) { landDist[i - 1] = d + 1; q[tail++] = i - 1; }
      if (x < cols - 1 && tiles[i + 1] !== 0 && landDist[i + 1] === 0) { landDist[i + 1] = d + 1; q[tail++] = i + 1; }
      if (y > 0 && tiles[i - cols] !== 0 && landDist[i - cols] === 0) { landDist[i - cols] = d + 1; q[tail++] = i - cols; }
      if (y < rows - 1 && tiles[i + cols] !== 0 && landDist[i + cols] === 0) { landDist[i + cols] = d + 1; q[tail++] = i + cols; }
    }
    // 3) 水流方向：对水掩膜做盒式平滑（半径 3 两遍），取等值线切向（= 沿河道走向），统一下游朝向（画面下方为主流向）
    const m = new Float32Array(N);
    for (let i = 0; i < N; i++) m[i] = tiles[i] === 0 ? 1 : 0;
    let cur = m;
    for (let pass = 0; pass < 2; pass++) {
      const R = 3;
      const tmp = new Float32Array(N), out = new Float32Array(N);
      const inv = 1 / (R * 2 + 1);
      for (let y = 0; y < rows; y++) {
        let acc = 0;
        for (let k = -R; k <= R; k++) acc += cur[y * cols + Math.max(0, Math.min(cols - 1, k))];
        for (let x = 0; x < cols; x++) {
          tmp[y * cols + x] = acc * inv;
          acc += cur[y * cols + Math.min(cols - 1, x + R + 1)] - cur[y * cols + Math.max(0, x - R)];
        }
      }
      for (let x = 0; x < cols; x++) {
        let acc = 0;
        for (let k = -R; k <= R; k++) acc += tmp[Math.max(0, Math.min(rows - 1, k)) * cols + x];
        for (let y = 0; y < rows; y++) {
          out[y * cols + x] = acc * inv;
          acc += tmp[Math.min(rows - 1, y + R + 1) * cols + x] - tmp[Math.max(0, y - R) * cols + x];
        }
      }
      cur = out;
    }
    const fx = new Float32Array(N), fy = new Float32Array(N);
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = y * cols + x;
        if (tiles[i] !== 0) continue;
        let tx = -(cur[i + cols] - cur[i - cols]);
        let ty = cur[i + 1] - cur[i - 1];
        const len = Math.hypot(tx, ty);
        if (len < 1e-5) { fx[i] = 0; fy[i] = 1; continue; }
        tx /= len; ty /= len;
        if (tx * 0.35 + ty * 0.94 < 0) { tx = -tx; ty = -ty; }
        fx[i] = tx; fy[i] = ty;
      }
    }
    return { fx, fy, dist, landDist };
  }

  /** 溪流水体光学动态层：Fresnel 冷光反射带、顺流高光丝、水流丝缕、贴岸焦散微光、半浸石/芦苇细白水花与折射波纹。 */
  private renderStreamFlow(sim: Sim): void {
    const g = this.liveLayer;
    if (this.options.view === 'bench' || !this.lastTransform) return;
    const tiles = this.waterTiles ?? (this.waterTiles = hulunbuirTiles());
    const cols = sim.terrain.cols, rows = sim.terrain.rows;
    const hydro = this.hydro ?? (this.hydro = this.buildHydro(tiles, cols, rows));
    const t = sim.time;
    const xf = this.lastTransform;
    const x0 = Math.max(1, Math.floor(xf.cx - xf.viewCols / 2) - 1);
    const x1 = Math.min(cols - 2, Math.ceil(xf.cx + xf.viewCols / 2) + 1);
    const y0 = Math.max(1, Math.floor(xf.cy - xf.viewRows / 2) - 1);
    const y1 = Math.min(rows - 2, Math.ceil(xf.cy + xf.viewRows / 2) + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * cols + x;
        const h = hash2(x, y, GROUND_SEED + 911);
        const cx = (x + 0.5) * TILE, cy = (y + 0.5) * TILE;
        if (tiles[i] === 0) {
          const d = hydro.dist[i];
          if (d > 0) {
            const fx = hydro.fx[i], fy = hydro.fy[i];
            // 1) 水流丝缕（streamlines）：沿河道走向的柔和长丝，稀疏、很淡，缓慢向下游漂移
            if (((x + y * 2) % 3) === 0) {
              const ph = ((t * 0.3 + h) % 1 + 1) % 1;
              const along = (ph - 0.5) * 22;
              const off = (h - 0.5) * 6;
              const sx = cx + fx * along - fy * off, sy = cy + fy * along + fx * off;
              const ex = cx + fx * (along + 16) - fy * (off * 0.7), ey = cy + fy * (along + 16) + fx * (off * 0.7);
              const mx = cx + fx * (along + 8) - fy * (off + 1.0), my = cy + fy * (along + 8) + fx * (off + 1.0);
              const a = Math.sin(ph * Math.PI) * 0.02;
              g.moveTo(sx, sy).quadraticCurveTo(mx, my, ex, ey).stroke({ color: 0xb9dde4, width: 1.2, alpha: a });
            }
            // 2) 细碎丝滑高光丝：顺流短亮丝（快相位、很细、稀疏，成束不散点）
            if (h > 0.88) {
              const ph2 = ((t * 1.1 + h * 3.7) % 1 + 1) % 1;
              const along2 = (ph2 - 0.5) * 14;
              const hx = cx + fx * along2 + (h - 0.5) * 3, hy = cy + fy * along2 + (h - 0.5) * 3;
              const len = 5 + h * 4;
              const a2 = Math.sin(ph2 * Math.PI) * 0.065;
              g.moveTo(hx, hy).quadraticCurveTo(hx + fx * len * 0.5 - fy * 1.1, hy + fy * len * 0.5 + fx * 1.1, hx + fx * len, hy + fy * len)
                .stroke({ color: 0xe4f4f5, width: 0.6, alpha: a2 });
            }
            // 2b) 丝滑柔光长丝：沿流向更宽更淡的一层托底，让高光呈丝缕而非白点
            if (h < 0.1) {
              const ph3 = ((t * 0.55 + h * 5.3) % 1 + 1) % 1;
              const along3 = (ph3 - 0.5) * 18;
              const qx = cx + fx * along3 - fy * (h * 4), qy = cy + fy * along3 + fx * (h * 4);
              const len3 = 7 + h * 6;
              const a3s = Math.sin(ph3 * Math.PI) * 0.04;
              g.moveTo(qx, qy).quadraticCurveTo(qx + fx * len3 * 0.5 - fy * 1.4, qy + fy * len3 * 0.5 + fx * 1.4, qx + fx * len3, qy + fy * len3)
                .stroke({ color: 0xcfe8ee, width: 1.8, alpha: a3s });
            }
            // 3) Fresnel 冷光反射：中深水区宽阔柔和冷光带（三层细线叠出柔边，顺流缓动）
            if (d >= 2) {
              const band = Math.sin(t * 0.45 + x * 0.26 + y * 0.16 + h * 2) * 0.5 + 0.5;
              const a3 = (band * 0.026 + 0.01);
              const ax0 = cx - fx * 9 - fy * 3.4, ay0 = cy - fy * 9 + fx * 3.4;
              const ax1 = cx + fx * 9 - fy * 3.4, ay1 = cy + fy * 9 + fx * 3.4;
              g.moveTo(ax0, ay0).lineTo(ax1, ay1).stroke({ color: 0xc2e2ec, width: 5.2, alpha: a3 });
              g.moveTo(ax0, ay0).lineTo(ax1, ay1).stroke({ color: 0xd4edf3, width: 2.6, alpha: a3 * 1.2 });
              g.moveTo(ax0, ay0).lineTo(ax1, ay1).stroke({ color: 0xe8f6f8, width: 1.0, alpha: a3 * 1.4 });
            }
            // 4) 水底焦散微光：浅水细碎亮纹，随时间轻闪
            if (d <= 2 && h > 0.6) {
              const cph = Math.sin(t * 1.4 + h * 19 + x * 0.9 + y * 0.7) * 0.5 + 0.5;
              const a4 = cph * cph * 0.09;
              g.moveTo(cx - 3 + h * 4, cy - 1.4).quadraticCurveTo(cx, cy - 3.2, cx + 3 + h * 2, cy - 1.0)
                .stroke({ color: 0xf6f8e6, width: 1.0, alpha: a4 });
            }
          }
        }
        // 5) 半浸石与芦苇周围：极细白色水花弧 + 很淡的折射波纹（与地面烘焙同一套确定性位置；只画局部弧，避免圆环感）
        const h2 = hash2(x, y, GROUND_SEED + 211);
        if (tiles[i] === 0 && hydro.dist[i] >= 1 && hydro.dist[i] <= 2 && h2 < 0.055) {
          const a0 = h2 * 40 + x * 0.7 + y * 0.5;
          const ph = ((t * 0.55 + h2 * 9) % 1 + 1) % 1;
          const r = 5.4 + ph * 2.8;
          ellipseArc(g, cx, cy + 1.2, r * 1.12, r * 0.5, a0, a0 + 1.9);
          g.stroke({ color: 0xf4fbfa, width: 0.6, alpha: (1 - ph) * 0.26 });
          const ph2 = ((t * 0.4 + h2 * 5 + 0.5) % 1 + 1) % 1;
          const r2 = 6.4 + ph2 * 4.6;
          ellipseArc(g, cx, cy + 1.2, r2 * 1.08, r2 * 0.46, a0 + 2.6, a0 + 4.4);
          g.stroke({ color: 0xcfe8ee, width: 0.55, alpha: (1 - ph2) * 0.12 });
          const sp = Math.sin(t * 2.1 + h2 * 40) * 0.5 + 0.5;
          if (sp > 0.55) {
            g.moveTo(cx - 4.4, cy + 2.2).lineTo(cx - 1.4, cy + 2.7).stroke({ color: 0xf6fdfc, width: 0.7, alpha: (sp - 0.55) * 0.9 });
            g.moveTo(cx + 2.4, cy + 2.3).lineTo(cx + 4.8, cy + 1.6).stroke({ color: 0xf6fdfc, width: 0.7, alpha: (sp - 0.55) * 0.8 });
          }
        } else if (tiles[i] !== 0 && tiles[i] !== 5 && hydro.landDist[i] >= 1 && hydro.landDist[i] <= 2 && h2 > 0.76) {
          const ph = ((t * 0.5 + h2 * 7) % 1 + 1) % 1;
          const gx = (x > 0 && tiles[i - 1] === 0) ? -1 : (x < cols - 1 && tiles[i + 1] === 0) ? 1 : 0;
          const gy = (y > 0 && tiles[i - cols] === 0) ? -1 : (y < rows - 1 && tiles[i + cols] === 0) ? 1 : 0;
          const bx = cx + gx * 5.5, by = cy + gy * 4.5 + 1.5;
          ellipseArc(g, bx, by, 3.0 + ph * 1.8, (3.0 + ph * 1.8) * 0.42, 0.3, 2.1);
          g.stroke({ color: 0xf2fbfa, width: 0.55, alpha: (1 - ph) * 0.2 });
        }
      }
    }
  }

  /** 喝水触水点：按视觉站位（含岸边偏移）与朝向偏前的嘴部位置找最近水格，涟漪与倒影共用同一落点。 */
  private drinkWaterAnchor(
    e: Entity, drinking: boolean, tiles: Uint8Array, cols: number, rows: number,
  ): { cx: number; cy: number; wx: number; wy: number; dist: number } | null {
    const vx = e.x + (drinking ? DRINK_BANK_OFFSET.x + (e.facing > 0 ? 0.5 : -0.5) : 0);
    const vy = e.y + (drinking ? DRINK_BANK_OFFSET.y : 0);
    const ex = Math.max(0, Math.min(cols - 1, Math.round(vx)));
    const ey = Math.max(0, Math.min(rows - 1, Math.round(vy)));
    if (ex < 2 || ey < 2 || ex >= cols - 2 || ey >= rows - 2) return null;
    let best = 1e9, wx = 0, wy = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const nx = ex + dx, ny = ey + dy;
        if (tiles[ny * cols + nx] !== 0) continue;
        const d = (nx + 0.5 - vx) * (nx + 0.5 - vx) + (ny + 0.5 - vy) * (ny + 0.5 - vy);
        if (d < best) { best = d; wx = nx + 0.5; wy = ny + 0.5; }
      }
    }
    if (best === 1e9) return null;
    const dist = Math.sqrt(best);
    const ux = (wx - vx) / (dist || 1), uy = (wy - vy) / (dist || 1);
    const k = Math.min(dist, 1.0);
    return { cx: (vx + ux * k) * TILE, cy: (vy + uy * k) * TILE, wx, wy, dist };
  }

  /** 触水反馈：动物喝水时水面出现扩散涟漪与水花，贴近岸边移动时留淡尾纹（纯视觉、由 sim 状态派生）。 */
  private renderWaterFeedback(sim: Sim): void {
    const g = this.liveLayer;
    if (this.options.view === 'bench' || !this.lastTransform) return;
    const tiles = this.waterTiles ?? (this.waterTiles = hulunbuirTiles());
    const cols = sim.terrain.cols, rows = sim.terrain.rows;
    const t = sim.time;
    const xf = this.lastTransform;
    const vx0 = xf.cx - xf.viewCols / 2 - 1, vx1 = xf.cx + xf.viewCols / 2 + 1;
    const vy0 = xf.cy - xf.viewRows / 2 - 1, vy1 = xf.cy + xf.viewRows / 2 + 1;
    for (const e of sim.entities.values()) {
      if (e.dead) continue;
      if (e.x < vx0 || e.x > vx1 || e.y < vy0 || e.y > vy1) continue;
      const drinking = e.brain.goal === 'drink' && e.act.phase === 'do';
      const anchor = this.drinkWaterAnchor(e, drinking, tiles, cols, rows);
      if (!anchor) continue;
      const dist = anchor.dist;
      if (!drinking && dist > 1.25) continue; // 只在喝水触水或紧贴岸边时给反馈
      const cx = anchor.cx, cy = anchor.cy;
      const h = Math.abs(Math.sin((e.id.length * 7 + e.id.charCodeAt(0) * 13) * 1.37)) % 1;
      if (drinking) {
        // 扩散涟漪：三圈错相位（周期约 1.4s），细线 + 压扁贴合水面透视，外扩并淡出
        for (let k = 0; k < 3; k++) {
          const ph = ((t * 0.72 + h + k * 0.34) % 1 + 1) % 1;
          const r = 3 + ph * 18;
          g.ellipse(cx, cy, r, r * 0.4).stroke({ color: 0xf2fbfb, width: 0.8, alpha: (1 - ph) * 0.42 });
        }
        // 喝水时嘴边溅起的小水珠/泡沫点
        const spark = (Math.sin(t * 3.1 + h * 20) + 1) * 0.5;
        if (spark > 0.42) {
          const a = (spark - 0.42) * 1.8;
          g.circle(cx - 2.2, cy - 1.6, 1.1).fill({ color: 0xf7fdfc, alpha: a * 0.95 });
          g.circle(cx + 2.8, cy + 0.6, 0.9).fill({ color: 0xf7fdfc, alpha: a * 0.8 });
          g.circle(cx + 0.4, cy + 2.4, 0.7).fill({ color: 0xf7fdfc, alpha: a * 0.65 });
        }
      } else {
        // 贴岸行进：轻微尾纹，淡而小（细线 + 压扁贴合水面透视）
        const ph = ((t * 0.6 + h) % 1 + 1) % 1;
        const r = 2 + ph * 5.5;
        g.ellipse(cx, cy, r, r * 0.36).stroke({ color: 0xeaf7f7, width: 0.7, alpha: (1 - ph) * 0.12 });
      }
    }
  }

  /** 季节色调与粒子：仅视觉，全部由 sim.time 派生（不落盘、可复现）。测试台保持中性以便看动作。 */
  private renderSeason(sim: Sim): void {
    const g = this.seasonLayer;
    const gt = this.seasonTintLayer;
    g.clear();
    gt.clear();
    const season = seasonOf(sim.time);
    const v = SEASONS[season.index];
    if (this.options.view === 'bench') {
      if (this.groundBg) this.groundBg.tint = 0xffffff;
      return;
    }
    // 地面换季染色（底图 tint + 地面之上实体之下的色调层，强化反差但不冲淡动物精灵）
    if (this.groundBg) this.groundBg.tint = v.groundTint;
    if (v.tintAlpha > 0) {
      const cols = sim.terrain.cols, rows = sim.terrain.rows;
      gt.rect(0, 0, cols * TILE, rows * TILE).fill({ color: v.tint, alpha: v.tintAlpha });
      // 冬季薄雪斑：确定性散布的浅色雪片（均在实体之下）
      if (v.particleKind === 'snow') {
        for (let i = 0; i < 90; i++) {
          const h1 = Math.abs(Math.sin((i + 1) * 41.3 + 2.1)) % 1;
          const h2 = Math.abs(Math.sin((i + 5) * 73.7 + 7.9)) % 1;
          const h3 = Math.abs(Math.sin((i + 9) * 19.1 + 4.3)) % 1;
          gt.ellipse(h1 * cols * TILE, h2 * rows * TILE, 5 + h3 * 12, 2 + h3 * 5).fill({ color: 0xffffff, alpha: 0.28 });
        }
      }
    }
    // 确定性季节粒子（与雨同源的 hash，无额外状态）
    const t = sim.time;
    for (let i = 0; i < v.particleCount; i++) {
      const h1 = Math.abs(Math.sin((i + 1) * 12.9898 + 3.7)) % 1;
      const h2 = Math.abs(Math.sin((i + 3) * 78.233 + 1.9)) % 1;
      const h3 = Math.abs(Math.sin((i + 7) * 39.425 + 5.1)) % 1;
      const color = v.particles[i % v.particles.length];
      const scroll = (v.particleKind === 'mote' ? -1 : 1) * t * (8 + h3 * 14);
      const x = (h1 * VIEW_W + Math.sin(t * 0.7 + i) * 16 + VIEW_W) % VIEW_W;
      const y = ((h2 * VIEW_H + scroll) % VIEW_H + VIEW_H) % VIEW_H;
      if (v.particleKind === 'leaf') {
        g.rect(x, y, 3 + h3 * 2.5, 2).fill({ color, alpha: 0.72 });
      } else if (v.particleKind === 'snow') {
        g.circle(x, y, 1 + h3 * 1.4).fill({ color, alpha: 0.8 });
      } else if (v.particleKind === 'petal') {
        g.circle(x, y, 1 + h3 * 1.2).fill({ color, alpha: 0.62 });
      } else {
        g.circle(x, y, 1 + h3).fill({ color, alpha: 0.42 });
      }
    }
  }

  private defaultCamera(sim: Sim): CameraState {
    return {
      zoom: defaultZoomFor(sim.terrain.cols, sim.terrain.rows),
      cx: this.options.focus?.x ?? sim.terrain.cols / 2,
      cy: this.options.focus?.y ?? sim.terrain.rows / 2,
    };
  }

  private atlasKey(e: Entity): string {
    const sp = SPECIES[e.species];
    if (sp.atlas === 'lynx') return isLynxCub(e.age) ? 'lynx_cub' : 'lynx';
    if (e.species === 'wolf') return isWolfCub(e.age) ? 'wolf_cub' : 'wolf';
    return sp.legacySprite || 'lepus_capensis';
  }

  private createView(e: Entity): EntityView {
    const fs = this.atlases[this.atlasKey(e)];
    const sp = SPECIES[e.species];
    const container = new Container();
    // 图层顺序（自下而上）：选中环 → 剪影投影 → 爪底接触阴影 → 水面倒影 → 精灵，确保阴影贴地、不被环/涟漪隔开
    // 剪影投影层（右下 45° 压扁、柔和、半透明）
    const castShadow = new Graphics();
    // 爪底接触阴影（四爪各一团深橄榄绿/深棕柔和暗斑，updateEntityShadows 逐帧重绘）
    const shadow = new Graphics();
    shadow.y = 0;
    // 水面倒影（喝水/靠近水边时可见）：垂直翻转 + 横向微扭曲，水面遮罩裁切
    const reflection = new Container();
    const reflectionStrips: Sprite[] = [];
    for (let k = 0; k < REFLECT_STRIPS; k++) {
      const s = new Sprite();
      s.anchor.set(0, 0);
      s.tint = 0xa8d0d4; // 彩色水色叠加、色彩变淡（不用纯灰黑）
      reflection.addChild(s);
      reflectionStrips.push(s);
    }
    const reflectionFull = new Sprite();
    reflectionFull.tint = 0xcfe6e8;
    reflectionFull.visible = false;
    reflection.addChild(reflectionFull);
    reflection.visible = false;
    // 水面裁切遮罩（只在附近水格内显示倒影；updateReflections 按需重绘）
    const reflectionMask = new Graphics();
    reflection.mask = reflectionMask;
    // 选中环：做薄、压扁贴合地面透视
    const ring = new Graphics();
    ring.ellipse(0, 0, fs.shadow.rx + 7, fs.shadow.ry * 0.82 + 2.5).stroke({ color: 0xfff1c7, width: 1.2, alpha: 0.6 });
    ring.visible = false;
    const sprite = new Sprite(fs.frames.idle?.[0]);
    sprite.anchor.set(fs.anchorX, fs.anchorY);
    sprite.scale.set(fs.scale, fs.scale);
    sprite.eventMode = 'static';
    sprite.cursor = 'pointer';
    sprite.on('pointerdown', () => this.options.onSelect(e.id));
    container.addChild(ring, castShadow, shadow, reflectionMask, reflection, sprite);
    container.eventMode = 'passive';
    const rx = fs.shadow.rx, ry = fs.shadow.ry;
    // 四只爪子落点（前后各一对，左右分开；基于影子基础尺寸）
    const paws = [
      { x: 0.58 * rx, y: 0.42 * ry }, { x: 0.58 * rx, y: -0.42 * ry },
      { x: -0.58 * rx, y: 0.42 * ry }, { x: -0.58 * rx, y: -0.42 * ry },
    ];
    return {
      container, sprite, shadow, castShadow, reflection, reflectionStrips, reflectionFull, reflectionMask,
      reflMaskKey: '', ring, species: sp.id, lastKey: '', shadowBase: { rx, ry }, paws, drinking: false,
    };
  }
}

function makeLynxFrames(base: Texture): FrameSet {
  const frames: Record<string, Texture[]> = {};
  for (const mode of ACTION_ORDER) {
    const row = LYNX_META.rowOf[mode];
    const content = LYNX_META.content[mode];
    frames[mode] = [];
    for (let i = 0; i < 16; i++) {
      const rect = new Rectangle(
        i * LYNX_META.cellW + content.x,
        row * LYNX_META.cellH + content.y,
        content.w, content.h,
      );
      const t = new Texture({ source: base.source, frame: rect });
      t.source.scaleMode = 'nearest';
      frames[mode].push(t);
    }
  }
  return {
    frames,
    anchorX: (LYNX_META.ax - LYNX_META.content.idle.x) / LYNX_META.content.idle.w,
    anchorY: (LYNX_META.ay - LYNX_META.content.idle.y) / LYNX_META.content.idle.h,
    scale: LYNX_META.renderScale,
    shadow: { rx: 16, ry: 5.5 },
  };
}

function makeCubFrames(base: Texture): FrameSet {
  const frames: Record<string, Texture[]> = {};
  for (const mode of CUB_ACTION_ORDER) {
    const row = CUB_META.rowOf[mode as string];
    const content = CUB_META.content[mode as string];
    frames[mode] = [];
    for (let i = 0; i < 16; i++) {
      const rect = new Rectangle(
        i * CUB_META.cellW + content.x,
        row * CUB_META.cellH + content.y,
        content.w, content.h,
      );
      const t = new Texture({ source: base.source, frame: rect });
      t.source.scaleMode = 'nearest';
      frames[mode].push(t);
    }
  }
  return {
    frames,
    anchorX: CUB_META.ax / CUB_META.cellW,
    anchorY: CUB_META.ay / CUB_META.cellH,
    scale: CUB_META.renderScale,
    shadow: { rx: 16, ry: 5.5 },
  };
}

function makeWolfFrames(base: Texture, meta: WolfAtlasMeta, order: ActionMode[], shadow: { rx: number; ry: number }): FrameSet {
  const frames: Record<string, Texture[]> = {};
  for (const mode of order) {
    const row = meta.rowOf[mode as string];
    const content = meta.content[mode as string];
    frames[mode] = [];
    for (let i = 0; i < 16; i++) {
      const rect = new Rectangle(
        i * meta.cellW + content.x,
        row * meta.cellH + content.y,
        content.w, content.h,
      );
      const t = new Texture({ source: base.source, frame: rect });
      t.source.scaleMode = 'nearest';
      frames[mode].push(t);
    }
  }
  const idle = meta.content.idle;
  return {
    frames,
    anchorX: (meta.ax - idle.x) / idle.w,
    anchorY: (meta.ay - idle.y) / idle.h,
    scale: meta.renderScale,
    shadow,
  };
}

function makeLegacyFrames(base: Texture, meta: any, spriteKey: string, shadow: { rx: number; ry: number }): FrameSet {
  const a = meta.species[spriteKey].adult;
  const order: string[] = meta.atlas.order;
  const rows: Record<string, number> = {};
  for (const mode of ACTION_ORDER) {
    const idx = order.indexOf(`${mode}_0`);
    if (idx >= 0) rows[mode] = Math.floor(idx / a.cols);
  }
  const frames: Record<string, Texture[]> = {};
  for (const mode of ACTION_ORDER) {
    const row = rows[mode] ?? 0;
    frames[mode] = [];
    for (let i = 0; i < 16; i++) {
      const rect = new Rectangle(i * a.cellW, row * a.cellH, a.cellW, a.cellH);
      const t = new Texture({ source: base.source, frame: rect });
      t.source.scaleMode = 'nearest';
      frames[mode].push(t);
    }
  }
  return {
    frames,
    anchorX: a.ax / a.cellW,
    anchorY: a.ay / a.cellH,
    scale: 1,
    shadow,
  };
}

async function loadAtlases(): Promise<Record<string, FrameSet>> {
  const lynxBase = await Assets.load<Texture>('/assets/lynx/adult.png');
  lynxBase.source.scaleMode = 'nearest';
  const cubBase = await Assets.load<Texture>('/assets/lynx/cub.png');
  cubBase.source.scaleMode = 'nearest';
  const wolfBase = await Assets.load<Texture>('/assets/wolf/adult.png');
  wolfBase.source.scaleMode = 'nearest';
  const wolfCubBase = await Assets.load<Texture>('/assets/wolf/cub.png');
  wolfCubBase.source.scaleMode = 'nearest';
  const out: Record<string, FrameSet> = {
    lynx: makeLynxFrames(lynxBase),
    lynx_cub: makeCubFrames(cubBase),
    wolf: makeWolfFrames(wolfBase, WOLF_ADULT_META, WOLF_ADULT_ACTION_ORDER, { rx: 18, ry: 6.2 }),
    wolf_cub: makeWolfFrames(wolfCubBase, WOLF_CUB_META, WOLF_CUB_ACTION_ORDER, { rx: 16, ry: 5.5 }),
  };
  const meta = await (await fetch('/assets/legacy/sprites.json')).json();
  for (const [key, spriteKey, shadow] of [
    ['lepus_capensis', 'lepus_capensis', { rx: 11, ry: 3.6 }],
    ['vulpes_vulpes', 'vulpes_vulpes', { rx: 16, ry: 5 }],
    ['canis_lupus', 'canis_lupus', { rx: 22, ry: 6.6 }],
  ] as const) {
    const sheet = meta.species[spriteKey].adult.sheet as string;
    const base = await Assets.load<Texture>(`/assets/legacy/${sheet}`);
    base.source.scaleMode = 'nearest';
    out[key] = makeLegacyFrames(base, meta, spriteKey, shadow);
  }
  return out;
}
