// Phase 3: state from postcode (Australia Post ranges). Google Maps resolver is pending the API key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateFromPostcode } from '../contracts/state-resolver.ts';
import { initialDraft, setField } from '../web/src/draft.ts';

test('known postcodes map to their state', () => {
  const cases = { '2000': 'NSW', '2600': 'ACT', '2618': 'ACT', '2619': 'NSW', '2900': 'ACT', '2921': 'NSW', '3000': 'VIC', '8000': 'VIC', '4000': 'QLD', '9726': 'QLD', '5000': 'SA', '6000': 'WA', '6800': 'WA', '7000': 'TAS', '0800': 'NT', '0200': 'ACT', '1235': 'NSW' };
  for (const [pc, st] of Object.entries(cases)) assert.equal(stateFromPostcode(pc), st, pc);
});

test('invalid or unassigned postcodes give undefined', () => {
  for (const pc of ['', '20', '20000', 'abcd', '0000', '0300', '0700', '6798', '6799']) assert.equal(stateFromPostcode(pc), undefined, pc);
});

test('typing a postcode fills the state in the draft; other values are untouched', () => {
  let d = setField(initialDraft('en'), 'address.postcode', '3000');
  assert.equal(d['address.state'], 'VIC');
  d = setField(d, 'address.state', 'NSW'); // manual override stays until the postcode changes
  assert.equal(d['address.state'], 'NSW');
  d = setField(d, 'address.postcode', '30');
  assert.equal(d['address.state'], 'NSW'); // incomplete postcode: no change
  d = setField(d, 'address.postcode', '4000');
  assert.equal(d['address.state'], 'QLD');
});
