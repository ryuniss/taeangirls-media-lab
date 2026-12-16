'use strict';
// Writes media/<role>/reference/PLACEHOLDER_reference.png for each station.
// These are synthetic, clearly labeled test patterns (print them to test
// camera recognition). Replace with the real reference images before opening.
const fs = require('fs');
const path = require('path');
const { makePattern, encodePNG } = require('./lib/pattern.js');

const ROOT = path.join(__dirname, '..');
for (const role of ['left', 'center', 'right']) {
  const dir = path.join(ROOT, 'media', role, 'reference');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'PLACEHOLDER_reference.png');
  fs.writeFileSync(file, encodePNG(makePattern(role)));
  console.log('wrote', path.relative(ROOT, file));
}
