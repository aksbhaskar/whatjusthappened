'use strict';

const KNOWN = [
  'sk-', 'sk_', 'pk_', 'rk_', 'ghp_', 'gho_', 'ghs_', 'ghu_', 'ghr_', 'github_pat_', 'npm_', 'xox', 'akia', 'asia',
  'eyj', 'sbp_', 'sb_secret', 'vcp_', 'aiza', 'glpat-', 'whsec_', '-----begin',
];

/** Decide whether a name from a command is safe to repeat back. When unsure, it is not. */
function safeToShow(value) {
  const text = String(value);
  if (!text || text.length > 60) return false;
  if (!/^[\p{L}\p{N} ._@/\\:~*+-]+$/u.test(text)) return false;
  if (text.includes('://') || /:[^/\\]*@/.test(text)) return false;
  for (const part of text.toLowerCase().split(/[/\\ :@]/)) {
    if (KNOWN.some((k) => part.startsWith(k))) return false;
    if (/[a-z0-9_+-]{20,}/.test(part) && /\d/.test(part) && /[a-z]/.test(part)) return false;
  }
  return true;
}

module.exports = { safeToShow };
