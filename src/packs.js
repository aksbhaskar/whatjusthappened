'use strict';

const fs = require('fs');
const path = require('path');
const { check } = require('./schema');
const { debug } = require('./debug');

const ROOT = path.join(__dirname, '..');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

/** Everything wrong with a pack, as readable sentences. An empty list means it is good. */
function problemsIn(pack, folder) {
  const problems = check(readJson(path.join(ROOT, 'schema', 'pack.schema.json')), pack);
  if (problems.length) return problems;
  if (pack.id !== folder) problems.push(`id "${pack.id}" should match the folder name "${folder}"`);
  const ids = pack.rules.map((r) => r.id);
  for (const rule of pack.rules) {
    if (ids.indexOf(rule.id) !== ids.lastIndexOf(rule.id)) problems.push(`rule id "${rule.id}" is used twice`);
    for (const other of rule.replaces || []) if (!ids.includes(other)) problems.push(`${rule.id} replaces unknown rule "${other}"`);
    for (const m of rule.match) {
      if (m.program && !Object.hasOwn(pack.programs || {}, m.program)) problems.push(`${rule.id} uses "${m.program}", which is not listed in programs`);
      if (m.proof && !(rule.output && (rule.output.happened || rule.output.started))) {
        problems.push(`${rule.id} asks for proof but has no output.happened or output.started`);
      }
    }
  }
  return problems;
}

/** Load every pack folder. A broken pack is left out so the others still work. */
function loadPacks(dir = path.join(ROOT, 'packs')) {
  const packs = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory()) continue;
    try {
      const pack = readJson(path.join(dir, entry.name, 'rules.json'));
      const problems = problemsIn(pack, entry.name);
      if (problems.length) debug(`pack ${entry.name} is not valid`);
      else packs.push(pack);
    } catch (error) {
      debug(`pack ${entry.name} could not be read`, error);
    }
  }
  return packs;
}

module.exports = { loadPacks, problemsIn, readJson, ROOT };
