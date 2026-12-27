'use strict';

const { globMatch } = require('./glob');

/** Sort a command's words into options and plain arguments. */
function readArgs(args, program = {}) {
  const powershell = program.style === 'powershell';
  const valued = new Set(program.valueFlags || []);
  const flags = [];
  const plain = [];
  let onlyPlain = false;

  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (onlyPlain || !word.startsWith('-') || word === '-') {
      if (powershell) plain.push(...word.split(',').filter(Boolean));
      else plain.push(word);
      continue;
    }
    if (word === '--') {
      onlyPlain = true;
      continue;
    }
    if (powershell) {
      // The value can follow after a space or a colon: "-Path uploads" or "-Path:uploads".
      const colon = word.indexOf(':');
      const name = colon === -1 ? word : word.slice(0, colon);
      const value = colon === -1 ? undefined : word.slice(colon + 1);
      const known = [...valued].find((v) => name.length > 1 && v.toLowerCase().startsWith(name.toLowerCase()));
      if (known) {
        const taken = value || args[++i];
        if (/^-(path|literalpath)$/i.test(known) && taken) plain.push(...taken.split(',').filter(Boolean));
      } else flags.push({ name: name.toLowerCase(), value: value && value.toLowerCase() });
      continue;
    }
    const eq = word.indexOf('=');
    if (word.startsWith('--') || eq !== -1) {
      const name = eq === -1 ? word : word.slice(0, eq);
      if (eq !== -1) flags.push({ name, value: word.slice(eq + 1) });
      else if (valued.has(name)) flags.push({ name, value: args[++i] });
      else flags.push({ name });
      continue;
    }
    // Short options can be joined: -rf means -r -f.
    for (let j = 1; j < word.length; j++) {
      const name = '-' + word[j];
      if (valued.has(name)) {
        flags.push({ name, value: word.slice(j + 1) || args[++i] });
        break;
      }
      flags.push({ name });
    }
  }
  return { flags, plain, powershell };
}

/** wanted looks like "--force", "-f" or "--visibility=public" (value may use *). */
function hasFlag(parsed, wanted) {
  const eq = wanted.indexOf('=');
  const name = eq === -1 ? wanted : wanted.slice(0, eq);
  const value = eq === -1 ? null : wanted.slice(eq + 1);
  return parsed.flags.some((f) => {
    const same = parsed.powershell
      ? f.name.length > 1 && name.toLowerCase().startsWith(f.name)
      : f.name === name;
    if (!same) return false;
    if (value !== null) return f.value !== undefined && globMatch(value, f.value);
    return !/^\$?false$/i.test(f.value || '');
  });
}

module.exports = { readArgs, hasFlag };
