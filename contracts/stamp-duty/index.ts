// Per-state stamp duty tables (data, with source and verification date) and a pure estimator.
// Scope: standard investment purchase. No concessions, exemptions or foreign surcharges (the engine says so in its assumptions).
import { z } from 'zod';
import nsw from './nsw.json' with { type: 'json' };
import vic from './vic.json' with { type: 'json' };
import qld from './qld.json' with { type: 'json' };

const BracketSchema = z.strictObject({
  from: z.number().min(0),
  base: z.number().min(0),
  rate: z.number().min(0).max(1),
  over: z.number().min(0).optional(), // amount the rate applies above; defaults to `from` (VIC flat-rate bands use 0)
  minimum: z.number().min(0).optional(),
});

export const StampDutyTableSchema = z
  .strictObject({
    state: z.enum(['NSW', 'VIC', 'QLD']),
    verified: z.boolean(),
    verifiedOn: z.iso.date(),
    source: z.url(),
    appliesTo: z.string().min(1),
    note: z.string().min(1),
    roundUpTo: z.number().min(0), // 'per $100 or part': the taxable excess is rounded up to this step (0 = exact)
    brackets: z.array(BracketSchema).min(2),
  })
  .refine((t) => t.brackets.every((b, i) => i === 0 || b.from > t.brackets[i - 1]!.from) && t.brackets[0]!.from === 0, { message: 'brackets must start at 0 and ascend', path: ['brackets'] })
  .refine((t) => t.verified || /confirm|assum/i.test(t.note), { message: 'an unverified table must say what to confirm', path: ['note'] });

export type StampDutyTable = z.infer<typeof StampDutyTableSchema>;
export const STAMP_DUTY_STATES = ['NSW', 'VIC', 'QLD'] as const;
export type StampDutyState = (typeof STAMP_DUTY_STATES)[number];

const RAW: Record<StampDutyState, unknown> = { NSW: nsw, VIC: vic, QLD: qld }; // JSON imports: no node:fs, so the browser bundle can use this module
const cache = new Map<StampDutyState, StampDutyTable>();

export function getStampDutyTable(state: StampDutyState): StampDutyTable {
  const hit = cache.get(state);
  if (hit) return hit;
  const table = StampDutyTableSchema.parse(RAW[state]);
  if (table.state !== state) throw new Error(`${state}.json declares ${table.state}`);
  cache.set(state, table);
  return table;
}

export const hasStampDutyTable = (state: string | undefined): state is StampDutyState => STAMP_DUTY_STATES.includes(state as StampDutyState);

/** Duty in AUD, rounded to cents, for a dutiable value. Pure. */
export function estimateStampDuty(state: StampDutyState, dutiableValue: number): number {
  const table = getStampDutyTable(state);
  let bracket = table.brackets[0]!;
  for (const b of table.brackets) if (dutiableValue > b.from || (b.from === 0 && dutiableValue >= 0)) bracket = b;
  const over = bracket.over ?? bracket.from;
  let excess = Math.max(0, dutiableValue - over);
  if (table.roundUpTo > 0) excess = Math.ceil(excess / table.roundUpTo - 1e-9) * table.roundUpTo;
  const duty = bracket.base + excess * bracket.rate;
  return Math.round(Math.max(duty, bracket.minimum ?? 0) * 100) / 100;
}
