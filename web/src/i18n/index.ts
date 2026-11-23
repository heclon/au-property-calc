import type { Locale } from '../../../contracts/wizard.ts';
import { en } from './en.ts';
import type { DictKey } from './en.ts';
import { es } from './es.ts';

const DICTS: Record<Locale, Record<DictKey, string>> = { en, es };

export function t(key: DictKey, locale: Locale, vars: Record<string, string | number> = {}): string {
  return DICTS[locale][key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}
export const has = (key: string): key is DictKey => key in en;
