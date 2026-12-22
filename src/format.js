'use strict';

const LABELS = {
  irreversible: 'CANNOT BE UNDONE',
  live: 'NOW PUBLIC OR LIVE',
  cost: 'COULD COST MONEY',
  data: 'TOUCHES YOUR DATA',
  secrets: 'PASSWORDS AND KEYS',
  access: 'WHO CAN GET IN',
};
const MAX_ITEMS = 5;

function headline(item) {
  let text = item.status === 'happened' ? item.text.happened : item.text.attempted;
  if (item.names.length) {
    const extra = item.names.length - 3;
    text += ` (${item.names.slice(0, 3).join(', ')}${extra > 0 ? `, and ${extra} more` : ''})`;
  }
  if (item.status === 'attempted') text += ' It is not clear whether it worked.';
  return text;
}

function entry(item, number) {
  const label = item.status === 'attempted' ? 'NOT CONFIRMED' : LABELS[item.category];
  return [
    `${number}. ${label}: ${headline(item)}`,
    `   ${item.status === 'attempted' ? 'If it worked' : 'Why it matters'}: ${item.text.why}`,
    `   What to do: ${item.text.check}`,
  ];
}

/** The short note shown after a task. Empty when there is nothing to say. */
function note(items) {
  if (!items.length) return '';
  const shown = items.slice(0, MAX_ITEMS);
  const lines = [`What just happened: ${items.length} thing${items.length === 1 ? '' : 's'} to know`];
  shown.forEach((item, i) => lines.push('', ...entry(item, i + 1)));
  if (items.length > MAX_ITEMS) {
    lines.push('', `Plus ${items.length - MAX_ITEMS} less serious. Type /whatjusthappened:explain to see everything.`);
  }
  return lines.join('\n');
}

/** The longer report, used by the command line and the explain skill. */
function report(items) {
  const lines = [];
  const section = (title, list, write) => {
    if (!list.length) return;
    lines.push(title, '');
    list.forEach((item, i) => lines.push(...write(item, i + 1), ''));
  };
  const withSource = (item, n) => [
    ...entry(item, n),
    ...(item.count > 1 ? [`   Seen: ${item.count} times`] : []),
    ...(item.hidden ? ['   Some names are hidden because they might be private.'] : []),
    `   Official documentation: ${item.docs}`,
  ];
  section('THIS HAPPENED', items.filter((i) => i.status === 'happened'), withSource);
  section('THIS MAY HAVE HAPPENED', items.filter((i) => i.status === 'attempted'), withSource);
  section('THIS WAS TRIED BUT ENDED IN AN ERROR', items.filter((i) => i.status === 'failed'), (item, n) => [
    `${n}. ${item.text.attempted}`,
    '   It did not finish properly, but part of it may still have gone through.',
  ]);
  if (!items.length) lines.push('None of the known rules matched this task.', '');
  lines.push(
    'This only covers things the installed rules know about. Anything not listed here',
    'was not checked, so silence does not mean the task was safe.',
  );
  return lines.join('\n');
}

module.exports = { note, report, MAX_ITEMS, LABELS };
