// Phase 0: contracts and tax tables. Needs zod (npm ci). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CalcRequestSchema, CalcResultSchema, TaxTableSchema, TAX_YEARS } from '../contracts/contracts.ts';
import { getTaxTable, listTaxYears, taxTableVersion } from '../contracts/tax-tables/index.ts';

// Sydney couple, $850,000, 50/50, different salaries (the reference example from the brief)
const couple = () => ({
  taxYear: '2026-27',
  property: { purchasePrice: 850000, propertyType: 'apartment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650 },
  loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest' },
  expenses: { propertyManagementFeePercent: 7.7, councilRates: 1500, waterRates: 900, strataFees: 4800, landlordInsurance: 700, repairsAndMaintenance: 1200 },
  depreciation: { useAutoEstimate: true },
  owners: [
    { ownerId: 'a', name: 'Alex', ownershipPercentage: 50, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false },
    { ownerId: 'b', name: 'Sam', ownershipPercentage: 50, annualTaxableIncome: 70000, hasPrivateHealthInsurance: false, isForeignResident: false },
  ],
});
const issues = (input) => {
  const result = CalcRequestSchema.safeParse(input);
  assert.equal(result.success, false, 'expected the request to be rejected');
  return result.error.issues;
};

test('a valid request parses and receives documented defaults', () => {
  const parsed = CalcRequestSchema.parse(couple());
  assert.equal(parsed.property.occupancyWeeks, 50);
  assert.equal(parsed.property.usage, 'investment');
  assert.equal(parsed.loan.loanTermYears, 30);
  assert.equal(parsed.owners[0].hasSpouse, false);
  assert.equal(parsed.owners[0].dependantChildren, 0);
});

test('taxYear defaults to 2026-27 and an unknown year is rejected', () => {
  const { taxYear, ...rest } = couple();
  assert.equal(CalcRequestSchema.parse(rest).taxYear, '2026-27');
  assert.ok(issues({ ...rest, taxYear: '2030-31' }).some((i) => i.path[0] === 'taxYear'));
});

test('ownership must add up to exactly 100', () => {
  const request = couple();
  request.owners[1].ownershipPercentage = 49.9;
  assert.ok(issues(request).some((i) => i.path.join('.') === 'owners' && /100/.test(i.message)));
  request.owners[1].ownershipPercentage = 50.0004; // inside the 0.001 tolerance
  assert.equal(CalcRequestSchema.safeParse(request).success, true);
});

test('tenants in common 70/30 is accepted', () => {
  const request = couple();
  request.owners[0].ownershipPercentage = 70;
  request.owners[1].ownershipPercentage = 30;
  assert.equal(CalcRequestSchema.safeParse(request).success, true);
});

test('duplicate owner ids, a loan above the price and negative money are rejected', () => {
  const dup = couple();
  dup.owners[1].ownerId = 'a';
  assert.ok(issues(dup).some((i) => /unique/.test(i.message)));
  const big = couple();
  big.loan.loanAmount = 900000;
  assert.ok(issues(big).some((i) => i.path.join('.') === 'loan.loanAmount'));
  const neg = couple();
  neg.expenses.councilRates = -1;
  assert.ok(issues(neg).some((i) => i.path.join('.') === 'expenses.councilRates'));
});

test('manual depreciation values are required when the auto estimate is off', () => {
  const request = couple();
  request.depreciation = { useAutoEstimate: false, manualDiv40: 1000 };
  assert.ok(issues(request).some((i) => /manualDiv43/.test(i.message)));
  request.depreciation = { useAutoEstimate: false, manualDiv40: 0, manualDiv43: 3200 };
  assert.equal(CalcRequestSchema.safeParse(request).success, true);
});

test('unknown fields are rejected instead of silently ignored', () => {
  const request = couple();
  request.owners[0].salary = 1;
  assert.ok(issues(request).some((i) => i.code === 'unrecognized_keys'));
});

test('there is at least one and at most six owners', () => {
  const none = { ...couple(), owners: [] };
  assert.ok(issues(none).some((i) => i.path[0] === 'owners'));
  const seven = { ...couple(), owners: Array.from({ length: 7 }, (_, i) => ({ ...couple().owners[0], ownerId: `o${i}`, ownershipPercentage: 100 / 7 })) };
  assert.ok(issues(seven).some((i) => i.path[0] === 'owners'));
});

test('every supported year has a valid tax table', () => {
  assert.deepEqual(listTaxYears(), [...TAX_YEARS]);
  for (const year of TAX_YEARS) {
    const table = getTaxTable(year);
    assert.equal(TaxTableSchema.safeParse(table).success, true);
    assert.match(taxTableVersion(table), new RegExp(`^au-${year}@\\d{4}-\\d{2}-\\d{2}$`));
  }
  assert.throws(() => getTaxTable('2031-32'), /No tax table/);
});

// The ATO publishes each bracket as "base + rate x (income - from)". Checking that every base follows from the bracket below catches a mistyped figure.
test('tax brackets are contiguous and every base follows from the previous bracket', () => {
  for (const year of TAX_YEARS) {
    const table = getTaxTable(year);
    for (const key of ['residentScale', 'foreignResidentScale']) {
      const { brackets } = table[key];
      assert.equal(brackets[0].from, 0, `${year} ${key} starts at 0`);
      assert.equal(brackets.at(-1).to, null, `${year} ${key} ends open`);
      for (let i = 1; i < brackets.length; i++) {
        const prev = brackets[i - 1];
        assert.equal(prev.to, brackets[i].from, `${year} ${key} bracket ${i} is contiguous`);
        const expectedBase = Math.round(prev.base + (prev.to - prev.from) * prev.rate);
        assert.equal(brackets[i].base, expectedBase, `${year} ${key} bracket ${i} base`);
      }
    }
  }
});

test('the 2026-27 resident cut is in place and the foreign scale is untouched', () => {
  assert.equal(getTaxTable('2025-26').residentScale.brackets[1].rate, 0.16);
  assert.equal(getTaxTable('2026-27').residentScale.brackets[1].rate, 0.15);
  assert.deepEqual(getTaxTable('2025-26').foreignResidentScale.brackets, getTaxTable('2026-27').foreignResidentScale.brackets);
});

test('MLS tiers rise with the year and family tiers are double the single tiers', () => {
  const a = getTaxTable('2025-26').medicareLevySurcharge;
  const b = getTaxTable('2026-27').medicareLevySurcharge;
  assert.ok(b.single.tier1From > a.single.tier1From);
  for (const t of [a, b]) for (const k of ['tier1From', 'tier2From', 'tier3From']) assert.equal(t.family[k], t.single[k] * 2);
});

test('anything not verified against the ATO says why, so it cannot ship unnoticed', () => {
  for (const year of TAX_YEARS) {
    const table = getTaxTable(year);
    for (const key of ['residentScale', 'foreignResidentScale', 'medicareLevy', 'medicareLevySurcharge']) {
      assert.ok(table[key].note.length > 20, `${year} ${key} needs a note`);
      if (!table[key].verified) assert.match(table[key].note, /confirm|derived|assum/i, `${year} ${key} is unverified and must say what to confirm`);
    }
  }
});

test('the result contract rejects a malformed result', () => {
  assert.equal(CalcResultSchema.safeParse({}).success, false);
});
