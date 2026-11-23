// AU Tax module HTTP surface. DEMO MODE: no authentication, bound to 127.0.0.1 only. The Twenty-session auth and the front-door proxy come with phase 2.
//   POST /m/au-tax/calc        body = CalcRequest JSON -> CalcResult (422 with field paths on invalid input)
//   GET  /m/au-tax/tax-years   -> { taxYears: [...] }
//   GET  /m/au-tax/            -> demo page
// usage: node server/server.mjs      (env: AUTAX_PORT, default 8795)
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { calculate } from '../engine/calculate.ts';
import { listTaxYears } from '../contracts/tax-tables/index.ts';

const PAGE = readFileSync(new URL('./demo.html', import.meta.url), 'utf8');
const MAX_BODY = 100_000;

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

async function readJson(req) {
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

export function createAuTaxServer() {
  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      if (req.method === 'GET' && (pathname === '/m/au-tax/' || pathname === '/m/au-tax')) return send(res, 200, PAGE, 'text/html; charset=utf-8');
      if (req.method === 'GET' && pathname === '/m/au-tax/tax-years') return send(res, 200, { taxYears: listTaxYears() });
      if (req.method === 'POST' && pathname === '/m/au-tax/calc') return send(res, 200, calculate(await readJson(req)));
      return send(res, 404, { error: 'not found' });
    } catch (error) {
      if (error instanceof ZodError) return send(res, 422, { error: 'validation', issues: error.issues.map((i) => ({ path: i.path.join('.'), code: i.params?.code ?? i.code, message: i.message })) });
      if (error.status) return send(res, error.status, { error: error.message });
      console.error('au-tax error:', error.message);
      return send(res, 500, { error: 'internal error' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.AUTAX_PORT ?? 8795);
  createAuTaxServer().listen(port, '127.0.0.1', () => console.log(`AU Tax (demo, no auth) on http://127.0.0.1:${port}/m/au-tax/`));
}
