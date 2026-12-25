'use strict';

const fs = require('fs');
const path = require('path');
const { readTurn, toolCalls, finalText } = require('./transcript');
const { debug } = require('./debug');

/*
 * Claude can hand work to helper agents. Every helper, also one started by another
 * helper, keeps its own record in a folder named after the session:
 *
 *   <session>.jsonl                                       the session itself
 *   <session>/subagents/agent-<id>.jsonl                  a helper
 *   <session>/subagents/workflows/<run>/agent-<id>.jsonl  a helper in a workflow
 *
 * A helper can outlive the task that started it, or be sent back to work later. So its
 * actions are sorted by when they finished, not by who started it: each one belongs to
 * the first task that ended after it. That way nothing is told twice, and nothing has
 * to be remembered from one note to the next.
 *
 * Records are found by listing that one folder. No path is ever made from text inside a
 * session, and links to other places are not followed.
 */

/** The most that is read for one task, shared between its helpers, and the longest it may take. */
const LIMITS = { bytes: 64 * 1024 * 1024, ms: 3000 };
const MAX_DEPTH = 2;

/** The records in the helpers' folder. An empty list when there is no such folder. */
function listRecords(folder, depth = 0) {
  let entries = [];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') debug('helper folder', error);
  }
  return entries.flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return depth < MAX_DEPTH ? listRecords(file, depth + 1) : [];
    return entry.isFile() && /^agent-.*\.jsonl$/.test(entry.name) ? [file] : [];
  });
}

/** Read the end of a record. Only lines about tools matter here, so the others are skipped. */
function readEnd(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buffer = Buffer.alloc(Math.min(size, bytes));
    let got = 0;
    while (got < buffer.length) {
      const n = fs.readSync(fd, buffer, got, buffer.length - got, size - buffer.length + got);
      if (!n) break;
      got += n;
    }
    const records = [];
    for (const line of buffer.toString('utf8', 0, got).split('\n')) {
      if (!line.includes('"tool_')) continue;
      try {
        const record = JSON.parse(line);
        if (record && typeof record === 'object') records.push(record);
      } catch {
        // Cut off, half-written or unknown. The rest is still useful.
      }
    }
    return records;
  } finally {
    fs.closeSync(fd);
  }
}

const timeOf = (record) => Date.parse(record && record.timestamp);

/** When Claude itself last wrote something in these records. NaN when that is not known. */
const lastTime = (records) => timeOf(records.findLast((r) => r.type === 'assistant' && !r.isSidechain));

/** When the task before this one ended. */
function previousEnd(file, turn, back, deadline) {
  // Commands such as /model look like tasks of their own, so look past the ones without an answer.
  for (let n = 1; n <= 10 && Date.now() < deadline; n++) {
    const earlier = readTurn(file, back + n);
    if (!earlier.length) break;
    const end = lastTime(earlier);
    if (end) return end;
  }
  return timeOf(turn.find((r) => r.timestamp));
}

/** The records of helpers that finished an action after `from` and no later than `to`. */
function readHelpers(files, from, to, deadline) {
  const recent = [];
  for (const file of files) {
    try {
      const { mtimeMs, size } = fs.statSync(file);
      // Not touched since the last task, so nothing new. Some disks keep time in steps of two seconds.
      if (mtimeMs > from - 5000) recent.push({ file, mtimeMs, size, records: [] });
    } catch (error) {
      debug('a helper could not be found', error);
    }
  }

  // Short records first: what they do not use of their share is left for the long ones.
  recent.sort((a, b) => a.size - b.size);
  let left = LIMITS.bytes;
  for (const [i, helper] of recent.entries()) {
    if (Date.now() >= deadline) {
      debug('there was no time to read every helper');
      break;
    }
    const bytes = Math.min(helper.size, Math.floor(left / (recent.length - i)));
    left -= bytes;
    try {
      helper.records = readEnd(helper.file, bytes).filter((r) => r.type !== 'user' || (timeOf(r) > from && timeOf(r) <= to));
    } catch (error) {
      debug('a helper could not be read', error);
    }
  }
  return recent.sort((a, b) => a.mtimeMs - b.mtimeMs).flatMap((helper) => helper.records);
}

function helperCalls(file, turn, { back, since, atStop }) {
  // Older versions of Claude Code kept helpers inside the session's own file.
  let records = since.filter((r) => r.isSidechain);
  const files = file.endsWith('.jsonl') ? listRecords(path.join(file.slice(0, -'.jsonl'.length), 'subagents')) : [];
  if (files.length) {
    const deadline = Date.now() + LIMITS.ms;
    const from = lastTime(turn.slice(0, turn.length - since.length)) || previousEnd(file, turn, back, deadline);
    // The hook stops at Claude's last message, because the next note starts counting from there.
    const { ended } = finalText(since) || {};
    const to = back > 0 || (atStop && ended) ? lastTime(turn) : Infinity;
    records = [...records, ...readHelpers(files, from, to, deadline)];
  }
  // An action without a result may still be running. It counts once it has ended.
  return toolCalls(records.map((r) => ({ ...r, isSidechain: false }))).filter((c) => c.finished);
}

/**
 * Everything done in a task: by Claude itself, then by its helpers.
 * @param turn all records of the task, from readTurn(file, back)
 * @param since the last part of `turn`, when the first part was already reported
 * @param atStop true when Claude finished this task only just now
 */
function allCalls(file, turn, { back = 0, since = turn, atStop = false } = {}) {
  const own = toolCalls(since);
  try {
    // A helper that starts as a copy of the conversation can repeat a request that Claude made.
    const known = new Set(toolCalls(turn).map((c) => c.id));
    return [...own, ...helperCalls(file, turn, { back, since, atStop }).filter((c) => !known.has(c.id))];
  } catch (error) {
    debug('helpers', error);
    return own;
  }
}

module.exports = { allCalls, LIMITS };
