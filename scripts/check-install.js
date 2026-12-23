'use strict';

// Runs the installed plugin's hook exactly as its settings describe, using an example session.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const list = execFileSync('claude', ['plugin', 'list', '--json'], { encoding: 'utf8', shell: process.platform === 'win32' });
const plugin = JSON.parse(list).find((p) => p.id === 'whatjusthappened@whatjusthappened');
if (!plugin || !plugin.enabled) throw new Error('The plugin is not installed and enabled');

const root = plugin.installPath;
const [hook] = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8')).hooks.Stop[0].hooks;
const args = hook.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', root));
const run = (name) =>
  spawnSync(hook.command, args, {
    encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'Stop', transcript_path: path.join(root, 'examples', `${name}.jsonl`) }),
  });

const loud = run('launch-day');
const quiet = run('ordinary-day');
if (loud.status !== 0 || !JSON.parse(loud.stdout).systemMessage.includes('live site')) throw new Error('No note was shown');
if (quiet.status !== 0 || quiet.stdout !== '') throw new Error('An ordinary task was not silent');
console.log(`Installed in ${root}\n\n${JSON.parse(loud.stdout).systemMessage}`);
