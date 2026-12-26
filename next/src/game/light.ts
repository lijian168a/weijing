/**
 * 昼夜真实光照（v0.49.21）：由 sim.time 派生的太阳方向与全场景光照调制。
 *
 * 借鉴：Catlike Coding《True Top-Down 2D · Light and Shadow》——
 * 全场景 Canvas Modulate 统一调制 + 方向光源投影（像素风阴影保持硬边，Filter=None）。
 * 昼夜明暗/暖光沿用 legacy.ts 的 dayLightOf（与旧引擎 rule-parity 一致），纯视觉、不落盘。
 */
import { dayLightOf, gameClockMinutes } from './legacy';

export interface SunState {
  /** 太阳投影方向（世界空间单位向量，指向影子延伸方向）。 */
  dx: number; dy: number;
  /** 投影长度系数：日出/日落最长，正午最短。 */
  length: number;
  /** 太阳是否在地平线上（白天才有明显方向投影）。 */
  daylight: number;
  /** 全场景 multiply 调制色（0..1 三通道）。 */
  modR: number; modG: number; modB: number;
  /** 暗度 0..0.52、暖光 0..0.15（来自 dayLightOf）。 */
  darkness: number; warm: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 由游戏时间求太阳状态（纯函数、确定性）。06:00 日出、正午最高、19:30 日落。 */
export function sunOf(time: number): SunState {
  const m = gameClockMinutes(time);
  const { darkness, warm } = dayLightOf(time);
  // 白天窗口 360..1170 分钟（6:00..19:30）
  const dayT = clamp01((m - 360) / (1170 - 360));
  const elevation = Math.sin(dayT * Math.PI); // 0 日出/日落，1 正午
  const daylight = m >= 360 && m <= 1170 ? elevation : 0;

  // 影子方向（屏幕 y 向下）：太阳清晨在东 → 影子朝左下；正午偏北 → 影子朝正下（短）；黄昏在西 → 影子朝右下。
  let dx = -Math.cos(dayT * Math.PI);
  let dy = 0.35 + 0.28 * elevation;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const length = 0.6 + 1.5 * (1 - elevation); // 正午 0.6（短影），日出/日落 2.1

  // Canvas Modulate：基础亮度 = 1 - darkness；暖光抬红压蓝，夜色抬蓝压红
  // 暖光强度放大：dayLightOf 的 warm 幅度很小（≤0.15），直接用不足以体现黄昏/清晨色温，故放大 3.2 倍。
  const base = 1 - darkness * 0.92;
  const w = warm * 3.2;
  const cool = darkness * (1 - Math.min(1, w));
  const modR = clamp01(base + w * 0.5 - cool * 0.08);
  const modG = clamp01(base + w * 0.14 - cool * 0.03);
  const modB = clamp01(base - w * 0.4 + cool * 0.16);

  return { dx, dy, length, daylight, modR, modG, modB, darkness, warm };
}

/** 全局环境光状态：按游戏时间轴插值的冷暖色温（multiply 色调）+ 暖光叠加 + 云影强度。 */
export interface AmbientState {
  /** multiply 调制色（0..1 三通道），已含昼夜明暗与冷暖色温。 */
  r: number; g: number; b: number;
  /** 黄金时刻暖橙叠加强度 0..1（additive）。 */
  warm: number;
  /** 云影可见度 0..1（白天明显、夜里很淡）。 */
  cloud: number;
}

/** 环境光关键帧：[小时, r, g, b, 暖光强度]，按时间轴平滑插值（夜冷蓝 → 日出暖金 → 日间中性 → 黄昏橙 → 夜冷蓝）。 */
const AMBIENT_KEYS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0, 0.52, 0.60, 0.82, 0],
  [4.5, 0.56, 0.64, 0.84, 0],
  [6.0, 0.86, 0.78, 0.74, 0.75],
  [7.5, 0.97, 0.93, 0.88, 0.35],
  [10, 1.0, 1.0, 1.0, 0],
  [14, 1.0, 0.99, 0.97, 0],
  [16.5, 1.0, 0.95, 0.88, 0.15],
  [18.0, 0.98, 0.83, 0.68, 0.8],
  [19.2, 0.82, 0.72, 0.74, 0.45],
  [20.5, 0.58, 0.64, 0.82, 0.05],
  [22, 0.52, 0.60, 0.82, 0],
];

/** 由游戏时间求全局环境光（纯函数、确定性；按小时关键帧 smoothstep 插值冷暖色温）。 */
export function ambientOf(time: number): AmbientState {
  const h = (gameClockMinutes(time) / 60) % 24;
  const n = AMBIENT_KEYS.length;
  let i = n - 1;
  for (let k = 0; k < n; k++) {
    if (AMBIENT_KEYS[k][0] <= h) i = k; else break;
  }
  const a = AMBIENT_KEYS[i];
  const b = AMBIENT_KEYS[(i + 1) % n];
  const h0 = a[0];
  const h1 = i === n - 1 ? 24 + AMBIENT_KEYS[0][0] : b[0];
  const hh = i === n - 1 && h < h0 ? h + 24 : h;
  const raw = clamp01((hh - h0) / Math.max(1e-6, h1 - h0));
  const t = raw * raw * (3 - 2 * raw); // smoothstep：避免关键帧处色温折线
  const r = a[1] + (b[1] - a[1]) * t;
  const g = a[2] + (b[2] - a[2]) * t;
  const bl = a[3] + (b[3] - a[3]) * t;
  const warm = a[4] + (b[4] - a[4]) * t;
  const lum = (r + g + bl) / 3;
  const cloud = clamp01((lum - 0.5) / 0.45);
  return { r, g, b: bl, warm, cloud };
}
