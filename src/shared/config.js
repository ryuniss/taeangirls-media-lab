'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

function deepMerge(a, b) {
  if (Array.isArray(b) || typeof b !== 'object' || b === null) return b;
  const out = Object.assign({}, a);
  for (const k of Object.keys(b)) {
    out[k] = (a && typeof a[k] === 'object' && !Array.isArray(a[k])) ? deepMerge(a[k], b[k]) : b[k];
  }
  return out;
}

/**
 * Loads config/exhibition.json, then merges config/local.json (per-machine,
 * git-ignored) and an optional --config <file>.
 */
function loadConfig(extraPath) {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'exhibition.json'), 'utf8'));
  let cfg = base;
  const local = path.join(ROOT, 'config', 'local.json');
  if (fs.existsSync(local)) cfg = deepMerge(cfg, JSON.parse(fs.readFileSync(local, 'utf8')));
  if (extraPath) cfg = deepMerge(cfg, JSON.parse(fs.readFileSync(path.resolve(extraPath), 'utf8')));
  return cfg;
}

/** Minimal --key value / --flag argv parser. */
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > -1) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const key = a.slice(2);
    const nxt = argv[i + 1];
    if (nxt !== undefined && !nxt.startsWith('--')) { out[key] = nxt; i++; } else out[key] = true;
  }
  return out;
}

module.exports = { ROOT, loadConfig, parseArgs, deepMerge };
