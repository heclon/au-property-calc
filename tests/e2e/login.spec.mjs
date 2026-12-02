// Shared-password access against the built app served by the Node server (port 8798, APP_PASSWORD set).
import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ baseURL: 'http://127.0.0.1:8798' });
const USER = 'e2e_only_user';
const PASSWORD = 'e2e-only-shared-password-1';

test('without a session only the login form is shown, and the API is closed', async ({ page, request }) => {
  await page.goto('/m/au-tax/');
  await expect(page.locator('h2')).toHaveText('Sign in');
  await expect(page.locator('#next')).toHaveCount(0);
  expect((await request.post('/m/au-tax/calc', { data: {} })).status()).toBe(401);
  const u = await page.locator('[name=username]').boundingBox();
  const w = await page.locator('[name=password]').boundingBox();
  expect(Math.round(u.width)).toBe(Math.round(w.width)); // same size
  expect(Math.round(u.height)).toBe(Math.round(w.height));
  await page.screenshot({ path: 'test-results/screens/login.png' });
});

test('wrong password shows an error; right password opens the wizard; reload keeps the session', async ({ page }) => {
  await page.goto('/m/au-tax/');
  await page.fill('[name=username]', USER);
  await page.fill('[name=password]', 'wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.error')).toHaveText('Incorrect username or password.');
  await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('h2')).toHaveText('Address');
  await page.reload();
  await expect(page.locator('h2')).toHaveText('Address');
});

test('calculation works behind the login and sign out clears the form', async ({ page }) => {
  await page.goto('/m/au-tax/');
  await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('#next').click();
  await page.locator('[name=purchasePrice]').fill('850000');
  await page.locator('[name=constructionYear]').fill('2005');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('h2')).toHaveText('Sign in');
  await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('#next').click();
  await expect(page.locator('[name=purchasePrice]')).toHaveValue(''); // nothing from the previous session survives
});

test('sign out stays visible in the top right while the page scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 500 });
  await page.goto('/m/au-tax/');
  await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const out = page.getByRole('button', { name: 'Sign out' });
  await expect(out).toBeVisible();
  await page.evaluate(() => { document.querySelector('main').style.minHeight = '3000px'; window.scrollTo(0, 1500); });
  await expect(out).toBeInViewport();
  const box = await out.boundingBox();
  const main = await page.locator('main').boundingBox();
  await page.screenshot({ path: 'test-results/screens/signout-sticky.png' });
  expect(box.y).toBeLessThan(40); // pinned to the top
  expect(box.x + box.width).toBeGreaterThan(main.x + main.width - 40); // at the right edge of the layout
});

test('repeated wrong passwords lock the login out', async ({ page }) => {
  await page.goto('/m/au-tax/');
  for (let i = 0; i < 5; i++) {
    await page.fill('[name=username]', USER);
    await page.fill('[name=password]', `bad-${i}`);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('.error')).toBeVisible();
  }
  await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.error')).toHaveText('Too many attempts. Try again in 15 minutes.');
});
