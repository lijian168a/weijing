#!/usr/bin/env node
/** Refresh tests/fixtures/old-rule-golden.json from the current (frozen) old engine. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { runAll } = require('./old-rule-cases.cjs');
const out = path.join(__dirname, '..', 'tests', 'fixtures', 'old-rule-golden.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
const data = runAll();
fs.writeFileSync(out, JSON.stringify(data, null, 2) + '\n', 'utf8');
console.log('wrote', out);
console.log('scenarios:', data.scenarios.map((s) => `${s.id} → ${s.result.snapshotHash} / ${JSON.stringify(s.result.counts)}`).join('\n  '));
