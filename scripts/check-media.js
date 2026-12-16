'use strict';
// Lists configured media per station and whether each file exists locally.
//   node scripts/check-media.js [--role left] [--media /path/to/media]
const path = require('path');
const { loadConfig, parseArgs, ROOT } = require('../src/shared/config.js');
const { checkMedia } = require('../src/station/server.js');

const args = parseArgs(process.argv.slice(2));
const cfg = loadConfig(args.config);
const mediaRoot = path.resolve(args.media || path.join(ROOT, 'media'));
const roles = args.role ? [args.role] : ['left', 'center', 'right'];
let missing = 0;
for (const r of roles) {
  console.log('\n[' + r + ']');
  for (const m of checkMedia(cfg, r, mediaRoot)) {
    const ph = /PLACEHOLDER/.test(m.src) ? '  (PLACEHOLDER - replace before opening)' : '';
    console.log((m.exists ? '  OK      ' : '  MISSING ') + m.kind.padEnd(22) + m.src + (m.exists ? '  ' + (m.size / 1048576).toFixed(1) + ' MB' : '') + ph);
    if (!m.exists) missing++;
  }
}
console.log('\n' + (missing ? missing + ' file(s) missing -> labeled PLACEHOLDER screens will be shown for them.' : 'All configured media present.'));
