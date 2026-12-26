/** M1.2c1: real 320×200 hulunbuir terrain wired into the new Sim (walkability, banks, cover, A*, determinism). */
import { describe, expect, it } from 'vitest';
import {
  HULUNBUIR_META, HULUNBUIR_INITIAL, buildHulunbuirTerrain, hulunbuirTiles,
} from '../src/game/hulunbuir';
import { createSim, stepSim, aliveEntities, FIXED_DT } from '../src/game/sim';
import { snapshotHash } from '../src/game/snapshot';

describe('M1.2c1 · real hulunbuir terrain in new Sim', () => {
  it('320×200 tiles: water is unwalkable, forest is cover, waterEdgePoint returns a real bank, A* avoids water', () => {
    expect(HULUNBUIR_META).toMatchObject({ cols: 320, rows: 200, tileCount: 64000, propCount: 14958 });
    const t = buildHulunbuirTerrain();
    const tiles = hulunbuirTiles();
    expect(tiles.length).toBe(64000);
    expect(tiles.filter((v) => v === 0).length).toBe(8936);
    expect(tiles.filter((v) => v === 4).length).toBe(12117);
    expect(t.isWalkable(147.5, 84.5)).toBe(true);
    expect(t.isWalkable(136.5, 86.5)).toBe(false); // river tile in the central bend
    const fi = tiles.findIndex((v) => v === 4);
    const fx = (fi % 320) + 0.5, fy = Math.floor(fi / 320) + 0.5;
    expect(t.isCover(fx, fy)).toBe(true);
    const bank = t.waterEdgePoint(147.5, 84.5);
    expect(bank).toBeTruthy();
    expect(t.isWalkable(bank!.x, bank!.y)).toBe(true);
    const bx = Math.floor(bank!.x), by = Math.floor(bank!.y);
    expect([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tiles[(by + dy) * 320 + bx + dx] === 0)).toBe(true);
    const nw = t.nearestWalkable(136.5, 86.5);
    expect(t.isWalkable(nw.x, nw.y)).toBe(true);
    const path = t.findPath({ x: 147.5, y: 84.5 }, { x: 142.5, y: 82.5 });
    expect(path.length).toBeGreaterThan(0);
    for (const p of path) expect(t.isWalkable(p.x, p.y), JSON.stringify(p)).toBe(true);
  });

  it('createSim("hulunbuir"): 6 entities spawn on land, run 30s without entering water, deterministic snapshot', () => {
    const a = createSim(20261221, 'hulunbuir');
    const b = createSim(20261221, 'hulunbuir');
    expect(a.terrain.cols).toBe(320);
    expect(a.terrain.rows).toBe(200);
    expect(a.entities.size).toBe(6);
    expect(HULUNBUIR_INITIAL.length).toBe(6);
    for (const e of a.entities.values()) expect(a.terrain.isWalkable(e.x, e.y), e.id + ' spawn').toBe(true);
    for (let i = 0; i < 1800; i++) {
      stepSim(a, FIXED_DT); stepSim(b, FIXED_DT);
      if (i % 60 === 0) {
        for (const e of aliveEntities(a)) expect(a.terrain.isWalkable(Math.floor(e.x), Math.floor(e.y)), `${e.id} in water @t=${a.time.toFixed(1)}`).toBe(true);
      }
    }
    expect(a.time).toBeCloseTo(30, 6);
    expect(snapshotHash(a)).toBe(snapshotHash(b));
    expect(aliveEntities(a).length).toBeGreaterThan(0);
  });
});
