---
name: verify
description: Check a change to this plugin by running the real hook and command line tool and trying to make them say something untrue. Use before committing any change to src, hooks, cli, packs or the explain skill, but not for documents or tests alone.
---

# Verify a change

The worst fault here is a note about something that did not happen. The next worst is a slow or noisy hook. Look for those first.

1. Run `node --test`.

2. See what a person would see. This builds an invented session and runs the real hook on it. Change the commands to suit your change:

   ```bash
   node -e "
   const { save, person, bash, says, runHook, stopInput } = require('./test/helpers');
   const show = (...calls) => console.log(runHook(stopInput(save([person('Go'), ...calls, says('All done.')]))).message || '(silent)', '\n');
   show(bash('vercel --prod'));
   show(bash('vercel --prod', { exitCode: 1, output: 'Error' }));
   show(bash('vercel --prod', { result: false }));
   show(bash('echo vercel --prod'));
   "
   ```

   Read each note as someone who has never opened a terminal. Is every sentence true? Is there something they can go and check?

3. Try to break it. Pick what fits the change:
   - the command quoted, commented out, in a commit message, in a heredoc, or after `echo`
   - joined to others with `&&`, `||`, `;`, `|` or `&`, inside `( )`, `if`, a loop, `$( )` or `bash -c`
   - failed, timed out, in the background, or with a practice-run option
   - output that shows success although the command failed, or the reverse
   - a name that looks like a password or key, a very long command, an empty or damaged session file
   - the same thing twice, or in an earlier task

4. If you changed `hooks/`, `.claude-plugin/` or `skills/`, try it in Claude Code itself, from an empty temporary folder:

   ```bash
   claude plugin validate . --strict
   ```

   ```bash
   claude -p "Run this exact command and nothing else: mkdir old-photos && rm -rf old-photos" --plugin-dir <this folder> --allowedTools "Bash(mkdir:*)" "Bash(rm:*)" --output-format stream-json --include-hook-events --verbose < /dev/null
   ```

   The output should hold a `Stop` hook event with the note. Use only commands that are harmless when they really run.

5. Say what you ran, what it showed, and what you did not check. If something did not start, give the error.
