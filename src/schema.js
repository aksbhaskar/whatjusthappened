'use strict';

/** Checks data against the parts of JSON Schema that schema/*.json use. Returns a list of problems. */
function check(schema, data, root = schema, at = '') {
  if (schema.$ref) return check(root.$defs[schema.$ref.replace('#/$defs/', '')], data, root, at);
  const here = at || 'file';
  if (schema.oneOf) {
    const tries = schema.oneOf.map((s) => check(s, data, root, at));
    const passed = tries.filter((t) => !t.length).length;
    if (passed === 1) return [];
    const closest = tries.sort((a, b) => a.length - b.length)[0];
    return passed ? [`${here} fits more than one shape`] : closest;
  }
  const kind = Array.isArray(data) ? 'array' : data === null ? 'null' : Number.isInteger(data) ? 'integer' : typeof data;
  if (schema.type && schema.type !== kind) return [`${here} should be ${schema.type}, not ${kind}`];
  const problems = [];
  if ('const' in schema && data !== schema.const) problems.push(`${here} should be ${schema.const}`);
  if (schema.enum && !schema.enum.includes(data)) problems.push(`${here} should be one of ${schema.enum.join(', ')}`);
  if (kind === 'string') {
    if (data.length < (schema.minLength || 0)) problems.push(`${here} is too short`);
    if (schema.maxLength && data.length > schema.maxLength) problems.push(`${here} is longer than ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(data)) problems.push(`${here} does not look right`);
  }
  if (kind === 'array') {
    if (data.length < (schema.minItems || 0)) problems.push(`${here} needs at least ${schema.minItems}`);
    if (schema.items) data.forEach((d, i) => problems.push(...check(schema.items, d, root, `${at}[${i}]`)));
  }
  if (kind === 'object') {
    for (const key of schema.required || []) if (!Object.hasOwn(data, key)) problems.push(`${here} is missing "${key}"`);
    for (const [key, value] of Object.entries(data)) {
      const known = schema.properties && Object.hasOwn(schema.properties, key) && schema.properties[key];
      const path = at ? `${at}.${key}` : key;
      if (known) problems.push(...check(known, value, root, path));
      else if (schema.additionalProperties === false) problems.push(`${here} has an unknown entry "${key}"`);
      else if (schema.additionalProperties) problems.push(...check(schema.additionalProperties, value, root, path));
    }
  }
  return problems;
}

module.exports = { check };
