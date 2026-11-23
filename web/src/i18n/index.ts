import { en } from './en.ts';
import type { DictKey } from './en.ts';

// The app is English only; all user-facing text lives in en.ts.
export function t(key: DictKey, vars: Record<string, string | number> = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}
export const has = (key: string): key is DictKey => key in en;
