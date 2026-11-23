// TaxCalculatorService primitives: income tax from a bracket table, Medicare levy, Medicare levy surcharge. Pure functions over the validated tax tables.
import type { TaxTable } from '../contracts/contracts.ts';

export type Brackets = TaxTable['residentScale']['brackets'];

// "base + rate x (income - from)" for the bracket the income falls in (income above `from`, up to and including `to`).
export function incomeTax(income: number, brackets: Brackets): number {
  if (income <= 0) return 0;
  for (const bracket of brackets) if (income > bracket.from && (bracket.to === null || income <= bracket.to)) return bracket.base + bracket.rate * (income - bracket.from);
  return 0;
}

// 2% of taxable income for residents. The low-income reduction is not modelled.
export function medicareLevy(taxableIncome: number, table: TaxTable, isForeignResident: boolean): number {
  if (isForeignResident && !table.medicareLevy.appliesToForeignResidents) return 0;
  return Math.max(taxableIncome, 0) * table.medicareLevy.rate;
}

export interface SurchargeInput {
  mlsIncome: number; // the owner's income for MLS purposes (net rental losses added back)
  familyIncome: number; // own income + spouse income when there is a spouse
  useFamilyThresholds: boolean;
  dependantChildren: number;
  hasPrivateHealthInsurance: boolean;
  isForeignResident: boolean;
}

// The surcharge rate comes from the tier the (family) income falls in and is charged on the owner's own income for MLS purposes.
export function medicareLevySurcharge(input: SurchargeInput, table: TaxTable): number {
  if (input.hasPrivateHealthInsurance || input.isForeignResident) return 0;
  const { rates, single, family } = table.medicareLevySurcharge;
  const tiers = input.useFamilyThresholds ? family : single;
  const extra = input.useFamilyThresholds ? family.extraPerDependentAfterFirst * Math.max(input.dependantChildren - 1, 0) : 0;
  const income = input.useFamilyThresholds ? input.familyIncome : input.mlsIncome;
  const rate = income > tiers.tier3From + extra ? rates[3] : income > tiers.tier2From + extra ? rates[2] : income > tiers.tier1From + extra ? rates[1] : rates[0];
  return Math.max(input.mlsIncome, 0) * rate;
}
