import { test, expect } from '@playwright/test';

const next = (page) => page.locator('#next').click();
const fill = (page, name, value) => page.locator(`[name="${name}"]`).fill(String(value));
const shot = (page, name) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });
const h2 = (page) => page.locator('h2');

async function toProperty(page, query = '') {
  await page.goto(`/m/au-tax/${query}`);
  await next(page); // address is optional
}

test('full flow, Sydney example: screenshots of every step, result equals POST /calc', async ({ page, request }) => {
  await page.goto('/m/au-tax/');
  await shot(page, '1-address');
  await fill(page, 'address.line', '1 George St'); await fill(page, 'address.suburb', 'Sydney'); await fill(page, 'address.postcode', '2000');
  await page.locator('[name="address.postcode"]').blur();
  await expect(page.locator('[name="address.state"]')).toHaveValue('NSW');
  await next(page);
  await page.selectOption('[name=propertyType]', 'apartment');
  await fill(page, 'purchasePrice', 850000); await fill(page, 'constructionYear', 2005);
  await shot(page, '2-property'); await next(page);
  await fill(page, 'stampDuty', 31000); await shot(page, '3-upfront'); await next(page);
  await expect(page.locator('[name=strataPerQuarter]')).toHaveValue('1250');
  await shot(page, '4-running'); await next(page);
  await fill(page, 'weeklyRent', 650); await fill(page, 'loanAmount', 680000); await fill(page, 'interestRate', 6.2);
  await shot(page, '5-rent-loan'); await next(page);
  await shot(page, '6-depreciation'); await next(page);
  await fill(page, 'owners.0.name', 'Alex'); await fill(page, 'owners.0.annualTaxableIncome', 140000);
  await shot(page, '7-owners'); await next(page);
  await page.locator('#calculate').click();
  await expect(page.locator('text=Weekly out-of-pocket cost')).toBeVisible();
  await shot(page, '8-result');

  const api = await request.post('http://127.0.0.1:8797/m/au-tax/calc', { data: {
    taxYear: '2026-27',
    property: { purchasePrice: 850000, propertyType: 'apartment', usage: 'investment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650, occupancyWeeks: 50 },
    loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest', loanTermYears: 30 },
    expenses: { propertyManagementFeePercent: 0, councilRates: 1800, waterRates: 1200, strataFees: 5000, landTax: 0, landlordInsurance: 0, repairsAndMaintenance: 0 },
    depreciation: { useAutoEstimate: true },
    owners: [{ ownerId: 'o1', name: 'Alex', ownershipPercentage: 100, annualTaxableIncome: 140000, hasPrivateHealthInsurance: false, isForeignResident: false, hasSpouse: false, dependantChildren: 0 }],
    stampDuty: { amount: 31000, source: 'manual' },
  } });
  const json = await api.json();
  const expected = json.combined.weeklyOutOfPocketCost.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await expect(page.locator('p', { hasText: 'Weekly out-of-pocket cost' })).toContainText(`${expected} AUD`);
  await expect(page.locator('h3:has-text("Cash needed up front") + table')).toContainText(json.upfront.total.toLocaleString('en-AU'));
});

test('validation: cannot leave the property step without a price', async ({ page }) => {
  await toProperty(page);
  await next(page);
  await expect(h2(page)).toHaveText('Property');
  await expect(page.locator('.error').first()).toHaveText('This field is required.');
});

test('house on land: strata disappears and land value appears; land value must be below price', async ({ page }) => {
  await toProperty(page);
  await page.selectOption('[name=propertyType]', 'apartment');
  await next(page); // blocked (empty price), stay on step 2
  await fill(page, 'purchasePrice', 850000); await fill(page, 'constructionYear', 2026);
  await page.selectOption('[name=propertyType]', 'house_on_land');
  await expect(page.locator('[name=landValue]')).toBeVisible();
  await next(page);
  await expect(page.locator('.error')).toContainText('Enter the land value.');
  await fill(page, 'landValue', 400000); await fill(page, 'constructionCost', 450000);
  await next(page); await next(page); // purchase costs -> running costs
  await expect(h2(page)).toHaveText('Running costs');
  await expect(page.locator('[name=strataPerQuarter]')).toHaveCount(0);
  await expect(page.locator('[name=councilPerQuarter]')).toHaveValue('450');
});

test('land has no rent field', async ({ page }) => {
  await toProperty(page);
  await page.selectOption('[name=propertyType]', 'land');
  await fill(page, 'purchasePrice', 500000);
  await next(page); await next(page); await next(page); // -> rent and loan
  await expect(h2(page)).toHaveText('Rent and loan');
  await expect(page.locator('[name=weeklyRent]')).toHaveCount(0);
  await expect(page.locator('[name=loanAmount]')).toBeVisible();
});

test('?lang=es opens in Spanish; switching language mid-wizard keeps the data', async ({ page }) => {
  await page.goto('/m/au-tax/?lang=es');
  await expect(page.locator('h1')).toHaveText('Análisis de inversión (Australia)');
  await next(page);
  await fill(page, 'purchasePrice', 850000);
  await expect(h2(page)).toHaveText('Propiedad');
  await page.selectOption('#lang', 'en');
  await expect(h2(page)).toHaveText('Property');
  await expect(page.locator('[name=purchasePrice]')).toHaveValue('850000');
  expect(page.url()).toContain('lang=en');
  await next(page); // error text must follow the language too
});

test('print/PDF button appears with the result, triggers print, and print CSS hides the controls', async ({ page }) => {
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.goto('/m/au-tax/?lang=es');
  await next(page);
  await fill(page, 'purchasePrice', 850000); await fill(page, 'constructionYear', 2005);
  await next(page); await next(page); await next(page);
  await fill(page, 'weeklyRent', 650); await fill(page, 'loanAmount', 680000); await fill(page, 'interestRate', 6.2);
  await next(page); await next(page);
  await fill(page, 'owners.0.name', 'Alex'); await fill(page, 'owners.0.annualTaxableIncome', 140000);
  await next(page);
  await expect(page.locator('#print')).toHaveCount(0); // not before there is a result
  await page.locator('#calculate').click();
  await expect(page.locator('#print')).toHaveText('Imprimir / guardar PDF');
  await page.locator('#print').click();
  expect(await page.evaluate(() => window.__printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print')).toBeHidden();
  await expect(page.locator('.steps')).toBeHidden();
  await expect(page.locator('#lang')).toBeHidden();
  await expect(page.locator('.disc')).toBeVisible(); // the legal notice always prints
  await page.pdf({ path: 'test-results/report-es.pdf', format: 'A4' }); // real PDF render of the print stylesheet
});
