// AU Property Calc HTTP server.
//   POST /m/au-tax/calc        body = CalcRequest JSON -> CalcResult (422 with field paths and codes on invalid input)
//   GET  /m/au-tax/tax-years   -> { taxYears: [...] }
//   POST /m/au-tax/login       { username, password } -> session cookie   |  POST /logout  |  GET /me -> { authRequired, authenticated }
//   GET  /m/au-tax/*           -> the built wizard (web/dist) or, without a build, the legacy demo page
//   GET  /health               -> { ok: true }
// Access: single user. When APP_PASSWORD is set (APP_USER + APP_PASSWORD + SESSION_SECRET are required in production) the API needs a session cookie. No data is stored anywhere.
// usage: node server/server.mjs      (env: PORT or AUTAX_PORT, HOST, NODE_ENV, APP_USER, APP_PASSWORD, SESSION_SECRET)
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import { calculate } from '../engine/calculate.ts';
import { listTaxYears } from '../contracts/tax-tables/index.ts';
import { SESSION_MS, createLoginLimiter, parseCookies, passwordMatches, signSession, verifySession } from './auth.mjs';

const PREFIX = '/m/au-tax';
const PAGE = readFileSync(new URL('./demo.html', import.meta.url), 'utf8');
const DIST = fileURLToPath(new URL('../web/dist', import.meta.url));
const MAX_BODY = 100_000;
const LoginSchema = z.strictObject({ username: z.string().min(1).max(200), password: z.string().min(1).max(200) });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export function configFromEnv(env) {
  const prod = env.NODE_ENV === 'production';
  const user = env.APP_USER;
  const password = env.APP_PASSWORD;
  const secret = env.SESSION_SECRET;
  if (prod) {
    if (!user || user.length < 3) throw new Error('APP_USER (at least 3 characters) is required in production');
    if (!password || password.length < 12) throw new Error('APP_PASSWORD (at least 12 characters) is required in production');
    if (!secret || secret.length < 32) throw new Error('SESSION_SECRET (at least 32 characters) is required in production');
  }
  if (password && (!user || user.length < 3)) throw new Error('APP_USER (at least 3 characters) is required when APP_PASSWORD is set');
  return {
    host: env.HOST ?? (env.PORT ? '0.0.0.0' : '127.0.0.1'),
    port: Number(env.PORT ?? env.AUTAX_PORT ?? 8795),
    secureCookies: prod,
    staticDir: existsSync(join(DIST, 'index.html')) ? DIST : undefined,
    auth: password ? { user: user ?? '', password, secret: secret ?? randomBytes(32).toString('hex') } : undefined,
  };
}

export function createAuTaxServer({ auth, staticDir, secureCookies = false, now = Date.now } = {}) {
  const limiter = createLoginLimiter();
  const root = staticDir ? resolve(staticDir) : undefined;

  const baseHeaders = () => ({
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...(root && { 'content-security-policy': CSP }), // the legacy demo page uses an inline script, so CSP applies only to the built app
    ...(secureCookies && { 'strict-transport-security': 'max-age=31536000; includeSubDomains' }),
  });
  const send = (res, status, body, type = 'application/json', extra = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...baseHeaders(), ...extra });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  const cookie = (value, maxAgeSeconds) => `session=${value}; HttpOnly; SameSite=Lax; Path=${PREFIX}; Max-Age=${maxAgeSeconds}${secureCookies ? '; Secure' : ''}`;
  const clientIp = (req) => (req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || req.socket.remoteAddress || 'unknown'; // last entry = the one our proxy appended
  const authenticated = (req) => !auth || verifySession(auth.secret, parseCookies(req.headers.cookie).session, now());

  async function readJson(req) {
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw Object.assign(new Error('content-type must be application/json'), { status: 415 });
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw Object.assign(new Error('payload too large'), { status: 413 });
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString() || '{}');
    } catch {
      throw Object.assign(new Error('body is not valid JSON'), { status: 400 });
    }
  }

  function serveStatic(res, pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname.slice(PREFIX.length)); } catch { return send(res, 404, { error: 'not found' }); }
    const file = resolve(root, '.' + (rel === '' || rel === '/' ? '/index.html' : rel));
    if (file !== root && !file.startsWith(root + sep)) return send(res, 404, { error: 'not found' });
    let target = file;
    if (!existsSync(target) || !statSync(target).isFile()) {
      if (extname(rel)) return send(res, 404, { error: 'not found' });
      target = join(root, 'index.html'); // single-page app fallback
    }
    const hashed = target.includes(`${sep}assets${sep}`);
    res.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-store', ...baseHeaders() });
    res.end(readFileSync(target));
  }

  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      const get = req.method === 'GET';
      if (get && pathname === '/health') return send(res, 200, { ok: true });
      if (get && pathname === '/') return send(res, 302, '', 'text/plain', { location: `${PREFIX}/` });
      if (get && pathname === `${PREFIX}/me`) return send(res, 200, { authRequired: !!auth, authenticated: authenticated(req) });

      if (req.method === 'POST' && pathname === `${PREFIX}/login`) {
        const ip = clientIp(req);
        if (!auth) return send(res, 404, { error: 'not found' });
        if (limiter.blocked(ip, now())) return send(res, 429, { error: 'too many attempts, try again later' }, 'application/json', { 'retry-after': '900' });
        const body = LoginSchema.parse(await readJson(req));
        const userOk = passwordMatches(auth.user, body.username); // both checks always run: the response never says which one failed
        const passOk = passwordMatches(auth.password, body.password);
        if (!userOk || !passOk) { limiter.fail(ip, now()); return send(res, 401, { error: 'invalid credentials' }); }
        limiter.clear(ip);
        return send(res, 200, { ok: true }, 'application/json', { 'set-cookie': cookie(signSession(auth.secret, now()), SESSION_MS / 1000) });
      }
      if (req.method === 'POST' && pathname === `${PREFIX}/logout`) {
        await readJson(req);
        return send(res, 200, { ok: true }, 'application/json', { 'set-cookie': cookie('', 0) });
      }

      if (get && pathname === `${PREFIX}/tax-years`) return authenticated(req) ? send(res, 200, { taxYears: listTaxYears() }) : send(res, 401, { error: 'login required' });
      if (req.method === 'POST' && pathname === `${PREFIX}/calc`) {
        if (!authenticated(req)) return send(res, 401, { error: 'login required' });
        return send(res, 200, calculate(await readJson(req)));
      }

      if (get && (pathname === PREFIX || pathname.startsWith(`${PREFIX}/`))) {
        if (root) return serveStatic(res, pathname === PREFIX ? `${PREFIX}/` : pathname);
        if (pathname === PREFIX || pathname === `${PREFIX}/`) return send(res, 200, PAGE, 'text/html; charset=utf-8');
      }
      return send(res, 404, { error: 'not found' });
    } catch (error) {
      if (error instanceof ZodError) return send(res, 422, { error: 'validation', issues: error.issues.map((i) => ({ path: i.path.join('.'), code: i.params?.code ?? i.code, message: i.message })) });
      if (error.status) return send(res, error.status, { error: error.message });
      console.error('server error:', error.message); // never log request bodies: they contain personal data
      return send(res, 500, { error: 'internal error' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = configFromEnv(process.env);
  createAuTaxServer(config).listen(config.port, config.host, () =>
    console.log(`AU Property Calc on ${config.host}:${config.port}${PREFIX}/ (${config.auth ? 'password protected' : 'OPEN: no APP_PASSWORD set'}${config.staticDir ? ', wizard build' : ', legacy demo page'})`));
}
