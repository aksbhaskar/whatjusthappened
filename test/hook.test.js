'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, CLI, person, says, bash, tempDir, save, runHook, stopInput } = require('./helpers');
const { readTurn } = require('../src/transcript');

const LIVE = /new version of your live site was put online/;
const silent = (r) => {
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
};

describe('the hook as a real process', () => {
  test('shows one JSON object with only a message', () => {
    const r = runHook(stopInput(save([person('Put it live'), bash('vercel --prod'), says('All done.')])));
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ['systemMessage']);
    assert.match(r.message, LIVE);
    assert.ok(r.message.length < 10000);
  });

  test('works from a folder with spaces', () => {
    const copy = path.join(tempDir(), 'My Plugins', 'what just happened');
    for (const d of ['src', 'hooks', 'packs', 'schema']) fs.cpSync(path.join(ROOT, d), path.join(copy, d), { recursive: true });
    const r = runHook(stopInput(save([person('Go'), bash('vercel --prod'), says('All done.')])), { hook: path.join(copy, 'hooks', 'stop.js'), cwd: copy });
    assert.match(r.message, LIVE);
  });

  test('an uneventful task shows nothing', () => silent(runHook(stopInput(save([person('Tidy up'), bash('npm test'), says('All done.')])))));

  test('bad input stays silent', () => {
    for (const bad of ['', 'not json', '[]', 'null', '5', '{}', '{"transcript_path":5}', '{"transcript_path":"/no/such/file.jsonl"}']) silent(runHook(bad));
    silent(runHook(stopInput(tempDir())));
  });

  test('damaged transcripts still give what they can', () => {
    const file = save([person('Go'), '{"type":"assistant","message":{"content":[{"type":"tool_u', 'null', '[]', '5', '{"type":"user"}', '{"type":"assistant","message":null}', '{"type":"assistant","message":{"content":[null,5]}}', bash('vercel --prod'), says('All done.')]);
    assert.match(runHook(stopInput(file)).message, LIVE);
    silent(runHook(stopInput(save(['\u0000\u0001garbage', '{{{{']))));
    silent(runHook(stopInput(save(['']))));
  });

  test('a very large transcript is quick', () => {
    const filler = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y'.repeat(1000000) }] } };
    const old = [person('Old task'), bash('npm publish'), ...Array(80).fill(filler)];
    const file = save([...old, person('Go'), bash('vercel --prod'), says('All done.')]);
    const start = Date.now();
    const r = runHook(stopInput(file));
    assert.match(r.message, LIVE);
    assert.doesNotMatch(r.message, /package/);
    assert.ok(Date.now() - start < 8000);
  });

  test('only the current task counts', () => {
    const file = save([person('Put it live'), bash('vercel --prod'), says('Live.'), person('Thanks'), says('All done.')]);
    silent(runHook(stopInput(file)));
  });

  test('a message sent while Claude was working stays in the same task', () => {
    const first = person('Put it live');
    const file = save([first, bash('vercel --prod'), person('Also tidy up', { promptId: first.promptId }), bash('ls'), says('All done.')]);
    assert.match(runHook(stopInput(file)).message, LIVE);
  });

  test('a shortened conversation stays in the same task', () => {
    const file = save([person('Go'), bash('vercel --prod'), person('Summary so far', { isCompactSummary: true }), bash('ls'), says('All done.')]);
    assert.match(runHook(stopInput(file)).message, LIVE);
  });

  test('the final message may be missing from the file', () => {
    assert.match(runHook(stopInput(save([person('Go'), bash('vercel --prod')]))).message, LIVE);
  });

  test('an old task is not repeated when the file is behind', () => {
    const file = save([person('Put it live'), bash('vercel --prod'), says('Your site is live.')]);
    silent(runHook(stopInput(file, { last_assistant_message: 'You are welcome.' })));
  });

  test('news is not repeated when another hook makes Claude carry on', () => {
    const more = person('Stop hook feedback:\nplease run the tests', { isMeta: true });
    const file = save([person('Go'), bash('vercel --prod'), says('Live.'), more, bash('npm test'), says('All done.')]);
    silent(runHook(stopInput(file, { stop_hook_active: true })));
  });

  test('commands in the transcript are never run', () => {
    const dir = tempDir();
    const target = path.join(dir, 'created.txt');
    runHook(stopInput(save([person('Go'), bash(`echo hi > "${target}"; $(touch "${target}")`), says('All done.')], dir)), { cwd: dir });
    assert.equal(fs.existsSync(target), false);
  });
});

describe('reading the end of a long transcript', () => {
  const MB = 1024 * 1024;
  const line = (record) => JSON.stringify(record) + '\n';
  const write = (...parts) => {
    const file = path.join(tempDir(), 'session.jsonl');
    fs.writeFileSync(file, Buffer.concat(parts.map((p) => Buffer.from(p))));
    return file;
  };
  /** A record whose line, with its line end, is exactly this long. */
  const filler = (bytes) => ({ type: 'system', note: 'x'.repeat(bytes - line({ type: 'system', note: '' }).length) });

  test('a short latest task skips older records even in a session under 2 MB', (t) => {
    const previous = person('Earlier task');
    const latest = [person('Go'), says('All done.')];
    const file = write(...[person('Old task'), filler(16 * 1024), previous, ...latest].map(line));
    const parse = t.mock.method(JSON, 'parse');
    const got = readTurn(file);
    const parsed = parse.mock.callCount();
    parse.mock.restore();
    assert.deepEqual(got, latest);
    assert.equal(parsed, 3);
    assert.deepEqual(readTurn(file, 1), [previous]);
  });

  test('nothing is lost where one step of reading ends and the next begins', () => {
    const start = person('Go');
    const marked = { type: 'system', note: '✓é' };
    const bytes = Buffer.from(line(marked));
    const [first, middle, newline] = [0, bytes.indexOf(0x9c), bytes.length - 1];
    const file = path.join(tempDir(), 'session.jsonl');
    for (const step of [16 * 1024, 2 * MB]) {
      for (const at of [first, first + 1, middle, middle + 1, newline, bytes.length]) {
        const rest = filler(step - (bytes.length - at));
        fs.writeFileSync(file, line(start) + line(marked) + line(rest));
        assert.deepEqual(readTurn(file), [start, marked, rest], `${step} bytes back begins at byte ${at}`);
      }
    }
  });

  test('a line longer than a step is read whole', () => {
    const records = [person('Go'), filler(3 * MB), ...bash('ls')];
    assert.deepEqual(readTurn(write(...records.map(line))), records);
  });

  test('only the last 64 MB are read', () => {
    const block = filler(MB);
    const file = write(line(person('Go')), ...bash('npm publish').map(line), ...Array(64).fill(line(block)));
    // The 64 MB begin exactly at a line, but nothing shows that, so it counts as cut off.
    assert.deepEqual(readTurn(file), Array(63).fill(block));
    const last = says('All done.');
    fs.appendFileSync(file, line(last));
    assert.deepEqual(readTurn(file), [...Array(63).fill(block), last]);
  });

  test('line ends, damaged lines and a half-written last line', () => {
    const [go, done] = [person('Go ✓'), says('All done.')];
    const half = Buffer.from(line(person('✓'))).subarray(0, -6);
    assert.deepEqual(readTurn(write([go, done].map((r) => JSON.stringify(r)).join('\r\n'))), [go, done]);
    assert.deepEqual(readTurn(write(line(go), '{"a":\n\n \t\r\n', [0xff, 0xe2, 0x0a], line(done), half)), [go, done]);
    assert.deepEqual(readTurn(write('')), []);
  });

  test('lines added while it reads are left for the next time', (t) => {
    const [go, more] = [person('Go'), says('All done.')];
    const file = write(line(go));
    const read = fs.readSync;
    const mock = t.mock.method(fs, 'readSync', (...args) => {
      if (!mock.mock.callCount()) fs.appendFileSync(file, line(more));
      return read(...args);
    });
    assert.deepEqual(readTurn(file), [go]);
    mock.mock.restore();
    assert.deepEqual(readTurn(file), [go, more]);
  });

  test('each line is parsed only once, however far back the task began', (t) => {
    const records = [person('Go'), ...Array(17).fill(filler(MB)), says('All done.')];
    const file = write(...records.map(line));
    const parse = t.mock.method(JSON, 'parse');
    const got = readTurn(file).length;
    const parsed = parse.mock.callCount();
    parse.mock.restore();
    assert.deepEqual([got, parsed], [19, 19]);
  });
});

describe('debug log', () => {
  test('is written only when switched on, and never quotes the transcript', () => {
    const data = tempDir();
    const log = path.join(data, 'whatjusthappened-debug.log');
    const bad = '{"secret":"hunter2password" oops';
    silent(runHook(bad, { env: { CLAUDE_PLUGIN_DATA: data } }));
    assert.equal(fs.existsSync(log), false);
    silent(runHook(bad, { env: { CLAUDE_PLUGIN_DATA: data, WHATJUSTHAPPENED_DEBUG: '1' } }));
    const text = fs.readFileSync(log, 'utf8');
    assert.match(text, /SyntaxError/);
    assert.doesNotMatch(text, /hunter2|secret|oops/);
  });
});

describe('command line', () => {
  const cli = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

  test('explains a transcript, including what failed', () => {
    const file = save([person('Go'), bash('vercel --prod', { exitCode: 1 }), bash('rm -rf uploads'), says('All done.')]);
    const r = cli([file]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /THIS HAPPENED[\s\S]*uploads[\s\S]*TRIED BUT ENDED IN AN ERROR[\s\S]*live site/);
    assert.match(r.stdout, /silence does not mean the task was safe/);
    assert.doesNotMatch(cli([file, '--note']).stdout, /live site/);
    assert.equal(JSON.parse(cli([file, '--json']).stdout).length, 2);
  });

  test('looks at earlier tasks and finds a session by its id', () => {
    const home = tempDir();
    const folder = path.join(home, 'projects', 'my-shop');
    fs.mkdirSync(folder, { recursive: true });
    const file = save([person('Go'), bash('vercel --prod'), says('Live.'), person('What happened?'), bash('ls')], folder);
    fs.renameSync(file, path.join(folder, 'abc-123.jsonl'));
    const env = { CLAUDE_CONFIG_DIR: home };
    assert.match(cli(['--session', 'abc-123', '--back', '1'], env).stdout, LIVE);
    assert.match(cli(['--session', 'abc-123'], env).stdout, /None of the known rules/);
    assert.match(cli(['--session', 'abc-123', '--back', '9'], env).stdout, /None of the known rules/);
    assert.equal(cli(['--session', '../../etc/passwd'], env).status, 1);
  });

  test('explains wrong usage without a crash', () => {
    for (const [args, status] of [[[], 2], [['--nope'], 2], [['a', 'b'], 2], [['x.jsonl', '--back', '-1'], 2], [['missing.jsonl'], 1], [['--help'], 0]]) {
      const r = cli(args);
      assert.equal(r.status, status, args.join(' '));
      assert.doesNotMatch(r.stderr, /at .*\.js/);
    }
  });
});

describe('the plugin folder', () => {
  test('hook settings run node directly with the script as one argument', () => {
    const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
    const [hook] = hooks.Stop[0].hooks;
    assert.equal(hook.command, 'node');
    assert.deepEqual(hook.args, ['${CLAUDE_PLUGIN_ROOT}/hooks/stop.js']);
  });
  test('no dependencies, no network, no running of other programs', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.dependencies || pkg.devDependencies, undefined);
    const allowed = new Set(['fs', 'os', 'path', 'util']);
    for (const dir of ['src', 'hooks', 'cli']) {
      for (const name of fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js'))) {
        const code = fs.readFileSync(path.join(ROOT, dir, name), 'utf8');
        for (const [, what] of code.matchAll(/require\('([^']+)'\)/g)) assert.ok(what.startsWith('.') || allowed.has(what), `${name} uses ${what}`);
        assert.doesNotMatch(code, /\bfetch\(|\bimport\(|\beval\(|new Function/);
      }
    }
  });
  test('version numbers agree', () => {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.equal(read('package.json').version, read('.claude-plugin/plugin.json').version);
  });
});
