// Calls a running AU Tax server with the Sydney couple example and prints the numbers. usage: node scripts/au-tax-smoke.mjs [baseUrl]
const base = process.argv[2] ?? 'http://127.0.0.1:8795/m/au-tax';
const body = {
  property: { purchasePrice: 850000, propertyType: 'apartment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650 },
  loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest' },
  expenses: { propertyManagementFeePercent: 7.7, councilRates: 1500, waterRates: 900, strataFees: 4800, landlordInsurance: 700, repairsAndMaintenance: 1200 },
  depreciation: { useAutoEstimate: true },
  owners: [
    { ownerId: 'a', name: 'Alex', ownershipPercentage: 50, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false },
    { ownerId: 'b', name: 'Sam', ownershipPercentage: 50, annualTaxableIncome: 70000, hasPrivateHealthInsurance: false, isForeignResident: false },
  ],
};
const res = await fetch(`${base}/calc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const r = await res.json();
if (!res.ok) { console.log(res.status, JSON.stringify(r)); process.exit(1); }
console.log('property', JSON.stringify(r.property));
for (const o of r.owners) console.log(o.name.padEnd(5), 'pre-tax', o.preTaxCashFlow, '| taxable position', o.netRentalPosition, '| tax', o.taxWithoutProperty.total, '->', o.taxWithProperty.total, '| saving', o.taxSaving, '| after-tax/wk', o.afterTaxCashFlowWeekly);
console.log('combined', JSON.stringify(r.combined));
