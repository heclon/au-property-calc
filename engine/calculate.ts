// Orchestrator: validated request in, validated result out. Pure apart from reading the data files.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CalcRequestSchema, CalcResultSchema } from '../contracts/contracts.ts';
import type { CalcRequest, CalcResult, TaxTable } from '../contracts/contracts.ts';
import { getTaxTable, taxTableVersion } from '../contracts/tax-tables/index.ts';
import { estimateDepreciation } from './depreciation.ts';
import { loanYearOne } from './loan.ts';
import { incomeTax, medicareLevy, medicareLevySurcharge } from './tax.ts';

export const ENGINE_VERSION = '0.1.0-draft';
const disclaimer = JSON.parse(readFileSync(new URL('../contracts/disclaimer.json', import.meta.url), 'utf8')) as { version: string; status: string; text: string };

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

type Assumption = CalcResult['meta']['assumptions'][number];

function taxFor(taxable: number, mlsIncome: number, familyIncome: number, owner: CalcRequest['owners'][number], table: TaxTable) {
  const scale = owner.isForeignResident ? table.foreignResidentScale : table.residentScale;
  const income = Math.max(taxable, 0);
  const tax = incomeTax(income, scale.brackets);
  const levy = medicareLevy(income, table, owner.isForeignResident);
  const surcharge = medicareLevySurcharge(
    { mlsIncome, familyIncome, useFamilyThresholds: owner.hasSpouse || owner.dependantChildren > 0, dependantChildren: owner.dependantChildren, hasPrivateHealthInsurance: owner.hasPrivateHealthInsurance, isForeignResident: owner.isForeignResident },
    table,
  );
  return { incomeTax: round2(tax), medicareLevy: round2(levy), medicareLevySurcharge: round2(surcharge), total: round2(tax + levy + surcharge) };
}

export function calculate(input: unknown): CalcResult {
  const request = CalcRequestSchema.parse(input); // throws ZodError with field paths on bad input
  const table = getTaxTable(request.taxYear);
  const { property, expenses, owners } = request;
  const investment = property.usage === 'investment';
  const assumptions: Assumption[] = [
    { code: 'FIRST_YEAR_ONLY', message: 'First-year figures: rent, expenses and interest are held constant; the loan interest is the first 12 months.' },
    { code: 'MEDICARE_LOW_INCOME_NOT_MODELLED', message: 'The Medicare levy low-income reduction is not modelled.' },
    { code: 'LOSS_NOT_CARRIED_FORWARD', message: 'Taxable income is floored at zero; any excess loss is not carried forward.' },
    { code: 'MLS_NET_LOSS_ADDED_BACK', message: 'For the Medicare levy surcharge, a net rental loss is added back to income, so negative gearing does not reduce it.' },
    { code: 'YIELD_DEFINITION', message: 'Gross yield = weekly rent x 52 / price. Net yield = (rent collected - operating expenses) / price, before interest and depreciation.' },
    { code: 'AUTO_DEFAULTS', message: 'Loan term (30 years), occupancy (50 weeks) and unspecified expenses (0) use defaults when not provided.' },
  ];

  const isLand = property.propertyType === 'land';
  if (isLand) assumptions.push({ code: 'LAND_NO_RENT', message: 'Vacant land: no rent is modelled.', field: 'property.propertyType' });
  if (property.propertyType === 'commercial') assumptions.push({ code: 'COMMERCIAL_NOT_MODELLED', message: 'Commercial property: GST and commercial depreciation rules are not modelled; residential rules are applied.', field: 'property.propertyType' });
  if (property.propertyType === 'house_on_land') assumptions.push({ code: 'STAMP_DUTY_LAND_ONLY', message: 'House on land: stamp duty is payable on the land value only, not on the construction cost. Enter the amount on that basis.', field: 'stampDuty' });
  if (request.stampDuty?.source === 'table') {
    assumptions.push({ code: 'STAMP_DUTY_TABLE_ESTIMATE', message: 'Stamp duty is an estimate from the state general-rate table for a standard investment purchase. It excludes concessions, exemptions and foreign surcharges: confirm the exact amount with the state revenue office.', field: 'stampDuty' });
    if (request.owners.some((o) => o.isForeignResident)) assumptions.push({ code: 'STAMP_DUTY_FOREIGN_SURCHARGE_EXCLUDED', message: 'A foreign-resident owner may owe an additional foreign purchaser surcharge on residential property; it is not included in this estimate.', field: 'stampDuty' });
  }
  if (!request.stampDuty) assumptions.push({ code: 'STAMP_DUTY_NOT_PROVIDED', message: 'Stamp duty was not provided and is treated as zero in the up-front cash.', field: 'stampDuty' });

  const rentCollected = investment && !isLand ? property.weeklyRent * property.occupancyWeeks : 0;
  const managementFee = investment && !isLand ? (expenses.propertyManagementFeePercent / 100) * rentCollected : 0;
  const fixedCosts = expenses.councilRates + expenses.waterRates + expenses.strataFees + expenses.landTax + expenses.landlordInsurance + expenses.repairsAndMaintenance;
  const operatingExpenses = managementFee + fixedCosts;
  const loan = loanYearOne(request.loan);
  const depreciation = estimateDepreciation(request);
  assumptions.push(...depreciation.assumptions);
  if (!investment) assumptions.push({ code: 'OWNER_OCCUPIER', message: 'Owner-occupied: no rent, no deductions and no tax effect; the figures show the cost of owning the property.' });

  const deductibleInterest = investment ? loan.annualInterest : 0;
  const familySections = owners.some((o) => o.hasSpouse || o.dependantChildren > 0);
  if (familySections && !table.medicareLevySurcharge.verified) assumptions.push({ code: 'MLS_FAMILY_UNVERIFIED', message: `Family surcharge thresholds are not verified: ${table.medicareLevySurcharge.note}`, field: 'owners' });
  if (owners.some((o) => o.isForeignResident) && !table.foreignResidentScale.verified) assumptions.push({ code: 'FOREIGN_SCALE_UNVERIFIED', message: `Foreign resident scale is not verified: ${table.foreignResidentScale.note}`, field: 'owners' });
  if (owners.some((o) => !o.isForeignResident && o.hasSpouse && o.spouseIncome === undefined)) assumptions.push({ code: 'SPOUSE_INCOME_MISSING', message: 'Spouse income not provided: treated as zero for the surcharge threshold.', field: 'owners' });

  const ownerResults = owners.map((owner) => {
    const share = owner.ownershipPercentage / 100;
    const shares = {
      grossRent: rentCollected * share,
      operatingExpenses: operatingExpenses * share,
      loanPayments: loan.annualPayment * share,
      loanInterest: loan.annualInterest * share,
      div40: depreciation.div40 * share,
      div43: depreciation.div43 * share,
    };
    const preTaxCashFlow = shares.grossRent - shares.operatingExpenses - shares.loanPayments;
    const netRentalPosition = investment ? shares.grossRent - shares.operatingExpenses - deductibleInterest * share - shares.div40 - shares.div43 : 0;

    const withoutFamily = owner.annualTaxableIncome + (owner.hasSpouse ? (owner.spouseIncome ?? 0) : 0);
    const taxWithout = taxFor(owner.annualTaxableIncome, owner.annualTaxableIncome, withoutFamily, owner, table);
    const taxableWith = Math.max(owner.annualTaxableIncome + netRentalPosition, 0);
    const addBack = Math.max(-netRentalPosition, 0);
    const taxWith = taxFor(taxableWith, taxableWith + addBack, taxableWith + addBack + (owner.hasSpouse ? (owner.spouseIncome ?? 0) : 0), owner, table);

    const taxSaving = taxWithout.total - taxWith.total;
    const afterTax = preTaxCashFlow + taxSaving;
    return {
      ownerId: owner.ownerId,
      name: owner.name,
      ownershipPercentage: owner.ownershipPercentage,
      share: Object.fromEntries(Object.entries(shares).map(([key, value]) => [key, round2(value)])) as typeof shares,
      preTaxCashFlow: round2(preTaxCashFlow),
      netRentalPosition: round2(netRentalPosition),
      taxWithoutProperty: taxWithout,
      taxWithProperty: taxWith,
      taxSaving: round2(taxSaving),
      afterTaxCashFlowAnnual: round2(afterTax),
      afterTaxCashFlowWeekly: round2(afterTax / 52),
    };
  });

  const sum = (pick: (o: (typeof ownerResults)[number]) => number): number => ownerResults.reduce((total, o) => total + pick(o), 0);
  const afterTaxAnnual = sum((o) => o.afterTaxCashFlowAnnual);
  const result: CalcResult = {
    meta: {
      taxYear: request.taxYear,
      taxTableVersion: taxTableVersion(table),
      engineVersion: ENGINE_VERSION,
      inputsHash: createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 16),
      disclaimer,
      assumptions,
    },
    property: {
      grossAnnualRent: round2(rentCollected),
      operatingExpenses: round2(operatingExpenses),
      annualLoanPayments: round2(loan.annualPayment),
      annualLoanInterest: round2(loan.annualInterest),
      div40: round2(depreciation.div40),
      div43: round2(depreciation.div43),
    },
    owners: ownerResults,
    upfront: {
      deposit: round2(property.purchasePrice - request.loan.loanAmount),
      stampDuty: round2(request.stampDuty?.amount ?? 0),
      total: round2(property.purchasePrice - request.loan.loanAmount + (request.stampDuty?.amount ?? 0)),
      stampDutySource: request.stampDuty?.source ?? 'none',
    },
    combined: {
      preTaxCashFlow: round2(sum((o) => o.preTaxCashFlow)),
      netRentalPosition: round2(sum((o) => o.netRentalPosition)),
      taxSaving: round2(sum((o) => o.taxSaving)),
      afterTaxCashFlowAnnual: round2(afterTaxAnnual),
      afterTaxCashFlowWeekly: round2(afterTaxAnnual / 52),
      grossRentalYieldPercent: investment && !isLand ? round2(((property.weeklyRent * 52) / property.purchasePrice) * 100) : 0,
      netRentalYieldPercent: investment && !isLand ? round2(((rentCollected - operatingExpenses) / property.purchasePrice) * 100) : 0,
      weeklyOutOfPocketCost: round2(-afterTaxAnnual / 52),
    },
  };
  return CalcResultSchema.parse(result); // never return a result that breaks its own contract
}
