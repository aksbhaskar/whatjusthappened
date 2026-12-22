# Security

## Reporting a problem

Please do not describe a security problem in a public issue.

Open the project's **Security** tab on GitHub and choose **Report a vulnerability**. Only the maintainer can read that report. If the button is missing, open an issue that says only that you would like to report a security problem privately. Leave out every detail, and the maintainer will arrange a private way to talk.

Please include what you did, what happened, what you expected, and your versions of Claude Code, Node.js and this plugin. Use invented data. Do not send a real session file, because it may hold passwords and private details.

This is a small volunteer project. There is no guaranteed reply time and no paid reward.

## Supported versions

Only the newest version gets fixes.

## What counts as a security problem

- A password, key or token appears in a note, a report or the debug log.
- Text in a session makes the plugin run something, or reach a file it should not.
- The plugin sends anything over the network.
- A crafted session freezes the plugin or disrupts Claude Code.

A missing or wrong warning is important, but it is not a security problem. Please use the normal issue forms for those.

## What this plugin does not promise

It is not a security scanner. It explains some known actions after they have happened. No note does not mean that a task was safe.
