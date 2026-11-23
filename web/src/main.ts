// DOM layer of the wizard. All logic lives in draft.ts; every visible string comes from the i18n dictionaries.
import type { CalcResult } from '../../contracts/contracts.ts';
import { LocaleSchema, toCalcRequest } from '../../contracts/wizard.ts';
import type { Locale } from '../../contracts/wizard.ts';
import disclaimers from '../../contracts/disclaimer.json' with { type: 'json' };
import { STEPS, addOwner, draftToState, initialDraft, ownerCount, removeOwner, setField, stepIssues, visibleFields } from './draft.ts';
import type { Draft, FieldSpec, Issue } from './draft.ts';
import { has, t } from './i18n/index.ts';
import { formatAud } from './i18n/format.ts';
import type { DictKey } from './i18n/en.ts';

type Child = Node | string | null | undefined | false;
function h(tag: string, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'value' || k === 'checked') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const app = document.getElementById('app')!;
const langParam = LocaleSchema.safeParse(new URLSearchParams(location.search).get('lang'));
let draft: Draft = initialDraft(langParam.success ? langParam.data : 'en');
let step = 0;
let issues: Issue[] = [];
let result: { status: 'idle' | 'loading' | 'done' | 'error'; data?: CalcResult; errors?: string[] } = { status: 'idle' };
const loc = (): Locale => draft.locale as Locale;
const tr = (key: DictKey, vars?: Record<string, string | number>) => t(key, loc(), vars);

function fieldView(f: FieldSpec): HTMLElement {
  const err = issues.find((i) => i.field === f.name);
  const id = `f-${f.name}`;
  const label = h('span', {}, tr(f.labelKey));
  let input: HTMLElement;
  if (f.kind === 'select')
    input = h('select', { id, name: f.name, 'aria-invalid': !!err, onchange: (e: Event) => { draft = setField(draft, f.name, (e.target as HTMLSelectElement).value); render(); } },
      f.kind === 'select' && f.name.startsWith('address') ? h('option', { value: '' }, tr('opt.select')) : null,
      ...(f.options ?? []).map((o) => h('option', { value: o.value, selected: draft[f.name] === o.value, disabled: o.disabled }, o.label ?? tr(o.labelKey!))));
  else if (f.kind === 'checkbox')
    input = h('input', { id, name: f.name, type: 'checkbox', checked: draft[f.name] === true, onchange: (e: Event) => { draft = setField(draft, f.name, (e.target as HTMLInputElement).checked); render(); } });
  else
    input = h('input', { id, name: f.name, type: f.kind === 'number' ? 'number' : 'text', ...(f.kind === 'number' && { step: 'any', min: '0', inputmode: 'decimal' }), value: String(draft[f.name] ?? ''), 'aria-invalid': !!err, oninput: (e: Event) => { draft = setField(draft, f.name, (e.target as HTMLInputElement).value); }, ...(f.name === 'address.postcode' && { onchange: () => render() }) });
  return h('label', { class: f.kind === 'checkbox' ? 'field check' : 'field' }, ...(f.kind === 'checkbox' ? [input, label] : [label, input]),
    f.helpKey && h('div', { class: 'help' }, tr(f.helpKey)), f.noteKey && h('div', { class: 'note' }, tr(f.noteKey)), err && h('div', { class: 'error', role: 'alert' }, tr(err.key)));
}

function displayValue(f: FieldSpec): string {
  const v = draft[f.name];
  if (f.kind === 'checkbox') return v === true ? '✓' : '–';
  if (f.kind === 'select') { const o = f.options?.find((x) => x.value === v); return o ? (o.label ?? tr(o.labelKey!)) : String(v ?? ''); }
  return String(v ?? '') || '–';
}

function money(n: number): string { return formatAud(n, loc(), 0); }
const cls = (n: number) => (n < 0 ? 'neg' : n > 0 ? 'pos' : '');
const row = (label: string, ...cells: Child[]) => h('tr', {}, h('td', {}, label), ...cells.map((c) => h('td', {}, c)));

function resultView(): HTMLElement {
  if (result.status === 'loading') return h('p', {}, tr('r.calculating'));
  if (result.status === 'error') return h('div', { class: 'warn', role: 'alert' }, tr('r.serverError'), ...(result.errors ?? []).map((e) => h('div', {}, e)));
  if (result.status !== 'done' || !result.data) return h('span');
  const r = result.data;
  const disc = disclaimers[loc()];
  return h('div', {},
    h('h3', {}, tr('r.upfront')),
    h('table', {}, row(tr('r.deposit'), money(r.upfront.deposit)), row(tr('r.stampDuty'), money(r.upfront.stampDuty)), row(tr('r.totalUpfront'), money(r.upfront.total))),
    h('h3', {}, tr('r.property')),
    h('table', {}, row(tr('r.grossRent'), money(r.property.grossAnnualRent)), row(tr('r.opex'), money(r.property.operatingExpenses)), row(tr('r.loanPayments'), money(r.property.annualLoanPayments)),
      row(tr('r.interest'), money(r.property.annualLoanInterest)), row(tr('r.div40'), money(r.property.div40)), row(tr('r.div43'), money(r.property.div43)),
      row(tr('r.grossYield'), `${r.combined.grossRentalYieldPercent}%`), row(tr('r.netYield'), `${r.combined.netRentalYieldPercent}%`)),
    h('h3', {}, tr('r.owners')),
    h('table', {}, h('tr', {}, h('th', {}, ''), ...r.owners.map((o) => h('th', {}, `${o.name} (${o.ownershipPercentage}%)`))),
      h('tr', {}, h('td', {}, tr('r.preTax')), ...r.owners.map((o) => h('td', { class: cls(o.preTaxCashFlow) }, money(o.preTaxCashFlow)))),
      h('tr', {}, h('td', {}, tr('r.netRental')), ...r.owners.map((o) => h('td', { class: cls(o.netRentalPosition) }, money(o.netRentalPosition)))),
      h('tr', {}, h('td', {}, tr('r.taxSaving')), ...r.owners.map((o) => h('td', { class: cls(o.taxSaving) }, money(o.taxSaving)))),
      h('tr', {}, h('td', {}, tr('r.afterTaxWeekly')), ...r.owners.map((o) => h('td', { class: cls(o.afterTaxCashFlowWeekly) }, formatAud(o.afterTaxCashFlowWeekly, loc()))))),
    h('p', {}, h('strong', {}, `${tr('r.outOfPocket')}: `), formatAud(r.combined.weeklyOutOfPocketCost, loc())),
    h('h3', {}, tr('r.assumptions')),
    h('ul', { class: 'assume' }, ...r.meta.assumptions.map((a) => h('li', {}, has(`assumption.${a.code}`) ? tr(`assumption.${a.code}` as DictKey) : a.message))),
    h('button', { type: 'button', id: 'print', class: 'ghost', onclick: () => window.print() }, tr('nav.print')),
    h('div', { class: 'disc' }, h('strong', {}, `${tr('r.disclaimer')} - ${disc.status}`), h('br'), disc.text));
}

async function calculate(): Promise<void> {
  const s = draftToState(draft);
  if (!s.ok) { issues = s.issues; return render(); }
  result = { status: 'loading' };
  render();
  try {
    const res = await fetch('/m/au-tax/calc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toCalcRequest(s.state)) });
    const json = await res.json();
    if (res.ok) result = { status: 'done', data: json as CalcResult };
    else result = { status: 'error', errors: ((json.issues ?? []) as { code?: string; message: string }[]).map((i) => (i.code && has(`error.${i.code}`) ? tr(`error.${i.code}` as DictKey) : i.message)) };
  } catch {
    result = { status: 'error' };
  }
  render();
}

function go(to: number): void {
  step = to;
  issues = [];
  render();
}

function next(): void {
  issues = stepIssues(draft, step);
  if (issues.length) return render();
  go(step + 1);
}

function render(): void {
  document.documentElement.lang = loc();
  document.title = tr('app.title');
  const spec = STEPS[step]!;
  const body = h('div', { class: 'card' }, h('h2', {}, tr(spec.titleKey)));
  if (spec.id === 'review') {
    body.append(h('h3', {}, tr('r.summary')));
    body.append(h('table', {}, ...STEPS.slice(0, -1).flatMap((st) => visibleFields(st, draft).map((f) => row(tr(f.labelKey), displayValue(f))))));
    body.append(h('button', { type: 'button', id: 'calculate', onclick: () => void calculate() }, tr('nav.calculate')), resultView());
  } else if (spec.repeat === 'owners') {
    const n = ownerCount(draft);
    for (let i = 0; i < n; i++) {
      const fields = visibleFields(spec, draft).filter((f) => f.name.startsWith(`owners.${i}.`));
      body.append(h('div', { class: 'owner' }, ...fields.map(fieldView), n > 1 && h('button', { type: 'button', class: 'ghost', onclick: () => { draft = removeOwner(draft, i); render(); } }, tr('nav.removeOwner'))));
    }
    const own = issues.find((i) => i.field === 'owners');
    if (own) body.append(h('div', { class: 'error', role: 'alert' }, tr(own.key)));
    if (n < 6) body.append(h('button', { type: 'button', class: 'ghost', onclick: () => { draft = addOwner(draft); render(); } }, tr('nav.addOwner')));
  } else body.append(...visibleFields(spec, draft).map(fieldView));

  const nav = h('div', { class: 'nav' },
    step > 0 ? h('button', { type: 'button', class: 'ghost', id: 'back', onclick: () => go(step - 1) }, tr('nav.back')) : h('span'),
    step < STEPS.length - 1 ? h('button', { type: 'button', id: 'next', onclick: next }, tr('nav.next')) : h('span'));

  const langSelect = h('select', { id: 'lang', 'aria-label': tr('app.lang'), onchange: (e: Event) => {
    draft = setField(draft, 'locale', (e.target as HTMLSelectElement).value);
    const url = new URL(location.href); url.searchParams.set('lang', loc()); history.replaceState(null, '', url);
    render();
  } }, h('option', { value: 'en', selected: loc() === 'en' }, 'English'), h('option', { value: 'es', selected: loc() === 'es' }, 'Español'));

  app.replaceChildren(
    h('header', {}, h('h1', {}, tr('app.title')), langSelect),
    h('div', { class: 'warn' }, tr('app.demo')),
    h('ol', { class: 'steps' }, ...STEPS.map((s, i) => h('li', { class: i === step ? 'on' : i < step ? 'done' : '', ...(i === step && { 'aria-current': 'step' }) }, tr(s.titleKey)))),
    h('p', { class: 'help' }, tr('nav.progress', { n: step + 1, total: STEPS.length })),
    body, nav);
}

render();
