'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const enabled = () => /^(1|true|yes|on)$/i.test(process.env.WHATJUSTHAPPENED_DEBUG || '');
const logFile = () => path.join(process.env.CLAUDE_PLUGIN_DATA || os.tmpdir(), 'whatjusthappened-debug.log');

/**
 * Note a problem in a local file, only when debugging is switched on.
 * Error messages can quote the transcript, so only the error type and the
 * place in our own code are written, never the message.
 */
function debug(where, error) {
  if (!enabled()) return;
  try {
    const file = logFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const big = fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024;
    const stack = String((error && error.stack) || '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 5);
    const kind = (error && (error.code || error.name)) || 'note';
    const entry = [`${new Date().toISOString()} ${where} ${kind}`, ...stack].join('\n') + '\n';
    fs.writeFileSync(file, entry, { flag: big ? 'w' : 'a', mode: 0o600 });
  } catch {
    // Debugging must never cause a problem of its own.
  }
}

module.exports = { debug, logFile };
