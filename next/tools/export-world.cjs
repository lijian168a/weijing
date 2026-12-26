#!/usr/bin/env node
/**
 * One-time content export: use the old EcoWorld generator (projects/weijing/js/eco.js)
 * to export the REAL 320×200 呼伦贝尔 map data for the new Pixi runtime.
 * Only map content is exported (tiles RLE + props); old game loop/rendering is NOT used.
 * Run: node tools/export-world.cjs
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const E = require(path.join(__dirname, '..', '..', 'js', 'eco.js'));
const w = new E.EcoWorld({ seed: 20261217, preset: 'hulunbuir', cols: 320, rows: 200 });
const rle = [];
for (let i = 0; i < w.tiles.length; i++) {
  const t = w.tiles[i];
  if (rle.length && rle[rle.length - 1][0] === t) rle[rle.length - 1][1]++;
  else rle.push([t, 1]);
}
const props = w.props.map((p) => [p.kind, p.x, p.y, p.variant || 0]);
const out = {
  version: 1, preset: 'hulunbuir', seed: 20261217, cols: w.cols, rows: w.rows, tilePx: 16,
  source: 'projects/weijing/js/eco.js EcoWorld.generate (content export)',
  focus: { x: 0.46, y: 0.43 },
  tileNames: ['water', 'sand', 'grass', 'meadow', 'forest', 'ash'],
  rle, props,
};
const dest = path.join(__dirname, '..', 'public', 'assets', 'world', 'hulunbuir.json');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify(out), 'utf8');
console.log('exported', dest, (fs.statSync(dest).size / 1024).toFixed(1) + 'KB', 'cols', w.cols, 'rows', w.rows, 'props', props.length, 'rle', rle.length);
