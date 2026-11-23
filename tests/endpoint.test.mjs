import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAuTaxServer } from '../server/server.mjs';

let server, base;
before(async () => {
  server = createAuTaxServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/m/au-tax`;
});
after(() => server.close());

const good = {
  property: { purchasePrice: 850000, propertyType: 'apartment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650 },
  loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest' },
  depreciation: { useAutoEstimate: true },
  owners: [
    { ownerId: 'a', name: 'Alex', ownershipPercentage: 50, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false },
    { ownerId: 'b', name: 'Sam', ownershipPercentage: 50, annualTaxableIncome: 70000, hasPrivateHealthInsurance: false, isForeignResident: false },
  ],
};
const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('POST /calc returns a full result', async () => {
  const res = await post('/calc', good);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.meta.taxYear, '2026-27'); // default year
  assert.equal(json.owners.length, 2);
  assert.ok(json.meta.disclaimer.text);
});

test('ownership that does not add up to 100% is a 422 with the field path', async () => {
  const bad = structuredClone(good);
  bad.owners[1].ownershipPercentage = 40;
  const res = await post('/calc', bad);
  assert.equal(res.status, 422);
  const json = await res.json();
  assert.ok(json.issues.some((i) => i.path === 'owners' && /100/.test(i.message)));
});

test('malformed JSON is a 400 and unknown routes are 404', async () => {
  assert.equal((await post('/calc', '{nope')).status, 400);
  assert.equal((await fetch(`${base}/nothing`)).status, 404);
});

test('GET /tax-years lists the supported years and / serves the demo page', async () => {
  assert.deepEqual((await (await fetch(`${base}/tax-years`)).json()).taxYears, ['2025-26', '2026-27']);
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Demo — figures not validated/);
});
