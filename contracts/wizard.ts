// Wizard form state. Recurring bills are captured PER QUARTER (how people think of them); toCalcRequest converts to the engine's annual figures.
import { z } from 'zod';
import { OWNERSHIP_TOLERANCE, AddressSchema, DepreciationSchema, ExpensesSchema, LoanSchema, OwnerSchema, PropertySchema, PropertyTypeSchema, TaxYearSchema } from './contracts.ts';
import type { CalcRequestInput, PropertyType } from './contracts.ts';
import { estimateStampDuty, hasStampDutyTable } from './stamp-duty/index.ts';

const money = z.number().finite().nonnegative();
export const QUARTERS_PER_YEAR = 4;
export const DEFAULT_COUNCIL_PER_QUARTER = 450;
export const DEFAULT_WATER_PER_QUARTER = 300;
export const DEFAULT_STRATA_PER_QUARTER = 1250;

const STRATA_TYPES: readonly PropertyType[] = ['apartment', 'commercial'];
export const defaultStrataPerQuarter = (type: PropertyType): number => (type === 'apartment' ? DEFAULT_STRATA_PER_QUARTER : 0);

export interface RuleIssue { path: string; code: string }

/** Cross-field rules, usable on partially filled forms (undefined = not entered yet) so the UI can validate step by step. */
export function wizardRuleIssues(s: {
  propertyType?: PropertyType;
  purchasePrice?: number;
  landValue?: number;
  loanAmount?: number;
  owners?: { ownershipPercentage?: number }[];
}): RuleIssue[] {
  const out: RuleIssue[] = [];
  const price = typeof s.purchasePrice === 'number' && Number.isFinite(s.purchasePrice) ? s.purchasePrice : undefined;
  if (s.propertyType === 'house_on_land') {
    if (s.landValue === undefined) out.push({ path: 'landValue', code: 'LAND_VALUE_REQUIRED' });
    else if (price !== undefined && s.landValue >= price) out.push({ path: 'landValue', code: 'LAND_VALUE_TOO_HIGH' });
  }
  if (price !== undefined && typeof s.loanAmount === 'number' && s.loanAmount > price) out.push({ path: 'loanAmount', code: 'LOAN_EXCEEDS_PRICE' });
  const pcts = s.owners?.map((o) => o.ownershipPercentage);
  if (pcts && pcts.every((p) => typeof p === 'number' && Number.isFinite(p)) && Math.abs((pcts as number[]).reduce((a, b) => a + b, 0) - 100) > OWNERSHIP_TOLERANCE)
    out.push({ path: 'owners', code: 'OWNERSHIP_NOT_100' });
  return out;
}

export const WizardStateSchema = z
  .strictObject({
    taxYear: TaxYearSchema.default('2026-27'),
    address: AddressSchema.optional(),
    propertyType: PropertyTypeSchema,
    purchasePrice: PropertySchema.shape.purchasePrice,
    landValue: PropertySchema.shape.landValue,
    constructionCost: PropertySchema.shape.constructionCost,
    usage: PropertySchema.shape.usage,
    isBrandNew: PropertySchema.shape.isBrandNew,
    constructionYear: PropertySchema.shape.constructionYear,
    stampDuty: money.optional(), // manual amount (AUD); when absent, NSW/VIC/QLD are estimated from the state table
    // recurring bills, per quarter
    councilPerQuarter: money.default(DEFAULT_COUNCIL_PER_QUARTER),
    waterPerQuarter: money.default(DEFAULT_WATER_PER_QUARTER),
    strataPerQuarter: money.optional(), // default depends on the type; ignored unless apartment/commercial
    // annual
    landTax: ExpensesSchema.shape.landTax,
    landlordInsurance: ExpensesSchema.shape.landlordInsurance,
    repairsAndMaintenance: ExpensesSchema.shape.repairsAndMaintenance,
    propertyManagementFeePercent: ExpensesSchema.shape.propertyManagementFeePercent,
    weeklyRent: PropertySchema.shape.weeklyRent,
    occupancyWeeks: PropertySchema.shape.occupancyWeeks,
    loanAmount: LoanSchema.shape.loanAmount,
    interestRate: LoanSchema.shape.interestRate,
    loanType: LoanSchema.shape.loanType,
    loanTermYears: LoanSchema.shape.loanTermYears,
    depreciation: DepreciationSchema,
    owners: z.array(OwnerSchema).min(1).max(6),
  })
  .superRefine((s, ctx) => {
    for (const r of wizardRuleIssues(s)) ctx.addIssue({ code: 'custom', path: [r.path], message: r.code, params: { code: r.code } });
  });

export type WizardState = z.infer<typeof WizardStateSchema>;

/** Pure conversion: quarterly form amounts -> the engine's annual request. Rules per property type live here and in the CalcRequest refinements. */
export function toCalcRequest(state: WizardState): CalcRequestInput {
  const hasStrata = STRATA_TYPES.includes(state.propertyType);
  const strataPerQuarter = hasStrata ? (state.strataPerQuarter ?? defaultStrataPerQuarter(state.propertyType)) : 0;
  return {
    taxYear: state.taxYear,
    property: {
      purchasePrice: state.purchasePrice,
      propertyType: state.propertyType,
      ...(state.landValue !== undefined && { landValue: state.landValue }),
      ...(state.constructionCost !== undefined && { constructionCost: state.constructionCost }),
      usage: state.usage,
      isBrandNew: state.isBrandNew,
      constructionYear: state.constructionYear,
      weeklyRent: state.propertyType === 'land' ? 0 : state.weeklyRent,
      occupancyWeeks: state.occupancyWeeks,
    },
    loan: { loanAmount: state.loanAmount, interestRate: state.interestRate, loanType: state.loanType, loanTermYears: state.loanTermYears },
    expenses: {
      propertyManagementFeePercent: state.propertyManagementFeePercent,
      councilRates: state.councilPerQuarter * QUARTERS_PER_YEAR,
      waterRates: state.waterPerQuarter * QUARTERS_PER_YEAR,
      strataFees: strataPerQuarter * QUARTERS_PER_YEAR,
      landTax: state.landTax,
      landlordInsurance: state.landlordInsurance,
      repairsAndMaintenance: state.repairsAndMaintenance,
    },
    depreciation: state.depreciation,
    owners: state.owners,
    ...(state.address && { address: state.address }),
    ...stampDutyFor(state),
  };
}

/** Manual amount wins; otherwise estimate from the state table (house on land: duty on the land value only). */
function stampDutyFor(state: WizardState): Pick<CalcRequestInput, 'stampDuty'> {
  if (state.stampDuty !== undefined) return { stampDuty: { amount: state.stampDuty, source: 'manual' } };
  const st = state.address?.state;
  if (!hasStampDutyTable(st)) return {};
  const dutiable = state.propertyType === 'house_on_land' ? (state.landValue ?? state.purchasePrice) : state.purchasePrice;
  return { stampDuty: { amount: estimateStampDuty(st, dutiable), source: 'table' } };
}
