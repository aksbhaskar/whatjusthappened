#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');

const HELP = `Explain what a Claude Code task did, in plain English.

Usage:
  node cli/whatjusthappened.js <transcript.jsonl> [options]
  node cli/whatjusthappened.js --session <id> [options]

Options:
  --back <n>      Look at an earlier task: 0 is the latest (default), 1 the one before
  --note          Print only the short note, exactly as the plugin would show it
  --json          Print the findings as JSON
  --session <id>  Find the transcript of a session on this computer
  --help          Show this help

Transcripts are kept in the "projects" folder inside your Claude Code settings
folder, normally ~/.claude/projects. Nothing is sent anywhere.`;

function findSession(id) {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(id)) return null;
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  if (!fs.existsSync(root)) return null;
  for (const folder of fs.readdirSync(root)) {
    const file = path.join(root, folder, `${id}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function main(argv) {
  let options;
  try {
    options = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        back: { type: 'string', default: '0' },
        note: { type: 'boolean' },
        json: { type: 'boolean' },
        session: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch {
    console.error(`That option was not understood.\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = options;
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const wrong = positionals.length !== (values.session ? 0 : 1) || !/^\d{1,4}$/.test(values.back);
  if (wrong) {
    console.error(HELP);
    return 2;
  }
  const file = values.session ? findSession(values.session) : positionals[0];
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    console.error('That transcript could not be found.');
    return 1;
  }

  const { readTurn } = require('../src/transcript');
  const { allCalls } = require('../src/helpers');
  const { explain, worthShowing } = require('../src/engine');
  const { loadPacks } = require('../src/packs');
  const { note, report } = require('../src/format');
  try {
    const back = Number(values.back);
    const items = explain(allCalls(file, readTurn(file, back), { back }), loadPacks());
    if (values.json) console.log(JSON.stringify(items, null, 2));
    else if (values.note) {
      const text = note(worthShowing(items));
      if (text) console.log(text);
    } else console.log(report(items));
    return 0;
  } catch (error) {
    require('../src/debug').debug('command line', error);
    console.error('That transcript could not be read.');
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
