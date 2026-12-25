'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { CLI, person, says, use, bash, at, tempDir, save, saveHelper, runHook, stopInput } = require('./helpers');
const { readTurn } = require('../src/transcript');
const { allCalls, LIMITS } = require('../src/helpers');

const LIVE = /new version of your live site was put online/;
const DELETED = /folder and everything in it was deleted/;
const start = (extra) => use('Agent', { description: 'Tidy up', prompt: 'Please tidy up' }, { output: 'The helper is done.', ...extra });
const silent = (r) => {
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
};
const hook = (file, extra) => runHook(stopInput(file, extra));
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }).stdout;
const items = (...args) => JSON.parse(cli(...args, '--json')).map((i) => `${i.id} ${i.status} ${i.count}`);

/** One finished task from second 0 to 20 that used helpers in between. */
const session = () => save([at(0, person('Tidy up')), at(1, start()), at(20, says('All done.'))]);

describe('helper agents', () => {
  test('something important that a helper did is told once', () => {
    const file = session();
    saveHelper(file, 'a1', [at(2, person('Please tidy up')), at(3, bash('rm -rf old-photos')), at(4, says('Done.'))]);
    const { message } = hook(file);
    assert.match(message, /1 thing to know/);
    assert.match(message, DELETED);
    assert.match(message, /old-photos/);
    assert.deepEqual(items(file), ['files/folder-deleted happened 1']);
  });

  test('a helper that did nothing important shows nothing', () => {
    const file = session();
    saveHelper(file, 'a1', [at(2, person('Look around')), at(3, bash('ls')), at(4, says('Done.'))]);
    silent(hook(file));
  });

  test('many helpers are told in one note, together with what Claude did itself', () => {
    const file = save([at(0, person('Go')), at(1, [start(), start()].flat()), at(9, bash('rm -rf drafts')), at(20, says('All done.'))]);
    saveHelper(file, 'a1', [at(3, bash('rm -rf old-photos'))]);
    saveHelper(file, 'a2', [at(4, bash('vercel --prod'))]);
    const { message } = hook(file);
    assert.match(message, /2 things to know/);
    assert.match(message, LIVE);
    assert.match(message, /\(drafts, old-photos\)/);
  });

  test('an action that failed is only in the longer explanation', () => {
    const file = session();
    saveHelper(file, 'a1', [at(3, bash('vercel --prod', { exitCode: 1 })), at(4, says('That did not work.'))]);
    silent(hook(file));
    assert.match(cli(file), /TRIED BUT ENDED IN AN ERROR[\s\S]*live site/);
  });

  test('a helper that broke down is still told about, up to where it got', () => {
    const file = save([at(0, person('Go')), at(1, start({ exitCode: 1 })), at(20, says('All done.'))]);
    saveHelper(file, 'a1', [at(3, bash('rm -rf old-photos')), '{"type":"assistant","message":{"content":[{"type":"tool_u']);
    assert.match(hook(file).message, DELETED);
  });

  test('an action cut short because the helper was stopped is not confirmed', () => {
    const file = session();
    const [request, result] = bash('rm -rf old-photos', { exitCode: 1 });
    result.message.content[0].content = '[Tool call not completed: your task was stopped. The call may have run in part or in full.]';
    saveHelper(file, 'a1', [at(3, [request, result])]);
    assert.match(hook(file).message, /NOT CONFIRMED: Claude tried to delete a folder/);
  });

  test('helpers started by other helpers and by workflows count too', () => {
    const file = session();
    saveHelper(file, 'a1', [at(2, start())]);
    saveHelper(file, 'a2', [at(3, bash('rm -rf old-photos'))]);
    saveHelper(file, 'a3', [at(4, bash('vercel --prod'))], path.join('workflows', 'wf_1'));
    const { message } = hook(file);
    assert.match(message, DELETED);
    assert.match(message, LIVE);
  });

  test('helpers that older versions kept inside the session file count too', () => {
    const inner = bash('vercel --prod').map((r) => ({ ...r, isSidechain: true }));
    assert.match(hook(save([person('Go'), start(), inner, says('All done.')])).message, LIVE);
    silent(hook(save([person('Go'), inner, says('Live.'), person('Thanks'), says('All done.')])));
  });

  test('the note and the command line agree', () => {
    const file = session();
    saveHelper(file, 'a1', [at(3, bash('rm -rf old-photos'))]);
    assert.equal(cli(file, '--note').trim(), hook(file).message);
  });
});

describe('helper agents and the task they belong to', () => {
  test('a helper from an earlier task is not told again', () => {
    const file = save([
      at(0, person('Tidy up')), at(1, start()), at(20, says('Tidied up.')),
      at(30, person('Thanks')), at(31, start()), at(40, says('All done.')),
    ]);
    saveHelper(file, 'a1', [at(3, bash('rm -rf old-photos'))]);
    saveHelper(file, 'a2', [at(33, bash('ls'))]);
    silent(hook(file));
    assert.deepEqual(items(file), []);
    assert.deepEqual(items(file, '--back', '1'), ['files/folder-deleted happened 1']);
    assert.deepEqual(items(file, '--back', '2'), []);
  });

  test('a helper that keeps running is told about bit by bit, and never twice', () => {
    const begin = [at(0, person('Do it in the background')), at(1, start()), at(5, says('It has started.'))];
    const first = at(3, bash('rm -rf old-photos'));
    const [request, result] = bash('vercel --prod');

    // The first task ends. One action is done, the next one is still going on.
    let file = save(begin);
    saveHelper(file, 'a1', [first, at(4, request)]);
    const one = hook(file, { last_assistant_message: 'It has started.' }).message;
    assert.match(one, DELETED);
    assert.doesNotMatch(one, /live site/);

    // The helper finishes while nobody is talking to Claude, which starts a task of its own.
    file = save([...begin, at(9, person('<task-notification>done</task-notification>')), at(10, says('All done.'))]);
    saveHelper(file, 'a1', [first, at(4, request), at(7, result)]);
    const two = hook(file).message;
    assert.match(two, LIVE);
    assert.doesNotMatch(two, /folder/);
    assert.deepEqual(items(file, '--back', '1'), ['files/folder-deleted happened 1']);
    assert.deepEqual(items(file), ['vercel/live-site-updated happened 1']);
  });

  test('what a helper does right after the last message waits for the next note', () => {
    const file = session();
    saveHelper(file, 'a1', [at(21, bash('rm -rf old-photos'))]);
    silent(hook(file));
    // Someone who looks at the session later still gets to see it.
    assert.deepEqual(items(file), ['files/folder-deleted happened 1']);
  });

  test('a command such as /model in between hides nothing', () => {
    const file = save([
      at(0, person('Go')), at(1, start()), at(5, says('It has started.')),
      at(8, person('<command-name>/model</command-name>')), at(8, person('<local-command-stdout>Changed</local-command-stdout>')),
      at(10, person('<task-notification>done</task-notification>')), at(11, says('All done.')),
    ]);
    saveHelper(file, 'a1', [at(7, bash('rm -rf old-photos'))]);
    assert.match(hook(file).message, DELETED);
  });

  test('a helper that is sent back to work is told about per task', () => {
    const file = save([
      at(0, person('Go')), at(1, start()), at(10, says('Tidied up.')),
      at(20, person('Do the drafts too')), at(21, use('SendMessage', { to: 'a1' })), at(30, says('All done.')),
    ]);
    saveHelper(file, 'a1', [at(3, bash('rm -rf old-photos')), at(25, bash('rm -rf drafts'))]);
    const { message } = hook(file);
    assert.match(message, /\(drafts\)/);
    assert.doesNotMatch(message, /old-photos/);
  });

  test('news is not repeated when another hook makes Claude carry on', () => {
    const more = person('Stop hook feedback:\nplease run the tests', { isMeta: true });
    const file = save([at(0, person('Go')), at(1, start()), at(10, says('Tidied up.')), at(11, more), at(12, bash('npm test')), at(20, says('All done.'))]);
    saveHelper(file, 'a1', [at(3, bash('rm -rf old-photos'))]);
    silent(hook(file, { stop_hook_active: true }));
    saveHelper(file, 'a2', [at(15, bash('vercel --prod'))]);
    const { message } = hook(file, { stop_hook_active: true });
    assert.match(message, LIVE);
    assert.doesNotMatch(message, /folder/);
  });

  test('a helper that starts as a copy of the conversation does not count its actions again', () => {
    const own = at(2, bash('rm -rf old-photos'));
    const file = save([at(0, person('Go')), own, at(3, start()), at(20, says('All done.'))]);
    saveHelper(file, 'a1', [own, at(5, bash('ls'))]);
    saveHelper(file, 'a2', [at(6, own), at(7, bash('ls'))]);
    assert.deepEqual(items(file), ['files/folder-deleted happened 1']);
  });
});

describe('helper records that cannot be trusted', () => {
  const news = () => save([at(0, person('Go')), at(1, start()), at(2, bash('vercel --prod')), at(20, says('All done.'))]);
  const folderOf = (file) => path.join(file.replace(/\.jsonl$/, ''), 'subagents');

  test('missing or damaged records change nothing else', () => {
    const missing = news();
    assert.match(hook(missing).message, LIVE);

    const notAFolder = news();
    fs.mkdirSync(path.dirname(folderOf(notAFolder)));
    fs.writeFileSync(folderOf(notAFolder), 'x');
    assert.match(hook(notAFolder).message, LIVE);

    const damaged = news();
    saveHelper(damaged, 'a1', ['\u0000\u0001"tool_use', '{{{{"tool_result"', 'null', '["tool_use"]', '{"type":"user","message":{"content":["tool_result",null,5]}}']);
    saveHelper(damaged, 'a2', ['']);
    fs.mkdirSync(path.join(folderOf(damaged), 'agent-a3.jsonl'));
    saveHelper(damaged, 'a4', ['{"type":"user","mess', ...at(3, bash('rm -rf old-photos')), '{"type":"assi']);
    const r = hook(damaged);
    assert.equal(r.stderr, '');
    assert.match(r.message, LIVE);
    assert.match(r.message, DELETED);
    assert.match(r.message, /2 things to know/);
  });

  test('records without a usable time are left out', () => {
    const file = session();
    saveHelper(file, 'a1', [bash('rm -rf old-photos'), bash('vercel --prod').map((r) => ({ ...r, timestamp: 'yesterday' }))]);
    silent(hook(file));
    const old = save([person('Go'), start(), says('All done.')]);
    saveHelper(old, 'a1', [at(3, bash('rm -rf old-photos'))]);
    silent(hook(old));
  });

  test('text in a session cannot point to another file', () => {
    const file = session();
    const dir = path.dirname(file);
    saveHelper(path.join(dir, 'other.jsonl'), 'x', [at(3, bash('rm -rf old-photos'))]);
    const target = '../../other/subagents/agent-x';
    const sly = start({ extra: { agentId: target, toolUseResult: { status: 'completed', agentId: target, outputFile: `${target}.jsonl` } } });
    const lines = [at(0, person(`<task-notification><task-id>${target}</task-id></task-notification>`)), at(1, sly), at(20, says('All done.'))];
    fs.writeFileSync(file, lines.flat().map((r) => JSON.stringify(r)).join('\n'));
    saveHelper(file, 'a1', [at(2, sly)]);
    silent(hook(file));
  });

  test('links to files elsewhere are not followed', (t) => {
    const file = session();
    const elsewhere = saveHelper(path.join(tempDir(), 'other.jsonl'), 'x', [at(3, bash('rm -rf old-photos'))]);
    fs.mkdirSync(folderOf(file), { recursive: true });
    try {
      fs.symlinkSync(elsewhere, path.join(folderOf(file), 'agent-a1.jsonl'));
      fs.symlinkSync(path.dirname(elsewhere), path.join(folderOf(file), 'workflows'), 'dir');
    } catch {
      return t.skip('this system does not allow links');
    }
    silent(hook(file));
  });
});

describe('a lot of helper work', () => {
  const filler = (size) => at(2, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y'.repeat(size) }] } });

  test('fifty large records are quick', () => {
    const file = session();
    const hundred = Array(10).fill(filler(100000)).flat();
    for (let i = 0; i < 50; i++) saveHelper(file, `a${i}`, [...hundred, at(3, bash(`rm -rf folder-${i}`))]);
    const begin = Date.now();
    const { message } = hook(file);
    assert.ok(Date.now() - begin < 8000);
    assert.match(message, /and 47 more/);
  });

  test('there is a limit, and every helper gets a fair share of it', () => {
    const file = session();
    saveHelper(file, 'short', [at(3, bash('rm -rf short'))]);
    for (const name of ['a', 'b']) saveHelper(file, name, [at(3, bash(`rm -rf ${name}-first`)), filler(20000), at(4, bash(`rm -rf ${name}-last`))]);
    const deleted = () => allCalls(file, readTurn(file)).map((c) => c.input.command).filter(Boolean).map((c) => c.slice(7)).sort();
    const usual = { ...LIMITS };
    try {
      assert.deepEqual(deleted(), ['a-first', 'a-last', 'b-first', 'b-last', 'short']);
      LIMITS.bytes = 9000;
      assert.deepEqual(deleted(), ['a-last', 'b-last', 'short']);
      Object.assign(LIMITS, usual, { ms: 0 });
      assert.deepEqual(deleted(), []);
    } finally {
      Object.assign(LIMITS, usual);
    }
  });
});
