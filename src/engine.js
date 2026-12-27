'use strict';

const { readCommands } = require('./shell');
const { readArgs, hasFlag } = require('./args');
const { globMatch, anyGlob, normalizePath, pathMatch, fileNameMatch } = require('./glob');
const { safeToShow } = require('./redact');
const { debug } = require('./debug');

const SEVERITY = ['critical', 'high', 'medium', 'low'];
const SHELL_TOOLS = { Bash: 'bash', PowerShell: 'powershell' };
const WRITE_TOOLS = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
const FILE_READERS = new Set(['cat', 'type', 'get-content', 'gc', 'bat', 'less', 'more']);
const PRINTERS = new Set(['echo', 'printf', 'write-output', 'write-host']);
// Parts of a printed text that are not known before it runs, such as $NAME or %s, and codes for colours.
const UNKNOWN_PART = /\$\{[^}]*\}|\$\(\)|\$[\w:]+|\$[?!#@*$]|\\(?:e|033|x1b)\[[\d;]*m|\\[a-z]|%[-\d.]*[a-z]/gi;
const MAX_COMPARED = 2e8;

// ./site, ../site, index.html or C:\site, but not "site", which could be the name of a command.
const CLEARLY_A_PATH = /^(?!.*:\/\/).*[./\\]/;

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
      if (s === '<path>') return CLEARLY_A_PATH.test(parsed.plain[0] || '');
      const parts = s.split(' ').filter(Boolean);
      return parts.length ? parts.every((p, i) => parsed.plain[i] === p) : parsed.plain.length === 0;
    });
    if (hit === undefined) return null;
    if (hit !== '<path>') rest = parsed.plain.slice(hit.split(' ').filter(Boolean).length);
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

/**
 * Leave out the lines that the command printed itself, with "echo" for example. They are
 * Claude's words, not an answer from the program, so they prove nothing.
 */
function withoutOwnWords(lines, commands) {
  const exact = new Set();
  const patterns = new Set();
  for (const { name, args } of commands) {
    if (!PRINTERS.has(name)) continue;
    const together = args.filter((a) => !/^-[neE]+$/.test(a)).join(' ');
    for (const text of [together, ...args].flatMap((a) => a.split(/\n|\\n/))) {
      const line = text.replace(UNKNOWN_PART, '*').trim();
      if (!line.includes('*')) exact.add(line);
      // Nothing but unknown parts, as in echo "$RESULT", may well repeat what a program said.
      else if (/[^*\s]/.test(line)) patterns.add(line);
    }
  }
  const globs = [...patterns];
  const size = (list) => list.reduce((sum, l) => sum + l.length, 0);
  // Too much to compare quickly, so none of it counts as proof.
  if (size(lines) * size(globs) > MAX_COMPARED) return [];
  return lines.filter((l) => !exact.has(l) && !anyGlob(globs, l));
}

/** What a call printed. Most calls match no rule, so the lines are cut only when a rule asks for them. */
function evidenceOf(call, usable, commands = []) {
  let lines;
  return {
    usable,
    get lines() {
      return (lines ||= withoutOwnWords(outputLines(call.output), commands));
    },
  };
}

// Programs that show lines of a file when they are given one, and otherwise pass on what another program
// sends them. "first" holds the words before the file names, such as the text to look for, unless one of
// the options in "instead" gives it. With an option in "hides" the lines are not shown.
const GREP = {
  first: 1,
  instead: ['-e', '--regexp', '-f', '--file'],
  hides: ['-q', '--quiet', '--silent', '-c', '--count', '-l', '--files-with-matches', '-L', '--files-without-match'],
  allFiles: ['-r', '-R', '--recursive', '--dereference-recursive'],
  valueFlags: [
    '-e', '--regexp', '-f', '--file', '-m', '--max-count', '-A', '--after-context', '-B', '--before-context',
    '-C', '--context', '-d', '--directories', '-D', '--devices', '--label', '--binary-files',
    '--include', '--exclude', '--exclude-from', '--exclude-dir',
  ],
};
const LINE_READERS = new Map(Object.entries({
  tail: { first: 0, valueFlags: ['-n', '--lines', '-c', '--bytes', '-b', '-s', '--sleep-interval', '--pid', '--max-unchanged-stats'] },
  head: { first: 0, valueFlags: ['-n', '--lines', '-c', '--bytes'] },
  grep: GREP,
  egrep: GREP,
  fgrep: GREP,
  sed: {
    first: 1,
    instead: ['-e', '--expression', '-f', '--file'],
    hides: ['-i', '-I', '--in-place'],
    valueFlags: ['-e', '--expression', '-f', '--file', '-l', '--line-length'],
  },
  awk: { first: 1, instead: ['-f', '--file'], valueFlags: ['-f', '--file', '-F', '--field-separator', '-v', '--assign'] },
}));
// "-" is what another program sends, "+5" is a line number for tail, and "name=value" is a setting for awk.
const NOT_A_FILE = /^(-|\+\d+|[A-Za-z_]\w*=.*)$/;
const samePath = (file) => file.replace(/^(\.\/)+/, '');

/** The stored files of which this command shows lines. */
function filesShown({ name, args }) {
  const reader = LINE_READERS.get(name);
  if (!reader) return [];
  const parsed = readArgs(args, reader);
  const has = (flags = []) => flags.some((f) => hasFlag(parsed, f));
  if (has(reader.hides)) return [];
  const files = parsed.plain.slice(has(reader.instead) ? 0 : reader.first).filter((a) => !NOT_A_FILE.test(a));
  return files.length || !has(reader.allFiles) ? files.map(samePath) : ['.'];
}

/** Files that this command starts afresh, with ">" or "tee". What they hold is new. */
function freshFiles({ name, args, fresh = [] }) {
  if (name !== 'tee') return fresh;
  const parsed = readArgs(args);
  return hasFlag(parsed, '-a') || hasFlag(parsed, '--append') ? fresh : [...fresh, ...parsed.plain];
}

/**
 * Whether some of the output may be old lines from a stored file. A file is new only
 * once it was started afresh, so the commands must be in the order in which they run.
 */
function showsOldLines(inOrder) {
  const fresh = new Set();
  return inOrder.some((command) => {
    const old = filesShown(command).some((file) => !fresh.has(file));
    for (const file of freshFiles(command)) fresh.add(samePath(file));
    return old;
  });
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
  if (!evidence.usable) {
    // These may be old lines from a stored file, so they leave open what this command did.
    if (m.proof === 'or-nothing') return saw(output.happened) || saw(output.started) ? 'attempted' : null;
    if (saw(output.nothing)) return 'attempted';
  }
  if (outcome === null) {
    if (evidence.usable && saw(output.failed)) return 'failed';
    return m.proof === 'or-nothing' && !started ? null : 'attempted';
  }
  if (hit.unconfirmed || m.proof === 'required') return 'attempted';
  return m.proof === 'or-nothing' ? null : 'happened';
}

/** Output that shows a stored file proves nothing. */
function evidenceFrom(call, commands, inOrder) {
  if (showsOldLines(inOrder)) return evidenceOf(call, false, commands);
  const suspicious = commands.some(
    (c) => FILE_READERS.has(c.name) || (c.name === 'git' && ['log', 'show', 'diff'].includes(c.args[0])),
  );
  return evidenceOf(call, commands.length < 2 || !suspicious, commands);
}

/* ---------- putting it together ---------- */

function actionsIn(call) {
  const shell = SHELL_TOOLS[call.tool];
  if (shell) {
    const inOrder = [];
    const commands = readCommands(call.input.command, call.outcome, shell, inOrder);
    const evidence = evidenceFrom(call, commands, inOrder);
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
 * Something not confirmed is left out when it is also known to have happened, for example
 * at a second try. When the names differ it was about something else, so that part stays.
 */
function withoutConfirmed(items) {
  const happened = new Map(items.filter((i) => i.status === 'happened').map((i) => [i.id, i.targets]));
  return items.flatMap((item) => {
    const done = item.status === 'attempted' && happened.get(item.id);
    if (!done) return [item];
    const targets = new Map([...item.targets].filter(([target]) => !done.has(target)));
    return targets.size ? [{ ...item, targets }] : [];
  });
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
          targets: new Map(),
        };
        item.count++;
        item.order = order++;
        // "uploads" and "./uploads/" are the same thing, shown the way it was written first.
        for (const name of r.names) if (!item.targets.has(normalizePath(name))) item.targets.set(normalizePath(name), name);
        items.set(key, item);
      }
    }
  }
  const rank = { happened: 0, attempted: 1, failed: 2 };
  return withoutConfirmed([...items.values()])
    .sort(
      (a, b) =>
        SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity) ||
        rank[a.status] - rank[b.status] ||
        b.order - a.order,
    )
    .map(({ order: _, targets, ...item }) => {
      const names = [...targets.values()];
      return { ...item, names: names.filter(safeToShow), hidden: !names.every(safeToShow) };
    });
}

/** What belongs in the short note: things that happened, plus serious things that may have. */
function worthShowing(items) {
  return items.filter(
    (i) => i.status === 'happened' || (i.status === 'attempted' && (i.severity === 'critical' || i.severity === 'high')),
  );
}

module.exports = { explain, worthShowing };
