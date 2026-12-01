// Shared-password access without a database: a signed, expiring session cookie (HMAC-SHA256) and an in-memory login limiter.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_MS = 12 * 3600 * 1000;
const sha256 = (s) => createHash('sha256').update(String(s)).digest();
const hmac = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url');

export function signSession(secret, now, ttlMs = SESSION_MS) {
  const exp = String(now + ttlMs);
  return `${exp}.${hmac(secret, exp)}`;
}

export function verifySession(secret, token, now) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2 || !/^\d+$/.test(parts[0])) return false;
  const expected = Buffer.from(hmac(secret, parts[0]));
  const given = Buffer.from(parts[1]);
  return expected.length === given.length && timingSafeEqual(expected, given) && Number(parts[0]) > now;
}

// Hash both sides first so the comparison is constant-time even when the lengths differ.
export const passwordMatches = (expected, given) => timingSafeEqual(sha256(expected), sha256(given));

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// ponytail: in-memory, per process; fine for one instance. Use a shared store if the app is ever scaled out.
export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const hits = new Map();
  return {
    blocked(ip, now) { const h = hits.get(ip); return !!h && h.resetAt > now && h.count >= max; },
    fail(ip, now) {
      const h = hits.get(ip);
      if (!h || h.resetAt <= now) hits.set(ip, { count: 1, resetAt: now + windowMs });
      else h.count++;
    },
    clear(ip) { hits.delete(ip); },
  };
}
