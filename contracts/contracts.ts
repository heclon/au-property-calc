// Contracts for the AU Tax / Negative Gearing module. Everything crossing a boundary (API body, tax tables, results) is parsed with these schemas.
// Money is AUD in dollars. Percentages are plain numbers (7.7 means 7.7%), except tax-table rates, which are fractions (0.16 means 16%).
// Runs on Node 24 type stripping: no enums, namespaces or parameter properties; type-only imports use `import type`.
import { z } from 'zod';

export const TAX_YEARS = ['2025-26', '2026-27'] as const;
export const TaxYearSchema = z.enum(TAX_YEARS);
export type TaxYear = z.infer<typeof TaxYearSchema>;

const money = z.number().finite().nonnegative();
const percent = z.number().finite().min(0).max(100);

// ---------- request ----------

export const PROPERTY_TYPES = ['house', 'house_on_land', 'apartment', 'land', 'commercial'] as const;
export const PropertyTypeSchema = z.enum(PROPERTY_TYPES);
export type PropertyType = z.infer<typeof PropertyTypeSchema>;
export const AU_STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const;

export const AddressSchema = z.strictObject({
  line: z.string().min(1),
  suburb: z.string().min(1),
  state: z.enum(AU_STATES),
  postcode: z.string().regex(/^\d{4}$/),
});

export const StampDutySchema = z.strictObject({
  amount: money,
  source: z.enum(['manual', 'table']), // 'table' is reserved for the per-state tables (phase 5)
});

export const PropertySchema = z.strictObject({
  purchasePrice: money.positive(),
  propertyType: PropertyTypeSchema,
  landValue: money.positive().optional(), // house_on_land: stamp duty is paid on this; building base = purchasePrice - landValue
  constructionCost: money.optional(), // house_on_land: informational (build contract)
  usage: z.enum(['investment', 'owner_occupier']).default('investment'),
  isBrandNew: z.boolean(), // Div 40: new residential plant and equipment can be depreciated; second-hand after 9 May 2017 generally cannot
  constructionYear: z.number().int().min(1800).max(2100), // Div 43: 2.5% when construction started after 15 September 1987
  weeklyRent: money,
  occupancyWeeks: z.number().min(0).max(52).default(50),
});

export const LoanSchema = z.strictObject({
  loanAmount: money,
  interestRate: percent, // annual, e.g. 6.2
  loanType: z.enum(['interest_only', 'principal_and_interest']),
  loanTermYears: z.number().int().min(1).max(40).default(30), // needed for P&I; the draft omitted it, so the engine records the default as an assumption
});

export const ExpensesSchema = z.strictObject({
  propertyManagementFeePercent: percent.default(0), // charged on rent actually collected; include GST if the agency charges it
  councilRates: money.default(0),
  waterRates: money.default(0),
  strataFees: money.default(0),
  landTax: money.default(0),
  landlordInsurance: money.default(0),
  repairsAndMaintenance: money.default(0),
});

export const DepreciationSchema = z
  .strictObject({
    useAutoEstimate: z.boolean(),
    manualDiv40: money.optional(),
    manualDiv43: money.optional(),
  })
  .refine((d) => d.useAutoEstimate || (d.manualDiv40 !== undefined && d.manualDiv43 !== undefined), {
    message: 'manualDiv40 and manualDiv43 are required when useAutoEstimate is false',
    path: ['useAutoEstimate'],
  });

export const OwnerSchema = z.strictObject({
  ownerId: z.string().min(1),
  name: z.string().min(1),
  ownershipPercentage: z.number().finite().gt(0).max(100),
  annualTaxableIncome: money, // taxable income WITHOUT this property
  hasPrivateHealthInsurance: z.boolean(),
  isForeignResident: z.boolean(),
  // Added to the draft: the Medicare levy surcharge is tested on family income, not individual income.
  hasSpouse: z.boolean().default(false),
  spouseIncome: money.optional(),
  dependantChildren: z.number().int().min(0).max(20).default(0),
});

export const OWNERSHIP_TOLERANCE = 0.001;

export const CalcRequestSchema = z
  .strictObject({
    taxYear: TaxYearSchema.default('2026-27'),
    property: PropertySchema,
    loan: LoanSchema,
    expenses: ExpensesSchema.default(() => ExpensesSchema.parse({})),
    depreciation: DepreciationSchema,
    owners: z.array(OwnerSchema).min(1).max(6),
    address: AddressSchema.optional(),
    stampDuty: StampDutySchema.optional(),
  })
  .superRefine((request, ctx) => {
    // Issues carry a stable `params.code`; the UI translates by code, never by message text.
    const fail = (path: (string | number)[], code: string, message: string) => ctx.addIssue({ code: 'custom', path, message, params: { code } });
    const { propertyType, landValue, purchasePrice } = request.property;
    if (propertyType === 'house_on_land') {
      if (landValue === undefined) fail(['property', 'landValue'], 'LAND_VALUE_REQUIRED', 'landValue is required for house_on_land');
      else if (landValue >= purchasePrice) fail(['property', 'landValue'], 'LAND_VALUE_TOO_HIGH', 'landValue must be below purchasePrice');
    }
    if (request.expenses.strataFees > 0 && !['apartment', 'commercial'].includes(propertyType))
      fail(['expenses', 'strataFees'], 'STRATA_NOT_APPLICABLE', `strataFees do not apply to ${propertyType}`);
    const total = request.owners.reduce((sum, owner) => sum + owner.ownershipPercentage, 0);
    if (Math.abs(total - 100) > OWNERSHIP_TOLERANCE)
      ctx.addIssue({ code: 'custom', path: ['owners'], message: `ownershipPercentage must add up to exactly 100 (got ${total})` });
    const ids = request.owners.map((owner) => owner.ownerId);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['owners'], message: 'ownerId values must be unique' });
    if (request.loan.loanAmount > request.property.purchasePrice)
      ctx.addIssue({ code: 'custom', path: ['loan', 'loanAmount'], message: 'loanAmount cannot exceed purchasePrice' });
  });

export type CalcRequest = z.infer<typeof CalcRequestSchema>;
export type CalcRequestInput = z.input<typeof CalcRequestSchema>;

// ---------- result ----------

const AssumptionSchema = z.strictObject({ code: z.string().min(1), message: z.string().min(1), field: z.string().optional() });

const TaxBreakdownSchema = z.strictObject({
  incomeTax: z.number(),
  medicareLevy: z.number(),
  medicareLevySurcharge: z.number(),
  total: z.number(),
});

const SharesSchema = z.strictObject({
  grossRent: z.number(),
  operatingExpenses: z.number(),
  loanPayments: z.number(), // principal + interest, for the cash flow
  loanInterest: z.number(), // interest only, for the tax deduction
  div40: z.number(),
  div43: z.number(),
});

export const OwnerResultSchema = z.strictObject({
  ownerId: z.string(),
  name: z.string(),
  ownershipPercentage: z.number(),
  share: SharesSchema,
  preTaxCashFlow: z.number(), // rent - operating expenses - loan payments (P+I)
  netRentalPosition: z.number(), // rent - operating expenses - interest - Div 40 - Div 43; negative = loss
  taxWithoutProperty: TaxBreakdownSchema,
  taxWithProperty: TaxBreakdownSchema,
  taxSaving: z.number(), // positive = tax saved, negative = extra tax payable
  afterTaxCashFlowAnnual: z.number(),
  afterTaxCashFlowWeekly: z.number(),
});

export const CalcResultSchema = z.strictObject({
  meta: z.strictObject({
    taxYear: TaxYearSchema,
    taxTableVersion: z.string(),
    engineVersion: z.string(),
    inputsHash: z.string(),
    disclaimer: z.strictObject({ version: z.string(), status: z.string(), text: z.string() }),
    assumptions: z.array(AssumptionSchema),
  }),
  property: z.strictObject({
    grossAnnualRent: z.number(),
    operatingExpenses: z.number(),
    annualLoanPayments: z.number(),
    annualLoanInterest: z.number(),
    div40: z.number(),
    div43: z.number(),
  }),
  owners: z.array(OwnerResultSchema).min(1),
  upfront: z.strictObject({
    deposit: z.number(), // purchasePrice - loanAmount
    stampDuty: z.number(),
    total: z.number(), // cash needed up front: deposit + stamp duty
    stampDutySource: z.enum(['manual', 'table', 'none']),
  }),
  combined: z.strictObject({
    preTaxCashFlow: z.number(),
    netRentalPosition: z.number(),
    taxSaving: z.number(),
    afterTaxCashFlowAnnual: z.number(),
    afterTaxCashFlowWeekly: z.number(),
    grossRentalYieldPercent: z.number(),
    netRentalYieldPercent: z.number(),
    weeklyOutOfPocketCost: z.number(), // positive = the owners pay this much per week after tax
  }),
});

export type CalcResult = z.infer<typeof CalcResultSchema>;

// ---------- tax tables (data files, validated on load) ----------

const BracketSchema = z.strictObject({ from: z.number().nonnegative(), to: z.number().positive().nullable(), base: z.number().nonnegative(), rate: z.number().min(0).max(1) });
const ScaleSchema = z.strictObject({ verified: z.boolean(), source: z.url(), note: z.string().min(1), brackets: z.array(BracketSchema).min(2) });
const TierFromSchema = z.strictObject({ tier1From: z.number().positive(), tier2From: z.number().positive(), tier3From: z.number().positive() });

export const TaxTableSchema = z.strictObject({
  taxYear: TaxYearSchema,
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  verifiedOn: z.iso.date(),
  residentScale: ScaleSchema,
  foreignResidentScale: ScaleSchema,
  medicareLevy: z.strictObject({ verified: z.boolean(), source: z.url(), note: z.string().min(1), rate: z.number().min(0).max(1), appliesToForeignResidents: z.boolean() }),
  medicareLevySurcharge: z.strictObject({
    verified: z.boolean(),
    source: z.url(),
    note: z.string().min(1),
    rates: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    single: TierFromSchema,
    family: TierFromSchema.extend({ extraPerDependentAfterFirst: z.number().nonnegative() }),
  }),
});

export type TaxTable = z.infer<typeof TaxTableSchema>;
