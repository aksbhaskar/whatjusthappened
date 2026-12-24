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

const LOOP_OR_IF = { if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' };
const FILLER = new Set(['then', 'else', 'elif', 'do']);

/* ---------- splitting text into words and operators ---------- */

function closingParen(src, start) {
  // src[start] is just after an opening "(". Returns the index of its ")".
  let depth = 1;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') i++;
    else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) return -1;
      i = end;
    } else if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return -1;
}

function tokenize(src, shell, depth) {
  const ps = shell === 'powershell';
  const esc = ps ? '`' : '\\';
  const tokens = [];
  const heredocs = [];
  let word = null;
  let i = 0;

  const begin = () => (word = word || { t: 'word', v: '', quoted: false, subs: [] });
  const flush = () => {
    if (word) tokens.push(word);
    word = null;
  };
  const op = (v) => {
    flush();
    tokens.push({ t: 'op', v });
  };
  const substitute = (from) => {
    // from is just after "(". Commands in here do run, but nothing proves how they ended.
    const end = closingParen(src, from);
    if (end === -1) return src.length;
    begin();
    word.v += '$()';
    if (depth < MAX_DEPTH) word.subs.push(parse(src.slice(from, end), shell, depth + 1));
    return end + 1;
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
      while (i < src.length && src[i] !== '"') {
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
        } else word.v += src[i++];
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
        const { mark, dash } = heredocs.shift();
        while (i < src.length) {
          let end = src.indexOf('\n', i);
          if (end === -1) end = src.length;
          let line = src.slice(i, end).replace(/\r$/, '');
          if (dash) line = line.replace(/^\t+/, '');
          i = end + 1;
          if (line === mark) break;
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
        i += src[i + 2] === '>' ? 3 : 2;
        tokens.push({ t: 'redir', v: '>' });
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
        while (i < src.length && (quote || !/[\s;|&<>()]/.test(src[i]))) {
          if (quote) {
            if (src[i] === quote) quote = '';
            else mark += src[i];
          } else if (src[i] === "'" || src[i] === '"') quote = src[i];
          else if (src[i] !== '\\') mark += src[i];
          i++;
        }
        if (mark) heredocs.push({ mark, dash });
      } else if (next === '&') {
        i += 2;
        while (/[\d-]/.test(src[i] || '')) i++;
      } else {
        tokens.push({ t: 'redir', v: c === '<' ? '<' : '>' });
        i += next === '>' || next === '|' ? 2 : 1;
      }
    } else if (c === '(' || c === ')') {
      op(c);
      i++;
    } else if (ps && (c === '{' || c === '}') && !(word && word.v.endsWith('$'))) {
      op(c);
      i++;
    } else {
      begin();
      word.v += c;
      i++;
    }
  }
  flush();
  return tokens;
}

/* ---------- arranging words into lists, pipelines and commands ---------- */

function parse(src, shell, depth = 0) {
  const tokens = tokenize(src, shell, depth);
  let pos = 0;
  let level = 0;

  const peek = () => tokens[pos];
  const isOp = (tok, v) => Boolean(tok) && tok.t === 'op' && tok.v === v;
  const bare = (tok) => (tok && tok.t === 'word' && !tok.quoted ? tok.v : null);

  function script(stop) {
    const lists = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (isOp(tok, '\n') || isOp(tok, ';') || isOp(tok, '&')) {
        pos++;
        continue;
      }
      if (stop && (isOp(tok, stop) || bare(tok) === stop)) break;
      if (isOp(tok, ')') || isOp(tok, '}')) {
        // The "pattern)" part of a case branch, or a stray bracket.
        if (stop === 'esac') lists.pop();
        pos++;
        continue;
      }
      const before = pos;
      lists.push(andOr(stop));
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
    while (bare(peek()) === '!') {
      negated = true;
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

  function skipTo(test) {
    while (pos < tokens.length && !test(peek())) pos++;
  }

  function nested(close, kind) {
    if (++level > 200) throw new Error('too deeply nested');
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
        if (first === 'for' || first === 'select') skipTo((t) => isOp(t, ';') || isOp(t, '\n'));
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
        pos += 2;
        while (isOp(peek(), '(') || isOp(peek(), ')') || isOp(peek(), '\n')) pos++;
        command(stop);
        return { type: 'none' };
      }
    } else if (isOp(peek(), '&')) pos++;
    if (isOp(peek(), '(')) {
      pos++;
      return trailing(nested(')', shell === 'powershell' ? 'maybe' : 'group'));
    }
    return simple();
  }

  function trailing(node) {
    // Redirects after a bracketed group.
    while (peek() && peek().t === 'redir') {
      const dir = tokens[pos++].v;
      if (peek() && peek().t === 'word') {
        if (dir === '>') (node.writes = node.writes || []).push(peek().v);
        pos++;
      }
    }
    return node;
  }

  function simple() {
    const words = [];
    const writes = [];
    const inner = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (tok.t === 'redir') {
        pos++;
        if (peek() && peek().t === 'word') {
          if (tok.v === '>') writes.push(peek().v);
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
        // name() { ... } only defines something. It does not run it.
        pos += 2;
        while (isOp(peek(), '\n')) pos++;
        command(null);
        return { type: 'none' };
      } else if (shell === 'powershell' && (isOp(tok, '(') || isOp(tok, '{'))) {
        pos++;
        inner.push(nested(tok.v === '(' ? ')' : '}', 'maybe').script);
      } else break;
    }
    if (shell === 'powershell' && words.length && words[0].v.toLowerCase() === 'function') return { type: 'none' };
    return { type: 'command', words, writes, inner };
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
  '--tls-ca-store',
];
const UV_SWITCHES = [
  '--no-env-file', '--isolated', '--no-index', '-U', '--upgrade', '--no-sources', '--reinstall',
  '--compile-bytecode', '--no-build-isolation', '--no-build', '--no-binary', '--require-build-hashes',
  '--no-require-build-hashes', '-n', '--no-cache', '--refresh', '--managed-python',
  '--no-managed-python', '--no-python-downloads', '-q', '--quiet', '-v', '--verbose',
  '--system-certs', '--offline', '--no-progress', '--no-config',
];
const UV_RUN_FLAGS = [...UV_VALUE_FLAGS, '--extra', '--no-extra', '--group', '--no-group',
  '--only-group', '--no-editable-package', '--package'];
const UVX_FLAGS = [...UV_VALUE_FLAGS, '--from', '-c', '--constraints', '-b', '--build-constraints',
  '--build-constraint', '--overrides', '--torch-backend'];
// https://pipx.pypa.io/stable/reference/cli.html#pipx-run
const PIPX_RUN_FLAGS = [
  '--with', '--spec', '--python', '--fetch-python',
  '--index-url', '-i', '--pip-args', '--cooldown', '--backend',
];
const PYTHON_RUNNER_SWITCHES = {
  uv: [...UV_SWITCHES, '--all-extras', '--no-dev', '--only-dev', '--no-default-groups',
    '--all-groups', '--no-editable', '--exact', '--active', '--no-sync',
    '--locked', '--frozen', '--all-packages', '--no-project'],
  uvx: [...UV_SWITCHES, '--lfs'],
  pipx: ['-q', '--quiet', '-v', '--verbose', '--skip-maintenance', '--global', '--no-cache',
    '--refresh', '--no-path-check', '--pypackages', '--fetch-missing-python',
    '--system-site-packages', '--editable', '-e'],
};
const RUNNER_VALUE_FLAGS = { uv: UV_RUN_FLAGS, pipx: PIPX_RUN_FLAGS };

const WRAPPERS = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-T', '-U', '-D', '-R', '--user', '--group'],
  env: ['-u', '--unset', '-C', '--chdir'],
  command: [],
  builtin: [],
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
const RUNNERS = { npm: ['exec', 'x'], pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'], bun: ['x'], uv: ['run'], pipx: ['run'] };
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
    const name = programName(rest[0].v);
    let valued;
    let from = 1;
    if (Object.prototype.hasOwnProperty.call(WRAPPERS, name)) valued = WRAPPERS[name];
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
      if (Object.prototype.hasOwnProperty.call(PYTHON_RUNNER_SWITCHES, name)) {
        const option = rest[i].v;
        const equal = option.indexOf('=');
        const flag = equal === -1 ? option : option.slice(0, equal);
        if (valued.includes(flag)) {
          i += equal === -1 ? 2 : 1;
        } else if (PYTHON_RUNNER_SWITCHES[name].includes(option) || /^-(q+|v+)$/.test(option)) {
          i++;
        } else {
          // Help, version, explicit script/module/path or interpreter modes and unfamiliar
          // options do not prove that the next word is an executable.
          return { name, args: rest.slice(1) };
        }
      } else {
        i += valued.includes(rest[i].v) ? 2 : 1;
      }
    }
    if (name === 'timeout') i++;
    if (i >= rest.length) return null;
    rest = rest.slice(i);
  }
  return null;
}

function mayStopEarly(node, outcome) {
  // "exit 0" part way through means later commands may never have run.
  if (node.type === 'command') {
    const cmd = unwrap(node.words);
    if (!cmd || (cmd.name !== 'exit' && cmd.name !== 'return' && cmd.name !== 'exec')) return false;
    const code = cmd.args[0] && cmd.args[0].v;
    return !(cmd.name !== 'exec' && /^[1-9]\d*$/.test(code || '') && outcome === 'ok');
  }
  if (!node.script) return false;
  return node.script.lists.some((l) => l.items.some((p) => p.nodes.some((n) => mayStopEarly(n, outcome))));
}

/**
 * List every command the text would start.
 * @returns {{name:string,args:string[],writes:string[],outcome:('ok'|'fail'|null),shell:string}[]}
 */
function readCommands(text, outcome, shell = 'bash') {
  if (typeof text !== 'string' || text.length > MAX_LENGTH) return [];
  const found = [];
  const state = { stopOnError: false, pipefail: false };

  function walk(tree, result, kind, depth) {
    let certain = true;
    tree.lists.forEach((list, index) => {
      const last = index === tree.lists.length - 1;
      let r = null;
      if (certain && !list.background) {
        if (last) r = result;
        else if (result === 'ok' && state.stopOnError && list.items.length === 1 && !list.items[0].negated) r = 'ok';
      }
      doList(list, r, kind, depth);
      if (list.items.some((p) => p.nodes.some((n) => mayStopEarly(n, result)))) certain = false;
    });
  }

  function doList(list, result, kind, depth) {
    let r = result;
    for (let i = list.items.length - 1; i >= 0; i--) {
      const before = i > 0 ? list.ops[i - 1] : null;
      doPipeline(list.items[i], before === '||' && r === 'ok' ? null : r, kind, depth);
      if (before === '&&') r = r === 'ok' ? 'ok' : null;
      else if (before === '||') r = r === 'fail' ? 'fail' : null;
    }
  }

  function doPipeline(pipe, result, kind, depth) {
    const r = pipe.negated ? null : result;
    pipe.nodes.forEach((node, index) => {
      const last = index === pipe.nodes.length - 1;
      let mine = null;
      if (pipe.nodes.length === 1) mine = r;
      else if (state.pipefail) mine = r === 'ok' ? 'ok' : null;
      else if (last) mine = r;
      doNode(node, mine, kind, depth);
    });
  }

  function doNode(node, result, kind, depth) {
    if (node.type === 'none') return;
    if (node.type === 'group' || node.type === 'maybe') {
      if (node.writes) found.push({ name: '', args: [], writes: node.writes, outcome: null, shell: kind });
      walk(node.script, node.type === 'group' ? result : null, kind, depth);
      return;
    }
    for (const sub of node.inner) walk(sub, null, kind, depth);
    const cmd = unwrap(node.words);
    if (!cmd) {
      if (node.writes.length) found.push({ name: '', args: [], writes: node.writes, outcome: result, shell: kind });
      return;
    }
    const args = cmd.args.map((w) => w.v);

    if (cmd.name === 'set' && kind === 'bash') {
      args.forEach((a, i) => {
        if (/^-[a-z]*e/.test(a)) state.stopOnError = true;
        if (/^-[a-z]*o$/.test(a) && args[i + 1] === 'pipefail') state.pipefail = true;
        if (/^\+[a-z]*e/.test(a)) state.stopOnError = false;
        if (/^\+[a-z]*o$/.test(a) && args[i + 1] === 'pipefail') state.pipefail = false;
      });
    }
    let innerText = null;
    let innerKind = kind;
    if (SHELLS.has(cmd.name)) {
      const at = args.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (at !== -1) innerText = args[at + 1];
      innerKind = 'bash';
    } else if (POWERSHELLS.has(cmd.name)) {
      const at = args.findIndex((a) => /^-c(ommand)?$/i.test(a));
      if (at !== -1) innerText = args.slice(at + 1).join(' ');
      innerKind = 'powershell';
    } else if (cmd.name === 'eval' && kind === 'bash') innerText = args.join(' ');

    if (innerText !== null && innerText !== undefined && depth < MAX_DEPTH) {
      const saved = { ...state };
      if (cmd.name !== 'eval') Object.assign(state, { stopOnError: false, pipefail: false });
      walk(parse(innerText, innerKind, depth + 1), result, innerKind, depth + 1);
      Object.assign(state, saved);
    }
    found.push({ name: cmd.name, args, writes: node.writes, outcome: result, shell: kind });
  }

  walk(parse(text, shell), outcome, shell, 0);
  return found;
}

module.exports = { readCommands, programName };
