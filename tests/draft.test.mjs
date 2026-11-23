// Phase 2: pure wizard logic (no DOM): draft -> WizardState, per-step validation, visibility by property type, issue -> dictionary key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialDraft, setField, addOwner, removeOwner, STEPS, visibleFields, stepIssues, draftToState } from '../web/src/draft.ts';
import { en } from '../web/src/i18n/en.ts';
import { es } from '../web/src/i18n/es.ts';

const filled = (over = {}) => {
  let d = initialDraft('en');
  const values = {
    propertyType: 'apartment', purchasePrice: '850000', constructionYear: '2005', stampDuty: '31000',
    weeklyRent: '650', loanAmount: '680000', interestRate: '6.2',
    'owners.0.name': 'Alex', 'owners.0.annualTaxableIncome': '140000', ...over,
  };
  for (const [k, v] of Object.entries(values)) d = setField(d, k, v);
  return d;
};
const keys = (issues) => issues.map((i) => `${i.field}:${i.key}`);

test('initial draft: locale from argument, documented defaults, one owner at 100%', () => {
  const d = initialDraft('es');
  assert.equal(d.locale, 'es');
  assert.equal(d.councilPerQuarter, '450');
  assert.equal(d.waterPerQuarter, '300');
  assert.equal(d['owners.0.ownershipPercentage'], '100');
  assert.equal(d.occupancyWeeks, '50');
});

test('a complete draft converts to a valid WizardState with quarterly amounts', () => {
  const r = draftToState(filled());
  assert.equal(r.ok, true);
  assert.equal(r.state.councilPerQuarter, 450);
  assert.equal(r.state.strataPerQuarter, 1250); // prefilled when the type is apartment
  assert.equal(r.state.owners[0].ownerId, 'o1');
});

test('step 1 (address) is optional; later missing fields do not block it', () => {
  assert.deepEqual(stepIssues(initialDraft('en'), 0), []);
});

test('step 2 requires price; a number field left empty gives the generic required key', () => {
  const issues = stepIssues(initialDraft('en'), 1);
  assert.ok(keys(issues).includes('purchasePrice:error.required'));
  assert.deepEqual(stepIssues(filled(), 1), []);
});

test('house on land needs a land value below the price', () => {
  assert.ok(keys(stepIssues(filled({ propertyType: 'house_on_land' }), 1)).includes('landValue:error.LAND_VALUE_REQUIRED'));
  assert.ok(keys(stepIssues(filled({ propertyType: 'house_on_land', landValue: '900000' }), 1)).includes('landValue:error.LAND_VALUE_TOO_HIGH'));
  assert.deepEqual(stepIssues(filled({ propertyType: 'house_on_land', landValue: '400000', constructionCost: '450000' }), 1), []);
});

test('postcode must be 4 digits when an address is started', () => {
  const issues = stepIssues(filled({ 'address.line': '1 George St', 'address.suburb': 'Sydney', 'address.state': 'NSW', 'address.postcode': '20' }), 0);
  assert.ok(keys(issues).includes('address.postcode:error.invalid'));
});

test('loan above the price blocks step 5; owners not adding to 100 block step 7', () => {
  assert.ok(keys(stepIssues(filled({ loanAmount: '900000' }), 4)).includes('loanAmount:error.LOAN_EXCEEDS_PRICE'));
  let d = addOwner(filled());
  assert.equal(d['owners.0.ownershipPercentage'], '50');
  d = setField(d, 'owners.1.ownershipPercentage', '30');
  assert.ok(keys(stepIssues(d, 6)).includes('owners:error.OWNERSHIP_NOT_100'));
});

test('visible fields follow the property type', () => {
  const names = (d, step) => visibleFields(STEPS[step], d).map((f) => f.name);
  assert.ok(names(filled(), 3).includes('strataPerQuarter'));
  assert.ok(!names(filled({ propertyType: 'house' }), 3).includes('strataPerQuarter'));
  assert.ok(!names(filled({ propertyType: 'house_on_land' }), 3).includes('strataPerQuarter'));
  assert.ok(names(filled({ propertyType: 'commercial' }), 3).includes('strataPerQuarter'));
  assert.ok(names(filled({ propertyType: 'house_on_land' }), 1).includes('landValue'));
  assert.ok(!names(filled(), 1).includes('landValue'));
  assert.ok(!names(filled({ propertyType: 'land' }), 4).includes('weeklyRent'));
});

test('hidden fields never block: land with no rent is valid', () => {
  assert.deepEqual(stepIssues(filled({ propertyType: 'land', weeklyRent: '' }), 4), []);
  assert.equal(draftToState(filled({ propertyType: 'land', weeklyRent: '' })).ok, true);
});

test('changing type to apartment prefills strata 1250; back to house keeps it hidden and out of the state', () => {
  let d = filled({ propertyType: 'house' });
  assert.equal(d.strataPerQuarter, '');
  d = setField(d, 'propertyType', 'apartment');
  assert.equal(d.strataPerQuarter, '1250');
  d = setField(d, 'strataPerQuarter', '1400');
  d = setField(d, 'propertyType', 'house');
  assert.equal(draftToState(d).state.strataPerQuarter, undefined);
});

test('manual depreciation: empty values count as zero', () => {
  const r = draftToState(filled({ depMode: 'manual', manualDiv40: '', manualDiv43: '5000' }));
  assert.deepEqual(r.state.depreciation, { useAutoEstimate: false, manualDiv40: 0, manualDiv43: 5000 });
});

test('removing an owner reindexes the rest', () => {
  let d = addOwner(filled());
  d = setField(d, 'owners.1.name', 'Sam');
  d = removeOwner(d, 0);
  assert.equal(d['owners.0.name'], 'Sam');
  assert.equal(d['owners.1.name'], undefined);
});

test('every label, help, step title and option key used by the steps exists in both dictionaries', () => {
  for (const step of STEPS) {
    assert.ok(step.titleKey in en && step.titleKey in es, step.titleKey);
    for (const f of step.fields) for (const k of [f.labelKey, f.helpKey, ...(f.options ?? []).map((o) => o.labelKey)]) if (k) assert.ok(k in en && k in es, k);
  }
});
