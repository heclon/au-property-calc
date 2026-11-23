// Pure wizard logic (no DOM): the form draft, step definitions, per-step validation and conversion to WizardState.
// The draft is a flat map of strings/booleans keyed by field name (owners: 'owners.<i>.<field>').
import { AU_STATES } from '../../contracts/contracts.ts';
import type { PropertyType } from '../../contracts/contracts.ts';
import { PROPERTY_TYPES } from '../../contracts/contracts.ts';
import { stateFromPostcode } from '../../contracts/state-resolver.ts';
import { WizardStateSchema, defaultStrataPerQuarter, wizardRuleIssues } from '../../contracts/wizard.ts';
import type { Locale, WizardState } from '../../contracts/wizard.ts';
import type { DictKey } from './i18n/en.ts';

export type Draft = Record<string, string | boolean>;
export interface Option { value: string; labelKey?: DictKey; label?: string; disabled?: boolean } // label = literal text that is the same in every language (state codes)
export interface FieldSpec {
  name: string; // owner fields use 'owners.#.<field>' as a template
  kind: 'text' | 'number' | 'select' | 'checkbox';
  labelKey: DictKey;
  helpKey?: DictKey;
  noteKey?: DictKey;
  options?: Option[];
  show?: (d: Draft) => boolean;
  hiddenValue?: number; // value used when the field is hidden and the contract still needs one
  blankIsError?: boolean; // blank must not silently fall back to the schema default
}
export interface StepSpec { id: string; titleKey: DictKey; fields: FieldSpec[]; repeat?: 'owners' }

const type = (d: Draft): PropertyType => d.propertyType as PropertyType;
const isInvestment = (d: Draft) => d.usage === 'investment' && type(d) !== 'land';
const opt = (prefix: string, values: readonly string[]): Option[] => values.map((v) => ({ value: v, labelKey: `${prefix}.${v}` as DictKey }));
const num = (name: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({ name, kind: 'number', labelKey: `f.${name}` as DictKey, ...extra });

export const ownerFields: FieldSpec[] = [
  { name: 'owners.#.name', kind: 'text', labelKey: 'f.owner.name' },
  { name: 'owners.#.ownershipPercentage', kind: 'number', labelKey: 'f.owner.ownershipPercentage' },
  { name: 'owners.#.annualTaxableIncome', kind: 'number', labelKey: 'f.owner.annualTaxableIncome' },
  { name: 'owners.#.hasPrivateHealthInsurance', kind: 'checkbox', labelKey: 'f.owner.hasPrivateHealthInsurance', helpKey: 'h.hasPrivateHealthInsurance' },
  { name: 'owners.#.isForeignResident', kind: 'checkbox', labelKey: 'f.owner.isForeignResident', helpKey: 'h.isForeignResident' },
  { name: 'owners.#.hasSpouse', kind: 'checkbox', labelKey: 'f.owner.hasSpouse' },
  { name: 'owners.#.spouseIncome', kind: 'number', labelKey: 'f.owner.spouseIncome' }, // shown only when the owner has a spouse (see visibleFields)
  { name: 'owners.#.dependantChildren', kind: 'number', labelKey: 'f.owner.dependantChildren' },
];

export const STEPS: StepSpec[] = [
  { id: 'address', titleKey: 'step.address', fields: [
    { name: 'address.line', kind: 'text', labelKey: 'f.address.line' },
    { name: 'address.suburb', kind: 'text', labelKey: 'f.address.suburb' },
    { name: 'address.state', kind: 'select', labelKey: 'f.address.state', options: AU_STATES.map((s) => ({ value: s, label: s })) },
    { name: 'address.postcode', kind: 'text', labelKey: 'f.address.postcode', helpKey: 'h.address.postcode' },
  ] },
  { id: 'property', titleKey: 'step.property', fields: [
    { name: 'propertyType', kind: 'select', labelKey: 'f.propertyType', options: opt('propertyType', PROPERTY_TYPES) },
    num('purchasePrice'),
    num('landValue', { helpKey: 'h.landValue', show: (d) => type(d) === 'house_on_land' }),
    num('constructionCost', { helpKey: 'h.constructionCost', show: (d) => type(d) === 'house_on_land' }),
    { name: 'usage', kind: 'select', labelKey: 'f.usage', options: opt('opt.usage', ['investment', 'owner_occupier']), show: (d) => type(d) !== 'land' },
    num('constructionYear', { show: (d) => type(d) !== 'land', hiddenValue: 2000 }),
    { name: 'isBrandNew', kind: 'checkbox', labelKey: 'f.isBrandNew', show: (d) => type(d) !== 'land' },
  ] },
  { id: 'upfront', titleKey: 'step.upfront', fields: [num('stampDuty', { helpKey: 'h.stampDuty' })] },
  { id: 'running', titleKey: 'step.running', fields: [
    num('councilPerQuarter', { helpKey: 'h.councilPerQuarter', blankIsError: true }),
    num('waterPerQuarter', { helpKey: 'h.waterPerQuarter', blankIsError: true }),
    num('strataPerQuarter', { helpKey: 'h.strataPerQuarter', show: (d) => type(d) === 'apartment' || type(d) === 'commercial' }),
    num('landTax'),
    num('landlordInsurance', { show: isInvestment }),
    num('repairsAndMaintenance', { show: isInvestment }),
    num('propertyManagementFeePercent', { helpKey: 'h.propertyManagementFeePercent', show: isInvestment, hiddenValue: 0 }),
  ] },
  { id: 'rentLoan', titleKey: 'step.rentLoan', fields: [
    num('weeklyRent', { show: isInvestment, hiddenValue: 0 }),
    num('occupancyWeeks', { show: isInvestment, hiddenValue: 50 }),
    num('loanAmount'),
    num('interestRate'),
    { name: 'loanType', kind: 'select', labelKey: 'f.loanType', options: opt('opt.loanType', ['interest_only', 'principal_and_interest']) },
    num('loanTermYears'),
  ] },
  { id: 'depreciation', titleKey: 'step.depreciation', fields: [
    { name: 'depMode', kind: 'select', labelKey: 'f.depMode', helpKey: 'h.depMode', noteKey: 'note.depProvisional', show: isInvestment, options: [
      { value: 'estimate', labelKey: 'opt.depMode.estimate' }, { value: 'manual', labelKey: 'opt.depMode.manual' }, { value: 'report', labelKey: 'opt.depMode.report', disabled: true }] },
    num('manualDiv40', { helpKey: 'h.manualDiv40', show: (d) => isInvestment(d) && d.depMode === 'manual' }),
    num('manualDiv43', { helpKey: 'h.manualDiv43', show: (d) => isInvestment(d) && d.depMode === 'manual' }),
  ] },
  { id: 'owners', titleKey: 'step.owners', fields: ownerFields, repeat: 'owners' },
  { id: 'review', titleKey: 'step.review', fields: [] },
];

export const ownerCount = (d: Draft): number => { let n = 0; while (`owners.${n}.name` in d) n++; return n; };
const ownerDefaults = (i: number, pct: string): Draft => ({
  [`owners.${i}.name`]: '', [`owners.${i}.ownershipPercentage`]: pct, [`owners.${i}.annualTaxableIncome`]: '',
  [`owners.${i}.hasPrivateHealthInsurance`]: false, [`owners.${i}.isForeignResident`]: false, [`owners.${i}.hasSpouse`]: false, [`owners.${i}.spouseIncome`]: '', [`owners.${i}.dependantChildren`]: '',
});

export function initialDraft(locale: Locale): Draft {
  return {
    locale, taxYear: '2026-27', 'address.line': '', 'address.suburb': '', 'address.state': '', 'address.postcode': '',
    propertyType: 'house', purchasePrice: '', landValue: '', constructionCost: '', usage: 'investment', constructionYear: '', isBrandNew: false,
    stampDuty: '', councilPerQuarter: '450', waterPerQuarter: '300', strataPerQuarter: '', landTax: '', landlordInsurance: '', repairsAndMaintenance: '', propertyManagementFeePercent: '',
    weeklyRent: '', occupancyWeeks: '50', loanAmount: '', interestRate: '', loanType: 'principal_and_interest', loanTermYears: '30',
    depMode: 'estimate', manualDiv40: '', manualDiv43: '', ...ownerDefaults(0, '100'),
  };
}

export function setField(d: Draft, name: string, value: string | boolean): Draft {
  const next = { ...d, [name]: value };
  if (name === 'propertyType') {
    // Prefill the strata default for the new type, unless the user typed their own amount.
    const prev = String(defaultStrataPerQuarter(d.propertyType as PropertyType) || '');
    if (d.strataPerQuarter === '' || d.strataPerQuarter === prev) next.strataPerQuarter = String(defaultStrataPerQuarter(value as PropertyType) || '');
  }
  if (name === 'address.postcode' && typeof value === 'string') {
    const state = stateFromPostcode(value.trim());
    if (state) next['address.state'] = state;
  }
  return next;
}

export function addOwner(d: Draft): Draft {
  const n = ownerCount(d) + 1;
  if (n > 6) return d;
  const base = Math.floor(10000 / n) / 100;
  const last = Math.round((100 - base * (n - 1)) * 100) / 100;
  const next: Draft = { ...d, ...ownerDefaults(n - 1, String(last)) };
  for (let i = 0; i < n - 1; i++) next[`owners.${i}.ownershipPercentage`] = String(base);
  return next;
}

export function removeOwner(d: Draft, index: number): Draft {
  const n = ownerCount(d);
  if (n <= 1) return d;
  const next: Draft = {};
  for (const [k, v] of Object.entries(d)) if (!k.startsWith('owners.')) next[k] = v;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i === index) continue;
    for (const f of ownerFields) next[f.name.replace('#', String(j))] = d[f.name.replace('#', String(i))] ?? '';
    j++;
  }
  return next;
}

export function visibleFields(step: StepSpec, d: Draft): FieldSpec[] {
  if (step.repeat === 'owners') {
    const out: FieldSpec[] = [];
    for (let i = 0; i < ownerCount(d); i++)
      for (const f of ownerFields) {
        const name = f.name.replace('#', String(i));
        if (f.name.endsWith('.spouseIncome') && d[`owners.${i}.hasSpouse`] !== true) continue;
        out.push({ ...f, name, show: undefined });
      }
    return out;
  }
  return step.fields.filter((f) => !f.show || f.show(d));
}

function parseNumber(raw: string | boolean | undefined, spec?: FieldSpec): number | null | undefined {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (v === '') return spec?.blankIsError ? null : undefined;
  return Number(v);
}

/** Draft -> the (possibly incomplete) object the WizardState schema validates. */
export function draftToCandidate(d: Draft): Record<string, unknown> {
  const specs = new Map(STEPS.flatMap((s) => (s.repeat ? [] : s.fields)).map((f) => [f.name, f]));
  const shown = (name: string) => { const f = specs.get(name)!; return !f.show || f.show(d); };
  const n = (name: string): number | null | undefined => {
    const f = specs.get(name)!;
    return shown(name) ? parseNumber(d[name], f) : f.hiddenValue;
  };
  const text = (v: string | boolean | undefined) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
  const addr = { line: text(d['address.line']), suburb: text(d['address.suburb']), state: text(d['address.state']), postcode: text(d['address.postcode']) };
  const manual = d.depMode === 'manual' && isInvestment(d);
  const owners = Array.from({ length: ownerCount(d) }, (_, i) => {
    const g = (k: string) => d[`owners.${i}.${k}`];
    const spouse = g('hasSpouse') === true;
    return {
      ownerId: `o${i + 1}`, name: text(g('name')), ownershipPercentage: parseNumber(g('ownershipPercentage')), annualTaxableIncome: parseNumber(g('annualTaxableIncome')),
      hasPrivateHealthInsurance: g('hasPrivateHealthInsurance') === true, isForeignResident: g('isForeignResident') === true, hasSpouse: spouse,
      spouseIncome: spouse ? parseNumber(g('spouseIncome')) : undefined, dependantChildren: parseNumber(g('dependantChildren')),
    };
  });
  const candidate: Record<string, unknown> = {
    locale: d.locale, taxYear: d.taxYear, propertyType: d.propertyType, purchasePrice: n('purchasePrice'), landValue: n('landValue'), constructionCost: n('constructionCost'),
    usage: shown('usage') ? d.usage : 'investment', isBrandNew: shown('isBrandNew') ? d.isBrandNew === true : false, constructionYear: n('constructionYear'), stampDuty: n('stampDuty'),
    councilPerQuarter: n('councilPerQuarter'), waterPerQuarter: n('waterPerQuarter'), strataPerQuarter: shown('strataPerQuarter') ? n('strataPerQuarter') : undefined,
    landTax: n('landTax'), landlordInsurance: n('landlordInsurance'), repairsAndMaintenance: n('repairsAndMaintenance'), propertyManagementFeePercent: n('propertyManagementFeePercent'),
    weeklyRent: n('weeklyRent'), occupancyWeeks: n('occupancyWeeks'), loanAmount: n('loanAmount'), interestRate: n('interestRate'), loanType: d.loanType, loanTermYears: n('loanTermYears'),
    depreciation: manual ? { useAutoEstimate: false, manualDiv40: parseNumber(d.manualDiv40) ?? 0, manualDiv43: parseNumber(d.manualDiv43) ?? 0 } : { useAutoEstimate: true },
    owners,
  };
  if (Object.values(addr).some((v) => v !== undefined)) candidate.address = addr;
  for (const k of Object.keys(candidate)) if (candidate[k] === undefined) delete candidate[k]; // zod treats a missing key and undefined alike, but keep the object tidy
  return candidate;
}

export interface Issue { field: string; key: DictKey }

function allIssues(d: Draft): Issue[] {
  const c = draftToCandidate(d);
  const out: Issue[] = [];
  const parsed = WizardStateSchema.safeParse(c);
  if (!parsed.success)
    for (const i of parsed.error.issues) {
      let field = i.path.join('.');
      if (field.startsWith('depreciation')) field = 'depMode';
      const code = (i as { params?: { code?: string } }).params?.code;
      let key: DictKey;
      if (code) key = `error.${code}` as DictKey;
      else if (i.code === 'invalid_type') {
        const v = i.path.reduce<unknown>((acc, p) => (acc as Record<PropertyKey, unknown> | undefined)?.[p], c);
        key = v === undefined || v === null ? 'error.required' : 'error.invalid';
      } else if (i.code === 'too_small' || i.code === 'too_big') key = 'error.range';
      else key = 'error.invalid';
      out.push({ field, key });
    }
  // Cross-field rules run on partial data too (zod skips refinements while other fields are still invalid).
  const rules = wizardRuleIssues({ propertyType: c.propertyType as PropertyType, purchasePrice: c.purchasePrice as number | undefined, landValue: c.landValue as number | undefined, loanAmount: c.loanAmount as number | undefined, owners: (c.owners as { ownershipPercentage?: number }[]).map((o) => ({ ownershipPercentage: typeof o.ownershipPercentage === 'number' ? o.ownershipPercentage : undefined })) });
  for (const r of rules) if (!out.some((o) => o.field === r.path && o.key === `error.${r.code}`)) out.push({ field: r.path, key: `error.${r.code}` as DictKey });
  return out;
}

export function stepIssues(d: Draft, stepIndex: number): Issue[] {
  const step = STEPS[stepIndex]!;
  const names = new Set(visibleFields(step, d).map((f) => f.name));
  if (step.repeat === 'owners') names.add('owners');
  if (step.id === 'depreciation') names.add('depMode');
  const seen = new Set<string>();
  return allIssues(d).filter((i) => {
    if (!names.has(i.field)) return false;
    const id = `${i.field}:${i.key}`;
    return seen.has(id) ? false : (seen.add(id), true);
  });
}

export type StateResult = { ok: true; state: WizardState } | { ok: false; issues: Issue[] };
export function draftToState(d: Draft): StateResult {
  const issues = allIssues(d);
  if (issues.length) return { ok: false, issues };
  const parsed = WizardStateSchema.safeParse(draftToCandidate(d));
  return parsed.success ? { ok: true, state: parsed.data } : { ok: false, issues: [] };
}
