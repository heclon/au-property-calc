// StateResolver (phase 3): state from postcode using Australia Post ranges. Border towns can differ; the UI lets the user override.
// ponytail: postcode only; a Google Maps resolver (proxied by the server, key in shared.env) can implement the same signature when GOOGLE_MAPS_API_KEY exists.
import { AU_STATES } from './contracts.ts';

type AuState = (typeof AU_STATES)[number];

const RANGES: [number, number, AuState][] = [
  [200, 299, 'ACT'], [800, 999, 'NT'],
  [1000, 2599, 'NSW'], [2600, 2618, 'ACT'], [2619, 2899, 'NSW'], [2900, 2920, 'ACT'], [2921, 2999, 'NSW'],
  [3000, 3999, 'VIC'], [4000, 4999, 'QLD'], [5000, 5999, 'SA'], [6000, 6797, 'WA'], [6800, 6999, 'WA'], [7000, 7999, 'TAS'],
  [8000, 8999, 'VIC'], [9000, 9999, 'QLD'],
];

export function stateFromPostcode(postcode: string): AuState | undefined {
  if (!/^\d{4}$/.test(postcode)) return undefined;
  const n = Number(postcode);
  return RANGES.find(([from, to]) => n >= from && n <= to)?.[2];
}
