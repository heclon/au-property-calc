// Sanity tests for the engine: hand-checkable tax figures and internal consistency. NOT validation against an independent tax calculation (see tests/au-tax/golden/reference.py, not run yet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculate } from '../engine/calculate.ts';
import { loanYearOne } from '../engine/loan.ts';

const sydney = (over = {}) => ({
  taxYear: '2026-27',
  property: { purchasePrice: 850000, propertyType: 'apartment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650 },
  loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest' },
  expenses: { propertyManagementFeePercent: 7.7, councilRates: 1500, waterRates: 900, strataFees: 4800, landlordInsurance: 700, repairsAndMaintenance: 1200 },
  depreciation: { useAutoEstimate: true },
  owners: [
    { ownerId: 'a', name: 'Alex', ownershipPercentage: 50, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false },
    { ownerId: 'b', name: 'Sam', ownershipPercentage: 50, annualTaxableIncome: 70000, hasPrivateHealthInsurance: false, isForeignResident: false },
  ],
  ...over,
});
const near = (actual, expected, tolerance = 0.011) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test('income tax matches the ATO formula worked by hand (2026-27)', () => {
  const r = calculate(sydney({ owners: [{ ownerId: 'a', name: 'A', ownershipPercentage: 100, annualTaxableIncome: 70000, hasPrivateHealthInsurance: true, isForeignResident: false }] }));
  const without = r.owners[0].taxWithoutProperty;
  near(without.incomeTax, 4020 + 0.3 * 25000); // 11,520
  near(without.medicareLevy, 1400);
  assert.equal(without.medicareLevySurcharge, 0);
  const r2 = calculate(sydney({ taxYear: '2025-26', owners: [{ ownerId: 'a', name: 'A', ownershipPercentage: 100, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false }] }));
  near(r2.owners[0].taxWithoutProperty.incomeTax, 31288 + 0.37 * 5000); // 33,138
});

test('the Sydney couple example is internally consistent', () => {
  const r = calculate(sydney());
  near(r.property.grossAnnualRent, 32500);
  near(r.property.operatingExpenses, 0.077 * 32500 + 9100);
  assert.equal(r.owners.length, 2);
  assert.deepEqual(r.owners[0].share, r.owners[1].share); // 50/50
  near(r.combined.afterTaxCashFlowAnnual, r.owners[0].afterTaxCashFlowAnnual + r.owners[1].afterTaxCashFlowAnnual);
  near(r.combined.afterTaxCashFlowWeekly * 52, r.combined.afterTaxCashFlowAnnual, 0.6);
  near(r.combined.weeklyOutOfPocketCost, -r.combined.afterTaxCashFlowWeekly);
  assert.ok(r.combined.netRentalPosition < 0, 'a leveraged unit at 80% LVR is negatively geared');
  assert.ok(r.owners.every((o) => o.taxSaving > 0), 'a loss saves tax for both owners');
  assert.ok(r.owners[0].taxSaving > r.owners[1].taxSaving, 'the higher earner saves more');
  assert.ok(r.meta.assumptions.length >= 5 && r.meta.disclaimer.text.length > 50);
});

test('P&I costs more cash than interest-only, but only the interest is deductible', () => {
  const pi = loanYearOne({ loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest', loanTermYears: 30 });
  const io = loanYearOne({ loanAmount: 680000, interestRate: 6.2, loanType: 'interest_only', loanTermYears: 30 });
  near(io.annualPayment, 680000 * 0.062);
  assert.equal(io.annualPayment, io.annualInterest);
  assert.ok(pi.annualPayment > io.annualPayment);
  assert.ok(pi.annualInterest < io.annualInterest && pi.annualInterest > 0.97 * io.annualInterest);
  near(pi.monthlyPayment, 4164.8, 0.2); // standard 30-year annuity at 6.2%
  const same = calculate(sydney({ loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'interest_only' } }));
  const pay = calculate(sydney());
  assert.ok(pay.combined.preTaxCashFlow < same.combined.preTaxCashFlow, 'P&I leaves less cash');
});

test('tenants in common 70/30 splits income, expenses and the loss by share', () => {
  const r = calculate(sydney({ owners: [{ ownerId: 'a', name: 'A', ownershipPercentage: 70, annualTaxableIncome: 100000, hasPrivateHealthInsurance: true, isForeignResident: false }, { ownerId: 'b', name: 'B', ownershipPercentage: 30, annualTaxableIncome: 100000, hasPrivateHealthInsurance: true, isForeignResident: false }] }));
  near(r.owners[0].share.grossRent / r.owners[1].share.grossRent, 70 / 30, 0.001);
  near(r.owners[0].netRentalPosition / r.owners[1].netRentalPosition, 70 / 30, 0.001);
});

test('foreign residents use the 30% scale and pay no Medicare levy or surcharge', () => {
  const r = calculate(sydney({ owners: [{ ownerId: 'a', name: 'F', ownershipPercentage: 100, annualTaxableIncome: 100000, hasPrivateHealthInsurance: false, isForeignResident: true }] }));
  const t = r.owners[0].taxWithoutProperty;
  near(t.incomeTax, 30000);
  assert.equal(t.medicareLevy, 0);
  assert.equal(t.medicareLevySurcharge, 0);
  assert.ok(r.meta.assumptions.some((a) => a.code === 'FOREIGN_SCALE_UNVERIFIED'), '2026-27 foreign scale is flagged as unverified');
});

test('negative gearing does not reduce the Medicare levy surcharge', () => {
  const r = calculate(sydney({ owners: [{ ownerId: 'a', name: 'S', ownershipPercentage: 100, annualTaxableIncome: 170000, hasPrivateHealthInsurance: false, isForeignResident: false }] }));
  const o = r.owners[0];
  assert.ok(o.netRentalPosition < 0);
  near(o.taxWithoutProperty.medicareLevySurcharge, 170000 * 0.015); // tier 3
  near(o.taxWithProperty.medicareLevySurcharge, o.taxWithoutProperty.medicareLevySurcharge);
  assert.ok(o.taxWithProperty.medicareLevy < o.taxWithoutProperty.medicareLevy, 'the levy itself does fall with taxable income');
});

test('depreciation: brand-new gets Div 40, older than 1988 gets no Div 43, manual values win', () => {
  const fresh = calculate(sydney({ property: { purchasePrice: 850000, propertyType: 'apartment', isBrandNew: true, constructionYear: 2025, weeklyRent: 650 } }));
  assert.ok(fresh.property.div40 > 0 && fresh.property.div43 > 0);
  const old = calculate(sydney({ property: { purchasePrice: 850000, propertyType: 'house', isBrandNew: false, constructionYear: 1975, weeklyRent: 650 }, expenses: { strataFees: 0 } }));
  assert.equal(old.property.div43, 0);
  assert.equal(old.property.div40, 0);
  const cutoff = calculate(sydney({ property: { purchasePrice: 850000, propertyType: 'house', isBrandNew: false, constructionYear: 1987, weeklyRent: 650 }, expenses: { strataFees: 0 } }));
  assert.ok(cutoff.meta.assumptions.some((a) => a.code === 'DIV43_1987_CUTOFF'));
  const manual = calculate(sydney({ depreciation: { useAutoEstimate: false, manualDiv40: 1000, manualDiv43: 3000 } }));
  assert.equal(manual.property.div40, 1000);
  assert.equal(manual.property.div43, 3000);
});

test('owner-occupied: no rent, no deductions, no tax effect', () => {
  const r = calculate(sydney({ property: { purchasePrice: 850000, propertyType: 'apartment', usage: 'owner_occupier', isBrandNew: false, constructionYear: 2005, weeklyRent: 0 } }));
  assert.equal(r.property.grossAnnualRent, 0);
  assert.ok(r.owners.every((o) => o.taxSaving === 0 && o.netRentalPosition === 0));
  assert.ok(r.combined.afterTaxCashFlowAnnual < 0);
});

test('invalid requests are rejected with field paths and nothing is computed', () => {
  const bad = sydney();
  bad.owners[1].ownershipPercentage = 40;
  assert.throws(() => calculate(bad), (e) => e.name === 'ZodError' && e.issues.some((i) => i.path.join('.') === 'owners'));
});

test('the same input always gives the same result and hash', () => {
  assert.deepEqual(calculate(sydney()), calculate(sydney()));
  assert.notEqual(calculate(sydney()).meta.inputsHash, calculate(sydney({ taxYear: '2025-26' })).meta.inputsHash);
});
