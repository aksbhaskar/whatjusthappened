'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, person, says, use, save } = require('./helpers');
const { loadPacks, problemsIn, readJson } = require('../src/packs');
const { check } = require('../src/schema');
const { readTurn, toolCalls } = require('../src/transcript');
const { explain, worthShowing } = require('../src/engine');
const { note } = require('../src/format');

const JARGON = /\b(JWT|HEAD|CLI|stdout|stderr|refs?|repo|regex|flags?|env vars?|migrations?|commits?|deploy(ed|ment)?s?|auth|config|API|SQL|branch(es)?|rebase|endpoint)\b/i;
const folders = fs.readdirSync(path.join(ROOT, 'packs'));

test('every pack folder loads', () => {
  assert.deepEqual(loadPacks().map((p) => p.id), [...folders].sort());
});

for (const folder of folders) {
  describe(`pack: ${folder}`, () => {
    const pack = readJson(path.join(ROOT, 'packs', folder, 'rules.json'));
    const examples = readJson(path.join(ROOT, 'packs', folder, 'examples.json'));

    test('rules follow the schema', () => assert.deepEqual(problemsIn(pack, folder), []));
    test('examples follow the schema', () => {
      assert.deepEqual(check(readJson(path.join(ROOT, 'schema', 'examples.schema.json')), examples), []);
      for (const e of examples) assert.ok(pack.rules.some((r) => r.id === e.rule), `unknown rule ${e.rule}`);
    });

    for (const rule of pack.rules) {
      test(`${rule.id} has a trigger, a lookalike and a failure`, () => {
        const kinds = examples.filter((e) => e.rule === rule.id).map((e) => e.expect);
        for (const kind of ['happened', 'nothing', 'failed']) assert.ok(kinds.includes(kind), `missing "${kind}" example`);
      });
      test(`${rule.id} uses plain words`, () => {
        for (const text of Object.values(rule.text)) assert.doesNotMatch(text, JARGON);
      });
    }

    for (const e of examples) {
      test(`${e.rule}: ${e.why} (${e.expect})`, () => {
        const input = e.input || { command: e.command };
        const file = save([person('Please do it'), use(e.tool || 'Bash', input, e), says('All done.')]);
        const items = explain(toolCalls(readTurn(file)), loadPacks());
        const mine = items.filter((i) => i.id === `${folder}/${e.rule}`);
        assert.deepEqual(mine.map((i) => i.status), e.expect === 'nothing' ? [] : [e.expect]);
        const shown = note(worthShowing(items));
        if (e.expect === 'happened') assert.ok(shown.includes(rule(e).text.happened));
        if (e.expect === 'failed') assert.equal(shown, '');
        if (e.expect !== 'happened') assert.ok(!shown.includes(rule(e).text.happened));
      });
    }
    const rule = (e) => pack.rules.find((r) => r.id === e.rule);
  });
}
