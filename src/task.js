'use strict';

const { readTurn, toolCalls, finalText, sinceLastStop } = require('./transcript');
const { allCalls } = require('./helpers');
const { explain, worthShowing } = require('./engine');
const { loadPacks } = require('./packs');
const { note } = require('./format');
const { debug } = require('./debug');

const WAITS = [100, 200, 400];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const squash = (text) => String(text).replace(/\s+/g, ' ').trim();

/**
 * The transcript is written a moment behind the conversation. The final message
 * Claude Code hands to the hook tells us whether the file has caught up.
 */
function stateOf(records, input) {
  const final = typeof input.last_assistant_message === 'string' ? squash(input.last_assistant_message) : '';
  const written = finalText(records);
  if (final && written && written.ended && squash(written.text) !== final) return 'old';
  if (toolCalls(records).some((c) => !c.finished && !c.input.run_in_background)) return 'incomplete';
  return 'ready';
}

/** Build the note for the turn that just ended. Returns '' when there is nothing to say. */
async function noteForStop(input) {
  if (!input || typeof input !== 'object' || typeof input.transcript_path !== 'string') return '';
  const file = input.transcript_path;
  let turn = [];
  let records = [];
  let state = 'old';
  for (const wait of [0, ...WAITS]) {
    if (wait) await pause(wait);
    turn = readTurn(file);
    records = input.stop_hook_active ? sinceLastStop(turn) : turn;
    state = stateOf(records, input);
    if (state === 'ready') break;
  }
  if (state === 'old') {
    // These records belong to an earlier task. Better to say nothing than repeat old news.
    debug('transcript had not caught up');
    return '';
  }
  return note(worthShowing(explain(allCalls(file, turn, { since: records, atStop: true }), loadPacks())));
}

module.exports = { noteForStop };
