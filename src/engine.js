'use strict';

const { readCommands } = require('./shell');
const { readArgs, hasFlag } = require('./args');
const { globMatch, anyGlob, pathMatch, fileNameMatch } = require('./glob');
const { safeToShow } = require('./redact');
const { debug } = require('./debug');

const SEVERITY = ['critical', 'high', 'medium', 'low'];
const SHELL_TOOLS = { Bash: 'bash', PowerShell: 'powershell' };
const WRITE_TOOLS = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
const FILE_READERS = new Set(['cat', 'type', 'get-content', 'gc', 'bat', 'less', 'more']);

/* ---------- does this action match this rule? ---------- */

function matchCommand(m, pack, cmd) {
  const program = pack.programs[m.program];
  if (program.shell && program.shell !== cmd.shell) return null;
  if (!program.names.includes(cmd.name)) return null;
  const parsed = readArgs(cmd.args, program);
  if (hasFlag(parsed, '--help')) return null;
  // "-h" can also be an option with a value, such as a homepage. At the very end it asks for help.
  if (cmd.args.at(-1) === '-h') return null;

  let rest = parsed.plain;
  if (m.subcommand) {
    const hit = m.subcommand.find((s) => {
      const parts = s.split(' ').filter(Boolean);
      return parts.length ? parts.every((p, i) => parsed.plain[i] === p) : parsed.plain.length === 0;
    });
    if (hit === undefined) return null;
    rest = parsed.plain.slice(hit.split(' ').filter(Boolean).length);
  }
  if (m.flagsAny && !m.flagsAny.some((f) => hasFlag(parsed, f))) return null;
  if (m.flagsNone && m.flagsNone.some((f) => hasFlag(parsed, f))) return null;
  if (m.argsAny && !rest.some((a) => anyGlob(m.argsAny, a))) return null;
  if (m.argsNone && rest.some((a) => anyGlob(m.argsNone, a))) return null;
  if (rest.length < (m.minArgs || 0)) return null;
  if (m.argsAny) rest = rest.filter((a) => !anyGlob(m.argsAny, a));
  if (m.pathsAny) {
    rest = rest.filter((a) => fileNameMatch(m.pathsAny, a));
    if (!rest.length) return null;
  }
  if (m.pathsIgnore) {
    rest = rest.filter((a) => !pathMatch(m.pathsIgnore, a));
    if (!rest.length) return null;
  }
  return { names: rest, byPath: Boolean(m.pathsAny), unconfirmed: (m.unconfirmedFlags || []).some((f) => hasFlag(parsed, f)) };
}

function matchWrites(m, paths) {
  const names = paths.filter((p) => fileNameMatch(m.pathsAny, p) && !(m.pathsNone && fileNameMatch(m.pathsNone, p)));
  return names.length ? { names } : null;
}

function matchTool(m, call) {
  if (!globMatch(m.tool, call.tool)) return null;
  for (const [key, value] of Object.entries(m.input || {})) if (call.input[key] !== value) return null;
  return { names: [] };
}

/* ---------- did it really happen? ---------- */

function outputLines(text) {
  return String(text)
    .slice(0, 2000000)
    .split('\n')
    .slice(0, 20000)
    .map((l) => l.slice(0, 2000).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim())
    .filter(Boolean);
}

/** What a call printed. Most calls match no rule, so the lines are cut only when a rule asks for them. */
function evidenceOf(call, usable) {
  let lines;
  return {
    usable,
    get lines() {
      return (lines ||= outputLines(call.output));
    },
  };
}

/**
 * happened  - the exit code or the program's own output proves it
 * attempted - it was started, but nothing proves how it ended
 * failed    - it did not succeed
 * null      - it ran but there was nothing to do
 */
function statusOf(rule, m, hit, outcome, evidence) {
  const saw = (list) => Boolean(list) && evidence.lines.some((l) => anyGlob(list, l));
  const output = rule.output || {};
  if (outcome === 'fail') return 'failed';
  if (evidence.usable && saw(output.happened)) return 'happened';
  // Printed before the work was done, so it proves nothing without a good exit code.
  const started = evidence.usable && saw(output.started);
  if (started && outcome === 'ok' && !hit.unconfirmed) return 'happened';
  if (evidence.usable && !started && saw(output.nothing)) return null;
  if (outcome === null) {
    if (evidence.usable && saw(output.failed)) return 'failed';
    return m.proof === 'or-nothing' && !started ? null : 'attempted';
  }
  if (hit.unconfirmed || m.proof === 'required') return 'attempted';
  return m.proof === 'or-nothing' ? null : 'happened';
}

/** Output that shows a stored file, or that the command printed itself, proves nothing. */
function evidenceFrom(call, commands) {
  const suspicious = commands.some(
    (c) =>
      FILE_READERS.has(c.name) ||
      (c.name === 'git' && ['log', 'show', 'diff'].includes(c.args[0])) ||
      (['echo', 'printf', 'write-output', 'write-host'].includes(c.name) && c.args.join(' ').includes('->')),
  );
  return evidenceOf(call, commands.length < 2 || !suspicious);
}

/* ---------- putting it together ---------- */

function actionsIn(call) {
  const shell = SHELL_TOOLS[call.tool];
  if (shell) {
    const commands = readCommands(call.input.command, call.outcome, shell);
    const evidence = evidenceFrom(call, commands);
    return commands.map((cmd) => ({ cmd, writes: cmd.writes, outcome: cmd.outcome, evidence }));
  }
  const evidence = evidenceOf(call, true);
  const key = WRITE_TOOLS[call.tool];
  const target = key && call.input[key];
  return [{ call, writes: typeof target === 'string' ? [target] : [], outcome: call.outcome, evidence }];
}

/**
 * A specific rule hides a general one. When it was about certain files, it hides
 * only those, so that other things deleted by the same command are still reported.
 */
function withoutReplaced(results) {
  const kept = [];
  for (const general of results) {
    const specific = results.filter((r) => r.pack.id === general.pack.id && (r.rule.replaces || []).includes(general.rule.id));
    const names = general.names.filter((n) => !specific.some((r) => r.names.includes(n)));
    if (!specific.length) kept.push(general);
    else if (specific.every((r) => r.byPath) && names.length) kept.push({ ...general, names });
  }
  return kept;
}

function resultsFor(action, packs) {
  const results = [];
  for (const pack of packs) {
    for (const rule of pack.rules) {
      for (const m of rule.match) {
        let hit = null;
        if (m.type === 'command' && action.cmd) hit = matchCommand(m, pack, action.cmd);
        else if (m.type === 'write' && action.writes.length) hit = matchWrites(m, action.writes);
        else if (m.type === 'tool' && action.call) hit = matchTool(m, action.call);
        if (!hit) continue;
        const status = statusOf(rule, m, hit, action.outcome, action.evidence);
        if (status) results.push({ rule, pack, status, names: hit.names, byPath: hit.byPath });
        break;
      }
    }
  }
  return withoutReplaced(results).map((r) => ({ ...r, names: r.rule.show ? r.names : [] }));
}

/**
 * Explain a list of tool calls.
 * @returns {{id,service,status,severity,category,text,docs,count,names}[]} most serious first
 */
function explain(calls, packs) {
  const items = new Map();
  let order = 0;
  for (const call of calls) {
    let actions = [];
    try {
      actions = actionsIn(call);
    } catch (error) {
      debug('a command could not be read', error);
    }
    for (const action of actions) {
      for (const r of resultsFor(action, packs)) {
        const key = `${r.pack.id}/${r.rule.id} ${r.status}`;
        const item = items.get(key) || {
          id: `${r.pack.id}/${r.rule.id}`,
          service: r.pack.name,
          status: r.status,
          severity: r.rule.severity,
          category: r.rule.category,
          text: r.rule.text,
          docs: r.rule.docs,
          count: 0,
          names: [],
          hidden: false,
        };
        item.count++;
        item.order = order++;
        for (const name of r.names) {
          if (!safeToShow(name)) item.hidden = true;
          else if (!item.names.includes(name)) item.names.push(name);
        }
        items.set(key, item);
      }
    }
  }
  const all = [...items.values()];
  const rank = { happened: 0, attempted: 1, failed: 2 };
  return all
    .filter((i) => i.status !== 'attempted' || !all.some((o) => o.id === i.id && o.status === 'happened'))
    .sort(
      (a, b) =>
        SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity) ||
        rank[a.status] - rank[b.status] ||
        b.order - a.order,
    )
    .map(({ order: _, ...item }) => item);
}

/** What belongs in the short note: things that happened, plus serious things that may have. */
function worthShowing(items) {
  return items.filter(
    (i) => i.status === 'happened' || (i.status === 'attempted' && (i.severity === 'critical' || i.severity === 'high')),
  );
}

module.exports = { explain, worthShowing };
