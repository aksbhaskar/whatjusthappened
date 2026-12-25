'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { readCommands } = require('../src/shell');

/** How the program called "live" ended according to the reader: ok, fail, null (not known) or none. */
const live = (text, outcome = 'ok') => {
  const found = readCommands(text, outcome).filter((c) => c.name === 'live');
  return found.length ? found[0].outcome : 'none';
};

// Each of these was compared with what Bash really does.
describe('reading commands the way Bash does', () => {
  const cases = [
    ['an apostrophe in a commit message', 'git commit -m "$(cat <<\'EOF\'\nDon\'t lose it\nEOF\n)" && live', 'ok'],
    ['a bracket and a quoted command in a commit message', 'git commit -m "$(cat <<\'EOF\'\n1) Drop `live`\nEOF\n)"', 'none'],
    ['a case branch inside a substitution', 'X=$(case a in a) echo b;; esac); live', 'ok'],
    ["a protected quote in $'...'", "echo $'it\\'s' && live", 'ok'],
    ['quotes inside braces', 'echo "${X:-"a b"}" && live', 'ok'],
    ['a semicolon inside braces', 'echo ${X:-a; live}', 'none'],
    ['a sum is not a document', '((1 << 2)); live', 'ok'],
    ['"!" straight after then', 'if true; then ! live; fi', null],
    ['eval can end the shell', 'eval "exit 0"; live', null],
    ['brackets cannot end the shell', '( exit 0 ); live', 'ok'],
    ['set -e inside brackets stays there', '( set -e ); live; true', null],
    ['set -o errexit is set -e', 'set -o errexit; live; true', 'ok'],
    ['set +o errexit switches it off', 'set -e; set +o errexit; live; true', null],
    ['bash -ec switches it on', 'bash -ec "live; true"', 'ok'],
    ['a function that is only defined', 'f() { live; }; true', 'none'],
    ['a function that ends the shell', 'f() { exit 0; }; f; live', null],
    ['a function with the same name', 'live() { true; }; live', null],
    ['only asking where a program is', 'command -v live', 'none'],
  ];
  for (const [name, text, expected] of cases) test(name, () => assert.equal(live(text), expected));

  for (const [name, piece, shell] of [['open braces', '${', 'powershell'], ['open sums', '$((', 'bash'], ['open brackets', '(', 'bash']]) {
    test(`many ${name} are read quickly`, () => {
      const start = performance.now();
      try {
        readCommands(piece.repeat(60000), 'ok', shell);
      } catch (error) {
        assert.match(error.message, /too deeply nested/);
      }
      assert.ok(performance.now() - start < 1000);
    });
  }
});
