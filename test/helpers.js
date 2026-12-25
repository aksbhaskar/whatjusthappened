'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOOK = path.join(ROOT, 'hooks', 'stop.js');
const CLI = path.join(ROOT, 'cli', 'whatjusthappened.js');

let next = 0;
const id = (prefix) => `${prefix}_${String(++next).padStart(6, '0')}`;

const person = (text, extra = {}) => ({
  type: 'user', isSidechain: false, uuid: id('u'), promptId: id('prompt'),
  message: { role: 'user', content: text }, ...extra,
});

const says = (text, extra = {}) => ({
  type: 'assistant', isSidechain: false, uuid: id('a'),
  message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] }, ...extra,
});

/** One tool request and its result, in the shape Claude Code writes them. */
function use(tool, input, { output = '', exitCode = 0, result = true, extra = {} } = {}) {
  const toolId = id('toolu');
  const shell = tool === 'Bash' || tool === 'PowerShell';
  const failed = exitCode !== 0;
  const content = failed && shell ? `Exit code ${exitCode}\n${output}` : output;
  const records = [{
    type: 'assistant', isSidechain: false, uuid: id('a'),
    message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: toolId, name: tool, input }] },
  }];
  if (result) {
    records.push({
      type: 'user', isSidechain: false, uuid: id('r'),
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content, is_error: failed }] },
      toolUseResult: failed ? `Error: ${content}` : { stdout: output, stderr: '', interrupted: false }, ...extra,
    });
  }
  return records;
}

const bash = (command, options) => use('Bash', { command }, options);

function tempDir(name = 'wjh test ') {
  return fs.mkdtempSync(path.join(os.tmpdir(), name));
}

/** Give records a time, in seconds after a made-up start. */
const at = (seconds, records) =>
  [records].flat().map((r) => ({ ...r, timestamp: new Date(Date.UTC(2025, 0, 1) + seconds * 1000).toISOString() }));

/** Save what a helper agent did in its own record, next to the session, the way Claude Code does. */
function saveHelper(session, name, records, folder = '') {
  const dir = path.join(session.replace(/\.jsonl$/, ''), 'subagents', folder);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `agent-${name}.jsonl`);
  const mine = records.flat().map((r) => (typeof r === 'string' ? r : JSON.stringify({ ...r, isSidechain: true, agentId: name })));
  fs.writeFileSync(file, mine.join('\n') + '\n');
  return file;
}

function save(records, dir = tempDir()) {
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, records.flat().map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  return file;
}

/**
 * Run the hook the way Claude Code does: as its own process, with JSON on standard input.
 * NODE_USE_ENV_PROXY is left out because some versions of Node print a warning of their
 * own when it is set, and the tests check that the hook prints nothing unexpected.
 */
function runHook(input, { env = {}, hook = HOOK, cwd } = {}) {
  const result = spawnSync(process.execPath, [hook], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8', cwd, env: { ...process.env, NODE_USE_ENV_PROXY: undefined, WHATJUSTHAPPENED_DEBUG: '', ...env },
  });
  return { ...result, message: result.stdout ? JSON.parse(result.stdout).systemMessage : '' };
}

const stopInput = (file, extra = {}) => ({
  session_id: 'test', transcript_path: file, cwd: path.dirname(file), hook_event_name: 'Stop',
  stop_hook_active: false, last_assistant_message: 'All done.', ...extra,
});

module.exports = { ROOT, HOOK, CLI, person, says, use, bash, at, tempDir, save, saveHelper, runHook, stopInput };
