// Number/money formatting per locale. Money is always AUD; the locale only changes separators (en 1,250.00 / es 1.250,00).
import type { Locale } from '../../../contracts/wizard.ts';

const TAGS: Record<Locale, string> = { en: 'en-AU', es: 'es-ES' };

export function formatNumber(value: number, locale: Locale, decimals = 2): string {
  // useGrouping 'always': es-ES skips the separator on 4-digit numbers by default, but we want 1.250,00.
  return new Intl.NumberFormat(TAGS[locale], { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always' }).format(value);
}
export const formatAud = (value: number, locale: Locale, decimals = 2): string => `${formatNumber(value, locale, decimals)} AUD`;
