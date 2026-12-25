# How it is designed

## The note

- At most five items, most serious first. The rest are one command away, in `/whatjusthappened:explain`.
- Each item says what happened, why it matters, and what to do. The last part is something a person can do by hand: a page to open, a thing to look for.
- Three things are kept apart: it happened, it may have happened, and it was tried and failed. A serious action with an unknown result is marked "NOT CONFIRMED". A less serious one, or one that failed, appears only in the longer explanation.
- The words are for someone who has never opened a terminal. The tests look for technical words. The tone is calm.
- A name from a command is shown only when it helps and is safe to repeat. When unsure, it is hidden.

## The code

- A service is data, not code: one folder in `packs/` with rules and examples. Adding one should not need a change to the engine.
- `src/shell.js` works out which programs a command would start, and what the exit code proves about each. "Not proved" is an answer. It never guesses upwards.
- Program output counts as proof only when a rule names the exact line.
- Rules cannot use regular expressions, because some of them freeze on long input.
- No dependencies. Node.js 20 or newer, on Windows, macOS and Linux.
- The format of Claude Code's session files is not promised to stay the same. Anything unknown is skipped.
