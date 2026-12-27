'use strict';

/**
 * A small reader for Bash and PowerShell command text. It never runs anything.
 *
 * It answers one question: which programs did this text start, and what does the
 * overall exit code prove about each of them? Text that is only quoted, echoed,
 * commented out or fed in as a document never counts as a program being started.
 *
 * Outcomes: 'ok' (proved to succeed), 'fail' (proved not to), null (not proved).
 */

const MAX_DEPTH = 8;
const MAX_LENGTH = 200000;
const MAX_NESTING = 200;
const MAX_SUM = 300;

const LOOP_OR_IF = { if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' };
const FILLER = new Set(['then', 'else', 'elif', 'do']);
const COMMAND_FOLLOWS = new Set([...FILLER, 'if', 'while', 'until', '{', '!']);

/* ---------- splitting text into words and operators ---------- */

/** For sums such as ((1 << 2)): the position after the "))", or -1 when this holds commands instead. */
function endOfSum(src, start) {
  // src[start] is just after the opening "((".
  let depth = 0;
  for (let i = start; i < src.length && i < start + MAX_SUM; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && depth-- === 0) return src[i + 1] === ')' ? i + 2 : -1;
  }
  return -1;
}

/**
 * Split text from a position into words and operators. With inside set, the text is
 * what follows "$(", and reading stops at the ")" that belongs to it. Reading it word by
 * word is the only safe way to find that bracket: documents, comments and the branches
 * of a case may all hold a ")" or a quote of their own.
 * @returns {{tokens:object[],end:number}} end is -1 when the closing bracket is missing
 */
function tokenize(src, shell, depth, from = 0, inside = false) {
  const ps = shell === 'powershell';
  const esc = ps ? '`' : '\\';
  const tokens = [];
  const heredocs = [];
  const cases = [];
  let brackets = 0;
  let braces = 0;
  let word = null;
  let i = from;

  const begin = () => (word = word || { t: 'word', v: '', quoted: false, subs: [] });
  const flush = () => {
    if (!word) return;
    if (inside && !word.quoted && (word.v === 'case' || word.v === 'esac')) {
      const prev = tokens[tokens.length - 1];
      if (!prev || prev.t === 'op' || (!prev.quoted && COMMAND_FOLLOWS.has(prev.v))) {
        if (word.v === 'case') cases.push(brackets);
        else cases.pop();
      }
    }
    tokens.push(word);
    word = null;
  };
  const op = (v) => {
    flush();
    tokens.push({ t: 'op', v });
  };
  const substitute = (start) => {
    // start is just after "(". Commands in here do run, but nothing proves how they ended.
    const sum = !ps && src[start] === '(' ? endOfSum(src, start + 1) : -1;
    if (depth >= MAX_NESTING) throw new Error('too deeply nested');
    const inner = sum === -1 ? tokenize(src, shell, depth + 1, start, true) : tokenize(src.slice(start + 1, sum - 2), shell, depth + 1);
    if (inner.end === -1) return src.length;
    begin();
    word.v += '$()';
    if (sum !== -1) for (const tok of inner.tokens) word.subs.push(...(tok.subs || []));
    else if (depth < MAX_DEPTH) word.subs.push(arrange(inner.tokens, shell));
    return sum === -1 ? inner.end : sum;
  };

  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];

    if (c === esc && next !== undefined) {
      if (next === '\n') i += 2;
      else if (next === '\r' && src[i + 2] === '\n') i += 3;
      else {
        begin();
        word.v += next;
        i += 2;
      }
    } else if (braces && !'\'"`$'.includes(c)) {
      // Inside ${...} a space, ";" or bracket is only text.
      if (c === '}') braces--;
      word.v += c;
      i++;
    } else if (!ps && c === '$' && next === '{') {
      begin();
      word.v += '${';
      braces++;
      i += 2;
    } else if (!ps && c === '$' && next === "'") {
      // $'...' is the one kind of single quotes in which a backslash protects a quote.
      begin();
      word.quoted = true;
      i += 2;
      while (i < src.length && src[i] !== "'") {
        if (src[i] === '\\' && src[i + 1] !== undefined) {
          word.v += '\\\'"'.includes(src[i + 1]) ? src[i + 1] : src.slice(i, i + 2);
          i += 2;
        } else word.v += src[i++];
      }
      i++;
    } else if (ps && c === '@' && (next === '"' || next === "'")) {
      const end = src.indexOf('\n' + next + '@', i + 2);
      begin();
      word.quoted = true;
      i = end === -1 ? src.length : end + 3;
    } else if (c === "'") {
      let end = src.indexOf("'", i + 1);
      if (end === -1) end = src.length;
      begin();
      word.quoted = true;
      word.v += src.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      begin();
      word.quoted = true;
      i++;
      const open = [];
      while (i < src.length && (src[i] !== '"' || open.length)) {
        if (src[i] === esc && src[i + 1] !== undefined) {
          const e = src[i + 1];
          if (ps || '$`"\\\n'.includes(e)) word.v += e === '\n' ? '' : e;
          else word.v += src[i] + e;
          i += 2;
        } else if (src[i] === '$' && src[i + 1] === '(') {
          i = substitute(i + 2);
        } else if (!ps && src[i] === '`') {
          const end = src.indexOf('`', i + 1);
          if (end === -1) i = src.length;
          else {
            if (depth < MAX_DEPTH) word.subs.push(parse(src.slice(i + 1, end), shell, depth + 1));
            i = end + 1;
          }
        } else {
          // "${x:-"a b"}" is one piece of text, with quotes inside the braces.
          const top = open[open.length - 1];
          if (!ps && src[i] === '$' && src[i + 1] === '{') open.push('{');
          else if (src[i] === '}' && top === '{') open.pop();
          else if (src[i] === '"') top === '"' ? open.pop() : open.push('"');
          if (src[i] !== '"') word.v += src[i];
          i++;
        }
      }
      i++;
    } else if (!ps && c === '`') {
      const end = src.indexOf('`', i + 1);
      begin();
      if (end === -1) i = src.length;
      else {
        if (depth < MAX_DEPTH) word.subs.push(parse(src.slice(i + 1, end), shell, depth + 1));
        i = end + 1;
      }
    } else if (c === '$' && next === '(') {
      i = substitute(i + 2);
    } else if (ps && c === '<' && next === '#') {
      const end = src.indexOf('#>', i + 2);
      flush();
      i = end === -1 ? src.length : end + 2;
    } else if (c === '#' && !word) {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '\n') {
      op('\n');
      i++;
      while (heredocs.length) {
        const { mark, dash, quoted } = heredocs.shift();
        let joined = false;
        while (i < src.length) {
          let end = src.indexOf('\n', i);
          if (end === -1) end = src.length;
          let line = src.slice(i, end).replace(/\r$/, '');
          if (dash) line = line.replace(/^\t+/, '');
          if (inside && !joined && line.startsWith(mark + ')')) {
            i = src.indexOf(mark, i) + mark.length;
            break;
          }
          i = end + 1;
          if (line === mark && !joined) break;
          // A backslash at the end of a line joins the next line to it, unless the mark was quoted.
          joined = !quoted && /\\*$/.exec(line.slice(-1000))[0].length % 2 === 1;
        }
      }
    } else if (c === ' ' || c === '\t' || c === '\r') {
      flush();
      i++;
    } else if (c === '&') {
      if (next === '&') {
        op('&&');
        i += 2;
      } else if (next === '>') {
        flush();
        const adds = src[i + 2] === '>';
        i += adds ? 3 : 2;
        tokens.push({ t: 'redir', v: '>', adds });
      } else {
        op('&');
        i++;
      }
    } else if (c === '|') {
      op(next === '|' ? '||' : '|');
      i += next === '|' || next === '&' ? 2 : 1;
    } else if (c === ';') {
      op(';');
      i++;
      if (src[i] === ';' || (!ps && src[i] === '&')) tokens[tokens.length - 1].ends = true;
      while (src[i] === ';' || (src[i] === '&' && src[i - 1] === ';')) i++;
    } else if (c === '<' || c === '>') {
      if (word && !word.quoted && (/^\d$/.test(word.v) || (ps && word.v === '*'))) word = null;
      flush();
      if (!ps && next === '(') {
        i = substitute(i + 2);
      } else if (c === '<' && next === '<' && src[i + 2] === '<') {
        tokens.push({ t: 'redir', v: '<' });
        i += 3;
      } else if (!ps && c === '<' && next === '<') {
        i += 2;
        const dash = src[i] === '-';
        if (dash) i++;
        while (src[i] === ' ' || src[i] === '\t') i++;
        let mark = '';
        let quote = '';
        let quoted = false;
        while (i < src.length && (quote || !/[\s;|&<>()]/.test(src[i]))) {
          if (quote) {
            if (src[i] === quote) quote = '';
            else mark += src[i];
          } else if (src[i] === "'" || src[i] === '"') {
            quote = src[i];
            quoted = true;
          } else if (src[i] === '\\') quoted = true;
          else mark += src[i];
          i++;
        }
        if (mark || quoted) heredocs.push({ mark, dash, quoted });
      } else if (next === '&') {
        i += 2;
        if (/[\d-]/.test(src[i] || '')) while (/[\d-]/.test(src[i] || '')) i++;
        else tokens.push({ t: 'redir', v: c });
      } else {
        tokens.push({ t: 'redir', v: c === '<' ? '<' : '>', adds: next === '>' });
        i += next === '>' || next === '|' ? 2 : 1;
      }
    } else if (!ps && c === '(' && next === '(' && !word && endOfSum(src, i + 2) !== -1) {
      const end = endOfSum(src, i + 2);
      const inner = tokenize(src.slice(i + 2, end - 2), shell, depth + 1);
      tokens.push({ t: 'sum', subs: inner.tokens.flatMap((tok) => tok.subs || []) });
      i = end;
    } else if (c === '(' || c === ')') {
      op(c);
      i++;
      if (c === '(') brackets++;
      else if (inside && cases[cases.length - 1] === brackets) continue; // the "pattern)" of a case branch
      else if (inside && brackets === 0) {
        tokens.pop();
        return { tokens, end: i };
      } else brackets--;
    } else if (ps && (c === '{' || c === '}') && !(word && src[i - 1] === '$')) {
      op(c);
      i++;
    } else {
      begin();
      word.v += c;
      i++;
    }
  }
  flush();
  return { tokens, end: inside ? -1 : src.length };
}

/* ---------- arranging words into lists, pipelines and commands ---------- */

function parse(src, shell, depth = 0) {
  return arrange(tokenize(src, shell, depth).tokens, shell);
}

function arrange(tokens, shell) {
  let pos = 0;
  let level = 0;

  const peek = () => tokens[pos];
  const isOp = (tok, v) => Boolean(tok) && tok.t === 'op' && tok.v === v;
  const bare = (tok) => (tok && tok.t === 'word' && !tok.quoted ? tok.v : null);

  function script(stop) {
    const lists = [];
    // Only one branch of an if or case runs, so each list that starts one is marked.
    let pattern = stop === 'esac';
    let branch = false;
    while (pos < tokens.length) {
      const tok = peek();
      if (isOp(tok, '\n') || isOp(tok, ';') || isOp(tok, '&')) {
        if (tok.ends && stop === 'esac') pattern = true;
        pos++;
        continue;
      }
      if (stop && (isOp(tok, stop) || bare(tok) === stop)) break;
      if (pattern) {
        // The "pattern)" part of a case branch.
        skipTo((t) => isOp(t, ')'));
        pos++;
        pattern = false;
        branch = true;
        continue;
      }
      if (isOp(tok, ')') || isOp(tok, '}')) {
        pos++;
        continue;
      }
      if (FILLER.has(bare(tok))) {
        pos++;
        branch = true;
        continue;
      }
      const before = pos;
      lists.push({ ...andOr(stop), branch });
      branch = false;
      if (pos === before) pos++;
    }
    return { lists };
  }

  function andOr(stop) {
    const items = [pipeline(stop)];
    const ops = [];
    while (isOp(peek(), '&&') || isOp(peek(), '||')) {
      ops.push(tokens[pos++].v);
      while (isOp(peek(), '\n')) pos++;
      items.push(pipeline(stop));
    }
    return { items, ops, background: isOp(peek(), '&') };
  }

  function pipeline(stop) {
    let negated = false;
    while (bare(peek()) === '!' || (bare(peek()) === 'time' && startsBlock(tokens[pos + 1]))) {
      if (bare(peek()) === '!') negated = true;
      pos++;
    }
    const nodes = [command(stop)];
    while (isOp(peek(), '|')) {
      pos++;
      while (isOp(peek(), '\n')) pos++;
      nodes.push(command(stop));
    }
    return { nodes, negated };
  }

  function startsBlock(tok) {
    const word = bare(tok);
    return shell !== 'powershell' && (isOp(tok, '(') || word === '{' || word === '!' || Object.prototype.hasOwnProperty.call(LOOP_OR_IF, word));
  }

  function skipTo(test) {
    while (pos < tokens.length && !test(peek())) pos++;
  }

  function nested(close, kind) {
    if (++level > MAX_NESTING) throw new Error('too deeply nested');
    const inner = script(close);
    level--;
    if (pos < tokens.length) pos++;
    return { type: kind, script: inner };
  }

  function command(stop) {
    if (shell !== 'powershell') {
      while (FILLER.has(bare(peek()))) {
        pos++;
        while (isOp(peek(), '\n')) pos++;
      }
      const first = bare(peek());
      if (first && Object.prototype.hasOwnProperty.call(LOOP_OR_IF, first)) {
        pos++;
        if (peek() && peek().t === 'sum') pos++;
        else if (first === 'for' || first === 'select') skipTo((t) => isOp(t, ';') || isOp(t, '\n'));
        if (first === 'case') {
          skipTo((t) => bare(t) === 'in');
          pos++;
        }
        return trailing(nested(LOOP_OR_IF[first], 'maybe'));
      }
      if (first === '{') {
        pos++;
        return trailing(nested('}', 'group'));
      }
      if (first === '[[') {
        skipTo((t) => bare(t) === ']]');
        pos++;
        return { type: 'none' };
      }
      if (first === 'function') {
        const name = tokens[pos + 1];
        pos += 2;
        if (isOp(peek(), '(') && isOp(tokens[pos + 1], ')')) pos += 2;
        return define(name ? name.v : '', stop);
      }
      if (peek() && peek().t === 'sum') return trailing({ type: 'command', words: [], writes: [], inner: tokens[pos++].subs });
    } else if (isOp(peek(), '&')) pos++;
    if (isOp(peek(), '(')) {
      pos++;
      return trailing(nested(')', shell === 'powershell' ? 'maybe' : 'subshell'));
    }
    return simple();
  }

  function define(name, stop) {
    // name() { ... } only defines something. It does not run it.
    if (++level > MAX_NESTING) throw new Error('too deeply nested');
    while (isOp(peek(), '\n')) pos++;
    const body = command(stop);
    level--;
    return { type: 'define', name, body };
  }

  function trailing(node) {
    // Redirects after a bracketed group.
    while (peek() && peek().t === 'redir') {
      const { v: dir, adds } = tokens[pos++];
      if (peek() && peek().t === 'word') {
        if (dir === '>') (node.writes = node.writes || []).push(peek().v);
        if (dir === '>' && !adds) (node.fresh = node.fresh || []).push(peek().v);
        pos++;
      }
    }
    return node;
  }

  function simple() {
    const words = [];
    const writes = [];
    let fresh;
    const inner = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (tok.t === 'redir') {
        pos++;
        if (peek() && peek().t === 'word') {
          if (tok.v === '>') writes.push(peek().v);
          if (tok.v === '>' && !tok.adds) (fresh = fresh || []).push(peek().v);
          inner.push(...peek().subs);
          pos++;
        }
      } else if (tok.t === 'word') {
        if (shell !== 'powershell' && words.length && !tok.quoted && tok.v === '}') break;
        words.push(tok);
        inner.push(...tok.subs);
        pos++;
      } else if (isOp(tok, '(') && shell !== 'powershell' && words.length && /^\w+\+?=$/.test(words[words.length - 1].v)) {
        // name=(...) stores a list of words. It does not run them.
        skipTo((t) => isOp(t, ')'));
        pos++;
      } else if (isOp(tok, '(') && shell !== 'powershell' && words.length === 1 && isOp(tokens[pos + 1], ')')) {
        pos += 2;
        return define(words[0].v, null);
      } else if (shell === 'powershell' && (isOp(tok, '(') || isOp(tok, '{'))) {
        pos++;
        inner.push(nested(tok.v === '(' ? ')' : '}', 'maybe').script);
      } else break;
    }
    if (shell === 'powershell' && words.length && words[0].v.toLowerCase() === 'function') return { type: 'none' };
    return { type: 'command', words, writes, fresh, inner };
  }

  return script(null);
}

/* ---------- working out what the exit code proves ---------- */

// Programs that start another program. The list holds options that take a value.
// https://docs.astral.sh/uv/reference/cli/#uv-run
// https://docs.astral.sh/uv/reference/cli/#uv-tool-run
const UV_VALUE_FLAGS = [
  '-w', '--with', '--with-editable', '--with-requirements', '--env-file', '--python-platform',
  '--index', '--default-index', '-i', '--index-url', '--extra-index-url', '-f', '--find-links',
  '--index-strategy', '--keyring-provider', '-P', '--upgrade-package', '--upgrade-group',
  '--resolution', '--prerelease', '--prerelease-package', '--fork-strategy', '--exclude-newer',
  '--exclude-newer-package', '--no-sources-package', '--reinstall-package', '--link-mode',
  '-C', '--config-setting', '--config-settings-package', '--no-build-isolation-package',
  '--no-build-package', '--no-binary-package', '--cache-dir', '--refresh-package', '-p', '--python',
  '--color', '--allow-insecure-host', '--trusted-host', '--directory', '--project', '--config-file',
  '--tls-ca-store', '--python-preference', '--preview-features',
];
const UV_RUN_FLAGS = [...UV_VALUE_FLAGS, '--extra', '--no-extra', '--group', '--no-group',
  '--only-group', '--no-editable-package', '--package'];
const UVX_FLAGS = [...UV_VALUE_FLAGS, '--from', '-c', '--constraints', '--constraint', '-b', '--build-constraints',
  '--build-constraint', '--overrides', '--override', '--torch-backend'];
// https://pipx.pypa.io/stable/reference/cli.html#pipx-run
const PIPX_RUN_FLAGS = [
  '--with', '--spec', '--python', '--fetch-python',
  '--index-url', '-i', '--pip-args', '--cooldown', '--backend',
];
// Poetry takes its general options after "run" as well. https://python-poetry.org/docs/cli/#global-options
const POETRY_FLAGS = ['-C', '--directory', '-P', '--project'];
const RUNNER_STOP_FLAGS = {
  uv: ['-m', '--module', '-s', '--script', '--gui-script'],
  uvx: [],
  pipx: ['--path', '--python-args'],
  poetry: [],
  pipenv: [],
};
const RUNNER_HELP_FLAGS = ['-h', '--help', '-V', '--version'];
const RUNNER_VALUE_FLAGS = { uv: UV_RUN_FLAGS, pipx: PIPX_RUN_FLAGS, poetry: POETRY_FLAGS, pipenv: [] };

const WRAPPERS = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-T', '-U', '-D', '-R', '--user', '--group'],
  env: ['-u', '--unset', '-C', '--chdir'],
  command: [],
  builtin: [],
  exec: ['-a'],
  nohup: [],
  time: [],
  nice: ['-n'],
  timeout: ['-s', '--signal', '-k', '--kill-after'],
  stdbuf: ['-i', '-o', '-e'],
  npx: ['-p', '--package', '-w', '--workspace'],
  pnpx: ['--package'],
  bunx: [],
  uvx: UVX_FLAGS,
};
const RUNNERS = { npm: ['exec', 'x'], pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'], bun: ['x'], uv: ['run'], pipx: ['run'], poetry: ['run'], pipenv: ['run'] };
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const POWERSHELLS = new Set(['powershell', 'pwsh']);

function programName(raw) {
  let name = String(raw).replace(/\\/g, '/').split('/').pop().toLowerCase();
  name = name.replace(/\.(exe|cmd|bat|ps1)$/, '');
  const at = name.indexOf('@');
  return at > 0 ? name.slice(0, at) : name;
}

/** Strip NAME=value prefixes and wrappers such as sudo and npx. */
function unwrap(words) {
  let rest = words;
  for (let guard = 0; guard < 10; guard++) {
    while (rest.length && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(rest[0].v)) rest = rest.slice(1);
    if (!rest.length) return null;
    let name = programName(rest[0].v);
    let valued;
    let from = 1;
    if (name === 'uv' && rest[1]?.v === 'tool' && rest[2]?.v === 'run') {
      name = 'uvx';
      valued = UVX_FLAGS;
      from = 3;
    } else if (Object.prototype.hasOwnProperty.call(WRAPPERS, name)) valued = WRAPPERS[name];
    else if (Object.prototype.hasOwnProperty.call(RUNNERS, name) && rest[1] && RUNNERS[name].includes(rest[1].v)) {
      valued = RUNNER_VALUE_FLAGS[name] || WRAPPERS.npx;
      from = 2;
    } else return { name, args: rest.slice(1) };

    let i = from;
    while (i < rest.length && rest[i].v.startsWith('-')) {
      if (rest[i].v === '--') {
        i++;
        break;
      }
      if (Object.prototype.hasOwnProperty.call(RUNNER_STOP_FLAGS, name)) {
        const option = rest[i].v;
        const equal = option.indexOf('=');
        const flag = equal === -1 ? option : option.slice(0, equal);
        if (RUNNER_HELP_FLAGS.includes(flag) || RUNNER_STOP_FLAGS[name].includes(flag)) {
          // These modes do not establish that the next word is an executable.
          return { name, args: rest.slice(1) };
        }
        i += valued.includes(flag) && equal === -1 ? 2 : 1;
      } else {
        i += valued.includes(rest[i].v) ? 2 : 1;
      }
    }
    if (name === 'timeout') i++;
    if (i >= rest.length) return null;
    rest = rest.slice(i);
    if (name === 'uvx' || (name === 'pipx' && from === 2)) {
      // Both accept a requirement in place of a plain app name. Strip its
      // version/extras before the next iteration can mistake it for NAME=value.
      const requirement = /^([a-zA-Z0-9][a-zA-Z0-9_.-]*)(?:\[[a-zA-Z0-9_,. -]+\])?(?:(?:===|==|~=|!=|<=|>=|<|>).+)?$/.exec(rest[0].v);
      if (requirement) rest[0] = { ...rest[0], v: requirement[1] };
    }
  }
  return null;
}

/**
 * In PowerShell, "$out = vercel --prod" runs the command and keeps what it printed.
 * The "=" can stand alone or touch the words next to it.
 */
function afterAssignment(words) {
  let rest = words;
  for (let guard = 0; guard < 10 && rest.length && !rest[0].quoted; guard++) {
    let [first, ...others] = rest;
    if (/^\$[\w:.]+$/.test(first.v) && others[0] && !others[0].quoted && /^[-+*/%]?=/.test(others[0].v)) {
      first = { ...others[0], v: first.v + others[0].v };
      others = others.slice(1);
    }
    const assigned = /^\$[\w:.]+?[-+*/%]?=(.*)$/s.exec(first.v);
    if (!assigned) return rest;
    rest = assigned[1] ? [{ ...first, v: assigned[1] }, ...others] : others;
  }
  // What is left in quotes after "$text =" is only text. A longer chain than this is not worth reading.
  return rest === words ? words : [];
}

/** The word Bash looks up first, skipping settings in front of it and "command" or "builtin". */
function lookedUp(words) {
  let at = 0;
  let direct = true;
  while (at < words.length && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(words[at].v)) at++;
  while (words[at + 1] && (words[at].v === 'command' || words[at].v === 'builtin') && !words[at + 1].v.startsWith('-')) {
    at++;
    direct = false;
  }
  return { name: words[at] ? words[at].v : '', args: words.slice(at + 1).map((w) => w.v), direct };
}

/** Read options the way "set" and "bash" do: -e, +e, -euo pipefail, -o errexit. */
function readOptions(args) {
  const switched = {};
  let i = 0;
  for (; i < args.length && /^[-+]./.test(args[i]); i++) {
    if (args[i] === '--') {
      i++;
      break;
    }
    if (args[i].startsWith('--')) continue;
    const on = args[i][0] === '-';
    for (const letter of args[i].slice(1)) switched[letter === 'o' || letter === 'O' ? args[++i] : letter] = on;
  }
  return { switched, rest: args.slice(i) };
}

/** The settings of a shell after some options were switched. */
function withOptions(state, { e, errexit = e, pipefail = state.pipefail }) {
  return { ...state, stopOnError: errexit === undefined ? state.stopOnError : errexit, pipefail };
}

/** What is still certain when it is not known which of two settings the shell has. */
const either = (a, b) => ({
  ...b,
  stopOnError: a.stopOnError && b.stopOnError,
  pipefail: a.pipefail === b.pipefail ? a.pipefail : null,
});

// Ways in which a command can end the whole shell, so that later commands may never have run.
const WITH_ERROR = 1; // "exit 1"
const WITH_ANY_CODE = 2; // "exit 0" or "exit $code"
const CHANGES_CODE = 4; // a trap that replaces the exit code at the end
const ANYTHING = WITH_ERROR | WITH_ANY_CODE | CHANGES_CODE;
const MAX_REPLAYED = 20000;

const wayOut = (code) => (/^\d+$/.test(code || '') && Number(code) % 256 !== 0 ? WITH_ERROR : WITH_ANY_CODE);

/**
 * List every command the text would start.
 * writes holds the files that ">" and ">>" write to. fresh, if there are any, holds those that ">" starts afresh.
 * The result is in the order for the note. inOrder is filled with the same commands in the order in which they run.
 * @returns {{name:string,args:string[],writes:string[],fresh?:string[],outcome:('ok'|'fail'|null),shell:string}[]}
 */
function readCommands(text, outcome, shell = 'bash', inOrder = []) {
  if (typeof text !== 'string' || text.length > MAX_LENGTH) return [];
  const found = [];
  // stopOnError: set -e is known to be on. pipefail: true, false, or null when not known.
  const fresh = () => ({ stopOnError: false, pipefail: false, functions: Object.create(null) });
  let state = fresh();
  // Functions that are being called now. Their commands are not listed, only what they do to the shell.
  const calls = [];
  let replayed = 0;

  /** Read something that runs in a copy of the shell: it cannot change or stop this one. */
  function apart(read) {
    const before = state;
    state = { ...state, functions: Object.create(state.functions) };
    read();
    state = before;
  }

  /**
   * result is 'ok', 'fail', null, or 'passed': the shell went on to the next command with
   * set -e on, so nothing that set -e acts on can have failed.
   * ignored is true where Bash ignores set -e, such as on the left of "&&".
   * Every reader below returns the ways in which it may have ended the whole shell.
   */
  function walk(tree, result, kind, depth, ignored) {
    let ways = 0;
    let start = null; // the settings before the first branch of an if, case or loop
    let others = null; // the settings after the other branches
    tree.lists.forEach((list, index) => {
      if (list.branch) {
        others = start ? either(others, state) : state;
        start = start || state;
        state = start;
      }
      const last = index === tree.lists.length - 1;
      const certain = result === 'fail' ? ways === 0 : !(ways & WITH_ANY_CODE);
      let r = null;
      if (certain && !list.background) {
        if (last && result !== 'passed') r = result;
        else if (result !== 'fail' && result && state.stopOnError && !ignored && list.items.length === 1 && !list.items[0].negated) r = 'passed';
      }
      if (list.background) apart(() => doList(list, null, kind, depth, ignored));
      else ways |= doList(list, r, kind, depth, ignored);
    });
    if (start) state = either(either(start, others), state);
    return ways;
  }

  function doList(list, result, kind, depth, ignored) {
    const results = [];
    let r = result;
    for (let i = list.items.length - 1; i >= 0; i--) {
      const before = i > 0 ? list.ops[i - 1] : null;
      results[i] = before === '||' && r === 'ok' ? null : r;
      if (before === '&&') r = r === 'ok' ? 'ok' : null;
      else if (before === '||') r = r === 'fail' ? 'fail' : null;
    }
    let ways = 0;
    const parts = [];
    list.items.forEach((pipe, i) => {
      parts.push(found.length);
      const doubt = ways & (results[i] === 'fail' ? CHANGES_CODE : WITH_ANY_CODE);
      const mine = doubt ? null : results[i];
      const before = state;
      ways |= doPipeline(pipe, mine, kind, depth, ignored || i < list.items.length - 1);
      // "a && set -e" may never have reached the second half.
      if (i > 0 && mine !== 'ok') state = either(before, state);
    });
    // Listed from last to first, which decides the order of equally serious things in the note.
    const listed = parts.length > 1 ? found.splice(parts[0]) : [];
    for (let i = parts.length - 1; listed.length && i >= 0; i--) {
      for (let at = parts[i]; at < (i + 1 < parts.length ? parts[i + 1] : parts[0] + listed.length); at++) found.push(listed[at - parts[0]]);
    }
    return ways;
  }

  function doPipeline(pipe, result, kind, depth, ignored) {
    const r = pipe.negated ? null : result;
    const quiet = ignored || pipe.negated;
    if (pipe.nodes.length === 1) return doNode(pipe.nodes[0], r, kind, depth, quiet);
    const good = r === 'ok' || r === 'passed' ? 'ok' : null;
    const final = pipe.nodes.length - 1;
    pipe.nodes.slice(0, final).forEach((node) => {
      apart(() => doNode(node, state.pipefail ? good : null, kind, depth, quiet));
    });
    // Bash runs the last part in a copy as well, but zsh does not, so it may count.
    const before = state;
    const ways = doNode(pipe.nodes[final], good || (state.pipefail === false ? r : null), kind, depth, quiet);
    state = either(before, state);
    return ways;
  }

  const written = ({ writes, fresh }) => (fresh ? { writes, fresh } : { writes });

  function report(command) {
    if (calls.length) return;
    found.push(command);
    inOrder.push(command);
  }

  /** What calling a function does to the shell. */
  function doCall(name, kind, depth) {
    if (calls.includes(name)) return 0; // already being counted
    if (calls.length >= MAX_DEPTH || replayed > MAX_REPLAYED) {
      state = { ...state, stopOnError: false, pipefail: null };
      return ANYTHING;
    }
    const before = state;
    calls.push(name);
    const ways = doNode(state.functions[name], null, kind, depth, true);
    calls.pop();
    state = either(before, state);
    return ways;
  }

  /** What a trap does when the shell ends or a command fails. */
  function doTrap(args, kind, depth) {
    const [handler, ...signals] = args[0] === '--' ? args.slice(1) : args;
    if (!signals.some((s) => /^(0|(SIG)?EXIT|ERR|DEBUG)$/i.test(s))) return 0;
    let ways = 0;
    calls.push('');
    apart(() => (ways = walk(parse(handler, kind, depth + 1), null, kind, depth + 1, true)));
    calls.pop();
    return ways && ways | CHANGES_CODE;
  }

  function doNode(node, result, kind, depth, ignored) {
    if (calls.length) replayed++;
    if (node.type === 'none') return 0;
    if (node.type === 'define') {
      state.functions[node.name] = node.body;
      return 0;
    }
    const mine = result === 'passed' ? 'ok' : result;
    if (node.type !== 'command') {
      if (node.writes) report({ name: '', args: [], ...written(node), outcome: null, shell: kind });
      if (node.type !== 'subshell') return walk(node.script, node.type === 'group' ? result : null, kind, depth, ignored);
      apart(() => walk(node.script, mine, kind, depth, ignored));
      return 0;
    }
    for (const sub of node.inner) apart(() => walk(sub, null, kind, depth, true));
    const own = kind === 'bash' ? lookedUp(node.words) : { args: [] };
    // "command -v name" only asks where a program is.
    const asks = own.name === 'command' && /^-[pvV]*[vV]/.test(own.args[0] || '');
    const words = kind === 'powershell' ? afterAssignment(node.words) : node.words;
    const cmd = asks ? { name: 'command', args: node.words.slice(1) } : unwrap(words);
    if (!cmd) {
      if (node.writes.length) report({ name: '', args: [], ...written(node), outcome: mine, shell: kind });
      return 0;
    }
    const args = cmd.args.map((w) => w.v);
    if (own.direct && state.functions[own.name]) {
      // The text gave this name to a function, so nothing shows that the program itself was started.
      report({ name: cmd.name, args, ...written(node), outcome: null, shell: kind });
      return doCall(own.name, kind, depth);
    }

    let ways = 0;
    if (cmd.name === 'exit') ways = wayOut(args[0]);
    else if (own.name === 'exec') ways = WITH_ANY_CODE; // the shell is replaced, so nothing after it runs
    else if (cmd.name === 'return' && !calls.length) ways = wayOut(args[0]);
    else if (own.name === 'trap' && depth < MAX_DEPTH) ways = doTrap(own.args, kind, depth);
    else if (own.name === 'set') state = withOptions(state, readOptions(own.args).switched);

    let innerText = null;
    let innerKind = kind;
    let innerState = null;
    if (SHELLS.has(cmd.name)) {
      const { switched, rest } = readOptions(args);
      if (switched.c) innerText = rest[0];
      innerKind = 'bash';
      innerState = withOptions(fresh(), switched);
    } else if (POWERSHELLS.has(cmd.name)) {
      const at = args.findIndex((a) => /^-c(ommand)?$/i.test(a));
      if (at !== -1) innerText = args.slice(at + 1).join(' ');
      innerKind = 'powershell';
      innerState = fresh();
    } else if (own.name === 'eval') innerText = own.args.join(' ');

    if (innerText !== null && innerText !== undefined && depth < MAX_DEPTH) {
      const inner = parse(innerText, innerKind, depth + 1);
      if (innerState) {
        const before = state;
        state = innerState;
        walk(inner, mine, innerKind, depth + 1, false);
        state = before;
      } else ways |= walk(inner, mine, innerKind, depth + 1, ignored); // eval runs in this same shell
    }
    report({ name: cmd.name, args, ...written(node), outcome: mine, shell: kind });
    return ways;
  }

  walk(parse(text, shell), outcome, shell, 0, false);
  return found;
}

module.exports = { readCommands, programName };
