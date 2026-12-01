// Phase 1: WizardState (per-quarter amounts) -> CalcRequest (annual), property-type rules, upfront costs, locale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WizardStateSchema, toCalcRequest, defaultStrataPerQuarter } from '../contracts/wizard.ts';
import { CalcRequestSchema } from '../contracts/contracts.ts';
import { calculate } from '../engine/calculate.ts';

const wizard = (over = {}) => ({
  propertyType: 'apartment',
  purchasePrice: 850000,
  isBrandNew: false,
  constructionYear: 2005,
  weeklyRent: 650,
  loanAmount: 680000,
  interestRate: 6.2,
  loanType: 'principal_and_interest',
  depreciation: { useAutoEstimate: true },
  owners: [{ ownerId: 'a', name: 'Alex', ownershipPercentage: 100, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false }],
  ...over,
});
const codes = (result) => result.error.issues.map((i) => i.params?.code);

test('defaults: council 450 and water 300 per quarter', () => {
  const s = WizardStateSchema.parse(wizard());
  assert.equal(s.councilPerQuarter, 450);
  assert.equal(s.waterPerQuarter, 300);
});

test('the app is English only: a locale field is rejected', () => {
  assert.equal(WizardStateSchema.safeParse(wizard({ locale: 'es' })).success, false);
});

test('toCalcRequest multiplies quarterly amounts by 4 (apartment gets default strata 1,250)', () => {
  const req = toCalcRequest(WizardStateSchema.parse(wizard()));
  assert.equal(req.expenses.councilRates, 1800);
  assert.equal(req.expenses.waterRates, 1200);
  assert.equal(req.expenses.strataFees, 5000);
  assert.equal(req.loan.loanAmount, 680000);
  CalcRequestSchema.parse(req);
});

test('edited quarterly amounts are used', () => {
  const req = toCalcRequest(WizardStateSchema.parse(wizard({ councilPerQuarter: 500, waterPerQuarter: 275, strataPerQuarter: 1400 })));
  assert.deepEqual([req.expenses.councilRates, req.expenses.waterRates, req.expenses.strataFees], [2000, 1100, 5600]);
});

test('house, house on land and land never carry strata, even if the state has a value', () => {
  assert.equal(defaultStrataPerQuarter('apartment'), 1250);
  assert.equal(defaultStrataPerQuarter('house'), 0);
  for (const propertyType of ['house', 'house_on_land', 'land']) {
    const extra = propertyType === 'house_on_land' ? { landValue: 400000, constructionCost: 450000 } : {};
    const req = toCalcRequest(WizardStateSchema.parse(wizard({ propertyType, strataPerQuarter: 1250, ...extra })));
    assert.equal(req.expenses.strataFees, 0, propertyType);
  }
});

test('commercial strata is optional (default 0)', () => {
  assert.equal(toCalcRequest(WizardStateSchema.parse(wizard({ propertyType: 'commercial' }))).expenses.strataFees, 0);
  assert.equal(toCalcRequest(WizardStateSchema.parse(wizard({ propertyType: 'commercial', strataPerQuarter: 800 }))).expenses.strataFees, 3200);
});

test('house on land requires landValue below the price (stable error codes)', () => {
  const r1 = WizardStateSchema.safeParse(wizard({ propertyType: 'house_on_land' }));
  assert.ok(codes(r1).includes('LAND_VALUE_REQUIRED'));
  const r2 = WizardStateSchema.safeParse(wizard({ propertyType: 'house_on_land', landValue: 900000 }));
  assert.ok(codes(r2).includes('LAND_VALUE_TOO_HIGH'));
});

test('land has no rent in the request', () => {
  const req = toCalcRequest(WizardStateSchema.parse(wizard({ propertyType: 'land', weeklyRent: 650 })));
  assert.equal(req.property.weeklyRent, 0);
});

test('address and stamp duty pass through', () => {
  const s = WizardStateSchema.parse(wizard({ address: { line: '1 George St', suburb: 'Sydney', state: 'NSW', postcode: '2000' }, stampDuty: 31000 }));
  const req = toCalcRequest(s);
  assert.deepEqual(req.stampDuty, { amount: 31000, source: 'manual' });
  assert.equal(req.address.state, 'NSW');
});

test('bad postcode is rejected with a stable code', () => {
  const r = WizardStateSchema.safeParse(wizard({ address: { line: 'x', suburb: 'y', state: 'NSW', postcode: '20' } }));
  assert.equal(r.success, false);
});

test('engine: upfront = deposit + stamp duty', () => {
  const r = calculate(toCalcRequest(WizardStateSchema.parse(wizard({ stampDuty: 31000 }))));
  assert.deepEqual(r.upfront, { deposit: 170000, stampDuty: 31000, total: 201000, stampDutySource: 'manual' });
});

test('engine: missing stamp duty gives upfront stampDuty 0 and a STAMP_DUTY_NOT_PROVIDED assumption', () => {
  const r = calculate(toCalcRequest(WizardStateSchema.parse(wizard())));
  assert.equal(r.upfront.stampDuty, 0);
  assert.equal(r.upfront.stampDutySource, 'none');
  assert.ok(r.meta.assumptions.some((a) => a.code === 'STAMP_DUTY_NOT_PROVIDED'));
});

test('engine: house on land depreciates only price - land and warns that duty is on land only', () => {
  const base = { propertyType: 'house_on_land', constructionYear: 2026, landValue: 400000, constructionCost: 450000 };
  const r = calculate(toCalcRequest(WizardStateSchema.parse(wizard(base))));
  assert.equal(r.property.div43, 450000 * 0.025); // price 850,000 - land 400,000 = 450,000 building
  assert.ok(r.meta.assumptions.some((a) => a.code === 'STAMP_DUTY_LAND_ONLY'));
});

test('engine: land has no rent and no depreciation', () => {
  const r = calculate(toCalcRequest(WizardStateSchema.parse(wizard({ propertyType: 'land' }))));
  assert.equal(r.property.grossAnnualRent, 0);
  assert.equal(r.property.div40 + r.property.div43, 0);
  assert.ok(r.meta.assumptions.some((a) => a.code === 'LAND_NO_RENT'));
});

test('engine: commercial carries a visible not-modelled assumption', () => {
  const r = calculate(toCalcRequest(WizardStateSchema.parse(wizard({ propertyType: 'commercial' }))));
  assert.ok(r.meta.assumptions.some((a) => a.code === 'COMMERCIAL_NOT_MODELLED'));
});

test('contract: strata on a house is rejected with a stable code', () => {
  const req = toCalcRequest(WizardStateSchema.parse(wizard({ propertyType: 'house' })));
  req.expenses.strataFees = 100;
  const r = CalcRequestSchema.safeParse(req);
  assert.ok(codes(r).includes('STRATA_NOT_APPLICABLE'));
});

test('disclaimer is English and marked as an unreviewed draft', () => {
  const d = JSON.parse(readFileSync(new URL('../contracts/disclaimer.json', import.meta.url), 'utf8'));
  assert.ok(d.text.length > 50);
  assert.match(d.status, /DRAFT/);
  assert.equal('es' in d, false);
});

import { estimateStampDuty } from '../contracts/stamp-duty/index.ts';

test('stamp duty tables reproduce the official worked examples (NSW 2026/27, QLD)', () => {
  assert.equal(estimateStampDuty('NSW', 1350000), 55537);
  assert.equal(estimateStampDuty('NSW', 450000), 14437);
  assert.equal(estimateStampDuty('NSW', 4000000), 203237);
  assert.equal(estimateStampDuty('QLD', 850000), 31275);
});

test('stamp duty VIC: flat 5.5% band applies to the whole value, hand-computed edges', () => {
  assert.equal(estimateStampDuty('VIC', 20000), 280);
  assert.equal(estimateStampDuty('VIC', 800000), 43070);
  assert.equal(estimateStampDuty('VIC', 1000000), 55000);
  assert.equal(estimateStampDuty('VIC', 2500000), 142500);
  assert.equal(estimateStampDuty('NSW', 10000), 125);
  assert.equal(estimateStampDuty('NSW', 1000), 20, 'NSW minimum $20');
  assert.equal(estimateStampDuty('QLD', 5000), 0);
});

test('wizard: blank stamp duty in NSW/VIC/QLD is estimated from the table; manual wins; other states stay unprovided', () => {
  const base = { propertyType: 'house', purchasePrice: 850000, usage: 'investment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650, loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest',
    depreciation: { useAutoEstimate: true }, owners: [{ ownerId: 'a', name: 'A', ownershipPercentage: 100, annualTaxableIncome: 120000, hasPrivateHealthInsurance: true, isForeignResident: false }] };
  const qld = WizardStateSchema.parse({ ...base, address: { line: '1 A St', suburb: 'X', state: 'QLD', postcode: '4000' } });
  const r = calculate(toCalcRequest(qld));
  assert.equal(r.upfront.stampDuty, 31275);
  assert.equal(r.upfront.stampDutySource, 'table');
  assert.ok(r.meta.assumptions.some((a) => a.code === 'STAMP_DUTY_TABLE_ESTIMATE'));
  const manual = calculate(toCalcRequest(WizardStateSchema.parse({ ...base, stampDuty: 1000, address: { line: '1 A St', suburb: 'X', state: 'QLD', postcode: '4000' } })));
  assert.equal(manual.upfront.stampDutySource, 'manual');
  const wa = calculate(toCalcRequest(WizardStateSchema.parse({ ...base, address: { line: '1 A St', suburb: 'X', state: 'WA', postcode: '6000' } })));
  assert.equal(wa.upfront.stampDutySource, 'none');
  const foreign = calculate(toCalcRequest(WizardStateSchema.parse({ ...base, owners: [{ ...base.owners[0], isForeignResident: true }], address: { line: '1 A St', suburb: 'X', state: 'NSW', postcode: '2000' } })));
  assert.ok(foreign.meta.assumptions.some((a) => a.code === 'STAMP_DUTY_FOREIGN_SURCHARGE_EXCLUDED'));
});

test('stamp duty house on land: duty on the land value only', () => {
  const s = WizardStateSchema.parse({ propertyType: 'house_on_land', purchasePrice: 900000, landValue: 400000, constructionCost: 500000, usage: 'investment', isBrandNew: true, constructionYear: 2026, weeklyRent: 600, loanAmount: 600000, interestRate: 6, loanType: 'principal_and_interest',
    depreciation: { useAutoEstimate: true }, address: { line: '1 A St', suburb: 'X', state: 'VIC', postcode: '3000' }, owners: [{ ownerId: 'a', name: 'A', ownershipPercentage: 100, annualTaxableIncome: 100000, hasPrivateHealthInsurance: true, isForeignResident: false }] });
  assert.equal(toCalcRequest(s).stampDuty.amount, estimateStampDuty('VIC', 400000));
});
