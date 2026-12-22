#!/usr/bin/env node
'use strict';

/**
 * Runs when Claude finishes a turn. Reads the hook input from standard input and
 * prints one JSON object with a note for the person, or nothing at all.
 * It always exits 0 and never asks Claude to do anything.
 */

const MAX_INPUT = 10 * 1024 * 1024;

function readInput() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => reject(new Error('no input')), 3000);
    process.stdin.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_INPUT) reject(new Error('input too large'));
      else chunks.push(chunk);
    });
    process.stdin.on('error', reject);
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

async function main() {
  try {
    const { noteForStop } = require('../src/task');
    const text = await noteForStop(JSON.parse((await readInput()).replace(/^\uFEFF/, '')));
    if (text) await new Promise((done) => process.stdout.write(JSON.stringify({ systemMessage: text }), done));
  } catch (error) {
    try {
      require('../src/debug').debug('stop hook', error);
    } catch {
      // Stay quiet whatever happens.
    }
  }
  process.exit(0);
}

process.stdout.on('error', () => process.exit(0));
main();
