'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { person, says, use, bash, save } = require('./helpers');
const { loadPacks, problemsIn } = require('../src/packs');
const { readTurn, toolCalls } = require('../src/transcript');
const { explain, worthShowing } = require('../src/engine');
const { note, report } = require('../src/format');
const { readCommands } = require('../src/shell');
const { globMatch, pathMatch } = require('../src/glob');
const { safeToShow } = require('../src/redact');

const packs = loadPacks();
const run = (...records) => explain(toolCalls(readTurn(save([person('Go'), ...records, says('All done.')]))), packs);
const statuses = (items) => items.map((i) => `${i.id}:${i.status}`);
const one = (command, options) => statuses(run(bash(command, options)));
const pushed = '   1a2b3c4..9f8e7d6  main -> main';

describe('what counts as running a command', () => {
  const quiet = {
    'printed text': 'echo "rm -rf uploads && vercel --prod"',
    'printed without quotes': 'echo rm -rf uploads',
    'searching for it': "grep -rn 'git push --force' docs",
    'a save message': 'git commit -m "stop using rm -rf uploads; vercel --prod"',
    'a comment': 'ls # rm -rf uploads',
    'text written to a file': "cat > notes.md <<'EOF'\nrm -rf uploads\nvercel --prod\nEOF",
    'an indented document': 'cat <<-EOF\n\trm -rf uploads\n\tEOF\nls',
    'a function that is only defined': 'cleanup() { rm -rf uploads; }\nls',
    'a list of words': 'args=(rm -rf uploads); ls',
    'a variable': 'CMD="rm -rf uploads"',
    'another program with the same words': 'mytool rm -rf uploads',
    'asking for help': 'vercel --prod --help',
    'an option switched off': 'gh repo create sam/shop --public=false --private',
    'an unfinished quote': 'echo "rm -rf uploads',
  };
  for (const [name, command] of Object.entries(quiet)) test(`${name} is ignored`, () => assert.deepEqual(one(command), []));

  const loud = {
    'a setting in front': 'CI=1 rm -rf uploads',
    'an administrator command': 'sudo -u www rm -rf uploads',
    'a time limit': 'timeout -k 5 60 rm -rf uploads',
    'a full program path': '/bin/rm -rf uploads',
    'a Windows program path': '"C:\\Program Files\\Git\\usr\\bin\\rm.exe" -rf uploads',
    'a command inside another shell': 'bash -lc "cd app && rm -rf uploads"',
    'brackets': '(cd app && rm -rf uploads)',
    'a line split in two': 'rm \\\n  -rf uploads',
    'separate options': 'rm -r --force uploads',
    'options after the name': 'rm uploads -rf',
  };
  for (const [name, command] of Object.entries(loud)) {
    test(`${name} is understood`, () => assert.deepEqual(one(command), ['files/folder-deleted:happened']));
  }
});

describe('Python program runners', () => {
  const wrapped = [
    'uvx vercel --prod',
    'uv tool run vercel --prod',
    'uvx vercel==6.1.0 --prod',
    "uvx 'vercel[extra]>=6' --prod",
    'uv tool run vercel==6.1.0 --prod',
    "uv tool run 'vercel[extra]>=6' --prod",
    'uv tool run --from=vercel vercel --prod',
    'uv run --dev vercel --prod',
    'uv run --native-tls vercel --prod',
    'uvx --constraint file.txt --override file.txt vercel --prod',
    'uv run --python-preference managed --preview-features python-install-default vercel --prod',
    'pipx run vercel==6.1.0 --prod',
    "pipx run 'vercel>=6' --prod",
    "pipx run 'vercel[extra]==6.1.0' --prod",
    'uvx --from vercel vercel --prod',
    'uvx vercel@6.1.0 --prod',
    'uvx --from=vercel --with helper vercel --prod',
    'uv run vercel --prod',
    'uv run --with vercel --no-sync vercel --prod',
    'uv run -w vercel -- vercel --prod',
    'uv run --python 3.12 --with=helper vercel --prod',
    'pipx run vercel --prod',
    'pipx run --spec vercel vercel --prod',
    'pipx run --python 3.12 --pip-args "--pre" --spec=vercel vercel --prod',
    'pipx run --no-cache vercel --prod',
  ];
  for (const command of wrapped) test(command + ' reaches the inner program', () => {
    assert.deepEqual(one(command), ['vercel/live-site-updated:happened']);
  });

  test('uv run retains the Python module invocation for its pack to match', () => {
    assert.deepEqual(readCommands('uv run --with twine python -m twine upload dist/*', 'ok'), [
      { name: 'python', args: ['-m', 'twine', 'upload', 'dist/*'], writes: [], outcome: 'ok', shell: 'bash' },
    ]);
    assert.equal(readCommands('uvx --from twine twine upload dist/*', 'ok')[0].name, 'twine');
  });
  test('other uv and pipx subcommands remain outer commands', () => {
    for (const command of ['uv publish dist/*', 'uv sync', 'uv tool install vercel', 'pipx install vercel', 'npm exec --package vercel vercel --prod']) {
      assert.equal(readCommands(command, 'ok')[0].name, command.startsWith('npm') ? 'vercel' : command.split(' ')[0]);
    }
  });
  test('runner options, help and explicit script modes are not mistaken for execution', () => {
    for (const command of [
      'uvx --from vercel pytest --prod', 'uv run --with vercel pytest --prod',
      'pipx run --spec vercel pytest --prod', 'uvx --help vercel --prod',
      'uv run --help vercel --prod', 'pipx run --help vercel --prod',
      'uv run --script vercel --prod', 'uv run --module vercel --prod', 'pipx run --path vercel --prod',
      'pipx run --python-args "-c pass" vercel --prod',
      'uvx vercel --prod --help', 'uv run pytest', 'uvx ruff check',
      'echo "uvx vercel --prod"',
      'uv tool run --help vercel --prod',
      'pipx run pytest==8.3.0 vercel --prod',
      'uvx pytest==8.3.0 vercel --prod',
      'uv tool run pytest==8.3.0 vercel --prod',
      "uvx 'pytest[extra]>=8' vercel --prod",
      "uv tool run 'pytest[extra]>=8' vercel --prod",
      "pipx run 'pytest>=8' vercel --prod",
      "pipx run 'pytest[extra]==8.3.0' vercel --prod",
      'uv run -m vercel --prod', 'uv run -s vercel --prod',
      'uv run --gui-script vercel --prod', 'uvx --version vercel --prod',
    ]) assert.deepEqual(one(command), [], command);
  });
  test('wrapper recognition does not infer success from a failed or unproved invocation', () => {
    assert.deepEqual(one('uvx vercel --prod', { exitCode: 1 }), ['vercel/live-site-updated:failed']);
    assert.deepEqual(one('uv run vercel --prod; ls'), ['vercel/live-site-updated:attempted']);
  });
});

describe('commands started with poetry run, pipenv run and exec', () => {
  const page = 'https://pypi.org/project/menu-tools/1.2.0/';
  const uploads = [
    'poetry run twine upload dist/*',
    'poetry run python -m twine upload dist/*',
    'poetry run -- twine upload dist/*',
    'poetry run -C packages/menu twine upload dist/*',
    'pipenv run twine upload dist/*',
    'pipenv run --system twine upload dist/*',
    'exec twine upload dist/*',
  ];
  for (const command of uploads) test(`${command} reaches the inner program`, () => {
    assert.deepEqual(one(command, { output: page }), ['pypi/package-published-twine:happened']);
  });
  test('the other commands of these programs are read as before', () => {
    assert.deepEqual(one('poetry publish'), ['pypi/package-published-poetry:happened']);
    for (const command of ['poetry run --help twine upload', 'pipenv run -h', 'poetry add twine', 'pipenv install vercel', 'poetry run', 'exec']) {
      assert.deepEqual(one(command, { output: page }), []);
    }
  });
  test('exec with options, and inside another shell', () => {
    for (const command of ['exec vercel --prod', 'exec -a site vercel --prod', 'cd app && exec vercel --prod', `bash -c 'exec vercel --prod'`]) {
      assert.deepEqual(one(command), ['vercel/live-site-updated:happened']);
    }
    assert.deepEqual(one('exec vercel --prod', { exitCode: 1 }), ['vercel/live-site-updated:failed']);
    assert.deepEqual(one('echo exec vercel --prod'), []);
  });
  test('nothing after exec is taken as done', () => {
    assert.deepEqual(one('exec ls; rm -rf uploads'), ['files/folder-deleted:attempted']);
    assert.deepEqual(one('if [ -f a ]; then exec ls; fi; rm -rf uploads'), ['files/folder-deleted:attempted']);
  });
  test('exec that only changes where the output goes does not end the shell', () => {
    assert.deepEqual(one('exec > build.log 2>&1; rm -rf uploads'), ['files/folder-deleted:happened']);
  });
});

describe('several commands chained together', () => {
  const rm = (command, options) => one(command, options).find((s) => s.startsWith('files/folder-deleted'));
  test('all joined by && and all worked', () => assert.match(rm('npm test && rm -rf a && ls'), /happened/));
  test('joined by && and something failed', () => assert.match(rm('rm -rf a && npm test', { exitCode: 1 }), /attempted/));
  test('the last one cannot have worked if the whole failed', () => assert.match(rm('npm test && rm -rf a', { exitCode: 1 }), /failed/));
  test('an earlier step separated by ; is not proved', () => assert.match(rm('rm -rf a; ls'), /attempted/));
  test('the last step after ; is proved', () => assert.match(rm('ls; rm -rf a'), /happened/));
  test('stop-on-error proves earlier steps', () => assert.match(rm('set -e\nrm -rf a\nls'), /happened/));
  test('|| hides the result', () => assert.match(rm('rm -rf a || true'), /attempted/));
  test('a pipe hides the result', () => assert.match(rm('rm -rfv a | tail -1'), /attempted/));
  test('pipefail brings it back', () => assert.match(rm('set -o pipefail; rm -rfv a | tail -1'), /happened/));
  test('inside an if, it may not have run', () => assert.match(rm('if [ -d a ]; then rm -rf a; fi'), /attempted/));
  test('inside a loop, it may not have run', () => assert.match(rm('for f in x y; do rm -rf "$f"; done'), /attempted/));
  test('inside a case', () => assert.match(rm('case $1 in a) ls ;; b) rm -rf a ;; esac'), /attempted/));
  test('left running in the background', () => assert.match(rm('rm -rf a &'), /attempted/));
  test('after a possible early exit', () => assert.match(rm('[ -d a ] || exit 0; rm -rf a'), /attempted/));
  test('after a guard that stops with an error', () => assert.match(rm('cd app || exit 1; rm -rf a'), /happened/));
  test('inside a substitution', () => assert.match(rm('echo "$(rm -rf a)"'), /attempted/));

  test('output proves an upload even when the exit code does not', () => {
    assert.deepEqual(one('git push 2>&1 | tail -3; git status', { output: pushed }), ['git/code-uploaded:happened']);
  });
  test('output copied from a file proves nothing', () => {
    assert.deepEqual(one('git push; cat old.log', { output: pushed }), ['git/code-uploaded:attempted']);
  });
  describe('words that the command prints itself prove nothing', () => {
    const clean = 'git/untracked-files-deleted';
    const publish = 'npm/package-published';
    const cases = [
      ['a message before the work', 'echo "Removing untracked files" && git clean -fd', 'Removing untracked files', []],
      ['a real line after the message', 'echo "Removing untracked files" && git clean -fd', 'Removing untracked files\nRemoving notes.txt', [`${clean}:happened`]],
      ['a hopeful line after a failure', 'npm publish; echo "+ my-lib@1.2.0"', 'npm error code E403\n+ my-lib@1.2.0', [`${publish}:failed`]],
      ['a hopeful line and nothing else', 'npm publish 2>/dev/null; echo "+ my-lib@1.2.0"', '+ my-lib@1.2.0', [`${publish}:attempted`]],
      ['with names filled in', 'npm publish 2>/dev/null; echo "+ $NAME@${VERSION}"', '+ my-lib@1.2.0', [`${publish}:attempted`]],
      ['with the answer of another command', 'npm publish 2>/dev/null; echo "+ my-lib@$(node -p 1)"', '+ my-lib@1', [`${publish}:attempted`]],
      ['in colour', 'echo -e "\\033[33mRemoving files\\033[0m"; git clean -fd', '\x1b[33mRemoving files\x1b[0m', []],
      ['in colour, from settings', 'echo -e "${RED}Removing files${OFF}"; git clean -fd', '\x1b[31mRemoving files\x1b[0m', []],
      ['on several lines', 'echo "Tidying up\nRemoving files"; git clean -fd', 'Tidying up\nRemoving files', []],
      ['written with \\n', 'echo "Tidying up\\nRemoving files"; git clean -fd', 'Tidying up\nRemoving files', []],
      ['printf', 'printf "Removing %s\\n" "$dir"; git clean -fd', 'Removing old', []],
      ['an arrow', 'git push 2>/dev/null; echo "1a2b3c4..9f8e7d6 main -> main"', '1a2b3c4..9f8e7d6 main -> main', ['git/code-uploaded:attempted']],
      ['an arrow, and a real upload', 'echo "main -> main"; git push; git status', `main -> main\n${pushed}`, ['git/code-uploaded:happened']],
      ['a repeated answer still counts', 'OUT=$(npm publish 2>&1); echo "$OUT"', '+ my-lib@1.2.0', [`${publish}:happened`]],
      ['an exit code next to it does no harm', 'npm publish; echo "Exit code: $?"', '+ my-lib@1.2.0\nExit code: 0', [`${publish}:happened`]],
    ];
    for (const [name, command, output, expected] of cases) test(name, () => assert.deepEqual(one(command, { output }), expected));
    test('in PowerShell', () => {
      const command = 'Write-Host "Removing files" -ForegroundColor Yellow; git clean -fd';
      assert.deepEqual(statuses(run(use('PowerShell', { command }, { output: 'Removing files' }))), []);
    });
  });
  test('output printed before the work is done counts only with a good exit code', () => {
    const words = 'Something was sent out.';
    const pack = {
      id: 'shipper', name: 'Shipper', description: 'Sending things', programs: { ship: { names: ['ship'] } },
      rules: [{
        id: 'sent', severity: 'high', category: 'live', docs: 'https://example.com',
        text: { happened: words, attempted: words, why: words, check: words },
        match: [{ type: 'command', program: 'ship', proof: 'required' }],
        output: { started: ['Sending to public*'], nothing: ['Sending to *'], failed: ['error: *'] },
      }],
    };
    const ship = (command, output, options) =>
      explain(toolCalls(readTurn(save([person('Go'), bash(command, { output, ...options }), says('All done.')]))), [pack]).map((i) => i.status);
    assert.deepEqual(problemsIn(pack, 'shipper'), []);
    assert.deepEqual(ship('ship', 'Sending to public'), ['happened']);
    assert.deepEqual(ship('ship | tail', 'Sending to public'), ['attempted']);
    assert.deepEqual(ship('ship || true', 'Sending to public\nerror: refused'), ['failed']);
    assert.deepEqual(ship('ship', 'Sending to public', { exitCode: 1 }), ['failed']);
    assert.deepEqual(ship('ship', 'Sending to private'), []);
    assert.deepEqual(ship('ship', ''), ['attempted']);
  });
  test('different services in one line are all reported, most serious first', () => {
    const items = one('git push && npm publish && vercel --prod', { output: `${pushed}\n+ shop@1.0.0` });
    assert.deepEqual(items, ['npm/package-published:happened', 'vercel/live-site-updated:happened', 'git/code-uploaded:happened']);
  });
  describe('lines from a stored file are not proof', () => {
    const publish = (command) => one(command, { output: 'npm error network\n+ my-lib@1.1.0' }).join();
    const doubtful = [
      'npm publish || tail -3 old-publish.log',
      'npm publish; tail -n 3 old-publish.log',
      'npm publish; tail -n3 -- old-publish.log',
      'npm publish; head -20 old-publish.log',
      'npm publish; grep my-lib old-publish.log',
      'npm publish; grep -A 2 -e my-lib old-publish.log',
      'npm publish; grep -rh my-lib',
      "npm publish; sed -n '1,5p' old-publish.log",
      "npm publish; awk -F: '/my-lib/ {print $1}' old-publish.log",
      'npm publish >> publish.log 2>&1; tail publish.log',
      'npm publish &>> publish.log; tail publish.log',
      'npm publish 2>&1 | tee -a publish.log; tail publish.log',
      'npm publish > publish.log 2>&1; tail publish.log old-publish.log',
      'tail -3 publish.log; npm publish > publish.log 2>&1; ls',
      'tail -3 publish.log && npm publish > publish.log 2>&1; ls',
    ];
    for (const command of doubtful) test(command, () => assert.equal(publish(command), 'npm/package-published:attempted'));
    const proof = [
      'npm publish 2>&1 | tail -5',
      'npm publish 2>&1 | tail -n 5; ls',
      'npm publish 2>&1 | tail +2; ls',
      "npm publish 2>&1 | grep -v -e notice -; ls",
      "npm publish 2>&1 | sed -n '1,5p'; ls",
      "npm publish 2>&1 | awk -v n=1 '{print $0}' n=2; ls",
      'npm publish > publish.log 2>&1; tail -5 publish.log',
      'npm publish &> ./publish.log; tail -5 publish.log',
      'npm publish > publish.log 2>&1 && tail -5 publish.log; ls',
      '(cd lib && npm publish) > publish.log 2>&1; tail -5 publish.log',
      'npm publish 2>&1 | tee publish.log; grep my-lib publish.log',
      "sed -i 's/1.0.0/1.1.0/' package.json; npm publish; ls",
      'grep -q my-lib package.json; npm publish; ls',
    ];
    for (const command of proof) test(command, () => assert.equal(publish(command), 'npm/package-published:happened'));

    test('a good exit code still counts', () => {
      assert.deepEqual(one('grep version package.json && npm publish', { output: '"version": "1.1.0",' }), ['npm/package-published:happened']);
    });
    test('an old line does not hide or prove that there was nothing to do', () => {
      const upToDate = { output: 'Everything up-to-date' };
      assert.deepEqual(one('git push', upToDate), []);
      assert.deepEqual(one('grep main notes.md; git push', upToDate), ['git/code-uploaded:attempted']);
    });
    test('files that may have been deleted are not left out', () => {
      const clean = 'grep draft notes.md; git clean -fd';
      assert.deepEqual(one(clean, { output: 'Removing plan.txt' }), ['git/untracked-files-deleted:attempted']);
      assert.deepEqual(one(clean, { output: 'a draft' }), []);
    });
  });
});

describe('Windows', () => {
  const ps = (command, options) => statuses(run(use('PowerShell', { command }, options)));
  test('paths with backslashes and spaces', () => {
    const [item] = run(use('PowerShell', { command: 'Remove-Item -Recurse -Force "C:\\Users\\Sam Lee\\My Shop\\uploads"' }));
    assert.deepEqual(item.names, ['C:\\Users\\Sam Lee\\My Shop\\uploads']);
  });
  test('shortened options and other names', () => {
    for (const c of ['rm -r -fo uploads', 'rd uploads -Recurse', 'ri -Path uploads -Rec', 'Remove-Item a, uploads -Recurse']) {
      assert.deepEqual(ps(c), ['files/folder-deleted:happened'], c);
    }
  });
  test('a command whose result is stored', () => {
    for (const command of ['$out = vercel --prod', '$out=vercel --prod', '$out= vercel --prod', '$out =vercel --prod', '$script:out = vercel --prod 2>&1', '$log += vercel --prod', '$a = $b = vercel --prod']) {
      assert.deepEqual(ps(command), ['vercel/live-site-updated:happened'], command);
    }
    assert.deepEqual(ps('$null = Remove-Item -Recurse uploads'), ['files/folder-deleted:happened']);
    assert.deepEqual(statuses(run(use('PowerShell', { command: '$out = vercel --prod' }, { exitCode: 1 }))), ['vercel/live-site-updated:failed']);
    assert.deepEqual(statuses(run(use('PowerShell', { command: '$out = npm publish; $out' }, { output: '+ my-lib@1.2.0' }))), ['npm/package-published:happened']);
  });
  test('storing text or a number runs nothing', () => {
    for (const command of ['$text = "vercel --prod"', '$name = "vercel"', "$name='vercel'", '$count = 5', '$copy = $out', '$out =']) assert.deepEqual(ps(command), [], command);
    assert.deepEqual(ps('$target = "production"; vercel --prod'), ['vercel/live-site-updated:happened']);
  });
  test('a value joined to its option with a colon', () => {
    assert.deepEqual(ps('Remove-Item -Path:uploads -Recurse'), ['files/folder-deleted:happened']);
    assert.deepEqual(ps('Remove-Item -LiteralPath:C:\\shop\\uploads -Recurse'), ['files/folder-deleted:happened']);
    assert.deepEqual(ps('Remove-Item -Path:app\\node_modules -Recurse'), []);
    assert.deepEqual(ps('Remove-Item -Path:uploads -Recurse:$false'), []);
    assert.deepEqual(ps('Remove-Item -ErrorAction:Ignore -Recurse uploads'), ['files/folder-deleted:happened']);
  });
  test('rebuilt folders are ignored', () => assert.deepEqual(ps('Remove-Item -Recurse -Force .\\app\\node_modules'), []));
  test('a practice run is ignored, in both spellings', () => {
    for (const c of ['Remove-Item uploads -Recurse -WhatIf', 'Remove-Item uploads -Recurse -wi', 'Remove-Item shop.db -wi']) assert.deepEqual(ps(c), [], c);
  });
  test('an option set to false', () => assert.deepEqual(ps('Remove-Item notes.txt -Recurse:$false'), []));
  test('inside an if block it may not have run', () => {
    assert.deepEqual(ps('if (Test-Path a) { Remove-Item a -Recurse }'), ['files/folder-deleted:attempted']);
  });
  test('text blocks and comments are ignored', () => {
    assert.deepEqual(ps('$x = @"\nRemove-Item a -Recurse\n"@\n<# Remove-Item a -Recurse #>\nls # rm a -r'), []);
  });
  test('program files ending in .cmd', () => assert.deepEqual(ps('& "C:\\Tools\\vercel.cmd" --prod'), ['vercel/live-site-updated:happened']));
  test('a rebuilt folder name cannot hide a real one', () => {
    assert.deepEqual(one('rm -rf node_modules/../src'), ['files/folder-deleted:happened']);
  });
});

describe('secrets', () => {
  const secrets = ['sk-test-51Habcdefghijklmnop', 'ghp_abcdefghijklmnopqrstuvwxyz012345', 'hunter2password'];
  test('values in commands never reach the note, the report or the JSON', () => {
    const [a, b, c] = secrets;
    const items = run(
      bash(`supabase secrets set STRIPE_KEY=${a}`),
      bash(`VERCEL_TOKEN=${b} vercel --prod --token ${b}`),
      bash(`echo ${c} | vercel env add DB_PASSWORD --environment production --value ${c}`),
      bash(`supabase db push --db-url "postgresql://admin:${c}@db.example.com/postgres"`),
      bash(`rm -rf "${b}" uploads`),
      use('Write', { file_path: '/app/.env', content: `KEY=${a}` }),
    );
    assert.ok(items.length >= 5);
    const everything = note(worthShowing(items)) + report(items) + JSON.stringify(items);
    for (const s of secrets) assert.ok(!everything.includes(s), 'a secret was shown');
    assert.match(everything, /uploads/);
  });
  test('names that look private or strange are hidden', () => {
    for (const bad of ['npm_abc123', 'AKIAIOSFODNN7EXAMPLE', 'https://a:b@c.com', 'x\u001b[31mred', 'a\nb', 'KEY=value', 'a'.repeat(61)]) {
      assert.equal(safeToShow(bad), false, bad);
    }
    for (const good of ['uploads', 'old photos', 'C:\\Users\\Sam\\shop', 'müller/bilder', 'sam/old-shop']) {
      assert.equal(safeToShow(good), true, good);
    }
  });
});

describe('results', () => {
  test('no result yet is never reported as done', () => {
    assert.deepEqual(statuses(run(bash('vercel --prod', { result: false }))), ['vercel/live-site-updated:attempted']);
  });
  test('effects of an unconfirmed action are never stated as fact', () => {
    const text = note(worthShowing(run(bash('supabase db reset --linked || true'))));
    assert.match(text, /NOT CONFIRMED[\s\S]*not clear whether it worked[\s\S]*If it worked:/);
    assert.doesNotMatch(text, /Why it matters/);
  });
  test('stopped half way', () => {
    const extra = { toolUseResult: { stdout: '', stderr: '', interrupted: true } };
    assert.deepEqual(one('rm -rf uploads', { extra }), ['files/folder-deleted:attempted']);
    assert.deepEqual(one('rm -rf uploads', { exitCode: 143, output: 'Command timed out after 2m 0s' }), ['files/folder-deleted:attempted']);
  });
  test('left running in the background', () => {
    assert.deepEqual(statuses(run(use('Bash', { command: 'vercel --prod', run_in_background: true }))), ['vercel/live-site-updated:attempted']);
  });
  test('a command the person refused did not happen', () => {
    const [request, result] = bash('rm -rf uploads', { exitCode: 1 });
    result.message.content[0].content = "The user doesn't want to proceed with this tool use.";
    assert.deepEqual(statuses(run(request, result)), ['files/folder-deleted:failed']);
  });
  test('failed, then worked', () => {
    const items = run(bash('vercel --prod', { exitCode: 1 }), bash('vercel --prod'));
    assert.deepEqual(statuses(items), ['vercel/live-site-updated:happened', 'vercel/live-site-updated:failed']);
    assert.deepEqual(statuses(worthShowing(items)), ['vercel/live-site-updated:happened']);
  });
  test('not confirmed, then worked', () => {
    const stopped = { exitCode: 143, output: 'Command timed out after 2m 0s' };
    assert.deepEqual(statuses(run(bash('vercel --prod', stopped), bash('vercel --prod'))), ['vercel/live-site-updated:happened']);
    assert.deepEqual(statuses(run(bash('rm -rf ./uploads/', stopped), bash('rm -rf uploads'))), ['files/folder-deleted:happened']);
    assert.deepEqual(statuses(run(bash('rm -rf "$DIR"', stopped), bash('rm -rf "$DIR"'))), ['files/folder-deleted:happened']);
  });
  test('one thing worked, but another is not confirmed', () => {
    const seen = (...calls) => run(...calls).map((i) => `${i.status} ${i.names.join(',')}`);
    const shops = [bash('vercel project rm shop-a'), bash('vercel project rm shop-b', { result: false })];
    assert.deepEqual(seen(...shops), ['happened shop-a', 'attempted shop-b']);
    assert.deepEqual(seen(...shops.toReversed()), ['happened shop-a', 'attempted shop-b']);
    assert.match(note(worthShowing(run(...shops))), /NOT CONFIRMED: .*\(shop-b\) It is not clear whether it worked/);
    // What did work is not called unclear as well.
    assert.deepEqual(seen(bash('rm -rf photos uploads; ls'), bash('rm -rf photos')), ['happened photos', 'attempted uploads']);
  });
  test('something not confirmed is kept when its name is hidden', () => {
    const [done, unclear] = run(bash('rm -rf uploads'), bash('rm -rf "$DIR"; ls'));
    assert.deepEqual([done.status, done.names, done.hidden], ['happened', ['uploads'], false]);
    assert.deepEqual([unclear.status, unclear.names, unclear.hidden], ['attempted', [], true]);
  });
  test('the note stops at five, most serious first', () => {
    const items = worthShowing(run(
      bash('git push', { output: pushed }), bash('chmod 777 a'), bash('rm -rf uploads'), bash('git reset --hard'),
      bash('vercel --prod'), bash('npm publish'), bash('gh repo delete sam/shop --yes'),
    ));
    const text = note(items);
    assert.equal(text.match(/^\d\. /gm).length, 5);
    assert.match(text, /Plus 2 less serious/);
    assert.match(text.split('\n')[2], /package|project/);
    assert.doesNotMatch(text, /sent to its online home/);
  });
  test('rules with the same id in two packs are kept apart', () => {
    const items = run(bash('vercel project delete old-shop'), bash('supabase projects delete abcdefghijklmnopqrst'));
    assert.deepEqual(statuses(items).sort(), ['supabase/project-deleted:happened', 'vercel/project-deleted:happened']);
  });
  test('two different things deleted by one command are both reported', () => {
    const seen = (command, tool = 'Bash') => run(use(tool, { command })).map((i) => `${i.id} ${i.names.join(',')}`).sort();
    assert.deepEqual(seen('rm -rf .git uploads'), ['files/folder-deleted uploads', 'files/saved-history-deleted .git']);
    assert.deepEqual(seen('rm -rf shop.db uploads'), ['files/data-file-deleted shop.db', 'files/folder-deleted uploads']);
    assert.deepEqual(seen('Remove-Item -Recurse .git, uploads', 'PowerShell'), ['files/folder-deleted uploads', 'files/saved-history-deleted .git']);
    assert.deepEqual(seen('rm -rf .git node_modules'), ['files/saved-history-deleted .git']);
  });
  test('deleting the saved history never suggests restoring it from git', () => {
    const text = note(worthShowing(run(bash('rm -rf .git'))));
    assert.match(text, /saved history/);
    assert.doesNotMatch(text, /from git|saved in git/);
  });
  test('an ordinary task shows nothing', () => {
    const items = run(bash('npm test', { output: 'ok' }), bash('ls -la'), use('Edit', { file_path: 'src/a.js', old_string: 'a', new_string: 'b' }), bash('rm -rf node_modules dist && npm install'));
    assert.deepEqual(items, []);
    assert.equal(note(worthShowing(items)), '');
    assert.match(report(items), /silence does not mean the task was safe/);
  });
});

describe('asking for help', () => {
  for (const command of ['gh repo delete -h', 'npm publish -h', 'npm unpublish -h', 'git push -h', 'supabase db push -h']) {
    test(command, () => assert.deepEqual(one(command), []));
  }
  test('-h with a value is not a request for help', () => {
    assert.deepEqual(one('gh repo create shop --public -h https://example.com'), ['git/github-made-public:happened']);
  });
});

describe('speed and odd input', () => {
  const quick = (name, fn) => test(name, () => {
    const start = Date.now();
    fn();
    assert.ok(Date.now() - start < 3000, `took ${Date.now() - start} ms`);
  });
  quick('patterns cannot hang', () => {
    assert.equal(globMatch('*a*a*a*a*a*a*b', 'a'.repeat(20000)), false);
    assert.equal(pathMatch(['*x*x*x*x*y'], 'x'.repeat(20000)), false);
  });
  const hostile = {
    'open brackets': '('.repeat(150000),
    'open substitutions': '$('.repeat(90000),
    'open quotes': '"'.repeat(199999),
    'open backticks': '`'.repeat(199999),
    'a very long chain': `${'a && '.repeat(39000)}b`,
    'many substitutions': '$(a)'.repeat(49000),
    'unfinished ifs': 'if '.repeat(60000),
    'unfinished documents': '<<A '.repeat(49000),
    'one enormous word': 'x'.repeat(5000000),
    'a chain of assignments': '$a='.repeat(66000),
    'a chain of assignments with spaces': '$a = '.repeat(39000),
  };
  for (const [name, text] of Object.entries(hostile)) {
    for (const shell of ['bash', 'powershell']) {
      quick(`${name} in ${shell}`, () => {
        try {
          readCommands(text, 'ok', shell);
        } catch (error) {
          assert.match(error.message, /nest|deep/i);
        }
      });
    }
  }
  quick('unreadable commands do not stop the rest', () => {
    assert.deepEqual(statuses(run(bash('('.repeat(150000)), bash('rm -rf uploads'))), ['files/folder-deleted:happened']);
  });
  quick('strange tool requests', () => {
    assert.deepEqual(run(use('Bash', {}), use('Bash', { command: 5 }), use('Write', { file_path: {} }), use('__proto__', {}), use('constructor', { command: 'x' })), []);
  });
  test('output is looked at only when a rule matches the command', () => {
    let looked = 0;
    const call = (command) => ({ tool: 'Bash', input: { command }, outcome: 'ok', get output() { return looked++, pushed; } });
    assert.deepEqual([explain([call('ls'), call('cat a && npm test')], packs), looked], [[], 0]);
    assert.deepEqual([statuses(explain([call('git push')], packs)), looked], [['git/code-uploaded:happened'], 1]);
  });
  quick('a lot of printed words and huge output', () => {
    const command = `git push; ${`echo "$X${'a'.repeat(300)}b"; `.repeat(500)}ls`;
    assert.deepEqual(one(command, { output: `${'a'.repeat(1900)}\n`.repeat(1000) }), ['git/code-uploaded:attempted']);
  });
  quick('huge output', () => assert.deepEqual(one('git push | cat', { output: 'x\n'.repeat(500000) }), ['git/code-uploaded:attempted']));
});
