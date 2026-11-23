// i18n: dictionaries must have identical keys; every engine/contract code must be translated; formats per locale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { en } from '../web/src/i18n/en.ts';
import { es } from '../web/src/i18n/es.ts';
import { formatNumber, formatAud } from '../web/src/i18n/format.ts';
import { PROPERTY_TYPES } from '../contracts/contracts.ts';

test('en.ts and es.ts have exactly the same keys and no empty values', () => {
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  for (const [k, v] of Object.entries(es)) assert.ok(v.trim().length > 0, k);
});

test('every property type, error code and assumption code in the source has a translation', () => {
  for (const t of PROPERTY_TYPES) assert.ok(`propertyType.${t}` in en, t);
  const src = ['engine', 'contracts'].flatMap((d) => readdirSync(new URL(`../${d}/`, import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(`../${d}/${f}`, import.meta.url), 'utf8'))).join('\n');
  for (const m of src.matchAll(/code: '([A-Z0-9_]+)'/g)) if (m[1] !== 'custom') assert.ok(`assumption.${m[1]}` in en, `assumption.${m[1]}`);
  for (const m of src.matchAll(/fail\([^)]*?'([A-Z_]{6,})'/g)) assert.ok(`error.${m[1]}` in en, `error.${m[1]}`);
});

test('currency and number format per locale, always AUD', () => {
  assert.equal(formatNumber(1250, 'en'), '1,250.00');
  assert.equal(formatNumber(1250, 'es'), '1.250,00');
  assert.equal(formatNumber(1234567.5, 'es'), '1.234.567,50');
  assert.equal(formatAud(1250, 'es'), '1.250,00 AUD');
});
