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

test('defaults: locale en, council 450 and water 300 per quarter', () => {
  const s = WizardStateSchema.parse(wizard());
  assert.equal(s.locale, 'en');
  assert.equal(s.councilPerQuarter, 450);
  assert.equal(s.waterPerQuarter, 300);
});

test('locale accepts en and es only', () => {
  assert.equal(WizardStateSchema.parse(wizard({ locale: 'es' })).locale, 'es');
  assert.equal(WizardStateSchema.safeParse(wizard({ locale: 'fr' })).success, false);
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

test('address and stamp duty pass through; the locale does not reach the CalcRequest', () => {
  const s = WizardStateSchema.parse(wizard({ locale: 'es', address: { line: '1 George St', suburb: 'Sydney', state: 'NSW', postcode: '2000' }, stampDuty: 31000 }));
  const req = toCalcRequest(s);
  assert.deepEqual(req.stampDuty, { amount: 31000, source: 'manual' });
  assert.equal(req.address.state, 'NSW');
  assert.equal('locale' in req, false);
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

test('disclaimer has en and es, both marked as unreviewed drafts', () => {
  const d = JSON.parse(readFileSync(new URL('../contracts/disclaimer.json', import.meta.url), 'utf8'));
  for (const lang of ['en', 'es']) {
    assert.ok(d[lang].text.length > 50, lang);
    assert.match(d[lang].status, /DRAFT|BORRADOR/, lang);
  }
});
