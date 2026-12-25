# Changelog

## Unreleased

- `git push --dry` no longer says that code was uploaded, and `git clean -fdq --dry` no longer says that files may have been deleted. Git accepts `--dry` as a short form of `--dry-run`, so nothing happens.
- `supabase db push` no longer gives a note when there was nothing to change. With older versions of the Supabase program, the note said that the structure of the online database had changed.
- More GitHub actions are explained: a version published or removed, stored keys changed, and a line of work deleted online. Making a project public with `gh api` is recognised too.
- When it is not clear how `supabase db push` ended, the note now says so instead of saying that the change was made.
- The note, the longer explanation and the command line tool now include what helper agents did.
- Packs can list lines that a program prints before the work is done, under `output.started`. They count only when the command is also known to have worked.
- The note appears sooner after very long tasks.
- Publishing a Python package on PyPI, the public website for Python packages, now has its own note.
- Asking a program for help with `-h`, as in `npm publish -h`, is no longer reported as something that happened.
- Bash commands are read the way Bash reads them. An apostrophe in a commit message, for example, no longer hides the commands after it.

## 0.1.1

- Deleting a project's saved history (its `.git` folder) now has its own note. The old one wrongly suggested restoring it from Git.
- When one command deletes a database or backup and also a folder, the folder is no longer left out.

## 0.1.0

The first version.

- A short plain-English note after a task, with up to five items, most serious first
- 28 rules for Git and GitHub, files, npm, Vercel and Supabase
- `/whatjusthappened:explain` for a longer explanation of the last task
- A command line tool that explains a saved session
