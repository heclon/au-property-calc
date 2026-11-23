// Wizard form state. Recurring bills are captured PER QUARTER (how people think of them); toCalcRequest converts to the engine's annual figures.
// `locale` is a UI concern only: it never reaches the CalcRequest or the engine.
import { z } from 'zod';
import { AddressSchema, DepreciationSchema, ExpensesSchema, LoanSchema, OwnerSchema, PropertySchema, PropertyTypeSchema, TaxYearSchema } from './contracts.ts';
import type { CalcRequestInput, PropertyType } from './contracts.ts';

export const LOCALES = ['en', 'es'] as const;
export const LocaleSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof LocaleSchema>;

const money = z.number().finite().nonnegative();
export const QUARTERS_PER_YEAR = 4;
export const DEFAULT_COUNCIL_PER_QUARTER = 450;
export const DEFAULT_WATER_PER_QUARTER = 300;
export const DEFAULT_STRATA_PER_QUARTER = 1250;

const STRATA_TYPES: readonly PropertyType[] = ['apartment', 'commercial'];
export const defaultStrataPerQuarter = (type: PropertyType): number => (type === 'apartment' ? DEFAULT_STRATA_PER_QUARTER : 0);

export const WizardStateSchema = z
  .strictObject({
    locale: LocaleSchema.default('en'),
    taxYear: TaxYearSchema.default('2026-27'),
    address: AddressSchema.optional(),
    propertyType: PropertyTypeSchema,
    purchasePrice: PropertySchema.shape.purchasePrice,
    landValue: PropertySchema.shape.landValue,
    constructionCost: PropertySchema.shape.constructionCost,
    usage: PropertySchema.shape.usage,
    isBrandNew: PropertySchema.shape.isBrandNew,
    constructionYear: PropertySchema.shape.constructionYear,
    stampDuty: money.optional(), // manual amount (AUD); per-state tables come in phase 5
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
    const fail = (path: string, code: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message, params: { code } });
    if (s.propertyType === 'house_on_land') {
      if (s.landValue === undefined) fail('landValue', 'LAND_VALUE_REQUIRED', 'landValue is required for house_on_land');
      else if (s.landValue >= s.purchasePrice) fail('landValue', 'LAND_VALUE_TOO_HIGH', 'landValue must be below purchasePrice');
    }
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
    ...(state.stampDuty !== undefined && { stampDuty: { amount: state.stampDuty, source: 'manual' as const } }),
  };
}
