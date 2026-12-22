'use strict';

/**
 * Match text against a pattern where `*` means "any characters".
 * Everything else is literal. Runs without backtracking explosions: the work
 * is bounded by text length times pattern length, so packs can never hang.
 */
function globMatch(pattern, text) {
  const p = String(pattern).toLowerCase();
  const t = String(text).toLowerCase();
  let pi = 0;
  let ti = 0;
  let star = -1;
  let mark = 0;
  while (ti < t.length) {
    if (pi < p.length && p[pi] === '*') {
      star = pi++;
      mark = ti;
    } else if (pi < p.length && p[pi] === t[ti]) {
      pi++;
      ti++;
    } else if (star !== -1) {
      pi = star + 1;
      ti = ++mark;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi++;
  return pi === p.length;
}

const anyGlob = (patterns, text) => patterns.some((p) => globMatch(p, text));

/** Turn a path from any platform into forward slashes, resolving `.` and `..`. */
function normalizePath(raw) {
  const text = String(raw).replace(/\\/g, '/');
  const absolute = text.startsWith('/');
  const parts = [];
  for (const part of text.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(part);
  }
  return (absolute ? '/' : '') + (parts.join('/') || (absolute ? '' : '.'));
}

/** Patterns containing `/` match the whole path. Others match any one part of it. */
function pathMatch(patterns, raw) {
  const full = normalizePath(raw);
  const parts = full.split('/').filter(Boolean);
  return patterns.some((p) => (p.includes('/') ? globMatch(p, full) : parts.some((x) => globMatch(p, x))));
}

/** Match only the last part of a path, which is the file name. */
function fileNameMatch(patterns, raw) {
  const name = normalizePath(raw).split('/').pop();
  return anyGlob(patterns, name);
}

module.exports = { globMatch, anyGlob, normalizePath, pathMatch, fileNameMatch };
