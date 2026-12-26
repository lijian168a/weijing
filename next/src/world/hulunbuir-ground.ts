/**
 * 呼伦贝尔 320×200 真实地图的地面烘焙器（v0.49.18 真实感升级）。
 * Shared by /map-preview.html and the main eco view. 纯视觉：不改 tile 语义、不改模拟、确定性复现。
 *
 * 借鉴的开源算法思路（学习并模仿，未拷贝代码）：
 *  - 晕渲法 / Hillshading（DEM 高程梯度与光源点积）：给平坦草原造出丘陵起伏与统一受光
 *  - Worley / Cellular 噪声（Steven Worley 1996《A Cellular Texture Basis Function》）+ 密度/湿度场：
 *    植被成簇、沿河聚集、留出裸土与疏密斑块，替代均匀撒点
 *  - 统一光源投射（True Top-Down 2D 光照思路）：万物同一西北光源，高光在西北、长影落东南
 *  - Texture Splatting / 权重混合 + domain warp：地表类型连续过渡，消除硬边
 *  - 多源 BFS 离岸距离场：河岸深浅、浅滩泡沫、湿沙过渡
 *
 * 性能：全部在一次性烘焙中完成（ImageData 逐像素 + tile 级预计算），运行时仍是单张纹理、
 * 零每帧 CPU；2560×1600（HS=8）烘焙约 0.6s，动态云影/水光由 stage.ts 的轻量层承担。
 */
import raw from '../../public/assets/world/hulunbuir.json';
import { hulunbuirTiles } from '../game/hulunbuir';
import { ValueNoise, hash2, smoothstep, mixRgb, worley, hillshade } from './terrain-noise';

export interface HulunbuirWorldData {
  cols: number; rows: number; seed: number; preset: string;
  focus: { x: number; y: number };
  rle: Array<[number, number]>;
  props: Array<[string, number, number, number]>;
}
export const HULUNBUIR_RAW = raw as unknown as HulunbuirWorldData;

const HS = 8;
const SEED = 20261217;
/** 供渲染层复用同一套确定性位置（半浸石/芦苇等）。 */
export const GROUND_SEED = SEED;
/** 统一光源：西北上方斜照（归一化），万物高光在西北、长影落东南。 */
const LIGHT = (() => {
  const x = -0.55, y = -0.6, z = 0.58;
  const n = Math.hypot(x, y, z);
  return { x: x / n, y: y / n, z: z / n };
})();

/** 地表基色（呼伦贝尔夏日：河蓝、暖沙、草原绿、草甸亮绿、林地深绿、灰烬）。 */
const BASE: readonly number[][] = [
  [46, 110, 132],  // 0 water
  [214, 195, 143], // 1 sand
  [110, 158, 86],  // 2 grass
  [134, 182, 100], // 3 meadow
  [62, 110, 70],   // 4 forest
  [110, 100, 90],  // 5 ash
];
const HEIGHT_BY_TYPE = [0.0, 0.14, 0.42, 0.46, 0.62, 0.3];

/** 多源 BFS：每个格子到最近目标类型的距离（0..），用于岸线深浅/湿沙/湿度。 */
function distanceTo(tiles: Uint8Array, cols: number, rows: number, target: number): Uint8Array {
  const dist = new Uint8Array(cols * rows).fill(255);
  const queue = new Int32Array(cols * rows);
  let head = 0, tail = 0;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] === target) { dist[i] = 0; queue[tail++] = i; }
  }
  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx];
    if (d >= 10) continue;
    const x = idx % cols, y = (idx / cols) | 0;
    const neighbors = [
      x > 0 ? idx - 1 : -1, x < cols - 1 ? idx + 1 : -1,
      y > 0 ? idx - cols : -1, y < rows - 1 ? idx + cols : -1,
    ];
    for (const n of neighbors) {
      if (n >= 0 && dist[n] > d + 1) { dist[n] = d + 1; queue[tail++] = n; }
    }
  }
  return dist;
}

/** 多源 BFS：每个水格到最近陆地格的距离（离岸深度：1=浅岸、越大越靠河心）。陆地格为 0。 */
function shoreDepth(tiles: Uint8Array, cols: number, rows: number): Uint8Array {
  const dist = new Uint8Array(cols * rows).fill(255);
  const queue = new Int32Array(cols * rows);
  let head = 0, tail = 0;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] !== 0) { dist[i] = 0; queue[tail++] = i; }
  }
  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx];
    if (d >= 12) continue;
    const x = idx % cols, y = (idx / cols) | 0;
    const neighbors = [
      x > 0 ? idx - 1 : -1, x < cols - 1 ? idx + 1 : -1,
      y > 0 ? idx - cols : -1, y < rows - 1 ? idx + cols : -1,
    ];
    for (const n of neighbors) {
      if (n >= 0 && dist[n] > d + 1) { dist[n] = d + 1; queue[tail++] = n; }
    }
  }
  return dist;
}
function blurScalar(src: Float32Array, cols: number, rows: number, radius: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const inv = 1 / (radius * 2 + 1);
  for (let y = 0; y < rows; y++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += src[y * cols + Math.max(0, Math.min(cols - 1, k))];
    for (let x = 0; x < cols; x++) {
      tmp[y * cols + x] = acc * inv;
      acc += src[y * cols + Math.min(cols - 1, x + radius + 1)] - src[y * cols + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < cols; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += tmp[Math.max(0, Math.min(rows - 1, k)) * cols + x];
    for (let y = 0; y < rows; y++) {
      out[y * cols + x] = acc * inv;
      acc += tmp[Math.min(rows - 1, y + radius + 1) * cols + x] - tmp[Math.max(0, y - radius) * cols + x];
    }
  }
  return out;
}

/** 可分离盒式模糊（两遍近似高斯）：让地表类型色在岸线附近连续过渡，消除 8px 台阶。 */
function blurRgb(src: Float32Array, cols: number, rows: number, radius: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (radius * 2 + 1);
  // 水平
  for (let y = 0; y < rows; y++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += src[(y * cols + Math.max(0, Math.min(cols - 1, k))) * 3 + c];
      for (let x = 0; x < cols; x++) {
        tmp[(y * cols + x) * 3 + c] = acc * inv;
        const add = Math.min(cols - 1, x + radius + 1), sub = Math.max(0, x - radius);
        acc += src[(y * cols + add) * 3 + c] - src[(y * cols + sub) * 3 + c];
      }
    }
  }
  // 垂直
  for (let x = 0; x < cols; x++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += tmp[(Math.max(0, Math.min(rows - 1, k)) * cols + x) * 3 + c];
      for (let y = 0; y < rows; y++) {
        out[(y * cols + x) * 3 + c] = acc * inv;
        const add = Math.min(rows - 1, y + radius + 1), sub = Math.max(0, y - radius);
        acc += tmp[(add * cols + x) * 3 + c] - tmp[(sub * cols + x) * 3 + c];
      }
    }
  }
  return out;
}

/** 确定性不规则多边形（顶点数 sides、半径扰动 amp），每株形态由 salt 区分。 */
function irregularPoly(
  g: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number,
  sides: number, amp: number, seed: number, salt: number,
): void {
  g.beginPath();
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2 + hash2(seed, salt + k, SEED + 3) * 0.35;
    const r = 1 + (hash2(seed + k, salt, SEED + 17) - 0.5) * 2 * amp;
    const px = cx + Math.cos(a) * rx * r, py = cy + Math.sin(a) * ry * r;
    if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}

/** 一丛弯曲草叶：从根部聚拢、顶端散开并弯向一侧，长短/倾角/受光交错。 */
function grassBlades(
  g: CanvasRenderingContext2D, cx: number, cy: number, blades: number,
  scale: number, seed: number, salt: number,
): void {
  for (let k = 0; k < blades; k++) {
    const h = hash2(seed + k * 3, salt, SEED + 41);
    const h2 = hash2(seed + k * 5, salt + 7, SEED + 53);
    const rootX = cx + (h - 0.5) * 1.8 * scale; // 根部聚拢
    const len = (3.6 + h2 * 4.0) * scale;      // 细长
    const lean = (hash2(seed + k, salt + 19, SEED + 67) - 0.42) * 5.0 * scale; // 顶端散开并弯垂
    const tipX = rootX + lean, tipY = cy - len;
    // 西北受光叶偏亮黄绿，东南背光叶偏深绿（细笔触、半透明，融入草地不显像素点）
    g.strokeStyle = h2 > 0.62 ? '#a2cc7499' : h2 > 0.3 ? '#62985699' : '#3d6c4499';
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(rootX, cy + 1.2 * scale);
    g.quadraticCurveTo(rootX + lean * 0.15, cy - len * 0.62, tipX, tipY);
    g.stroke();
  }
}

/** Paint real tiles + props onto an offscreen canvas; caller turns it into a Pixi texture. */
export function paintHulunbuirGround(): HTMLCanvasElement {
  const data = HULUNBUIR_RAW;
  const tiles = hulunbuirTiles();
  const { cols, rows } = data;
  const N = cols * rows;
  const cv = document.createElement('canvas');
  cv.width = cols * HS; cv.height = rows * HS;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(cv.width, cv.height);
  const px = img.data;
  const macro = new ValueNoise(SEED);
  const detail = new ValueNoise(SEED + 101);
  const waterDist = distanceTo(tiles, cols, rows, 0); // 距水（湿度/浅滩）
  // 草群落锚定场：石头旁 / 灌木与树根部 / 河岸聚拢，开阔处留干净给动物站位与点选
  const anchor = new Float32Array(N);
  for (const [kind, px, py] of data.props) {
    if (kind !== 'rock' && kind !== 'bush' && kind !== 'tree') continue;
    const w = kind === 'rock' ? 0.55 : 0.42;
    for (let dy = -2; dy <= 2; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= rows) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const nx = px + dx;
        if (nx < 0 || nx >= cols) continue;
        const d = Math.hypot(dx, dy);
        if (d > 2.4) continue;
        anchor[ny * cols + nx] += w * (1 - d / 2.4);
      }
    }
  }

  // ---- tile 级预计算：高程场、晕渲明暗、色温、域扭曲、生态密度 ----
  const height = new Float32Array(N);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const t = tiles[i];
      const hill = (macro.fbm(x * 0.022, y * 0.022, 3) + 0.4) * 0.42
        + macro.fbm(x * 0.07 + 31, y * 0.07 - 17, 2) * 0.12;
      height[i] = t === 0 ? 0 : HEIGHT_BY_TYPE[t] + hill;
    }
  }
  const shade = new Float32Array(N);
  const base = new Float32Array(N * 3);
  const warpX = new Float32Array(N), warpY = new Float32Array(N);
  const bump = new Float32Array(N);
  const density = new Float32Array(N);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const t = tiles[i];
      // Hillshade：中心差分求坡度，归一化法线与光源点积 → 明暗系数
      const hL = height[y * cols + Math.max(0, x - 1)], hR = height[y * cols + Math.min(cols - 1, x + 1)];
      const hU = height[Math.max(0, y - 1) * cols + x], hD = height[Math.min(rows - 1, y + 1) * cols + x];
      const gx = (hR - hL) * 2.2, gy = (hD - hU) * 2.2;
      const lit = hillshade(gx, gy, LIGHT.x, LIGHT.y, LIGHT.z);
      const undulation = macro.fbm(x * 0.018 + 5, y * 0.018 - 9, 3); // 大块面地貌起伏
      const relief = (lit - 0.58) * 0.7 + undulation * 0.5; // >0 受光坡、<0 背光洼地
      shade[i] = t === 0 ? 1 : 0.96 + relief * 0.4; // 柔和地形明暗

      const c = BASE[t] || BASE[2];
      const m = macro.fbm(x * 0.045, y * 0.045, 3);
      const m2 = macro.fbm(x * 0.13 + 37, y * 0.13 - 19, 2);
      const warm = t === 2 || t === 3 ? m * 12 : m * 7;
      const light = m * 9 + m2 * 5;
      // 大块面色温：受光坡偏暖黄绿（抬红压蓝），背光洼地偏冷灰绿（压红抬蓝）
      const tint = t === 0 ? 0 : relief * 30;
      const b3 = i * 3;
      base[b3] = c[0] + light + warm + tint * 1.15;
      base[b3 + 1] = c[1] + light + warm * 0.4 + tint * 0.5;
      base[b3 + 2] = c[2] + light - warm * 0.5 - tint * 0.75;

      warpX[i] = detail.fbm(x * 0.22, y * 0.22, 2) * 0.42;
      warpY[i] = detail.fbm(x * 0.22 + 11, y * 0.22 + 7, 2) * 0.42;
      bump[i] = detail.fbm(x * 0.5 + 23, y * 0.5 + 5, 2) * 9;
      // 生态密度：近水湿润 + 低频斑块 + 道具根部锚定，决定植被成簇概率与裸土
      const moisture = 1 - smoothstep(0, 7, waterDist[i]);
      const patch = detail.fbm(x * 0.09 + 71, y * 0.09 + 13, 2);
      const bankGrass = (1 - smoothstep(1, 3.5, waterDist[i])) * 0.28;
      const a = Math.min(1, anchor[i]);
      density[i] = Math.max(0, Math.min(1, 0.26 + moisture * 0.28 + patch * 0.24 + a * 0.55 + bankGrass));
    }
  }

  // 地表色两遍模糊：岸线连续渐变，消除 tile 台阶
  const smoothed = blurRgb(blurRgb(base, cols, rows, 2), cols, rows, 1);
  base.set(smoothed);
  // 连续水/沙权重场：波纹、深度、湿沙都按连续权重淡入淡出，不硬切出锯齿
  const waterW0 = new Float32Array(N), sandW0 = new Float32Array(N);
  for (let i = 0; i < N; i++) { waterW0[i] = tiles[i] === 0 ? 1 : 0; sandW0[i] = tiles[i] === 1 ? 1 : 0; }
  const waterW = blurScalar(blurScalar(waterW0, cols, rows, 2), cols, rows, 1);
  const sandW = blurScalar(sandW0, cols, rows, 1);
  const shoreRaw = shoreDepth(tiles, cols, rows); // 水格离岸深度（tile 级原值，道具层用）

  // 河道自然化（纯视觉，不改 tile 语义）：低频域扭曲重采样岸线 + 河宽调制 + 弯道深浅调制，
  // 打破规整 V 字折角与等宽，让岸线蜿蜒、宽窄变化，内弯浅滩宽、外弯深槽陡。
  const bilinearAt = (arr: ArrayLike<number>, sx: number, sy: number): number => {
    const cx = Math.max(0, Math.min(cols - 1, sx)), cy = Math.max(0, Math.min(rows - 1, sy));
    const x0 = Math.floor(cx), y0 = Math.floor(cy);
    const x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1);
    const fx = cx - x0, fy = cy - y0;
    return arr[y0 * cols + x0] * (1 - fx) * (1 - fy) + arr[y0 * cols + x1] * fx * (1 - fy)
      + arr[y1 * cols + x0] * (1 - fx) * fy + arr[y1 * cols + x1] * fx * fy;
  };
  const waterWarped = new Float32Array(N), shoreField = new Float32Array(N), bendField = new Float32Array(N);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      // 岸线蜿蜒位移：中频小湾小岬（±2.4）+ 低频大弯（±1.8），tile 单位
      const sx = x + macro.fbm(x * 0.12 + 3.7, y * 0.12 - 1.9, 3) * 2.4 + macro.fbm(x * 0.05 - 6.1, y * 0.05 + 4.3, 2) * 1.8;
      const sy = y + macro.fbm(x * 0.12 - 6.1, y * 0.12 + 4.3, 3) * 2.4 + macro.fbm(x * 0.05 + 3.7, y * 0.05 - 1.9, 2) * 1.8;
      // 宽度调制：沿河低频噪声让河宽时宽时窄
      const wMod = macro.fbm(x * 0.09 + 11, y * 0.09 - 5, 2) * 0.3;
      waterWarped[i] = Math.max(0, Math.min(1, bilinearAt(waterW, sx, sy) + wMod));
      shoreField[i] = bilinearAt(shoreRaw, sx, sy); // 离岸深度随岸线同步扭曲
      bendField[i] = macro.fbm(x * 0.08 - 8, y * 0.08 + 12, 2); // 弯道：>0 内弯浅滩宽、<0 外弯陡
    }
  }
  waterW.set(waterWarped);
  // 岸壁受光系数：waterW 梯度指向水面，与光源点积 <0 = 背光坎（暗崖），>0 = 受光滩（亮坡）
  const bankLit = new Float32Array(N);
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      const gx = waterW[i + 1] - waterW[i - 1];
      const gy = waterW[i + cols] - waterW[i - cols];
      const m = Math.hypot(gx, gy);
      bankLit[i] = m > 1e-4 ? (gx * LIGHT.x + gy * LIGHT.y) / m : 0;
    }
  }

  // ---- 像素级离岸深度场（半分辨率 chamfer 距离变换 → 双线性上采样）----
  // 连续深度梯度：岸线处 depth→0（清澈透底见河床），向河心单调加深（清冷深蓝绿），不再依赖 tile 级台阶。
  const DS = HS >> 1; // 半分辨率：4 像素/格
  const dw = cols * DS, dh = rows * DS;
  const waterMask = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      waterMask[y * dw + x] = bilinearAt(waterW, (x + 0.5) / DS, (y + 0.5) / DS) > 0.5 ? 1 : 0;
    }
  }
  const distPx = new Float32Array(dw * dh);
  for (let i = 0; i < distPx.length; i++) distPx[i] = waterMask[i] ? 1e6 : 0;
  const D1 = 1, D2 = Math.SQRT2;
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const i = y * dw + x;
      if (!waterMask[i]) continue;
      let d = distPx[i];
      if (x > 0) d = Math.min(d, distPx[i - 1] + D1);
      if (y > 0) {
        d = Math.min(d, distPx[i - dw] + D1);
        if (x > 0) d = Math.min(d, distPx[i - dw - 1] + D2);
        if (x < dw - 1) d = Math.min(d, distPx[i - dw + 1] + D2);
      }
      distPx[i] = d;
    }
  }
  for (let y = dh - 1; y >= 0; y--) {
    for (let x = dw - 1; x >= 0; x--) {
      const i = y * dw + x;
      if (!waterMask[i]) continue;
      let d = distPx[i];
      if (x < dw - 1) d = Math.min(d, distPx[i + 1] + D1);
      if (y < dh - 1) {
        d = Math.min(d, distPx[i + dw] + D1);
        if (x < dw - 1) d = Math.min(d, distPx[i + dw + 1] + D2);
        if (x > 0) d = Math.min(d, distPx[i + dw - 1] + D2);
      }
      distPx[i] = d;
    }
  }
  for (let i = 0; i < distPx.length; i++) distPx[i] = Math.min(8, distPx[i] / DS); // 换成 tile 单位（封顶 8 tile）
  const depthAtPx = (pxx: number, pyy: number): number => {
    const sx = Math.max(0, Math.min(dw - 1.001, (pxx / HS) * DS - 0.5));
    const sy = Math.max(0, Math.min(dh - 1.001, (pyy / HS) * DS - 0.5));
    const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
    const i = y0 * dw + x0;
    return distPx[i] * (1 - fx) * (1 - fy) + distPx[i + 1] * fx * (1 - fy)
      + distPx[i + dw] * (1 - fx) * fy + distPx[i + dw + 1] * fx * fy;
  };

  const sampleBase = (tx: number, ty: number, out: number[]): void => {
    const cx = Math.max(0, Math.min(cols - 1, tx));
    const cy = Math.max(0, Math.min(rows - 1, ty));
    const x0 = Math.floor(cx), y0 = Math.floor(cy);
    const x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1);
    const fx = cx - x0, fy = cy - y0;
    const i00 = (y0 * cols + x0) * 3, i10 = (y0 * cols + x1) * 3;
    const i01 = (y1 * cols + x0) * 3, i11 = (y1 * cols + x1) * 3;
    for (let c = 0; c < 3; c++) {
      const top = base[i00 + c] + (base[i10 + c] - base[i00 + c]) * fx;
      const bot = base[i01 + c] + (base[i11 + c] - base[i01 + c]) * fx;
      out[c] = top + (bot - top) * fy;
    }
  };

  const cA = [0, 0, 0], cB = [0, 0, 0];
  const W = cv.width;
  for (let py = 0; py < cv.height; py++) {
    const ty = py / HS;
    const by = Math.max(0, Math.min(rows - 1, ty | 0));
    const byi = Math.min(rows - 1, by + 1);
    const bfy = ty - by;
    for (let pxx = 0; pxx < W; pxx++) {
      const tx = pxx / HS;
      const bx = Math.max(0, Math.min(cols - 1, tx | 0));
      const bxi = Math.min(cols - 1, bx + 1);
      const bfx = tx - bx;
      const bi = by * cols + bx, biR = by * cols + bxi;
      const biD = byi * cols + bx, biDR = byi * cols + bxi;
      // 内联双线性插值（避免每像素闭包）：top/bot 权重固定，复用于所有 tile 级场
      const w00 = (1 - bfx) * (1 - bfy), w10 = bfx * (1 - bfy);
      const w01 = (1 - bfx) * bfy, w11 = bfx * bfy;
      const F = (arr: ArrayLike<number>): number => arr[bi] * w00 + arr[biR] * w10 + arr[biD] * w01 + arr[biDR] * w11;
      const wx = tx + F(warpX), wy = ty + F(warpY);
      const ix = Math.floor(wx), iy = Math.floor(wy);
      const fx = smoothstep(0.15, 0.85, wx - ix);
      const fy = smoothstep(0.15, 0.85, wy - iy);
      sampleBase(ix, iy, cA); sampleBase(ix + 1, iy, cB);
      const top = mixRgb(cA, cB, fx);
      sampleBase(ix, iy + 1, cA); sampleBase(ix + 1, iy + 1, cB);
      const bot = mixRgb(cA, cB, fx);
      const col = mixRgb(top, bot, fy);

      // 连贯纹理（非电视雪花）：低频斑驳 + 方向性细纹，低幅度细粒
      const grain = F(bump) + detail.sample(pxx * 0.31, py * 0.31) * 5
        + (hash2(pxx, py, SEED) - 0.5) * 4;
      const t = tiles[bi];
      const sh = F(shade);
      let r = col[0] * sh, gg = col[1] * sh, b = col[2] * sh;

      const ww = F(waterW);
      // 岸线微起伏：高频噪声扰动水线，让岸线呈自然不规则的泥沙/碎石浅滩（打破生硬直线边框）
      const shoreN = ww
        + (detail.sample(pxx * 0.085 + 3.1, py * 0.085 - 9.4) - 0.5) * 0.12
        + (detail.sample(pxx * 0.23 - 5.2, py * 0.23 + 6.7) - 0.5) * 0.05;
      const wa = smoothstep(0.4, 0.62, shoreN); // 水面权重（利落但连续的岸线）
      // 岸带：不规则泥沙/碎石浅滩（贴水更窄更深湿），背光侧压暗、受光侧提亮
      const bankRaw = Math.max(0, 4 * shoreN * (1 - shoreN));
      const bank = Math.min(1, bankRaw * bankRaw);
      if (bank > 0.02) {
        const grit = (detail.sample(pxx * 0.26, py * 0.26) - 0.5) * 18; // 平滑颗粒
        const bw = bank * 0.6;
        const wetTone = smoothstep(0.24, 0.5, shoreN);
        // 浅滩泥沙：受光暖沙 → 贴水湿泥（压暗偏深棕）
        const sr = 162 - wetTone * 76, sg = 142 - wetTone * 74, sb = 104 - wetTone * 60;
        r = r * (1 - bw) + (sr + grit) * bw;
        gg = gg * (1 - bw) + (sg + grit * 0.9) * bw;
        b = b * (1 - bw) + (sb + grit * 0.7) * bw;
        const bl = F(bankLit);
        const cliff = Math.max(0, -bl) * bank;
        const litBank = Math.max(0, bl) * bank;
        const dark = 1 - cliff * 0.46;
        r = r * dark + litBank * 12;
        gg = gg * dark + litBank * 9;
        b = b * dark - litBank * 1;
      }
      // 岸边湿润深色泥土带（陆侧）：紧贴水线一圈深湿泥，明显压暗 + 湿润反光（Wetness），向内渐隐
      const landWet = smoothstep(0.16, 0.34, shoreN) * (1 - wa);
      if (landWet > 0.02) {
        const wn = 0.72 + 0.28 * (detail.sample(pxx * 0.07 + 13, py * 0.07 - 7) * 0.5 + 0.5);
        const wt = Math.min(1, landWet * 1.1) * wn;
        const darken = 1 - wt * 0.44;
        r = r * darken + 88 * wt * 0.44;
        gg = gg * darken + 72 * wt * 0.44;
        b = b * darken + 48 * wt * 0.44;
        // 湿润反光：西北受光侧一层柔和湿亮 + 细碎水光点
        const wetLit = Math.max(0, F(bankLit)) * wt;
        const glint = Math.max(0, detail.sample(pxx * 0.21 + 41, py * 0.21 - 23) - 0.58) * 2.2;
        const sheen = wetLit * (12 + glint * 18);
        r += sheen; gg += sheen * 1.02; b += sheen * 1.05;
      }
      // 水体：清澈透底（浅水见黄褐河沙/卵石/焦散）→ 随深度吸收过渡到清冷深蓝绿 + Fresnel 冷光反射
      if (wa > 0.01) {
        const depth = depthAtPx(pxx, py); // 离岸深度（tile 单位，岸线→0，河心可达 3–8）
        // ---- 河床：黄褐河沙 + 大块水底阴影 + 细碎焦散光斑 ----
        const sandN = detail.sample(pxx * 0.05 + 3, py * 0.05 - 7) * 0.5 + 0.5;
        const sandN2 = detail.sample(pxx * 0.17 - 11, py * 0.17 + 5) * 0.5 + 0.5;
        let br = 206 + sandN * 24 + sandN2 * 14;
        let bg = 182 + sandN * 20 + sandN2 * 11;
        let bb = 128 + sandN * 14 + sandN2 * 8;
        const bedSh = detail.sample(pxx * 0.032 + 19, py * 0.032 + 11) * 0.5 + 0.5;
        const bs = 0.78 + bedSh * 0.3; // 水底阴影（河床起伏/石影，柔和暗块）
        br *= bs; bg *= bs; bb *= bs;
        const c1 = detail.sample(pxx * 0.12 + 31 + Math.sin(py * 0.055) * 2.4, py * 0.1 - 17);
        const c2 = detail.sample(pxx * 0.1 - 13, py * 0.13 + 23 + Math.cos(pxx * 0.05) * 2.2);
        const caust = Math.max(0, 1 - Math.abs(c1 + c2) * 2.6);
        const caustW = caust * caust * smoothstep(0.02, 0.2, depth) * (1 - smoothstep(0.55, 1.5, depth));
        br += caustW * 70; bg += caustW * 66; bb += caustW * 50;
        // ---- 水体吸收/散射：浅水清透见河床，向河心逐渐吸收过渡到清冷深蓝绿 ----
        const absorb = 1 - Math.exp(-depth * 1.08);
        const deepT = smoothstep(0.5, 2.2, depth);
        const wr0 = 52 - deepT * 36, wg0 = 134 - deepT * 64, wb0 = 136 - deepT * 34; // 中水青绿 → 河心深蓝绿
        let wr = br * (1 - absorb) + wr0 * absorb;
        let wg = bg * (1 - absorb) + wg0 * absorb;
        let wb = bb * (1 - absorb) + wb0 * absorb;
        // ---- Fresnel 天空冷光反射：中深水区柔和半透明冷光，浅水保持清澈透底 ----
        const skyN = detail.sample(pxx * 0.03 + 7, py * 0.045 + 2) * 0.5 + 0.5;
        const fres = smoothstep(0.6, 1.8, depth) * (0.10 + 0.20 * skyN) * (1 - smoothstep(2.0, 3.4, depth) * 0.22);
        wr = wr * (1 - fres) + 176 * fres;
        wg = wg * (1 - fres) + 206 * fres;
        wb = wb * (1 - fres) + 218 * fres;
        // 极淡水面波纹（细碎亮暗，不盖过水底细节）
        const wave = Math.sin(pxx * 0.3 + detail.sample(pxx * 0.04, py * 0.075) * 5.5 + py * 0.1) * 0.6
          + Math.sin(py * 0.24 - detail.sample(pxx * 0.055 + 9, py * 0.04) * 4 + pxx * 0.045) * 0.4;
        wr += wave * 3.5 * wa; wg += wave * 5 * wa; wb += wave * 6.5 * wa;
        // 贴岸极细白沫（只在最靠岸的浅水线，断续）
        const foam = (1 - smoothstep(0.02, 0.12, depth)) * smoothstep(0.55, 1, wave) * wa * 16;
        wr += foam; wg += foam; wb += foam * 0.9;
        r = r * (1 - wa) + wr * wa;
        gg = gg * (1 - wa) + wg * wa;
        b = b * (1 - wa) + wb * wa;
      } else {
        // 沙地湿润：按连续权重淡入淡出（不再用 tile 阈值硬切，消除阶梯块）
        const sw = smoothstep(0.2, 0.8, F(sandW));
        if (sw > 0.01) {
          const d = F(waterDist); // 距水距离（双线性平滑）
          const wet = (1 - smoothstep(0.3, 2.4, d)) * 0.26 * sw;
          r = r * (1 - wet) + 98 * wet;
          gg = gg * (1 - wet) + 84 * wet;
          b = b * (1 - wet) + 60 * wet;
          r += grain * 0.6 * sw; gg += grain * 0.55 * sw; b += grain * 0.45 * sw;
        }
        if (t === 2 || t === 3 || t === 4) {
          // 低密度区透出暖土色（裸土斑块），打破整片纯绿
          const bare = (1 - smoothstep(0.22, 0.55, F(density))) * (t === 4 ? 0.12 : 0.3);
          r = r * (1 - bare) + 150 * bare;
          gg = gg * (1 - bare) + 132 * bare;
          b = b * (1 - bare) + 96 * bare;
          r += grain * 0.75; gg += grain; b += grain * 0.5;
        } else {
          r += grain * 0.5 * (1 - sw * 0.4); gg += grain * 0.5 * (1 - sw * 0.4); b += grain * 0.5 * (1 - sw * 0.4);
        }
      }

      const o = (py * W + pxx) * 4;
      px[o] = r < 0 ? 0 : r > 255 ? 255 : r;
      px[o + 1] = gg < 0 ? 0 : gg > 255 ? 255 : gg;
      px[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      px[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  // ---- 浅水透底层：水下圆润鹅卵石（随深度隐没、偏水色）+ 水草 + 湿滩碎石 ----
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      const wwT = waterW[i];
      const seed = x * 131 + y * 977;
      const dC = depthAtPx(x * HS + HS * 0.5, y * HS + HS * 0.5);
      if (wwT >= 0.5 && dC <= 1.7) {
        // 水下鹅卵石：圆润椭圆 + 东南水底石影 + 西北高光；颜色随水深偏向水色（浸没感），深水隐没
        const n = 1 + ((hash2(x, y, SEED + 211) * 3) | 0);
        for (let k = 0; k < n; k++) {
          const h1 = hash2(seed + k, 3, SEED + 223), h2 = hash2(seed + k, 7, SEED + 227);
          const cx = (x + 0.1 + h1 * 0.8) * HS, cy = (y + 0.1 + h2 * 0.8) * HS;
          const dep = depthAtPx(cx, cy);
          if (dep > 1.55) continue;
          const vv = Math.exp(-dep * 1.25);
          const big = hash2(seed + k, 5, SEED + 225) > 0.82 ? 1.5 : 1;
          const rr = (1.05 + hash2(seed + k, 11, SEED + 229) * 1.85) * big;
          const alpha = Math.min(1, vv * (0.74 + 0.26 * hash2(seed + k, 13, SEED + 233)));
          const tone = hash2(seed + k, 17, SEED + 239);
          const mixW = Math.min(0.62, dep * 0.46); // 越深越偏青蓝水色
          const pr = ((128 + tone * 46) * (1 - mixW) + 46 * mixW) | 0;
          const pg = ((124 + tone * 40) * (1 - mixW) + 104 * mixW) | 0;
          const pb = ((108 + tone * 32) * (1 - mixW) + 112 * mixW) | 0;
          g.fillStyle = `rgba(32,50,48,${(alpha * 0.55).toFixed(3)})`;
          g.beginPath(); g.ellipse(cx + 0.55, cy + 0.55, rr * 1.06, rr * 0.74, 0.3, 0, Math.PI * 2); g.fill();
          g.fillStyle = `rgba(${pr},${pg},${pb},${alpha.toFixed(3)})`;
          g.beginPath(); g.ellipse(cx, cy, rr * 0.9, rr * 0.62, 0.3, 0, Math.PI * 2); g.fill();
          g.fillStyle = `rgba(212,220,206,${(alpha * 0.32).toFixed(3)})`;
          g.beginPath(); g.ellipse(cx - rr * 0.28, cy - rr * 0.22, rr * 0.3, rr * 0.18, 0.3, 0, Math.PI * 2); g.fill();
        }
        // 水草：浅水靠岸处成小簇，细长弯曲、水下偏青、随水流微倾
        if (dC < 0.8 && hash2(x, y, SEED + 241) < 0.42) {
          const vis = Math.exp(-dC * 2.2);
          const blades = 2 + ((hash2(x, y, SEED + 251) * 3) | 0);
          const bx = (x + 0.2 + hash2(x, y, SEED + 257) * 0.6) * HS;
          const by = (y + 0.35 + hash2(x, y, SEED + 263) * 0.5) * HS;
          for (let k = 0; k < blades; k++) {
            const hh = hash2(seed + k, 19, SEED + 269);
            const len = (2.8 + hh * 4.6) * (0.6 + dC * 0.5);
            const lean = (hash2(seed + k, 23, SEED + 271) - 0.35) * 4.0;
            const a = Math.min(0.62, (0.22 + 0.26 * vis) * (0.6 + 0.5 * hh));
            g.strokeStyle = `rgba(${(58 + hh * 34) | 0},${(112 + hh * 42) | 0},${(88 + hh * 24) | 0},${a.toFixed(3)})`;
            g.lineWidth = 0.8;
            g.beginPath();
            g.moveTo(bx + (hh - 0.5) * 1.6, by);
            g.quadraticCurveTo(bx + lean * 0.25, by - len * 0.6, bx + lean, by - len);
            g.stroke();
          }
        }
      } else if (wwT > 0.08 && wwT < 0.62) {
        // 湿滩碎石：贴水线泥沙里散布细碎砾石（明显压暗 + 湿润高光）
        const gn = 1 + ((hash2(x, y, SEED + 283) * 3) | 0);
        for (let k = 0; k < gn; k++) {
          const h1 = hash2(seed + k, 29, SEED + 287), h2 = hash2(seed + k, 31, SEED + 293);
          const cx = (x + 0.08 + h1 * 0.84) * HS, cy = (y + 0.08 + h2 * 0.84) * HS;
          if (depthAtPx(cx, cy) > 0.4) continue; // 只落在贴水线的浅滩
          const rr = 0.6 + hash2(seed + k, 37, SEED + 297) * 1.15;
          const tone = hash2(seed + k, 41, SEED + 301);
          const a = 0.45 + 0.3 * hash2(seed + k, 43, SEED + 307);
          g.fillStyle = `rgba(${(96 + tone * 40) | 0},${(88 + tone * 34) | 0},${(76 + tone * 28) | 0},${a.toFixed(3)})`;
          g.beginPath(); g.ellipse(cx, cy, rr, rr * 0.68, 0.3, 0, Math.PI * 2); g.fill();
          g.fillStyle = `rgba(200,212,204,${(a * 0.55).toFixed(3)})`;
          g.beginPath(); g.ellipse(cx - rr * 0.25, cy - rr * 0.25, rr * 0.34, rr * 0.2, 0.3, 0, Math.PI * 2); g.fill();
        }
      }
    }
  }

  // ---- 生态分布：Worley 簇 + 密度场驱动的程序化草簇/花簇（成片成团，非均匀撒点） ----
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      const t = tiles[i];
      if (t !== 2 && t !== 3 && t !== 4) continue;
      const d = density[i];
      const cluster = 1 - smoothstep(0.12, 0.58, worley(x * 0.34, y * 0.34, SEED + 31));
      const p = d * cluster;
      if (p < 0.28) continue;
      const cx = x * HS + HS * 0.5, cy = y * HS + HS * 0.5;
      grassBlades(g, cx, cy, 3 + ((p * 4) | 0), 0.72, x * 13 + y, 101);
      if (p > 0.62 && hash2(x, y, SEED + 77) < 0.16) {
        g.fillStyle = hash2(x, y, SEED + 88) < 0.5 ? '#f0dc7888' : '#e6c9d888';
        g.fillRect(cx - 0.5, cy - 2, 1.5, 1.5);
      }
    }
  }

  // ---- 道具层：统一西北光源（高光在西北、长影落东南），按密度场疏密筛选 ----
  const props = data.props.slice().sort((a, b) => a[2] - b[2] || a[1] - b[1]);
  for (const [kind, ppx, ppy, variant] of props) {
    const i = ppy * cols + ppx;
    if (i < 0 || i >= N) continue;
    if (kind === 'tuft' || kind === 'flower') {
      const clump = 1 - smoothstep(0.12, 0.52, worley(ppx * 0.34, ppy * 0.34, SEED + 31));
      if (density[i] * clump < (kind === 'flower' ? 0.42 : 0.3)) continue;
    }
    const cx = ppx * HS + HS * 0.5, cy = ppy * HS + HS * 0.42;
    const jitter = (hash2(ppx, ppy, SEED + 7) - 0.5) * 2;
    if (kind === 'tree') {
      const ts = ppx * 41 + ppy * 23;
      const th = 0.86 + hash2(ts, 1, SEED + 71) * 0.42; // 树高/冠幅随机
      const trunkH = (7.0 + hash2(ts, 2, SEED + 75) * 2.6) * th;
      // 林下光斑：树冠遮蔽在地面留下的斑驳暗影（比纯接触影更大更淡、带碎斑）
      g.fillStyle = '#1c332055'; g.beginPath(); g.ellipse(cx + 1.6, cy + 3.4 * th, 9.5 * th, 3.4 * th, 0.3, 0, Math.PI * 2); g.fill();
      for (let k = 0; k < 3; k++) {
        const dxk = (hash2(ts, k + 80, SEED + 103) - 0.5) * 11 * th;
        const dyk = (hash2(ts, k + 90, SEED + 107) - 0.5) * 5 * th;
        g.fillStyle = '#1a302044';
        g.beginPath(); g.ellipse(cx + dxk, cy + 3.2 * th + dyk, 2.6 * th, 1.2 * th, 0.4, 0, Math.PI * 2); g.fill();
      }
      // 接触影（贴地、淡）
      g.fillStyle = '#1a302077'; g.beginPath(); g.ellipse(cx + 2.6, cy + 4.2 * th, 7.4 * th, 2.6 * th, 0.32, 0, Math.PI * 2); g.fill();
      // 树干：主干 + 西北侧高光条 + 东南暗边
      g.fillStyle = '#41331f'; g.fillRect(cx - 1.4 * th, cy - trunkH, 2.8 * th, trunkH + 1.5);
      g.fillStyle = '#5c4830'; g.fillRect(cx - 1.4 * th, cy - trunkH, 1.1 * th, trunkH + 1.5);
      g.fillStyle = '#2c2114'; g.fillRect(cx + 0.5 * th, cy - trunkH, 0.9 * th, trunkH + 1.5);
      // 树冠：多层参差叶团（与灌木同一套语言），西北受光 / 东南背光
      const lobes = 8 + ((hash2(ts, 3, SEED + 73) * 5) | 0);
      const crownR = 7.2 * th;
      const crownY = cy - trunkH - crownR * 0.42;
      for (let k = 0; k < lobes; k++) {
        const a = (k / lobes) * Math.PI * 2 + hash2(ts, k, SEED + 79) * 0.7;
        const rad = 1.5 + hash2(ts + k, 5, SEED + 83) * 3.4;
        const lx = cx + jitter * 0.5 + Math.cos(a) * rad * 1.25;
        const ly = crownY + Math.sin(a) * rad * 0.82;
        const r = (1.9 + hash2(ts + k, 9, SEED + 89) * 2.3) * th;
        // 相对光源（西北）受光判定
        const lit = (cx - lx) * 0.42 + (crownY - ly) * 0.58;
        g.fillStyle = lit > 1.5 ? '#79b463' : lit > 0.1 ? '#548f4c' : lit > -1.4 ? '#2f5c3d' : '#1d3d2b';
        irregularPoly(g, lx, ly, r, r * 0.86, 7, 0.3, ts + k, 11);
        g.fill();
      }
      // 冠顶受光高光碎点
      for (let k = 0; k < 4; k++) {
        const hx = cx - 2.2 + (hash2(ts, k + 60, SEED + 97) - 0.5) * 6 * th;
        const hy = crownY - 1.8 + (hash2(ts, k + 70, SEED + 101) - 0.5) * 4 * th;
        g.fillStyle = '#9bc97dcc'; g.fillRect(hx, hy, 1.2, 1);
      }
    } else if (kind === 'bush') {
      // 参差叶团簇：多个大小不一的小叶团按西北光源分亮暗，边缘不规则，底部接触阴影
      const s = ppx * 31 + ppy * 17;
      g.fillStyle = '#24402b66'; g.beginPath(); g.ellipse(cx + 1.8, cy + 3.2, 5.2, 2.0, 0.3, 0, Math.PI * 2); g.fill();
      const lobes = 6 + ((hash2(s, 3, SEED + 21) * 4) | 0);
      for (let k = 0; k < lobes; k++) {
        const a = (k / lobes) * Math.PI * 2 + hash2(s, k, SEED + 23) * 0.6;
        const rad = 1.6 + hash2(s + k, 5, SEED + 29) * 3.0;
        const lx = cx + Math.cos(a) * rad * 1.15, ly = cy + Math.sin(a) * rad * 0.72 - 0.8;
        const r = 2.0 + hash2(s + k, 9, SEED + 31) * 1.8;
        // 西北（lx<cx, ly<cy）受光亮，东南背光暗
        const lit = (cx - lx) * 0.4 + (cy - ly) * 0.6;
        g.fillStyle = lit > 1.4 ? '#6da359' : lit > -0.4 ? '#4d854b' : '#2f5c3c';
        irregularPoly(g, lx, ly, r, r * 0.82, 7, 0.28, s + k, 7);
        g.fill();
      }
      // 叶面高光碎点
      for (let k = 0; k < 3; k++) {
        const hx = cx - 1.5 + (hash2(s, k + 40, SEED + 37) - 0.5) * 5;
        const hy = cy - 1.5 + (hash2(s, k + 50, SEED + 41) - 0.5) * 3;
        g.fillStyle = '#8fbe74bb'; g.fillRect(hx, hy, 1.2, 1);
      }
    } else if (kind === 'rock') {
      // 不规则棱角石块：受光面（西北）/背光面（东南）+ 棱线 + 接触影 + 伴生碎石
      const s = ppx * 29 + ppy * 13;
      const sz = 0.75 + hash2(s, 1, SEED + 61) * 0.7;
      const rx = 4.2 * sz, ry = 3.0 * sz;
      g.fillStyle = '#34332c99'; g.beginPath(); g.ellipse(cx + 2.2 * sz, cy + 2.6 * sz, rx * 1.05, ry * 0.62, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = variant % 2 ? '#7d7a71' : '#8f8a7f';
      irregularPoly(g, cx, cy, rx, ry, 7 + ((hash2(s, 2, SEED + 63) * 3) | 0), 0.26, s, 3); g.fill();
      // 东南背光面
      g.fillStyle = '#5f5c54';
      g.beginPath();
      g.moveTo(cx + rx * 0.9, cy - ry * 0.2);
      g.lineTo(cx + rx * 0.4, cy + ry * 0.85);
      g.lineTo(cx - rx * 0.35, cy + ry * 0.8);
      g.lineTo(cx - rx * 0.1, cy - ry * 0.15);
      g.closePath(); g.fill();
      // 西北受光面 + 顶棱
      g.fillStyle = '#b9b3a4';
      g.beginPath();
      g.moveTo(cx - rx * 0.85, cy - ry * 0.15);
      g.lineTo(cx - rx * 0.3, cy - ry * 0.8);
      g.lineTo(cx + rx * 0.2, cy - ry * 0.5);
      g.lineTo(cx - rx * 0.1, cy - ry * 0.1);
      g.closePath(); g.fill();
      g.strokeStyle = '#d2cbb9aa'; g.lineWidth = 0.7;
      g.beginPath(); g.moveTo(cx - rx * 0.3, cy - ry * 0.8); g.lineTo(cx - rx * 0.1, cy - ry * 0.1); g.stroke();
      // 小伴生石
      if (hash2(s, 7, SEED + 67) < 0.45) {
        g.fillStyle = '#8b877c';
        irregularPoly(g, cx + rx * 1.1, cy + ry * 0.5, 1.7 * sz, 1.2 * sz, 6, 0.25, s + 9, 11); g.fill();
      }
      // 近水石块：底部湿边明显压暗 + 西北受光面湿亮反光
      if (waterDist[i] <= 2) {
        g.fillStyle = 'rgba(44,38,28,0.46)';
        g.beginPath(); g.ellipse(cx, cy + ry * 0.62, rx * 0.98, ry * 0.36, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(228,234,226,0.42)';
        g.beginPath(); g.ellipse(cx - rx * 0.4, cy - ry * 0.48, rx * 0.32, ry * 0.16, -0.3, 0, Math.PI * 2); g.fill();
      }
    } else if (kind === 'tuft') {
      grassBlades(g, cx, cy, 5 + ((hash2(ppx, ppy, SEED + 71) * 4) | 0), 0.95, ppx * 19 + ppy, 13);
    } else if (kind === 'flower') {
      g.fillStyle = '#5b8c4c'; g.fillRect(cx, cy - 1, 1.4, 4);
      g.fillStyle = variant % 3 === 0 ? '#f4dd70' : variant % 3 === 1 ? '#efe2d6' : '#e08fae';
      g.beginPath(); g.arc(cx + 0.6, cy - 3, 1.6, 0, Math.PI * 2); g.fill();
    }
  }

  // ---- 岸边咬合：芦苇簇 + 半浸石，把草地—岸边—水面三个面接在一起 ----
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      const t = tiles[i];
      const h = hash2(x, y, SEED + 211);
      const cx = x * HS + HS * 0.5, cy = y * HS + HS * 0.5;
      const s = x * 37 + y * 19;
      // 半浸石：浅水（离岸 1–2 格），水下影 + 顶受光 + 迎水侧极细断续白沫（折射波纹由渲染层动态叠加）
      if (t === 0 && shoreRaw[i] >= 1 && shoreRaw[i] <= 2 && h < 0.055) {
        const sz = 1.9 + hash2(s, 2, SEED + 213) * 1.7;
        g.fillStyle = '#12384799'; g.beginPath(); g.ellipse(cx + 1.2, cy + 1.6, sz * 1.2, sz * 0.72, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#8d8a7e'; irregularPoly(g, cx, cy, sz, sz * 0.72, 7, 0.26, s, 3); g.fill();
        g.fillStyle = '#5c5d55'; g.beginPath(); g.ellipse(cx + sz * 0.32, cy + sz * 0.24, sz * 0.48, sz * 0.34, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#c4bead'; g.beginPath(); g.ellipse(cx - sz * 0.3, cy - sz * 0.3, sz * 0.36, sz * 0.22, -0.3, 0, Math.PI * 2); g.fill();
        // 迎水侧极细断续白沫：两段短弧，避免整圈「纽扣/圆环」
        g.strokeStyle = 'rgba(236,248,246,0.62)'; g.lineWidth = 0.55;
        const a0 = hash2(s, 13, SEED + 229) * Math.PI * 2;
        g.beginPath(); g.ellipse(cx, cy + 0.5, sz * 1.28, sz * 0.82, 0, a0, a0 + 0.8); g.stroke();
        g.beginPath(); g.ellipse(cx, cy + 0.5, sz * 1.28, sz * 0.82, 0, a0 + 2.3, a0 + 2.85); g.stroke();
        // 白沫碎点（1–2 点）
        g.fillStyle = 'rgba(240,250,248,0.42)';
        const ak = a0 + 0.35;
        g.beginPath(); g.ellipse(cx + Math.cos(ak) * sz * 1.28, cy + 0.5 + Math.sin(ak) * sz * 0.82, 0.55, 0.4, 0, 0, Math.PI * 2); g.fill();
      }
      // 芦苇簇：紧邻水的陆地（水距 1–2 格），成小簇、参差弯垂、朝水面微倾
      if (t !== 0 && t !== 5 && waterDist[i] >= 1 && waterDist[i] <= 2 && h > 0.76) {
        const leanX = (waterW[i + 1] - waterW[i - 1]) * 7;
        const stalks = 2 + ((hash2(s, 5, SEED + 217) * 3) | 0);
        g.fillStyle = '#1d332244'; g.beginPath(); g.ellipse(cx + 1, cy + 1, 2.6, 1.0, 0.3, 0, Math.PI * 2); g.fill();
        // 芦苇根部贴水侧：极细白沫短弧（断续、不闭合）
        const gx = (waterW[i + 1] - waterW[i - 1]), gy = (waterW[i + cols] - waterW[i - cols]);
        const gl = Math.hypot(gx, gy) || 1;
        const wx = cx + (gx / gl) * 3.2, wy = cy + 1.6 + (gy / gl) * 2.6;
        g.strokeStyle = 'rgba(238,249,247,0.42)'; g.lineWidth = 0.55;
        g.beginPath(); g.ellipse(wx, wy, 2.5, 1.05, 0.2, 0.3, 1.9); g.stroke();
        for (let k = 0; k < stalks; k++) {
          const rx = cx + (hash2(s + k, 7, SEED + 221) - 0.5) * 3.2;
          const len = 4.5 + hash2(s + k, 9, SEED + 223) * 5.5;
          const lean = (hash2(s + k, 11, SEED + 227) - 0.5) * 3.0 + leanX;
          g.strokeStyle = k % 2 ? '#6d9652' : '#4a7544';
          g.lineWidth = 0.85;
          g.beginPath(); g.moveTo(rx, cy + 1); g.quadraticCurveTo(rx + lean * 0.3, cy - len * 0.55, rx + lean, cy - len); g.stroke();
          if (k === 0 && hash2(s, 15, SEED + 231) < 0.55) {
            g.fillStyle = '#755f3c'; g.fillRect(rx + lean - 0.5, cy - len - 1.2, 1.1, 1.8);
          }
        }
      }
    }
  }
  // 细腻博物学插画质感：不做色阶量化/抖动，保留连续渐变与柔和笔触，与猞猁 2× 细像素半写实路线一致
  return cv;
}
