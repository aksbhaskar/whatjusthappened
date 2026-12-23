'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempDir } = require('./helpers');

// The files pack relies on how PowerShell treats these options, so check it against the real thing.
test('PowerShell options work the way the rules expect', { skip: process.platform !== 'win32' }, () => {
  const deletes = (options) => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'uploads', 'inner'), { recursive: true });
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Remove-Item uploads ${options}`], { cwd: dir });
    return !fs.existsSync(path.join(dir, 'uploads'));
  };
  for (const options of ['-Recurse', '-Rec', '-r -fo']) assert.equal(deletes(options), true, options);
  for (const options of ['-Recurse -WhatIf', '-Recurse -wi']) assert.equal(deletes(options), false, options);
});
