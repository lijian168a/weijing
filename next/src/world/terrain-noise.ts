/**
 * 轻量确定性噪声与混合工具（地图烘焙专用，视觉先行、不进模拟）。
 *
 * 算法借鉴（学习思路，非复制代码）：
 *  - Ken Perlin 的梯度/值噪声与 smoothstep 插值（1985 / 2002 改进噪声）
 *  - Auburns/FastNoiseLite（MIT/CC0）：fBm 分形布朗运动（多倍频 amplitude/lacunarity 叠加）
 *  - Texture Splatting / 权重混合：用连续权重在多种地表间平滑过渡，替代硬边 tile
 *
 * 设计目标：预生成 256×256 值噪声表 + 双线性插值，逐像素烘焙 2560×1600 时保持毫秒级，
 * 不引入运行时每帧成本；输入坐标确定性，同 seed 恒定复现。
 */

export const NOISE_SIZE = 256;
const MASK = NOISE_SIZE - 1;

/** 整数混合 hash（Murmur 最终器风格），返回 0..1。 */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 预生成平铺值噪声表（双线性 + smoothstep 插值）。 */
export class ValueNoise {
  private table: Float32Array;
  constructor(seed = 20261217) {
    this.table = new Float32Array(NOISE_SIZE * NOISE_SIZE);
    for (let y = 0; y < NOISE_SIZE; y++) {
      for (let x = 0; x < NOISE_SIZE; x++) this.table[y * NOISE_SIZE + x] = hash2(x, y, seed);
    }
  }
  /** 采样 [-1, 1]，双线性 + quintic 平滑（Perlin fade），周期平铺。 */
  sample(x: number, y: number): number {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    // quintic fade: 6t^5 - 15t^4 + 10t^3，一阶/二阶导在端点为 0，消除网格接缝
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const x0 = xi & MASK, x1 = (xi + 1) & MASK;
    const y0 = (yi & MASK) * NOISE_SIZE, y1 = ((yi + 1) & MASK) * NOISE_SIZE;
    const t = this.table;
    const a = t[y0 + x0], b = t[y0 + x1], c = t[y1 + x0], d = t[y1 + x1];
    const top = a + (b - a) * u;
    const bot = c + (d - c) * u;
    return (top + (bot - top) * v) * 2 - 1;
  }
  /** fBm 分形布朗运动：多倍频叠加（frequency ×lacunarity，amplitude ×gain）。 */
  fbm(x: number, y: number, octaves = 3, lacunarity = 2, gain = 0.5): number {
    let sum = 0, amp = 1, freq = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.sample(x * freq, y * freq) * amp;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }
}

/** 平滑插值（GLSL smoothstep 等价）。 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** 线性插值 RGB 三通道（c0/c1 为 [r,g,b]），返回混合后的 [r,g,b]。 */
export function mixRgb(c0: readonly number[], c1: readonly number[], t: number): [number, number, number] {
  return [
    c0[0] + (c1[0] - c0[0]) * t,
    c0[1] + (c1[1] - c0[1]) * t,
    c0[2] + (c1[2] - c0[2]) * t,
  ];
}

/**
 * Worley / Cellular 噪声（Steven Worley 1996《A Cellular Texture Basis Function》）。
 * 返回到最近特征点的归一化距离 [0,1]，用于生成植被簇中心与斑块，替代均匀撒点。
 * 特征点用 hash2 在整数格内确定性生成，无需预建表。
 */
export function worley(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let best = 1e9;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx, cy = iy + dy;
      const fx = cx + hash2(cx, cy, seed);
      const fy = cy + hash2(cx, cy, seed + 977);
      const d = (x - fx) * (x - fx) + (y - fy) * (y - fy);
      if (d < best) best = d;
    }
  }
  return Math.min(1, Math.sqrt(best));
}

/** 晕渲法（Hillshading）：由高程梯度与光源方向求坡面受光系数 [-1,1]。 */
export function hillshade(gx: number, gy: number, lx: number, ly: number, lz: number): number {
  // 法线 n = normalize(-gx, -gy, 1)；与单位光源点积
  const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
  return (-gx * lx - gy * ly + lz) * inv;
}
