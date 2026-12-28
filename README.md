# whatjusthappened

![A yellow delivery slip that reads: a project on GitHub is now public, a new version of your live site was put online, a folder was deleted.](assets/banner.png)

A Claude Code plugin that tells people who do not read code what a finished task means for them: what cannot be undone, what is now public, what could cost money, and what to check by hand.

It speaks up only when something important happened. Most of the time it shows nothing.

This is version 0.1, an early release. It covers six services and will miss things. See [what it cannot do](#what-it-cannot-do).

## What it looks like

Someone asks Claude Code to put a shop online, back it up to GitHub and clear out old photos. When the task ends, this appears:

<!-- example:start -->
```text
What just happened: 3 things to know

1. NOW PUBLIC OR LIVE: A project on GitHub is now public.
   Why it matters: Anyone on the internet can see and copy it, including its older versions. Making it private again does not remove copies people already made.
   What to do: Open the project on GitHub and look through it for passwords, keys or customer details. Change any password or key you find. To hide the project again, use Settings, then Danger Zone.

2. NOW PUBLIC OR LIVE: A new version of your live site was put online.
   Why it matters: Visitors now get this version, including any mistakes in it.
   What to do: Open your real web address in a private browser window. Try the main things a visitor does, such as signing in or paying. If something is wrong, ask Claude to go back to the previous version.

3. CANNOT BE UNDONE: A folder and everything in it was deleted, if it existed. (old photos)
   Why it matters: It does not go to the trash, so there is no simple undo. It can only come back from a backup, or from git if a copy was saved there.
   What to do: Check that the name shown is something you no longer need. If you do need it, ask Claude whether git still has a copy, or use your own backup.
```
<!-- example:end -->

The plugin wrote that text from an invented session in [examples/launch-day.jsonl](examples/launch-day.jsonl). You can produce it yourself:

```bash
node cli/whatjusthappened.js examples/launch-day.jsonl --note
```

## Install

You need [Claude Code](https://code.claude.com/docs) and [Node.js](https://nodejs.org) 20 or newer. To check Node.js, run `node --version` in a terminal.

Type these two lines in Claude Code, one after the other:

```text
/plugin marketplace add aksbhaskar/whatjusthappened
/plugin install whatjusthappened@whatjusthappened
```

On Claude Code 2.1.275 or newer, one line does both:

```text
/plugin install whatjusthappened --marketplace aksbhaskar/whatjusthappened
```

Then type `/reload-plugins`, or close Claude Code and open it again.

To try it from a downloaded copy without installing:

```bash
claude --plugin-dir ./whatjusthappened
```

### Update or remove it

In a terminal:

```bash
claude plugin update whatjusthappened@whatjusthappened
```

```bash
claude plugin uninstall whatjusthappened@whatjusthappened
```

To switch it off for a while, use `disable` in place of `uninstall`, and `enable` to bring it back.

## Using it

There is nothing to do. When a task ends and something important happened, a note appears with up to five items, most serious first. That includes what was done by helper agents, the extra Claudes that Claude can start to share out the work.

For a longer explanation, ask Claude "what just happened?" or type `/whatjusthappened:explain`.

From a terminal, you can explain any saved Claude Code session:

```bash
node cli/whatjusthappened.js path/to/session.jsonl
```

Add `--help` to see the other options.

## What it catches

| Area | Examples |
| --- | --- |
| Git and GitHub | A project made public or deleted, a file shared publicly, a new version published or removed, online history overwritten, a line of work deleted online, stored keys changed, unsaved edits thrown away, new files deleted, code uploaded |
| Files | A folder, database, backup or project history deleted, files opened to every user, a passwords file changed |
| npm | A package published (also with pnpm, Yarn or Bun), taken down or made public, a new owner, a new access key, a changed default version |
| PyPI | A Python package published on the public PyPI website |
| Vercel | The live site updated or switched, a project deleted, a site or a version of it removed, something bought, private settings changed, a test copy put online |
| Supabase | A project deleted, an online database erased or changed, a function open to anyone, stored keys changed, a function put online |

The exact rules are in the [packs](packs) folder, each with a link to official documentation.

## What it cannot do

**No note does not mean the task was safe.** It means that none of the rules matched, or that the plugin could not read the task. Please keep these limits in mind:

- It knows only the services and commands listed in its packs.
- It reads the commands Claude ran. It does not look inside scripts, so `npm run deploy` or `./release.sh` can do anything without a note.
- It does not see commands run on another computer or inside a container.
- It can be late with news from a helper agent. A helper may still be working when a task ends, and what it does after that is in the note for the next task. If you close Claude Code before then, there is no note about it.
- It spends about 3 seconds at most on the records of helper agents, and reads up to 64 MB of them for one task. When there is more, it reads only the last part of the longer ones, so it can miss something a helper did early on.
- It does not see what you do yourself in a website or another terminal.
- It does not read database commands, so it cannot tell you which tables or columns were changed.
- It cannot tell how something ended if it was left running in the background, or if its result was hidden. Serious actions like that are marked "NOT CONFIRMED". Less serious ones are left out of the note and appear only in the longer explanation.
- Actions that ended in an error are left out of the note, although part of the work may have gone through. The longer explanation lists them.
- It can be wrong. Services change how they work, and advice such as "Settings, then Billing" can go out of date.
- It speaks up after the fact. It never stops or delays an action.

It does not check whether your tests pass, and it is not a security scanner.

## Privacy

- The plugin runs on your computer and uses no network, no tracking and no outside service.
- It reads the session file that Claude Code already keeps on your computer, and the files next to it about helper agents. It treats that text as plain information and never runs it.
- It does not show the values of passwords or keys. Names of files and projects are hidden when they look as if they might be private.
- It saves nothing, unless you switch on the debug log.
- The note is shown to you by Claude Code. `/whatjusthappened:explain` is different: it is a normal request to Claude, so the longer explanation becomes part of your conversation.

### Debug log

If something seems broken, set `WHATJUSTHAPPENED_DEBUG=1` before starting Claude Code. Problems are then written to `whatjusthappened-debug.log` in the plugin's data folder, or in your system's temporary folder. The log holds times, error types and places in this plugin's code, and nothing from your conversation.

## Add a service

Each service is one folder in `packs/` with two files: the rules, and examples that test them. No other code needs to change. [CONTRIBUTING.md](CONTRIBUTING.md) walks through a complete pack from start to finish.

New here? The [starter tasks](https://github.com/aksbhaskar/whatjusthappened/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) are a good place to begin. What changed in each version is in the [changelog](CHANGELOG.md).

Did you get a wrong warning, or no warning when there should have been one? Please [open an issue](https://github.com/aksbhaskar/whatjusthappened/issues/new/choose).

## Licence

[MIT](LICENSE), by Akshat Bhaskar.
