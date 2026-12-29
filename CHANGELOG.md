# Changelog

## 0.1.2

### What the note now covers

- Publishing packages with pnpm, Yarn and Bun, and taking packages down with pnpm. A Yarn script called `publish` needs evidence of a package upload before the note says it worked.
- Publishing Python packages on PyPI, including with Hatch, Flit and PDM.
- Publishing a site on Vercel from a file or folder, and taking a site down with `vercel remove` or `vercel rm`.
- Sharing files in a public GitHub gist, deleting a project with `gh api`, and more ways of letting anyone change a file with `chmod`.
- Publishing or removing a GitHub release, changing stored keys, deleting a branch online and making a project public with `gh api`.
- Commands run through `uvx`, `uv tool run`, `uv run`, `pipx run`, `poetry run`, `pipenv run` or `exec`, and PowerShell commands that save their result in a variable.
- The note, the longer explanation and the command line tool now include what helper agents did.

### When the note says something happened

- A success message printed with `echo` or `printf` no longer counts as proof that the work succeeded. Neither does an old line from a log shown by `head`, `tail` or `grep`.
- If deleting one folder works, an attempt to delete a different folder can still appear as “not confirmed”.
- `git push --dry` no longer says that code was uploaded, and `git clean -fdq --dry` no longer says that files may have been deleted. Git accepts `--dry` as a short form of `--dry-run`, so nothing happens.
- `supabase db push` stays quiet when there was nothing to change. If the outcome is unclear, the note now says so.
- Asking a program for help with `-h`, as in `npm publish -h`, is no longer reported as something that happened.
- Bash commands are read the way Bash reads them. An apostrophe in a commit message, for example, no longer hides the commands after it.
- Packs can list lines that a program prints before the work is done, under `output.started`. They count only when the command is also known to have worked.

### Speed

- The note appears sooner after very long tasks. After a short task the tool can often skip reading the rest of the session.

Thanks to [Talha Rehman](https://github.com/sultanofficial717) for the package publishing rules, [Ayush Paul](https://github.com/AyushPaul26) for recognising commands run through uv and pipx, and [Ishaan](https://github.com/Ishaan3H) for the new rules and fixes to how the note checks what happened.

## 0.1.1

- Deleting a project's saved history (its `.git` folder) now has its own note. The old one wrongly suggested restoring it from Git.
- When one command deletes a database or backup and also a folder, the folder is no longer left out.

## 0.1.0

The first version.

- A short plain-English note after a task, with up to five items, most serious first
- 28 rules for Git and GitHub, files, npm, Vercel and Supabase
- `/whatjusthappened:explain` for a longer explanation of the last task
- A command line tool that explains a saved session
