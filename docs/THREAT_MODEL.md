# Threat model

This says what to protect and from whom, so that a review can tell a real problem from a theoretical one. To report a problem, see [SECURITY.md](../SECURITY.md).

**Where it runs.** On one person's computer, as that person, after every Claude Code task. There is no server, no account and no network use.

**What it reads.** The session file that Claude Code keeps. Treat everything in it as written by a stranger: it can hold text from web pages, other people's projects and program output.

**What would hurt most**

1. A password, key or token from the session appears in a note, a report or the debug log.
2. Text in the session makes the plugin run something, or read a file it should not.
3. Anything is sent over the network.
4. A crafted session freezes the plugin or disrupts Claude Code.

**Who might try.** Someone who can get text in front of Claude, such as the author of a web page or a project that Claude reads. They can influence the commands and output in the session file. They cannot change the plugin's own files or settings.

**What is accepted**

- A missing or wrong warning is a bug, not a security problem.
- Someone who can already change files on the computer can change the session file or the plugin. There is no defence against that here, and none is needed.
- The longer explanation is an ordinary request to Claude, so its text becomes part of the conversation.
- Names of files and projects may be shown when they do not look private.

If one of these stops being true, change this page in the same pull request.
