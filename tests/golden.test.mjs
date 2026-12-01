import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { calculate } from '../engine/calculate.ts';

// Independent reference (Decimal arithmetic, own formulas): tests/golden/reference.py
const cases = JSON.parse(execFileSync('python3', ['-I', new URL('./golden/reference.py', import.meta.url).pathname], { encoding: 'utf8' }));

// Reference types -> engine types. `townhouse` no longer exists in the engine (reference used a 0.50 building share).
const TYPE = { unit: 'apartment', townhouse: 'house' };
const flat = (o, p = '', out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v)) v.forEach((x) => flat(x, `${p}${k}[${x.ownerId}].`, out));
    else if (v && typeof v === 'object') flat(v, `${p}${k}.`, out);
    else out[p + k] = v;
  }
  return out;
};

for (const c of cases) {
  // The townhouse case differs by design (0.50 vs 0.40 building share); documented in PLAN.md.
  const knownDivergence = c.name === 'new-townhouse-interest-only-tic-70-30';
  test(`golden: ${c.name}${knownDivergence ? ' (known divergence: townhouse share)' : ''}`, { skip: knownDivergence }, () => {
    const req = structuredClone(c.request);
    req.property.propertyType = TYPE[req.property.propertyType] ?? req.property.propertyType;
    const res = JSON.parse(JSON.stringify(calculate(req)));
    res.owners.forEach((o) => { o.taxWithout = o.taxWithoutProperty; o.taxWith = o.taxWithProperty; });
    const got = flat(res);
    for (const [k, want] of Object.entries(flat(c.expected))) {
      if (typeof want !== 'number') continue;
      assert.ok(Math.abs(got[k] - want) <= 0.011, `${k}: reference ${want} vs engine ${got[k]}`);
    }
  });
}
