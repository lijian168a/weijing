/**
 * Tile world + A* pathfinding.
 *
 * A*: Hart, Nilsson & Raphael (1968), "A Formal Basis for the Heuristic
 * Determination of Minimum Cost Paths" — DOI 10.1109/TSSC.1968.300136.
 */

export interface Point {
  x: number;
  y: number;
}

export interface TerrainSpec {
  cols: number;
  rows: number;
  pond: { cx: number; cy: number; rx: number; ry: number };
  /** Cover patches (old zone.cover equivalent): rectangles in tile coordinates [x0,y0,x1,y1] inclusive. */
  cover?: Array<[number, number, number, number]>;
  /**
   * Optional real map tiles (old TILE: 0 water, 1 sand, 2 grass, 3 meadow, 4 forest, 5 ash).
   * When present: water is unwalkable, forest is cover, and waterEdgePoint() uses real banks.
   */
  tiles?: Uint8Array;
}

export interface Terrain extends TerrainSpec {
  /** true when the point (in tile units, centre of a tile or arbitrary) is walkable */
  isWalkable(x: number, y: number): boolean;
  isCover(x: number, y: number): boolean;
  nearestWalkable(x: number, y: number): Point;
  /** nearest bank tile (walkable, 4-adjacent to water); null when the terrain has no tile layer */
  waterEdgePoint(x: number, y: number): Point | null;
  findPath(from: Point, to: Point): Point[];
}

const DIRS: Array<[number, number, number]> = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

export function createTerrain(spec: TerrainSpec): Terrain {
  const { cols, rows, pond } = spec;
  const margin = 1.1;
  const cover = spec.cover || [];
  const tiles = spec.tiles;
  const isRealTile = (tx: number, ty: number): number => (tiles && tx >= 0 && ty >= 0 && tx < cols && ty < rows ? tiles[ty * cols + tx] : -1);
  const waterEdges: Point[] = [];
  if (tiles) {
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        if (tiles[y * cols + x] !== 0) continue;
        if (tiles[y * cols + x - 1] !== 0) waterEdges.push({ x: x - 0.5, y: y + 0.5 });
        if (tiles[y * cols + x + 1] !== 0) waterEdges.push({ x: x + 1.5, y: y + 0.5 });
        if (tiles[(y - 1) * cols + x] !== 0) waterEdges.push({ x: x + 0.5, y: y - 0.5 });
        if (tiles[(y + 1) * cols + x] !== 0) waterEdges.push({ x: x + 0.5, y: y + 1.5 });
      }
    }
  }

  function isWalkable(x: number, y: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x < margin || y < margin + 0.8 || x > cols - margin || y > rows - margin) return false;
    if (tiles) return isRealTile(Math.floor(x), Math.floor(y)) !== 0;
    const rx = pond.rx + 0.75;
    const ry = pond.ry + 0.65;
    const dx = (x - pond.cx) / rx;
    const dy = (y - pond.cy) / ry;
    return dx * dx + dy * dy >= 1;
  }

  function tileWalkable(tx: number, ty: number): boolean {
    return isWalkable(tx + 0.5, ty + 0.5);
  }

  function isCover(x: number, y: number): boolean {
    if (tiles && isRealTile(Math.floor(x), Math.floor(y)) === 4) return true;
    if (tiles) {
      // forest cover: any 1.5-tile radius around forest counts (keep cover generous like old zones)
      const cx = Math.floor(x), cy = Math.floor(y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (isRealTile(cx + dx, cy + dy) === 4) return true;
    }
    for (const [x0, y0, x1, y1] of cover) {
      if (x >= x0 && x <= x1 + 1 && y >= y0 && y <= y1 + 1) return true;
    }
    return false;
  }

  function nearestWalkable(x: number, y: number): Point {
    if (isWalkable(x, y)) return { x, y };
    for (let r = 1; r <= 16; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const nx = Math.round(x) + dx;
          const ny = Math.round(y) + dy;
          if (tileWalkable(nx, ny)) return { x: nx + 0.5, y: ny + 0.5 };
        }
      }
    }
    return { x: Math.min(cols - 2, Math.max(2, Math.round(x))), y: Math.min(rows - 2, Math.max(3, Math.round(y))) };
  }

  function waterEdgePoint(x: number, y: number): Point | null {
    if (!waterEdges.length) return null;
    let best: Point | null = null;
    let bd = Infinity;
    for (const p of waterEdges) {
      const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  function key(x: number, y: number): number {
    return y * cols + x;
  }

  function findPath(from: Point, to: Point): Point[] {
    const start = nearestWalkable(from.x, from.y);
    const goal = nearestWalkable(to.x, to.y);
    let sx = Math.floor(start.x);
    let sy = Math.floor(start.y);
    let gx = Math.floor(goal.x);
    let gy = Math.floor(goal.y);
    if (sx === gx && sy === gy) return [{ x: gx + 0.5, y: gy + 0.5 }];

    const open: number[] = [key(sx, sy)];
    const came = new Map<number, number>();
    const gScore = new Map<number, number>([[key(sx, sy), 0]]);
    const fScore = new Map<number, number>([[key(sx, sy), octile(sx, sy, gx, gy)]]);
    const closed = new Set<number>();
    let found = false;
    let guard = 0;
    let bestNode = key(sx, sy);
    let bestH = octile(sx, sy, gx, gy);
    const maxGuard = tiles ? Math.min(200000, cols * rows * 3) : 12000;
    while (open.length && guard++ < maxGuard) {
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) {
        if ((fScore.get(open[i]) ?? Infinity) < (fScore.get(open[bestIdx]) ?? Infinity)) bestIdx = i;
      }
      const cur = open.splice(bestIdx, 1)[0];
      const cx = cur % cols;
      const cy = Math.floor(cur / cols);
      if (cx === gx && cy === gy) { found = true; bestNode = cur; break; }
      const hCur = octile(cx, cy, gx, gy);
      if (hCur < bestH) { bestH = hCur; bestNode = cur; }
      closed.add(cur);
      for (const [dx, dy, cost] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || !tileWalkable(nx, ny)) continue;
        if (dx !== 0 && dy !== 0) {
          if (!tileWalkable(cx + dx, cy) || !tileWalkable(cx, cy + dy)) continue;
        }
        const nk = key(nx, ny);
        if (closed.has(nk)) continue;
        const tentative = (gScore.get(cur) ?? Infinity) + cost;
        if (tentative < (gScore.get(nk) ?? Infinity)) {
          came.set(nk, cur);
          gScore.set(nk, tentative);
          fScore.set(nk, tentative + octile(nx, ny, gx, gy));
          if (!open.includes(nk)) open.push(nk);
        }
      }
    }
    if (!found) {
      if (!tiles) return [{ x: gx + 0.5, y: gy + 0.5 }]; // legacy ellipse maps: keep old fallback (goldens)
      // Real-map safety: never walk a straight line into a river when A* cannot reach the goal.
      // Return the best partial path toward the goal (may be empty = stay put).
      const partial: Point[] = [];
      let cur = bestNode;
      while (came.has(cur)) {
        partial.push({ x: (cur % cols) + 0.5, y: Math.floor(cur / cols) + 0.5 });
        cur = came.get(cur)!;
      }
      partial.reverse();
      return partial;
    }
    const rev: Point[] = [];
    let cur = key(gx, gy);
    while (came.has(cur)) {
      rev.push({ x: (cur % cols) + 0.5, y: Math.floor(cur / cols) + 0.5 });
      cur = came.get(cur)!;
    }
    rev.reverse();
    if (rev.length) rev[rev.length - 1] = { x: goal.x, y: goal.y };
    return rev;
  }

  return { ...spec, isWalkable, isCover, nearestWalkable, waterEdgePoint, findPath };
}

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}
