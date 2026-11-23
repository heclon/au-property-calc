// Number/money formatting: Australian English (1,250.00), money always AUD.
export function formatNumber(value: number, decimals = 2): string {
  return new Intl.NumberFormat('en-AU', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}
export const formatAud = (value: number, decimals = 2): string => `${formatNumber(value, decimals)} AUD`;
