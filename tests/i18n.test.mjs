// i18n: dictionaries must have identical keys; every engine/contract code must be translated; formats per locale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { en } from '../web/src/i18n/en.ts';
import { formatNumber, formatAud } from '../web/src/i18n/format.ts';
import { PROPERTY_TYPES } from '../contracts/contracts.ts';

test('the dictionary has no empty values', () => {
  for (const [k, v] of Object.entries(en)) assert.ok(v.trim().length > 0, k);
});

test('every property type, error code and assumption code in the source has a translation', () => {
  for (const t of PROPERTY_TYPES) assert.ok(`propertyType.${t}` in en, t);
  const read = (dir) => readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(`../${dir}/${f}`, import.meta.url), 'utf8')).join('\n');
  for (const m of read('engine').matchAll(/code: '([A-Z0-9_]+)'/g)) assert.ok(`assumption.${m[1]}` in en, `assumption.${m[1]}`);
  for (const m of read('contracts').matchAll(/(?:code: |fail\([^)]*?)'([A-Z][A-Z0-9_]{5,})'/g)) assert.ok(`error.${m[1]}` in en, `error.${m[1]}`);
});

test('number and money format: Australian English, always AUD', () => {
  assert.equal(formatNumber(1250), '1,250.00');
  assert.equal(formatNumber(1234567.5), '1,234,567.50');
  assert.equal(formatAud(1250), '1,250.00 AUD');
  assert.equal(formatAud(1250.4, 0), '1,250 AUD');
});
