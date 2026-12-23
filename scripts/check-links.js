'use strict';

// Checks that the links in the packs and documents still open. Needs the network. Not part of the plugin.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const links = new Set();
for (const id of fs.readdirSync(path.join(ROOT, 'packs'))) {
  for (const rule of JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', id, 'rules.json'), 'utf8')).rules) links.add(rule.docs);
}
for (const name of fs.readdirSync(ROOT).filter((f) => f.endsWith('.md'))) {
  const text = fs.readFileSync(path.join(ROOT, name), 'utf8');
  for (const [url] of text.matchAll(/https:\/\/[^\s)"'`]+/g)) links.add(url);
}

async function look(url) {
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(20000) });
    await answer.body?.cancel();
    if (answer.ok) return { state: 'ok', moved: answer.redirected ? answer.url : '' };
    return { state: [404, 410].includes(answer.status) ? 'BROKEN' : 'unclear', moved: `status ${answer.status}` };
  } catch (error) {
    return { state: 'unclear', moved: error.name };
  }
}

(async () => {
  // This project's own pages cannot be opened by visitors while it is private.
  const others = [...links].filter((l) => !l.includes('aksbhaskar/whatjusthappened')).sort();
  const results = await Promise.all(others.map(look));
  others.forEach((url, i) => console.log(`${results[i].state.padEnd(8)} ${url} ${results[i].moved}`));
  if (results.some((r) => r.state === 'BROKEN')) process.exitCode = 1;
})();
