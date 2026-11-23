// Loads and validates the per-year tax tables. Adding a year = a new JSON file + one entry here + golden tests; the engine does not change.
import { readFileSync } from 'node:fs';
import { TAX_YEARS, TaxTableSchema } from '../contracts.ts';
import type { TaxTable, TaxYear } from '../contracts.ts';

const FILES: Record<TaxYear, string> = { '2025-26': 'au-2025-26.json', '2026-27': 'au-2026-27.json' };

const cache = new Map<TaxYear, TaxTable>();

export function getTaxTable(taxYear: TaxYear): TaxTable {
  const cached = cache.get(taxYear);
  if (cached) return cached;
  const file = FILES[taxYear];
  if (!file) throw new Error(`No tax table for ${taxYear}. Available: ${TAX_YEARS.join(', ')}`);
  const table = TaxTableSchema.parse(JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')));
  if (table.taxYear !== taxYear) throw new Error(`${file} declares ${table.taxYear}, expected ${taxYear}`);
  cache.set(taxYear, table);
  return table;
}

// Version stamp written into every result so a figure can be traced to the exact tables it used.
export const taxTableVersion = (table: TaxTable): string => `au-${table.taxYear}@${table.verifiedOn}`;

export const listTaxYears = (): TaxYear[] => [...TAX_YEARS];
