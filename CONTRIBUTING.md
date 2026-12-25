# Contributing

Thank you for helping. The most useful thing you can add is a pack for a service you know well.

## Set up

You need Node.js 20 or newer. There is nothing to install.

```bash
git clone https://github.com/aksbhaskar/whatjusthappened.git
cd whatjusthappened
node --test
```

To try your copy in Claude Code, run `claude --plugin-dir .` from the project folder.

Three short pages explain the choices behind the project: [what it is for](docs/PRODUCT.md), [how it is designed](docs/DESIGN.md) and [what it protects against](docs/THREAT_MODEL.md). If you work with Claude Code, `/verify` in this folder checks a change by running the real thing.

## What makes a good rule

A rule earns its place when someone who does not read code would want to know that the action happened. Ask four questions:

1. Can it be undone? Is something now public? Could it cost money, or touch data, access or secrets?
2. Does an official page or the official program's own help say what the command does? Do not rely on memory.
3. Can you tell that it really happened, and not just that it was typed?
4. Is there something the reader can check by hand?

A few correct rules are better than many weak ones. A note about something that did not happen does more harm than no note.

## Worked example: a Heroku pack

This is a complete pack with one rule. Heroku is not included in the plugin, so you can follow along. The project's tests check that this example works.

### 1. Check the facts

The help built into Heroku's own program says that `apps:destroy` will "permanently destroy an app". It has two other names, `destroy` and `apps:delete`. The options `--app`, `--confirm` and `--remote` are each followed by a value.

### 2. Write the rules

Create the folder `packs/heroku`. The folder name must be the same as the pack's `id`. Save this as `packs/heroku/rules.json`:

<!-- worked-example:rules -->
```json
{
  "$schema": "../../schema/pack.schema.json",
  "id": "heroku",
  "name": "Heroku",
  "description": "Deleting apps on Heroku",
  "programs": {
    "heroku": {
      "names": ["heroku"],
      "valueFlags": ["--app", "-a", "--confirm", "-c", "--remote", "-r"]
    }
  },
  "rules": [
    {
      "id": "app-deleted",
      "severity": "critical",
      "category": "irreversible",
      "match": [
        {
          "type": "command",
          "program": "heroku",
          "subcommand": ["apps:destroy", "apps:delete", "destroy"]
        }
      ],
      "text": {
        "happened": "A whole app was deleted from Heroku.",
        "attempted": "Claude tried to delete a whole app from Heroku.",
        "why": "The app is offline for everyone. Heroku describes this as permanent.",
        "check": "If people use this app, tell them it is down. If you still have the code, ask Claude to set the app up again."
      },
      "docs": "https://devcenter.heroku.com/articles/heroku-cli-commands"
    }
  ]
}
```

What the parts mean:

- **programs** names the program to look for, in lower case and without `.exe`. List the options that are followed by a value in `valueFlags`. Without that, `--app old-shop` would be read as an extra word.
- **match** says which commands count. The rule applies if any entry matches. `subcommand` holds the first plain words after the program name.
- **severity** is `critical`, `high`, `medium` or `low`, and decides the order in the note.
- **category** is `irreversible`, `live`, `cost`, `data`, `secrets` or `access`, and decides the label.
- **text.happened** is used only when the action is known to have worked.
- **text.attempted** is used when the action failed or its result is unknown.
- **text.why** may also follow the words "If it worked:", so write it to make sense there.
- **docs** links to the official page.

### 3. Write the examples

Every rule needs at least one example that triggers it, one that looks similar but must not, and one where the command fails. Save this as `packs/heroku/examples.json`:

<!-- worked-example:examples -->
```json
[
  {
    "rule": "app-deleted",
    "expect": "happened",
    "why": "Deleting an app",
    "command": "heroku apps:destroy --app old-shop --confirm old-shop",
    "output": "Destroying old-shop... done",
    "exitCode": 0
  },
  {
    "rule": "app-deleted",
    "expect": "nothing",
    "why": "Only looking at an app",
    "command": "heroku apps:info --app old-shop",
    "output": "=== old-shop",
    "exitCode": 0
  },
  {
    "rule": "app-deleted",
    "expect": "nothing",
    "why": "The command is only quoted in a message",
    "command": "git commit -m \"explain heroku apps:destroy\"",
    "output": "",
    "exitCode": 0
  },
  {
    "rule": "app-deleted",
    "expect": "failed",
    "why": "There is no app with that name",
    "command": "heroku apps:destroy --app old-shop --confirm old-shop",
    "output": "Couldn't find that app.",
    "exitCode": 1
  }
]
```

`expect` is one of:

| Value | Meaning |
| --- | --- |
| `happened` | It worked, and the note says so |
| `attempted` | It was started, but nothing shows how it ended |
| `failed` | It ended in an error, so the note stays quiet |
| `nothing` | The rule must not match |

Use invented names, commands and output only. Never paste text from a real session.

### 4. Test it

```bash
node --test
```

New packs are found by themselves. The tests check your files against [the schema](schema/pack.schema.json), run every example, and look for technical words in your text.

### 5. Add it to the README

Add a row to the table under "What it catches", then open a pull request.

## More ways to match

All fields are described in [schema/pack.schema.json](schema/pack.schema.json). The ones you are most likely to need:

| Field | Use it to |
| --- | --- |
| `flagsAny` | Require one of these options, such as `--prod`. Write `--target=production` to require a value too. |
| `flagsNone` | Skip the command if one of these is present, such as `--dry-run` |
| `argsAny`, `argsNone` | Require or refuse other words in the command |
| `minArgs` | Require a number of words after the subcommand |
| `pathsAny`, `pathsIgnore` | Look for certain file names, or skip harmless ones |
| `output` | Describe lines that prove it `happened`, `failed`, or that there was `nothing` to do. Put a line that is printed before the work is done under `started`: it counts only when the command is also known to have worked. |
| `proof` | Require one of the `output.happened` or `output.started` lines before saying it happened |
| `replaces` | Hide a less specific rule in the same pack that matches the same command. With `pathsAny`, only the files that matched are hidden. |
| `show` | Add the names from the command to the note. Never use it where a name could be a password or key. |

Two other kinds of match exist: `write`, for files that Claude writes, and `tool`, for actions of connected tools. See `packs/files` and `packs/supabase`.

The only special character is `*`, which stands for any text. Regular expressions are not supported on purpose, because some of them can freeze on long input.

## Writing the text

- Write for someone who has never opened a terminal. Avoid words such as "repo", "deploy", "commit" and "endpoint".
- Say what happened, not what might be true. If the plugin cannot know something, leave it out or say "if".
- Make the check something a person can do: a page to open, a thing to look for.
- Stay calm. Do not exaggerate.

## Changing the engine

The code in `src/` must stay free of dependencies and network calls, and must work on Windows, macOS and Linux. It must never stop or slow a Claude Code session, so problems fail quietly. Add a test to `test/engine.test.js` or `test/hook.test.js` for every change in behaviour.

The full tests run on all three systems for each pull request.

To check that every link in the packs and documents still opens, run `node scripts/check-links.js`. This is the only part of the project that uses the network, and it is not part of the plugin.

## Reporting problems

Use the issue forms for a wrong warning, a missed warning or a new pack. Never paste a real session, password, key or customer detail. For security problems, see [SECURITY.md](SECURITY.md).

By contributing you agree that your work is shared under the [MIT licence](LICENSE), and that you will follow the [code of conduct](CODE_OF_CONDUCT.md).
