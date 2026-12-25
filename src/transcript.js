'use strict';

const fs = require('fs');

const STEPS = [2, 16, 64].map((mb) => mb * 1024 * 1024);

/** Parse the end of a transcript. Lines that are not valid records are skipped. */
function readTail(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = fs.readSync(fd, buffer, got, length - got, size - length + got);
      if (!n) break;
      got += n;
    }
    const lines = buffer.toString('utf8', 0, got).split('\n');
    const whole = length === size;
    if (!whole) lines.shift();
    const records = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (record && typeof record === 'object') records.push(record);
      } catch {
        // A half-written or unknown line. The rest is still useful.
      }
    }
    return { records, whole };
  } finally {
    fs.closeSync(fd);
  }
}

const blocks = (record) => {
  const content = record && record.message && record.message.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter((b) => b && typeof b === 'object') : [];
};

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c) => (c && typeof c.text === 'string' ? c.text : '')).join('\n');
};

const firstText = (record) => {
  const block = blocks(record).find((b) => b.type === 'text');
  return block && typeof block.text === 'string' ? block.text : '';
};

/** True for a record that starts a new task: something a person (or a finished background job) said. */
function startsTurn(record) {
  if (record.type !== 'user' || record.isSidechain || record.isMeta || record.isCompactSummary) return false;
  const parts = blocks(record);
  if (!parts.length || parts.some((b) => b.type === 'tool_result')) return false;
  return !firstText(record).startsWith('[Request interrupted');
}

/** Positions where turns begin. Messages added while Claude was working stay in the same turn. */
function turnStarts(records) {
  const starts = [];
  let current;
  records.forEach((record, i) => {
    if (!startsTurn(record)) return;
    const id = record.promptId;
    const notice = firstText(record).startsWith('<task-notification>');
    if (starts.length && id && id === current && !notice) return;
    starts.push(i);
    current = id;
  });
  return starts;
}

/** Records for one turn. back = 0 is the latest turn, 1 the one before it, and so on. */
function readTurn(file, back = 0) {
  let result = { records: [], whole: false };
  for (const bytes of STEPS) {
    result = readTail(file, bytes);
    // One extra start proves the wanted turn was not cut off.
    if (result.whole || turnStarts(result.records).length > back + 1) break;
  }
  const starts = turnStarts(result.records);
  if (!starts.length) return back === 0 ? result.records : [];
  const at = starts.length - 1 - back;
  if (at < 0) return [];
  return result.records.slice(starts[at], starts[at + 1]);
}

function outputOf(block, record) {
  const extra = record.toolUseResult;
  const parts = [textOf(block.content)];
  if (extra && typeof extra === 'object') {
    for (const key of ['stdout', 'stderr']) if (typeof extra[key] === 'string') parts.push(extra[key]);
  }
  return parts.join('\n');
}

/** How a tool call ended: ok, fail, or null when it cannot be known. */
function outcomeOf(block, record, input) {
  const extra = record.toolUseResult;
  const text = textOf(block.content);
  if (input && input.run_in_background) return null;
  if (extra && typeof extra === 'object' && (extra.interrupted || extra.backgroundTaskId)) return null;
  if (block.is_error !== true) return 'ok';
  const code = /^Exit code (\d+)/.exec(text);
  // Stopped part way (timed out or killed): some of the work may already be done.
  if (code) return /^(124|130|137|143)$/.test(code[1]) || /^Command timed out after/m.test(text) ? null : 'fail';
  return /timed out|interrupted|aborted|may have run in part/i.test(text.slice(0, 400)) ? null : 'fail';
}

/** Pair every tool request in a turn with its result. */
function toolCalls(records) {
  const calls = new Map();
  for (const record of records) {
    if (record.isSidechain) continue;
    for (const block of blocks(record)) {
      if (record.type === 'assistant' && block.type === 'tool_use' && typeof block.id === 'string') {
        calls.set(block.id, {
          id: block.id,
          tool: typeof block.name === 'string' ? block.name : '',
          input: block.input && typeof block.input === 'object' ? block.input : {},
          outcome: null,
          output: '',
          finished: false,
        });
      } else if (record.type === 'user' && block.type === 'tool_result' && calls.has(block.tool_use_id)) {
        const call = calls.get(block.tool_use_id);
        call.finished = true;
        call.outcome = outcomeOf(block, record, call.input);
        call.output = outputOf(block, record);
      }
    }
  }
  return [...calls.values()];
}

/** The last thing Claude wrote in these records, and whether Claude had finished. */
function finalText(records) {
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (record.isSidechain) continue;
    if (record.type === 'user' && !record.isMeta) return null;
    if (record.type !== 'assistant') continue;
    const text = blocks(record).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (text) return { text, ended: record.message.stop_reason === 'end_turn' };
  }
  return null;
}

/** When another hook made Claude carry on, keep only what came after that point. */
function sinceLastStop(records) {
  for (let i = records.length - 1; i >= 0; i--) {
    if (records[i].isMeta && firstText(records[i]).startsWith('Stop hook feedback')) return records.slice(i + 1);
  }
  return records;
}

module.exports = { readTurn, toolCalls, finalText, sinceLastStop };
