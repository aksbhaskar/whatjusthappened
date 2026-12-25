'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, CLI, person, says, bash, save } = require('./helpers');
const { problemsIn, loadPacks, readJson } = require('../src/packs');
const { check } = require('../src/schema');
const { readTurn, toolCalls } = require('../src/transcript');
const { explain } = require('../src/engine');

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
const show = (name) => spawnSync(process.execPath, [CLI, path.join(ROOT, 'examples', name), '--note'], { encoding: 'utf8' }).stdout.trim();

test('the example in the README is exactly what the tool prints', () => {
  const [, block] = read('README.md').match(/<!-- example:start -->\n```text\n([\s\S]*?)\n```\n<!-- example:end -->/);
  assert.equal(block, show('launch-day.jsonl'));
});

test('the other example sessions behave as described', () => {
  assert.equal(show('ordinary-day.jsonl'), '');
  assert.match(show('uncertain.jsonl'), /NOT CONFIRMED/);
});

test('the worked example in CONTRIBUTING is a valid, working pack', () => {
  const json = (label) => JSON.parse(read('CONTRIBUTING.md').split(`<!-- worked-example:${label} -->`)[1].match(/```json\n([\s\S]*?)\n```/)[1]);
  const pack = json('rules');
  const examples = json('examples');
  assert.deepEqual(problemsIn(pack, 'heroku'), []);
  assert.deepEqual(check(readJson(path.join(ROOT, 'schema', 'examples.schema.json')), examples), []);
  for (const e of examples) {
    const items = explain(toolCalls(readTurn(save([person('Go'), bash(e.command, e), says('Done.')]))), [...loadPacks(), pack]);
    assert.deepEqual(items.map((i) => i.status), e.expect === 'nothing' ? [] : [e.expect], e.why);
  }
});

test('links between the documents work', () => {
  const docs = fs.readdirSync(path.join(ROOT, 'docs')).map((name) => `docs/${name}`);
  for (const name of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', ...docs]) {
    for (const [, target] of read(name).matchAll(/\]\((?!https?:)([^)#]+)\)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, path.dirname(name), target)), `${name} links to ${target}`);
    }
  }
});
