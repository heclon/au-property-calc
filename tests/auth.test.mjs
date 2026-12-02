// Single-user access (username + password) (no database): signed stateless session cookie, rate limit, security headers, static files, production config.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuTaxServer, configFromEnv } from '../server/server.mjs';
import { signSession, verifySession, passwordMatches } from '../server/auth.mjs';

const SECRET = 'test-secret-test-secret-test-secret-1234';
const USER = 'test_user_admin';
const PASSWORD = 'correct horse battery staple';
let now = 1_000_000_000_000;
let server, base, dist;

before(async () => {
  dist = mkdtempSync(join(tmpdir(), 'autax-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app</title>');
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'assets', 'a.js'), 'console.log(1)');
  server = createAuTaxServer({ auth: { user: USER, password: PASSWORD, secret: SECRET }, staticDir: dist, secureCookies: true, now: () => now });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const good = {
  property: { purchasePrice: 850000, propertyType: 'apartment', isBrandNew: false, constructionYear: 2005, weeklyRent: 650 },
  loan: { loanAmount: 680000, interestRate: 6.2, loanType: 'principal_and_interest' },
  depreciation: { useAutoEstimate: true },
  owners: [{ ownerId: 'a', name: 'Alex', ownershipPercentage: 100, annualTaxableIncome: 140000, hasPrivateHealthInsurance: true, isForeignResident: false }],
};
const json = (path, body, headers = {}, ip = '1.1.1.1') => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers }, body: JSON.stringify(body) });
const login = (password, ip, username = USER) => json('/m/au-tax/login', { username, password }, {}, ip);
const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];

test('session token: sign/verify, tampering and expiry', () => {
  const t = signSession(SECRET, now, 1000);
  assert.equal(verifySession(SECRET, t, now), true);
  assert.equal(verifySession(SECRET, t, now + 1001), false); // expired
  assert.equal(verifySession('other-secret-other-secret-other-1234', t, now), false);
  assert.equal(verifySession(SECRET, t.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), now), false);
  assert.equal(verifySession(SECRET, 'garbage', now), false);
  assert.equal(verifySession(SECRET, undefined, now), false);
});

test('passwordMatches is exact and constant-time safe for different lengths', () => {
  assert.equal(passwordMatches(PASSWORD, PASSWORD), true);
  assert.equal(passwordMatches(PASSWORD, PASSWORD + 'x'), false);
  assert.equal(passwordMatches(PASSWORD, ''), false);
});

test('API requires a session; /health and the app shell do not', async () => {
  assert.equal((await fetch(base + '/health')).status, 200);
  assert.equal((await fetch(base + '/m/au-tax/')).status, 200);
  assert.equal((await json('/m/au-tax/calc', good)).status, 401);
  assert.equal((await fetch(base + '/m/au-tax/tax-years')).status, 401);
  const me = await (await fetch(base + '/m/au-tax/me')).json();
  assert.deepEqual(me, { authRequired: true, authenticated: false });
});

test('wrong password is 401 with no cookie; right password sets a hardened cookie and unlocks /calc', async () => {
  const bad = await login('nope', '2.2.2.2');
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);
  const ok = await login(PASSWORD, '3.3.3.3');
  assert.equal(ok.status, 200);
  const flags = ok.headers.get('set-cookie');
  for (const f of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/m/au-tax']) assert.ok(flags.includes(f), f);
  const cookie = cookieOf(ok);
  assert.equal((await json('/m/au-tax/calc', good, { cookie })).status, 200);
  assert.deepEqual(await (await fetch(base + '/m/au-tax/me', { headers: { cookie } })).json(), { authRequired: true, authenticated: true });
  const out = await json('/m/au-tax/logout', {}, { cookie });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
});

test('wrong username and wrong password are indistinguishable (same 401, same body, no cookie)', async () => {
  const badUser = await login(PASSWORD, '6.6.6.6', 'someone_else');
  const badPass = await login('nope-nope-nope', '6.6.6.7');
  const noUser = await json('/m/au-tax/login', { password: PASSWORD }, {}, '6.6.6.8');
  assert.equal(badUser.status, 401);
  assert.equal(badPass.status, 401);
  assert.equal(noUser.status, 422); // username is required by the contract
  assert.equal(await badUser.text(), await badPass.text());
  assert.equal(badUser.headers.get('set-cookie'), null);
});

test('an expired session is rejected', async () => {
  const cookie = cookieOf(await login(PASSWORD, '4.4.4.4'));
  now += 13 * 3600 * 1000; // 12h session
  assert.equal((await json('/m/au-tax/calc', good, { cookie })).status, 401);
  now -= 13 * 3600 * 1000;
});

test('login is rate limited per IP after 5 failures', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('bad', '9.9.9.9')).status, 401);
  assert.equal((await login('bad', '9.9.9.9')).status, 429);
  assert.equal((await login(PASSWORD, '9.9.9.9')).status, 429); // even the right password while locked out
  assert.equal((await login(PASSWORD, '8.8.8.8')).status, 200); // other IPs unaffected
});

test('POST requires application/json (basic CSRF guard)', async () => {
  const cookie = cookieOf(await login(PASSWORD, '5.5.5.5'));
  const res = await fetch(base + '/m/au-tax/calc', { method: 'POST', headers: { 'content-type': 'text/plain', cookie }, body: JSON.stringify(good) });
  assert.equal(res.status, 415);
});

test('security headers on every response', async () => {
  const res = await fetch(base + '/m/au-tax/');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('strict-transport-security'), /max-age=/);
});

test('static files: assets served, unknown paths fall back to the app, traversal is blocked', async () => {
  const js = await fetch(base + '/m/au-tax/assets/a.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(base + '/m/au-tax/assets/../../package.json')).status, 404);
  assert.equal((await fetch(base + '/m/au-tax/%2e%2e/%2e%2e/package.json')).status, 404);
  assert.equal((await fetch(base + '/', { redirect: 'manual' })).status, 302);
});

test('configFromEnv: production refuses to start without user, password and a long secret', () => {
  const ok = { NODE_ENV: 'production', APP_USER: 'abc', APP_PASSWORD: 'x'.repeat(12), SESSION_SECRET: 'y'.repeat(32), PORT: '3000' };
  assert.throws(() => configFromEnv({ NODE_ENV: 'production' }), /APP_USER/);
  assert.throws(() => configFromEnv({ ...ok, APP_USER: 'ab' }), /APP_USER/);
  assert.throws(() => configFromEnv({ ...ok, APP_PASSWORD: undefined }), /APP_PASSWORD/);
  assert.throws(() => configFromEnv({ ...ok, SESSION_SECRET: undefined }), /SESSION_SECRET/);
  assert.throws(() => configFromEnv({ ...ok, APP_PASSWORD: 'short' }), /APP_PASSWORD/);
  const c = configFromEnv(ok);
  assert.equal(c.auth.user, 'abc');
  assert.equal(c.host, '0.0.0.0');
  assert.equal(c.port, 3000);
  assert.equal(c.secureCookies, true);
  assert.throws(() => configFromEnv({ APP_PASSWORD: 'x'.repeat(12) }), /APP_USER/); // never a password without a user, even in dev
  const dev = configFromEnv({});
  assert.equal(dev.auth, undefined);
  assert.equal(dev.host, '127.0.0.1');
});
