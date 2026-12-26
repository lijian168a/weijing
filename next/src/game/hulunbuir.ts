/**
 * Real 320×200 呼伦贝尔 map for the next Sim.
 * Map content is exported from old EcoWorld (next/tools/export-world.cjs); no old runtime code.
 */
import raw from '../../public/assets/world/hulunbuir.json';
import { createTerrain, type Terrain } from './grid';
import type { InitialEntity } from './species';

export const HULUNBUIR_META = {
  cols: raw.cols, rows: raw.rows, seed: raw.seed, preset: raw.preset,
  tileCount: raw.cols * raw.rows, propCount: raw.props.length,
} as const;

export function hulunbuirTiles(): Uint8Array {
  const tiles = new Uint8Array(raw.cols * raw.rows);
  let at = 0;
  for (const [t, n] of raw.rle as Array<[number, number]>) { tiles.fill(t, at, at + n); at += n; }
  return tiles;
}

export function buildHulunbuirTerrain(): Terrain {
  return createTerrain({
    cols: raw.cols, rows: raw.rows,
    pond: { cx: 0, cy: 0, rx: 0, ry: 0 }, // real banks come from tiles/waterEdgePoint
    tiles: hulunbuirTiles(),
    cover: [],
  });
}

/** Real-map scenario: 1 lynx + 3 rabbits (M/M/F; female rabbit-3 births delayed to 55s; rabbit-2 M survives as mate) + fox + wolf. */
export const HULUNBUIR_INITIAL: InitialEntity[] = [
  { id: 'lynx', species: 'lynx', label: '欧亚猞猁', x: 147.5, y: 84.5, age: 720, needs: { energy: 70, water: 72, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-1', species: 'rabbit', label: '草兔 1', x: 142.5, y: 82.5, age: 500, sex: 'M', needs: { energy: 72, water: 68, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-2', species: 'rabbit', label: '草兔 2', x: 152.5, y: 87.5, age: 520, sex: 'M', needs: { energy: 68, water: 72, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-3', species: 'rabbit', label: '草兔 3', x: 148.5, y: 90.5, age: 460, sex: 'F', birthCooldown: 55, needs: { energy: 76, water: 64, health: 100, stress: 0, stamina: 100 } },
  { id: 'fox', species: 'fox', label: '赤狐', x: 154.5, y: 81.5, age: 680, needs: { energy: 60, water: 75, health: 100, stress: 0, stamina: 100 } },
  { id: 'wolf', species: 'wolf', label: '灰狼', x: 156.5, y: 88.5, age: 780, needs: { energy: 60, water: 75, health: 100, stress: 0, stamina: 100 } },
];
