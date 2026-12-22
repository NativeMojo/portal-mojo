// verify:billing — the billing models, hooks and mock (#14841).
//
//   npm run verify:billing             against the built-in mock
//   npm run verify:billing -- --live   the same journey against a local django-mojo
//
// The live run needs BILLING_LIVE_API (localhost or 127.0.0.1 only), _USER,
// _PASSWORD and _GROUP (a group's id). The user needs view_billing,
// manage_billing, record_payments and configure_billing, held globally. Billing
// rows cannot be deleted: use a throwaway database. Each run makes its own
// issuer and sets it inactive at the end, so it can be repeated.
//
// REPLIES says what every reply holds, by the server task that adds it. The mock
// must hold all of it, the live server exactly what LANDED names. A server task
// that changes a reply adds its number to LANDED and its steps to `journey`.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const LIVE = process.argv.includes('--live');
/** Server tasks that exist and that `journey` checks. */
const LANDED = ['14829'];
const landed = (task) => !LIVE || LANDED.includes(String(task));

const env = (name) => process.env[`BILLING_LIVE_${name}`] || assert.fail(`--live needs BILLING_LIVE_${name}`);
if (LIVE) {
    const { protocol, hostname, origin } = new URL(env('API'));
    assert(/^https?:$/.test(protocol) && ['localhost', '127.0.0.1'].includes(hostname), '--live only talks to localhost or 127.0.0.1');
    process.env.VITE_MOJO_API = origin;
} else delete process.env.VITE_MOJO_API;

// n number, s text, b true or false, o object, a list, d YYYY-MM-DD, t time. `?` may be null.
const KINDS = {
    n: Number.isFinite, s: (v) => typeof v === 'string', b: (v) => typeof v === 'boolean', a: Array.isArray,
    o: (v) => v != null && typeof v === 'object' && !Array.isArray(v), d: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
    t: (v) => Number.isFinite(v) || (typeof v === 'string' && !Number.isNaN(Date.parse(v))),
};
const ACCOUNT = 'id:n uuid:s revision:n issuer_id:n group_id:n? user_id:n? name:s email:s currency:s mode:s terms_days:n? po_number:s credit_amount:n';
const INVOICE = {
    14829: 'id:n uuid:s revision:n created:t mode:s currency:s state:s number:s? subtotal_amount:n total_amount:n balance_amount:n written_off_amount:n '
        + 'issued_on:d? due_on:d? reference:s po_number:s status:s paid_amount:n account:o',
    14830: 'discount_amount:n shipping_amount:n credited_amount:n', 14831: 'pending_amount:n', 14832: 'tax_amount:n tax_status:s', 14833: 'disputed:b',
    14834: 'kind:s period_start:d? period_end:d?',
};
const PAYMENT = {
    14829: 'id:n uuid:s revision:n created:t method_kind:s amount:n unused_amount:n currency:s state:s reference:s received_on:d hold_until:t? account:o',
    14831: 'attempt_id:n? provider_ref:s', 14833: 'returned_amount:n fee_amount:n? net_amount:n? payout_id:n?',
};
const MY_INVOICE = {
    14829: 'uuid:s number:s mode:s currency:s total_amount:n balance_amount:n issued_on:d due_on:d revision:n status:s', 14833: 'disputed:b',
};
const more = (base, extra) => {
    const all = { ...base };
    for (const [task, keys] of Object.entries(extra)) all[task] = [all[task], keys].filter(Boolean).join(' ');
    return all;
};
const DISCOUNT = 'id:n revision:n created:t name:s percent_bps:n? fixed_amount:n? covers:a starts_on:d? ends_on:d? next_invoice_only:b used_on_id:n? reason:s is_active:b';
const PENDING = 'id:n revision:n created:t description:s quantity:n unit_amount:n tax_category:s reason:s line_id:n? is_active:b';
const SHIPPING = 'id:n revision:n created:t slug:s name:s speed:s currency:s rule:s amount:n unit_amount:n free_over_amount:n? min_days:n? max_days:n? regions:a is_active:b';
const NOTE = 'id:n uuid:s account_id:n invoice_id:n mode:s currency:s number:s total_amount:n issued_on:d';
const APPROVAL = 'id:n revision:n created:t status:s kind:s account_id:n? invoice_id:n? payment_id:n? amount:n? currency:s reason:s expires_at:t requested_by_id:n? decided_by_id:n? decided_at:t?';
const REPLIES = {
    'issuer ref': { 14829: 'id:n slug:s legal_name:s' },
    'issuer list': { 14829: 'id:n slug:s legal_name:s is_active:b revision:n created:t' },
    issuer: {
        14829: 'id:n created:t modified:t revision:n slug:s legal_name:s address:o email:s timezone:s currency:s invoice_prefix:s credit_prefix:s terms_days:n '
            + 'payment_instructions:s is_active:b',
        14830: 'second_approval_amount:n?', 14831: 'return_origins:a', 14832: 'trading_name:s phone:s logo:s? footer:s tax_ids:a',
        14833: 'card_max_amount:n? ach_hold_days:n', 14834: 'autopay_max_amount:n? upgrade_when:s change_timing:s reminder_days:a',
    },
    'account ref': { 14829: ACCOUNT },
    'account list': { 14829: `${ACCOUNT} created:t` },
    account: {
        14829: 'id:n uuid:s revision:n created:t modified:t group:n? user:n? name:s email:s extra_emails:a billing_address:o currency:s mode:s terms_days:n? '
            + 'po_number:s internal_notes:s credit_amount:n issuer:o',
        14830: 'shipping_address:o', 14831: 'default_payment_method:n?', 14832: 'contact_name:s phone:s tax_ids:a',
        14834: 'status:s on_hold:b hold_reason:s customer_can_change_plan:b customer_can_cancel:b autopay:b autopay_max_amount:n?',
    },
    'invoice list': more(INVOICE, { 14829: 'account_id:n issuer_id:n' }),
    invoice: more(INVOICE, {
        14829: 'modified:t bill_to:o issued_by_profile:o customer_note:s internal_notes:s payment_instructions:s issuer:o lines:a allocations:a',
        14830: 'ship_to:o discounts:a shipping:o credit_notes:a', 14834: 'autopay_state:s autopay_reason:s rebill_allowed:b',
    }),
    line: {
        14829: 'id:n position:n description:s quantity:n unit_amount:n net_amount:n detail:o',
        14830: 'kind:s list_amount:n discount_amount:n waived_amount:n discounts:a tax_category:s', 14832: 'tax_amount:n taxes:a zero_tax_reason:s',
        14834: 'period_start:d? period_end:d?',
    },
    allocation: { 14829: 'id:n created:t payment_id:n invoice_id:n amount:n kind:s' },
    'payment list': more(PAYMENT, { 14829: 'account_id:n' }),
    payment: more(PAYMENT, { 14829: 'modified:t allocations:a' }),
    'event list': { 14829: 'id:n uuid:s created:t issuer_id:n account_id:n? invoice_id:n? payment_id:n? kind:s user_id:n? reason:s' },
    event: { 14829: 'id:n uuid:s created:t modified:t account:n? invoice:n? payment:n? kind:s user:n? actor:o reason:s data:o issuer:o' },
    'my account': { 14829: 'uuid:s name:s mode:s currency:s credit_amount:n', 14834: 'can:o autopay:b autopay_max_amount:n?' },
    'my invoice list': MY_INVOICE,
    'my invoice': more(MY_INVOICE, {
        14829: 'subtotal_amount:n paid_amount:n po_number:s reference:s bill_to:o issuer:o customer_note:s payment_instructions:s lines:a payments:a',
        14830: 'discount_amount:n shipping_amount:n credited_amount:n ship_to:o shipping_name:s credit_notes:a', 14831: 'can_pay_online:b',
        14832: 'tax_amount:n tax_notes:a', 14834: 'needs_approval:b period_start:d? period_end:d?',
    }),
    'my line': {
        14829: 'description:s quantity:n unit_amount:n net_amount:n detail:o', 14830: 'kind:s list_amount:n discount_amount:n waived_amount:n',
        14832: 'tax_amount:n taxes:a zero_tax_reason:s', 14834: 'period_start:d? period_end:d?',
    },
    'my issuer': { 14829: 'name:s address:o email:s timezone:s', 14832: 'tax_ids:a logo:s?' },
    'my payment line': { 14829: 'uuid:s status:s amount:n currency:s method_kind:s received_on:d', 14836: 'last4:s' },
    // Whole records of later tasks.
    'discount list': { 14830: `${DISCOUNT} account_id:n` },
    discount: { 14830: `${DISCOUNT} modified:t account:o` },
    'pending_item list': { 14830: `${PENDING} account_id:n` },
    pending_item: { 14830: `${PENDING} modified:t account:o detail:o` },
    'shipping_option list': { 14830: `${SHIPPING} issuer_id:n` },
    shipping_option: { 14830: `${SHIPPING} modified:t issuer:o description:s tax_category:s` },
    'credit_note list': { 14830: `${NOTE} created:t reason:s` },
    credit_note: { 14830: `${NOTE} created:t modified:t reason:s issuer:o customer_note:s lines:a` },
    'approval ref': {
        14830: 'id:n revision:n status:s kind:s issuer_id:n account_id:n? invoice_id:n? payment_id:n? amount:n? currency:s expires_at:t requested_by_id:n?',
    },
    'approval list': { 14830: `${APPROVAL} issuer_id:n` },
    approval: { 14830: `${APPROVAL} modified:t issuer:o values:o requested_actor:o decided_actor:o decision_reason:s error:s result_id:n?` },
    preview: { 14830: 'currency:s subtotal_amount:n discount_amount:n shipping_amount:n total_amount:n ship_to:o discounts:a shipping:o lines:a' },
    attempt: {
        14831: 'id:n uuid:s revision:n created:t modified:t account_id:n invoice_id:n provider_id:n payment_method:o? amount:n currency:s status:s provider_ref:s '
            + 'failure_code:s expires_at:t',
    },
    provider: {
        14831: 'id:n uuid:s revision:n created:t modified:t issuer:o kind:s mode:s is_active:b account_ref:s has_keys:b capabilities:a webhook_path:s',
    },
    provider_event: { 14831: 'id:n created:t modified:t provider_id:n event_ref:s kind:s object_kind:s object_ref:s status:s error:s' },
    'my method': { 14831: 'uuid:s kind:s brand:s last4:s exp_month:n? exp_year:n? is_default:b needs_action:b' },
    'my payment': { 14831: 'uuid:s status:s amount:n currency:s' },
    tax_exemption: {
        14832: 'id:n revision:n created:t modified:t account_id:n region:s reason:s certificate_number:s certificate_file:n? starts_on:d? expires_on:d? status:s '
            + 'approved_by:n? approved_at:t?',
    },
    refund: { 14833: 'id:n uuid:s created:t modified:t account_id:n payment_id:n amount:n currency:s reason:s source:s status:s provider_ref:s' },
    dispute: {
        14833: 'id:n uuid:s created:t modified:t account_id:n payment_id:n amount:n fee_amount:n currency:s reason:s status:s provider_ref:s evidence_due_at:t? '
            + 'opened_at:t closed_at:t?',
    },
    payout: { 14833: 'id:n uuid:s created:t modified:t provider_id:n mode:s amount:n currency:s status:s arrives_on:d provider_ref:s trace_ref:s items:a' },
    plan: {
        14834: 'id:n uuid:s revision:n created:t modified:t issuer:o slug:s family:s name:s description:s interval:s tax_category:s is_public:b is_active:b '
            + 'metadata:o prices:a',
    },
    subscription: {
        14834: 'id:n uuid:s revision:n created:t modified:t account_id:n plan:o quantity:n custom_unit_amount:n? unit_amount:n currency:s status:s '
            + 'beneficiary_group:n? starts_on:d period_start:d period_end:d ends_on:d? cancel_at_period_end:b end_reason:s reference:s detail:o scheduled_change:o?',
    },
    'scheduled change': { 14834: 'id:n kind:s plan:o quantity:n effective_on:d status:s invoice_id:n? expires_at:t?' },
    'my subscription': {
        14834: 'uuid:s plan:o quantity:n unit_amount:n currency:s status:s period_start:d period_end:d ends_on:d? scheduled_change:o? revision:n',
    },
    'my overview': { 14834: 'balance_amount:n overdue_amount:n credit_amount:n currency:s next_invoice:o? subscriptions:a' },
    'my covered': { 14834: 'plan:o status:s billed_to:s' },
    notice: { 14836: 'id:n created:t modified:t account_id:n invoice_id:n? subscription_id:n? kind:s recipient:s due_on:d? status:s' },
    accounting: {
        14838: 'id:n revision:n created:t modified:t issuer:o kind:s company_ref:s company_name:s mode:s status:s tax_mode:s clearing_account:s fee_account:s '
            + 'default_income_account:s deferred_account:s code_map:o closed_through:d?',
    },
    accounting_link: {
        14838: 'id:n created:t modified:t connection_id:n source_kind:s source_id:n remote_kind:s remote_ref:s status:s error:s sent_at:t?',
    },
};
/** The reply holds exactly these keys, each of its kind. */
function shaped(name, row) {
    const keys = Object.entries(REPLIES[name]).filter(([task]) => landed(task)).flatMap(([, list]) => list.split(' ')).map((key) => key.split(':'));
    assert.deepEqual(Object.keys(row ?? {}).sort(), keys.map(([key]) => key).sort(), `${name}: the reply must hold exactly these keys`);
    for (const [key, kind] of keys) {
        if (kind.endsWith('?') && row[key] === null) continue;
        assert(KINDS[kind[0]](row[key]), `${name}.${key} must be ${kind}, got ${JSON.stringify(row[key])}`);
    }
    return row;
}

const dom = new JSDOM('<!doctype html>', { url: 'http://localhost/' });
for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Event', 'CustomEvent', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// The mock keeps no bodies, so a transform puts a recorder in front of it. It
// can also lose one reply after the work was done.
const SRC = '/packages/portal-mojo/src';
const wire = globalThis.__billing = { calls: [], lose: false };
const recorder = `export * from '${SRC}/client/mock.ts'; import { mockFetch as real } from '${SRC}/client/mock.ts';
export const mockFetch = async (path, opts) => {
    const wire = globalThis.__billing;
    if (path.startsWith('/api/billing/')) wire.calls.push({ method: opts.method ?? 'GET', path, params: opts.params, body: structuredClone(opts.body) });
    const reply = await real(path, opts);
    if (wire.lose && opts.method === 'POST') { wire.lose = false; throw new TypeError('Failed to fetch'); }
    return reply;
};`;
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, plugins: [{
    name: 'billing-recorder', enforce: 'pre',
    resolveId: (id) => id === '/__billing_mock.ts' ? id : null,
    load: (id) => id === '/__billing_mock.ts' ? recorder : null,
    transform: (source, id) => id.endsWith('/client/client.ts') ? source.replaceAll("import('./mock')", "import('/__billing_mock.ts')") : undefined,
}] });
const load = (path) => server.ssrLoadModule(`${SRC}/${path}`);
const loaded = () => [...server.moduleGraph.idToModuleMap.values()].filter((mod) => mod.ssrModule).map((mod) => mod.id);

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const originalError = console.error;

/** Mount one hook. `view.now` is what it returned last. */
async function mount(hook) {
    const view = {};
    const Probe = () => { view.now = hook(); return null; };
    const root = createRoot(document.createElement('div'));
    await React.act(async () => root.render(React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe))));
    view.close = async () => React.act(async () => root.unmount());
    return view;
}
const run = async (work) => React.act(async () => { const out = await work(); await new Promise((resolve) => setTimeout(resolve, 0)); return out; });
/** Mount a mutation hook, call it once and unmount it. */
async function write(hook, vars) {
    const view = await mount(hook);
    try { return await run(() => view.now.mutateAsync(vars)); } finally { await view.close(); }
}
/** Mount a query hook and wait for its answer. */
async function read(hook, until = (query) => !query.isFetching) {
    const view = await mount(hook);
    try {
        for (let tries = 0; tries < 500 && !until(view.now); tries += 1) await run(() => new Promise((resolve) => setTimeout(resolve, 20)));
        if (view.now.error) throw view.now.error;
        assert(until(view.now), 'the query did not answer in time');
        return view.now.data;
    } finally { await view.close(); }
}

let client, billing, admin, mock;
/** The live USD account of the signed-in person's group, and one issued invoice of it. */
let mainAccount, mainInvoice;
/** The call is refused with this status and this billing reason (null: none). */
async function refused(work, status, code, what) {
    let error = null;
    try { await work(); } catch (caught) { error = caught; }
    assert(error instanceof client.MojoError, `${what}: must be refused, got ${error ?? 'an answer'}`);
    assert.deepEqual([error.status, billing.billingErrorCode(error)], [status, code], `${what}: ${error.message}`);
    return error;
}
const action = (model, name, row, values) => write(() => billing.useBillingAction(model, name), { row, values });
const create = (model, values, account) => write(() => billing.useBillingCreate(model), { values, account });
const edit = (model, row, changes) => write(() => billing.useBillingEdit(model), { row, changes });
const save = (model, changes) => write(() => model.useSave(), { id: null, changes });
const my = (name, vars = {}) => write(() => billing.useMyBillingAction(name), vars);
const one = (model, id) => { qc.removeQueries({ queryKey: model.keys.one(id) }); return read(() => model.useOne(id)); };
const list = async (model, params) => { qc.removeQueries({ queryKey: model.keys.root }); return (await read(() => model.useList(params))).rows; };
const today = (days = 0) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const has = (row, values, what) => assert.deepEqual(Object.fromEntries(Object.keys(values).map((key) => [key, row[key]])), values, what);

const done = [];
const part = async (name, work) => { await work(); done.push(name); };

// ── The journey: the same steps, mocked and live ──────────────────────

async function journey(group, me) {
    const { IssuerModel, BillingAccountModel, InvoiceModel, PaymentModel, BillingEventModel } = admin;
    const slug = `verify-${Date.now().toString(36)}`;
    const issuer = shaped('issuer', await save(IssuerModel, { slug, legal_name: 'Verify Billing Ltd', payment_instructions: 'Bank transfer' }));
    has(issuer, { revision: 1, currency: 'USD', timezone: 'UTC', invoice_prefix: 'INV-', terms_days: 30, is_active: true }, 'a new issuer has the defaults');
    await refused(() => save(IssuerModel, { slug, legal_name: 'Again' }), 409, 'already_exists', 'the same slug again');

    const payer = { issuer: slug, name: 'Verify Group', email: 'pay@example.com', po_number: 'PO-7' };
    let account = shaped('account', await save(BillingAccountModel, { ...payer, group }));
    has(account, { revision: 1, group, user: null, credit_amount: 0, currency: 'USD', mode: 'live' }, 'a new account');
    shaped('issuer ref', account.issuer);
    await refused(() => save(BillingAccountModel, { ...payer, group }), 409, 'already_exists', 'the same payer again');
    await refused(() => save(BillingAccountModel, { ...payer, group, nmae: 'x' }), 400, 'invalid_field', 'a misspelled field');
    const personal = shaped('account', await save(BillingAccountModel, { issuer: slug, name: 'Verify Person', user: me }));
    ({ row: account } = await edit(BillingAccountModel, account, { terms_days: 10 }));
    has(account, { revision: 2, terms_days: 10 }, 'an edit raises the revision');
    await refused(() => edit(BillingAccountModel, { ...account, revision: 1 }, { terms_days: 20 }), 409, 'record_changed', 'an edit from an old revision');

    const draft = async (amount, on = account) => (await create(InvoiceModel, { account: on.id, lines: [{ description: 'Service', quantity: 1, unit_amount: amount }] })).row;
    const issued = async (amount, on) => (await action(InvoiceModel, 'issue', await draft(amount, on))).row;
    let { row: first } = await create(InvoiceModel, { account: account.id, reference: 'JOB-1', lines: [
        { description: 'Hours', quantity: 2.5, unit_amount: 3333, detail: { ticket: 'T-1' } }, { description: 'Part', quantity: 3, unit_amount: 1000 }] });
    shaped('invoice', first);
    first.lines.forEach((line) => shaped('line', line));
    shaped('account ref', first.account);
    // 2.5 x 33.33 is 83.325: halves round up.
    has(first, { revision: 1, status: 'draft', state: 'draft', number: null, total_amount: 11_333, balance_amount: 0, po_number: 'PO-7' }, 'a draft owes nothing');
    await refused(() => create(InvoiceModel, { account: account.id, lines: [] }), 400, 'invalid_field', 'an invoice without lines');
    ({ row: first } = await edit(InvoiceModel, first, { reference: 'JOB-2' }));
    has(first, { revision: 2, reference: 'JOB-2' }, 'a draft can be edited');
    await refused(() => action(InvoiceModel, 'issue', { ...first, revision: 1 }), 409, 'record_changed', 'issuing an old revision');
    await refused(() => action(InvoiceModel, 'issue', first, { due_on: today(-3) }), 400, 'invalid_field', 'a due date in the past');
    await refused(() => action(InvoiceModel, 'issue', first, { due_no: today(3) }), 400, 'invalid_field', 'an unknown value in an action');
    ({ row: first } = await action(InvoiceModel, 'issue', first));
    has(first, { revision: 3, status: 'open', state: 'issued', number: 'INV-00001', balance_amount: 11_333, paid_amount: 0, payment_instructions: 'Bank transfer' }, 'issued');
    assert.equal(Date.parse(first.due_on) - Date.parse(first.issued_on), 10 * 86_400_000, 'the account\'s own terms set the due date');
    has(first.bill_to, { name: 'Verify Group', email: 'pay@example.com' }, 'the customer is copied at issue');
    await refused(() => edit(InvoiceModel, first, { reference: 'JOB-3' }), 409, 'wrong_state', 'editing an issued invoice');
    await refused(() => action(InvoiceModel, 'issue', first), 409, 'wrong_state', 'issuing it again');

    let second = await issued(5000), third = await issued(2000);
    const received = { amount: 15_000, method_kind: 'bank', received_on: today(), reference: 'Wire 1' };
    await refused(() => create(PaymentModel, { ...received, invoices: [{ invoice: first.id, amount: 12_000 }] }, account), 422, 'over_limit', 'paying more than is owed');
    await refused(() => create(PaymentModel, { ...received, invoices: [{ invoice: 999_999_999 }] }, account), 404, 'not_found', 'an invoice of nobody');
    await refused(() => create(PaymentModel, received, { ...account, revision: 1 }), 409, 'record_changed', 'recording from an old revision');
    let { row: payment } = await create(PaymentModel, { ...received, invoices: [{ invoice: first.id }] }, account);
    shaped('payment', payment);
    shaped('allocation', payment.allocations[0]);
    has(payment, { revision: 2, state: 'cleared', unused_amount: 3667, currency: 'USD' }, 'a payment with money left over');
    first = await one(InvoiceModel, first.id);
    has(first, { status: 'paid', paid_amount: 11_333, balance_amount: 0 }, 'the invoice is paid');
    account = await one(BillingAccountModel, account.id);
    has(account, { credit_amount: 3667 }, 'what is left over is credit');

    await refused(() => action(InvoiceModel, 'use_credit', second, { amount: 4000 }), 422, 'over_limit', 'using more than the credit');
    ({ row: second } = await action(InvoiceModel, 'use_credit', second));
    has(second, { status: 'part_paid', paid_amount: 3667, balance_amount: 1333 }, 'paid from credit as far as it goes');
    assert.equal(second.allocations[0].kind, 'credit');
    await refused(() => action(InvoiceModel, 'void', first, { reason: 'Mistake' }), 409, 'wrong_state', 'voiding a paid invoice');

    payment = await one(PaymentModel, payment.id);
    ({ row: payment } = await action(PaymentModel, 'return_payment', payment, { reason: 'Bounced' }));
    has(payment, { state: 'returned', unused_amount: 0 }, 'a returned payment');
    has(await one(InvoiceModel, first.id), { status: 'open', balance_amount: 11_333, paid_amount: 0 }, 'its invoice is open again');
    second = await one(InvoiceModel, second.id);
    has(second, { status: 'open', balance_amount: 5000 }, 'and so is one paid with its credit');
    account = await one(BillingAccountModel, account.id);
    has(account, { credit_amount: 0 }, 'and the credit is gone');

    await refused(() => action(InvoiceModel, 'void', second, {}), 400, 'invalid_field', 'voiding without a reason');
    ({ row: second } = await action(InvoiceModel, 'void', second, { reason: 'Not needed' }));
    has(second, { status: 'void', number: 'INV-00002', balance_amount: 0 }, 'a void invoice keeps its number');
    ({ row: third } = await action(InvoiceModel, 'write_off', third, { reason: 'Too old' }));
    has(third, { status: 'written_off', written_off_amount: 2000, balance_amount: 0, paid_amount: 0 }, 'written off, never paid');

    const invoices = await list(InvoiceModel, { account: account.id, sort: 'id' });
    invoices.forEach((row) => shaped('invoice list', row));
    assert.deepEqual(invoices.map((row) => row.status), ['open', 'void', 'written_off'], 'the invoices of one account');
    assert.deepEqual((await list(InvoiceModel, { account: account.id, state: 'issued', balance_amount__gt: 0 })).map((row) => row.id), [first.id], 'what is owed');
    shaped('payment list', (await list(PaymentModel, { account: account.id }))[0]);
    (await list(BillingAccountModel, { issuer: issuer.id })).forEach((row) => shaped('account list', row));
    shaped('issuer list', (await list(IssuerModel, { slug }))[0]);
    const events = await list(BillingEventModel, { account: account.id, sort: 'id', size: 100 });
    events.forEach((row) => shaped('event list', row));
    assert.deepEqual(new Set(events.map((row) => row.kind)), new Set(['account.created', 'account.updated', 'invoice.created', 'invoice.updated', 'invoice.issued',
        'payment.cleared', 'invoice.credit_used', 'payment.returned', 'invoice.voided', 'invoice.written_off',
        ...(LIVE && landed(14831) ? ['invoice.paid', 'invoice.reopened'] : [])]), 'every change is in the history');
    has(shaped('event', await one(BillingEventModel, events.at(-1).id)), { account: account.id, invoice: third.id, reason: 'Too old' }, 'one event');

    // What the person sees of their own account.
    const bill = await issued(9900, personal);
    await create(PaymentModel, { ...received, amount: 4900, invoices: [{ invoice: bill.id }] }, await one(BillingAccountModel, personal.id));
    const hidden = await draft(100, personal);
    const accounts = await read(() => billing.useMyAccounts());
    accounts.rows.forEach((row) => shaped('my account', row));
    assert(accounts.rows.some((row) => row.uuid === personal.uuid), 'my/accounts holds the personal account');
    const bills = await read(() => billing.useMyInvoices({ account: personal.uuid }));
    has(bills, { count: 1, start: 0, size: 10 }, 'one page of my invoices, without the draft');
    has(shaped('my invoice list', bills.rows[0]), { uuid: bill.uuid, status: 'part_paid', balance_amount: 5000 }, 'my invoice in a list');
    const mine = shaped('my invoice', await read(() => billing.useMyInvoice(bill.uuid)));
    shaped('my line', mine.lines[0]);
    shaped('my issuer', mine.issuer);
    has(shaped('my payment line', mine.payments[0]), { status: 'cleared', amount: 4900, method_kind: 'bank' }, 'what was paid on it');
    for (const uuid of [hidden.uuid, '0'.repeat(32)]) {
        await refused(() => read(() => billing.useMyInvoice(uuid)), 404, 'not_found', 'a draft and an unknown invoice');
    }

    if (landed(14830)) await pricing(account, slug);
    await edit(IssuerModel, await one(IssuerModel, issuer.id), { is_active: false });
}

/** #14830: a draft that changes, credit notes, discounts and waiting charges. */
async function pricing(account, slug) {
    const { InvoiceModel, DiscountModel, PendingItemModel, ShippingOptionModel, CreditNoteModel } = admin;
    const option = shaped('shipping_option', await save(ShippingOptionModel, { issuer: slug, slug: 'ground', name: 'Ground', amount: 1500, free_over_amount: 10_000 }));
    shaped('shipping_option list', (await list(ShippingOptionModel, { slug: option.slug, sort: '-id' }))[0]);
    const lines = [{ description: 'Item', quantity: 1, unit_amount: 12_000 }];
    const body = { account: account.id, lines, shipping: { option: 'ground' }, discounts: [{ name: 'Half', percent_bps: 5000, reason: 'Trial' }] };
    const shown = shaped('preview', await admin.previewInvoice(body));
    has(shown, { subtotal_amount: 12_000, discount_amount: 6000, shipping_amount: 1500, total_amount: 7500 }, 'a preview');
    let { row } = await create(InvoiceModel, body);
    has(row, { total_amount: shown.total_amount, discount_amount: 6000, shipping_amount: 1500 }, 'a draft costs what its preview said');
    ({ row } = await action(InvoiceModel, 'add_line', row, { description: 'Setup', quantity: 1, unit_amount: 2500, reason: 'On site' }));
    has(row, { total_amount: 10_000, revision: 2 }, 'a charge is not discounted unless chosen');
    ({ row } = await action(InvoiceModel, 'add_discount', row, { name: 'Goodwill', fixed_amount: 1000, reason: 'Late' }));
    assert.equal(row.total_amount, 9000);
    ({ row } = await action(InvoiceModel, 'remove_discount', row, { discount: row.discounts[0].key }));
    has(row, { discount_amount: 1000, shipping_amount: 0, total_amount: 13_500 }, 'shipping became free');
    assert.equal(row.lines.at(-1).waived_amount, 1500);
    ({ row } = await action(InvoiceModel, 'remove_line', row, { line: row.lines.find((line) => line.kind === 'charge').id }));
    await refused(() => action(InvoiceModel, 'set_shipping', row, {}), 400, 'invalid_field', 'shipping without an option');
    ({ row } = await action(InvoiceModel, 'set_shipping', row, { option: null }));
    has(row, { total_amount: 11_000, shipping: {} }, 'without the charge and the shipping');
    ({ row } = await action(InvoiceModel, 'issue', row));
    ({ row } = await action(InvoiceModel, 'credit', row, { reason: 'Damaged', lines: [{ line: row.lines[0].id, amount: 4000 }] }));
    has(row, { status: 'open', credited_amount: 4000, balance_amount: 7000 }, 'part credited');
    await refused(() => action(InvoiceModel, 'credit', row, { reason: 'More', lines: [{ line: row.lines[0].id, amount: 7001 }] }), 422, 'over_limit', 'crediting more than is left');
    await refused(() => action(InvoiceModel, 'void', row, { reason: 'x' }), 409, 'wrong_state', 'voiding a credited invoice');
    ({ row } = await action(InvoiceModel, 'credit', row, { reason: 'All of it' }));
    has(row, { status: 'credited', credited_amount: 11_000, balance_amount: 0, paid_amount: 0 }, 'credited in full is not paid');
    shaped('credit_note', await one(CreditNoteModel, row.credit_notes[0].id));
    (await list(CreditNoteModel, { invoice: row.id })).forEach((note) => shaped('credit_note list', note));

    const { row: discount } = await create(DiscountModel, { account: account.id, name: 'Partner', percent_bps: 1000, reason: 'Program' });
    const { row: item } = await create(PendingItemModel, { account: account.id, description: 'Visit', unit_amount: 700, reason: 'Asked for' });
    shaped('discount', discount);
    shaped('pending_item', item);
    ({ row } = await create(InvoiceModel, { account: account.id, lines, include_pending: true }));
    has(row, { subtotal_amount: 12_700, discount_amount: 1200, total_amount: 11_500 }, 'the next invoice takes both');
    const waiting = { account: account.id, is_active: true, line__isnull: true };
    assert.equal((await list(PendingItemModel, waiting)).length, 0, 'the charge is billed');
    await action(InvoiceModel, 'void', row, { reason: 'Again' });
    assert.equal((await list(PendingItemModel, waiting)).length, 1);
    has(shaped('pending_item list', (await list(PendingItemModel, { account: account.id }))[0]), { line_id: null }, 'voiding puts it back');
    has((await action(DiscountModel, 'end', discount, { reason: 'Over' })).row, { is_active: false }, 'a discount ends');
    shaped('discount list', (await list(DiscountModel, { account: account.id }))[0]);
    has((await action(PendingItemModel, 'remove', await one(PendingItemModel, item.id), { reason: 'Free' })).row, { is_active: false }, 'a charge is taken off');
}

// ── What only the mock can show ───────────────────────────────────────

const SHOWCASE = 'showcase.operator@nativemojo.com';
const signIn = async (email) => { client.clearTokens({ silent: true }); await run(() => client.login(email, 'mojo', { remember: false })); qc.clear(); };
const posts = () => wire.calls.filter((call) => call.method === 'POST');
const keyOf = (call, name) => (name ? call.body[name] : call.body).idempotency_key;

async function imports() {
    const requests = [];
    const { fetch } = globalThis;
    globalThis.fetch = async (...args) => { requests.push(args); throw new Error('no request at import'); };
    billing = await load('billing/index.ts');
    const customer = loaded();
    assert.deepEqual(customer.filter((id) => /\/src\/admin\/|mock/.test(id)), [], 'portal-mojo/billing must not load Admin or mock files');
    assert.deepEqual(customer.filter((id) => /\/src\/(client|ui|billing)\/index\.ts/.test(id) && !id.includes('/billing/')), [], 'nor a whole client or ui index');
    admin = await load('admin/public/billing.ts');
    assert.deepEqual(loaded().filter((id) => /\/admin\/(index|registry)\.ts|\/setup\.tsx?|mock/.test(id)), [], 'portal-mojo/admin/billing must not load the Admin index, a setup or a mock');
    const both = Object.keys(admin).filter((name) => name in billing);
    assert.deepEqual(both, [], 'the two entry points share no name');
    assert.deepEqual([requests.length, localStorage.length, sessionStorage.length], [0, 0, 0], 'importing sends and stores nothing');
    globalThis.fetch = fetch;
}

function moneyText() {
    const plain = (...args) => billing.money(...args).replace(/\s/g, ' ');
    for (const [amount, currency, text] of [[3500, 'USD', '$35.00'], [3500, 'JPY', '¥3,500'], [3500, 'KWD', 'KWD 3.500'], [3500, 'HUF', 'HUF 35.00'],
        [-1999, 'USD', '-$19.99'], [0, 'EUR', '€0.00'], [null, 'USD', '—']]) assert.equal(plain(amount, currency), text);
    assert.deepEqual(['USD', 'JPY', 'KWD', 'CLF', 'HUF', 'ZZZ'].map(billing.currencyDecimals), [2, 0, 3, 4, 2, 2]);
}

/** Every example of docs/billing.md, found the way a page finds it. */
async function examples() {
    const invoices = await list(admin.InvoiceModel, { size: 100 });
    for (const status of ['paid', 'part_paid', 'processing', 'overdue', 'open', 'credited', 'written_off', 'void', 'draft']) {
        assert(invoices.some((row) => row.status === status), `an invoice that is ${status}`);
    }
    invoices.forEach((row) => shaped('invoice list', row));
    assert(invoices.some((row) => row.mode === 'test' && row.number.startsWith('TEST-')), 'a test invoice');
    assert(invoices.some((row) => row.currency === 'JPY'), 'an invoice in yen');
    assert(invoices.some((row) => row.credited_amount && row.balance_amount), 'an invoice that is credited in part');
    assert(invoices.some((row) => row.state === 'issued' && row.tax_status === 'pending' && row.tax_amount), 'an invoice that waits for its tax record');
    const books = (row) => row.state !== 'issued' || row.total_amount === row.paid_amount + row.balance_amount + row.written_off_amount + row.credited_amount;
    assert(invoices.every(books), 'every invoice adds up');
    const processing = invoices.find((row) => row.status === 'processing');
    const attempts = await list(admin.PaymentAttemptModel, { invoice: processing.id, status: 'submitted' });
    assert.equal(attempts.length, 1, 'the money on its way is an attempt');
    const payments = await list(admin.PaymentModel, { size: 100 });
    assert(!payments.some((row) => row.attempt_id === attempts[0].id), 'and not a payment yet');
    const returned = payments.find((row) => row.state === 'returned');
    const { allocations } = await one(admin.PaymentModel, returned.id);
    has(await one(admin.InvoiceModel, allocations[0].invoice_id), { status: 'open', paid_amount: 0 }, 'the invoice of a returned payment is open again');
    assert((await list(admin.BillingAccountModel, { credit_amount__gt: 0 })).length, 'an account with credit');
    const untaxed = invoices.find((row) => row.state === 'draft' && row.total_amount === 73_000);
    await refused(() => action(admin.InvoiceModel, 'issue', untaxed), 422, 'tax_unavailable', 'issuing while the tax service is down');
    has(await one(admin.InvoiceModel, untaxed.id), { state: 'draft', revision: untaxed.revision }, 'and nothing was issued');
    const subscription = (await list(admin.SubscriptionModel, {})).find((row) => row.scheduled_change);
    has(shaped('scheduled change', subscription.scheduled_change), { kind: 'downgrade', effective_on: subscription.period_end }, 'a smaller plan at the period end');

    const names = {
        BillingEventModel: 'event', IssuerModel: 'issuer', BillingAccountModel: 'account', PaymentModel: 'payment', DiscountModel: 'discount', PendingItemModel: 'pending_item',
        ShippingOptionModel: 'shipping_option', CreditNoteModel: 'credit_note', ApprovalModel: 'approval', PaymentAttemptModel: 'attempt',
        BillingProviderModel: 'provider', ProviderEventModel: 'provider_event', TaxExemptionModel: 'tax_exemption', RefundModel: 'refund', DisputeModel: 'dispute',
        PayoutModel: 'payout', BillingPlanModel: 'plan', SubscriptionModel: 'subscription', BillingNoticeModel: 'notice',
        AccountingConnectionModel: 'accounting', AccountingLinkModel: 'accounting_link', InvoiceModel: 'invoice',
    };
    assert.deepEqual(Object.keys(names).sort(), Object.keys(admin).filter((name) => name.endsWith('Model')).sort(), 'every model is checked');
    for (const [model, name] of Object.entries(names)) {
        assert.equal(admin[model].endpoint, `/api/billing/${name}`);
        const rows = await list(admin[model], {});
        assert(rows.length, `${name}: at least one example`);
        rows.forEach((row) => shaped(REPLIES[`${name} list`] ? `${name} list` : name, row));
        shaped(name, await one(admin[model], rows[0].id));
    }

    // The customer pages of the same person.
    const accounts = (await read(() => billing.useMyAccounts())).rows;
    assert.deepEqual([...new Set(accounts.map((row) => `${row.mode} ${row.currency}`))].sort(), ['live JPY', 'live USD', 'test USD'], 'my accounts');
    const main = accounts.find((row) => row.credit_amount);
    const states = (await read(() => billing.useMyInvoices({ size: 100 }))).rows.map((row) => row.status);
    assert(states.includes('closed') && !states.includes('written_off') && !states.includes('draft'), 'a customer sees `closed` and no draft');
    const overview = shaped('my overview', await read(() => billing.useMyOverview(main.uuid)));
    assert(overview.overdue_amount > 0 && overview.overdue_amount < overview.balance_amount && overview.next_invoice.date > today(), 'my overview');
    (await read(() => billing.useMySubscriptions(main.uuid))).rows.forEach((row) => shaped('my subscription', row));
    const methods = await read(() => billing.useMyMethods(main.uuid));
    methods.rows.forEach((row) => shaped('my method', row));
    assert(methods.can_save && methods.rows.some((row) => row.is_default));
    shaped('my covered', (await read(() => billing.useMyCovered())).rows[0]);
}

async function requestIds() {
    const { InvoiceModel, PaymentModel, BillingAccountModel } = admin;
    const [account, other] = await list(BillingAccountModel, { currency: 'USD', mode: 'live' });
    const values = { amount: 100, method_kind: 'cash', received_on: today() };
    const form = await mount(() => billing.useBillingCreate(PaymentModel));
    const send = (changes = {}, on = account) => run(() => form.now.mutateAsync({ values: { ...values, ...changes }, account: on }));
    const last = () => keyOf(posts().at(-1));
    wire.calls.length = 0;

    await refused(() => send({ amount: 0 }), 400, 'invalid_field', 'a zero amount');
    const kept = last();
    assert.match(kept, /^[0-9a-f-]{36}$/, 'a request ID is a UUID');
    // The work is done and the reply never arrives.
    wire.lose = true;
    await assert.rejects(() => send(), { message: 'Failed to fetch' });
    assert.equal(last(), kept, 'the ID survives a failure and an edit');
    assert.equal(billing.billingErrorCode(form.now.error), null, 'a network failure has no billing reason');
    await refused(() => send({ amount: 200 }), 409, 'idempotency_conflict', 'an edited amount after a lost reply');
    await refused(() => send({ amount: 200 }), 409, 'idempotency_conflict', 'and a second click');
    assert.equal(last(), kept, 'the ID survives a conflict, so the money is not recorded twice');
    const { row } = await send();
    has(row, { amount: 100, revision: 2 }, 'the same values find the payment that was recorded');
    assert.equal(last(), kept);
    assert.equal((await list(PaymentModel, { account: account.id, method_kind: 'cash' })).length, 1, 'once');

    const fresh = async (id) => one(BillingAccountModel, id);
    // One 440, one prompt, one retry with the same body.
    let prompts = 0;
    client.setFreshAuthHandler(async () => { prompts += 1; return true; });
    mock.armMockReauth('POST', PaymentModel.endpoint);
    wire.calls.length = 0;
    await send({}, await fresh(account.id));
    client.setFreshAuthHandler(null);
    assert.equal(prompts, 1);
    assert.equal(posts().length, 2);
    assert.deepEqual(posts()[0].body, posts()[1].body, 'the retry after a 440 sends the same ID');
    assert.notEqual(last(), kept, 'a new ID after a success');

    const current = await fresh(account.id);
    await refused(() => send({ amount: 0 }, current), 400, 'invalid_field', 'again');
    const before = last();
    await refused(() => send({ amount: 0 }, other), 400, 'invalid_field', 'for another account');
    assert.notEqual(last(), before, 'a new ID for another account');
    const held = last();
    await run(() => form.now.reset());
    assert.equal(form.now.error, null);
    await refused(() => send({ amount: 0 }, other), 400, 'invalid_field', 'after reset()');
    assert.notEqual(last(), held, 'a new ID after reset()');
    await form.close();

    // A repeat is not compared with a newer revision.
    const [draft] = await list(InvoiceModel, { state: 'draft', total_amount__lt: 73_000 });
    const act = await mount(() => billing.useBillingAction(InvoiceModel, 'issue'));
    wire.lose = true;
    await assert.rejects(() => run(() => act.now.mutateAsync({ row: draft })), { message: 'Failed to fetch' });
    const now = await one(InvoiceModel, draft.id);
    assert(now.revision > draft.revision, 'the lost reply had done its work');
    has((await run(() => act.now.mutateAsync({ row: now }))).row, { id: draft.id, number: now.number, revision: now.revision }, 'the same record comes back');
    await act.close();
    const sent = posts().at(-1);
    assert.deepEqual(Object.keys(sent.body), ['issue'], 'an action is one key, with no group');
    assert.deepEqual(Object.keys(sent.body.issue).sort(), ['expected_revision', 'idempotency_key'], 'ID and revision go inside its value');
    assert.throws(() => { billing.useBillingAction(InvoiceModel, 'issue_now'); }, /unknown action/, 'an undeclared action throws');
    assert.equal(InvoiceModel.normalizeListParams({ status: 'paid', status__in: 'x', paid_amount__gt: 1, sort: '-status', state: 'issued' }).state, 'issued');
    assert.deepEqual(Object.keys(InvoiceModel.normalizeListParams({ status: 'paid', paid_amount__gt: 1, sort: '-status', state: 'issued' })), ['state'], 'what is worked out is no filter');
}

async function approvals() {
    const { ApprovalModel, BillingAccountModel, BillingEventModel, PaymentModel, InvoiceModel, IssuerModel } = admin;
    const [waiting] = await list(ApprovalModel, { state: 'waiting' });
    has(waiting, { kind: 'manual_payment', status: 'waiting', amount: 900_000 }, 'someone else asked for this');
    let account = await one(BillingAccountModel, waiting.account_id);
    const { row: agreed } = await action(ApprovalModel, 'approve', waiting);
    has(shaped('approval', agreed), { status: 'approved' }, 'approve answers with the request');
    has(await one(PaymentModel, agreed.result_id), { amount: 900_000, state: 'cleared' }, 'and does the work');
    has((await action(ApprovalModel, 'approve', waiting)).row, { status: 'approved', revision: agreed.revision }, 'approving it twice does nothing more');

    // Through the billing hooks: an answer, and nothing moved or was cached.
    account = await one(BillingAccountModel, account.id);
    const count = (await list(PaymentModel, { size: 100 })).length;
    const large = { amount: 600_000, method_kind: 'bank', received_on: today() };
    const asked = await create(PaymentModel, large, account);
    has(asked, { row: null, result: null }, 'only `approval` is filled');
    has(shaped('approval ref', asked.approval), { status: 'waiting', amount: 600_000 }, 'the request that waits');
    assert.equal((await list(PaymentModel, { size: 100 })).length, count, 'no payment was made');
    await refused(() => action(ApprovalModel, 'approve', { id: asked.approval.id, revision: 1 }), 403, 'own_request', 'approving your own request');
    await refused(() => action(ApprovalModel, 'reject', { id: asked.approval.id, revision: 1 }), 400, 'invalid_field', 'rejecting without a reason');
    has((await action(ApprovalModel, 'reject', { id: asked.approval.id, revision: 1 }, { reason: 'Not needed' })).row, { status: 'rejected' }, 'rejected');
    await refused(() => action(ApprovalModel, 'approve', { id: asked.approval.id, revision: 2 }), 409, 'wrong_state', 'approving a rejected request');
    has(await create(PaymentModel, { ...large, amount: 499_999 }, account), { approval: null }, 'below the limit nobody is asked');

    // Through the stock hooks, on a record that is on screen.
    const [paid] = await list(PaymentModel, { amount: 900_000 });
    const shown = await one(PaymentModel, paid.id);
    const key = PaymentModel.keys.one(paid.id);
    qc.setQueryData(key, shown);
    const body = { idempotency_key: crypto.randomUUID(), expected_revision: shown.revision, reason: 'Bounced' };
    await assert.rejects(() => write(() => PaymentModel.useAction('return_payment'), { id: paid.id, payload: body }), /does not hold a record/, 'the stock action refuses it');
    assert.equal(qc.getQueryData(key), shown, 'the record on screen stays as it was');
    const issuer = (await list(IssuerModel, { slug: 'northwind' }))[0];
    await assert.rejects(() => write(() => IssuerModel.useSave(), { id: issuer.id, changes: { second_approval_amount: null, expected_revision: issuer.revision } }), /does not hold a record/);
    has((await edit(IssuerModel, issuer, { second_approval_amount: null })).approval, { status: 'waiting', amount: null }, 'lifting the limit asks too');
    assert(!qc.getQueryCache().getAll().some((query) => query.queryKey.includes(undefined)), 'nothing is cached under `undefined`');

    // Only what was added by hand counts when an invoice is issued.
    const lines = [{ description: 'Racks', quantity: 1, unit_amount: 2_000_000 }];
    const draft = async (discounts) => (await create(InvoiceModel, { account: account.id, lines, discounts })).row;
    has((await action(InvoiceModel, 'issue', await draft([]))).row, { status: 'open' }, 'a large invoice alone needs nobody');
    const cut = await draft([{ name: 'Deal', fixed_amount: 700_000, reason: 'Signed' }]);
    has((await action(InvoiceModel, 'issue', cut)).approval, { amount: 700_000 }, 'a large discount on it does');
    has(await one(InvoiceModel, cut.id), { state: 'draft', revision: cut.revision }, 'and the draft did not change');

    // Someone else decides: about a payment, and about a draft that has changed.
    account = await one(BillingAccountModel, account.id);
    const again = { method: 'POST', body: { ...large, account: account.id, expected_revision: account.revision, idempotency_key: crypto.randomUUID() } };
    const post = async () => (await client.mojoCall(PaymentModel.endpoint, again)).data;
    const { approval: first } = await post();
    has((await post()).approval, { id: first.id, status: 'waiting' }, 'the same request ID finds the same request');
    const { approval } = await action(InvoiceModel, 'issue', cut);
    await edit(InvoiceModel, cut, { reference: 'JOB-9' });
    await signIn('dns.platform@nativemojo.com'); // a superuser
    const { row: agreedTo } = await action(ApprovalModel, 'approve', first);
    has((await action(ApprovalModel, 'approve', { id: approval.id, revision: 1 })).row, { status: 'failed', error: 'This record changed. Reload and try again.' }, 'a failed approval is an answer');
    has(await one(InvoiceModel, cut.id), { state: 'draft', number: null }, 'and nothing moved');
    await signIn(SHOWCASE);
    has(await post(), { id: agreedTo.result_id, amount: 600_000 }, 'and once it is approved, the payment');
    const kinds = (await list(BillingEventModel, { invoice: cut.id, sort: 'id' })).map((row) => row.kind);
    assert.deepEqual(kinds, ['invoice.created', 'approval.requested', 'approval.requested', 'invoice.updated', 'approval.failed'], 'the history of that draft');
}

async function payloads() {
    const { PaymentModel, SubscriptionModel, InvoiceModel, BillingProviderModel } = admin;
    const card = (await list(PaymentModel, { method_kind: 'card' }))[0];
    const shown = await one(PaymentModel, card.id);
    const key = PaymentModel.keys.one(card.id);
    const view = await mount(() => billing.useBillingAction(PaymentModel, 'refund'));
    qc.setQueryData(key, shown);
    const { row, approval, result } = await run(() => view.now.mutateAsync({ row: shown, values: { amount: 2500, reason: 'Returned one' } }));
    assert.deepEqual([row, approval], [null, null]);
    has(shaped('refund', result), { payment_id: card.id, amount: 2500, status: 'submitted' }, 'a refund is a result');
    assert.equal(qc.getQueryData(key).method_kind, 'card', 'and is never cached as the payment');
    await view.close();

    const plan = (await list(SubscriptionModel, {})).find((entry) => !entry.scheduled_change);
    has((await action(SubscriptionModel, 'preview_change', plan, { plan: 'pro', preview: true })).result, { amount: 5000, currency: 'USD' }, 'a preview is a result');
    assert.deepEqual(Object.keys(posts().at(-1).body), ['change'], 'and is sent as `change`');
    assert.equal((await one(SubscriptionModel, plan.id)).revision, plan.revision, 'and changes nothing');
    has((await action(SubscriptionModel, 'change', plan, { plan: 'pro' })).row.scheduled_change, { kind: 'upgrade' }, 'the change itself is a row');
    const open = (await list(InvoiceModel, { state: 'issued' }))[0];
    assert.match((await action(InvoiceModel, 'create_link', open)).result.url, /^https:/);

    const [provider] = await list(BillingProviderModel, {});
    const secret = `fk_test_${'9'.repeat(24)}`;
    const kept = await action(BillingProviderModel, 'set_keys', provider, { api_key: secret });
    assert(kept.row.has_keys && !JSON.stringify(kept).includes(secret), 'a key never comes back');
    await run(() => new Promise((resolve) => setTimeout(resolve, 10)));
    assert(!JSON.stringify(qc.getMutationCache().getAll().map((entry) => entry.state)).includes(secret), 'and is not kept in memory');
}

async function customerPays() {
    const account = mainAccount;
    const { rows } = await read(() => billing.useMyInvoices({ account: account.uuid, size: 100 }));
    const bill = rows.find((row) => row.status === 'overdue');
    assert.equal((await read(() => billing.useMyInvoice(bill.uuid))).can_pay_online, true);
    wire.calls.length = 0;
    const { result } = await my('pay', { uuid: bill.uuid, values: { return_url: 'https://portal.example.com/billing' } });
    assert.deepEqual(Object.keys(posts()[0].body).sort(), ['idempotency_key', 'return_url'], 'the request ID is at the top level');
    has(shaped('my payment', result.payment), { status: 'waiting', amount: bill.balance_amount }, 'a payment that waits');
    assert.equal(result.redirect_url, 'https://portal.example.com/billing');
    // Mounted once, the hook asks again by itself until the payment moves.
    const ended = await read(() => billing.useMyPayment(result.payment.uuid), (query) => query.data && query.data.status !== 'waiting');
    assert.equal(ended.status, 'pending');
    has(await read(() => billing.useMyInvoice(bill.uuid)), { status: 'processing', can_pay_online: false }, 'the money is on its way');
    await refused(() => my('pay', { uuid: bill.uuid, values: { return_url: 'x' } }), 409, 'payment_in_progress', 'paying again meanwhile');
    const [plan] = (await read(() => billing.useMySubscriptions(account.uuid))).rows.filter((row) => row.scheduled_change);
    const { result: changed } = await my('cancel_change', { uuid: plan.uuid, revision: plan.revision });
    has(changed, { scheduled_change: null, revision: plan.revision + 1 }, 'the waiting change is dropped');
    await refused(() => my('cancel', { uuid: plan.uuid, revision: plan.revision }), 409, 'record_changed', 'a plan change from an old revision');
    const [method] = (await read(() => billing.useMyMethods(account.uuid))).rows.filter((row) => !row.is_default);
    has((await my('default_method', { uuid: method.uuid })).result, { is_default: true }, 'another default method');
}

/** Who sees what. Members get their permission through the group API, as an admin gives it. */
async function access() {
    const get = async (path, params) => (await client.mojoCall(`/api/billing/${path}`, { params: { size: 100, ...params } })).data;
    const { InvoiceModel } = admin;
    const everyone = await get('account');
    const branch = everyone.find((row) => row.credit_amount && row.group_id && row.group_id !== mainAccount.group);
    const parent = everyone.find((row) => row.uuid === mainAccount.uuid);
    const under = everyone.filter((row) => row.group_id === parent.group_id || row.group_id === branch.group_id).map((row) => row.id).sort();

    await signIn('groups.manager@nativemojo.com');
    await refused(() => get('invoice'), 403, null, 'no billing permission');
    const users = (await client.mojoCall('/api/user', { params: { size: 100 } })).data;
    const billingUser = (user) => user.is_superuser || Object.keys(user.permissions ?? {}).some((name) => /billing|payments|money/.test(name));
    const members = async (group) => (await client.mojoCall('/api/group/member', { params: { group, size: 100 } })).data
        .filter((row) => row.is_active && users.some((user) => user.id === row.user.id && user.is_active && !billingUser(user)));
    const used = new Set();
    const grant = async (group, ...names) => {
        const member = (await members(group)).find((row) => !row.permissions.admin && !used.has(row.user.id)) ?? assert.fail(`group ${group} needs one more member without billing`);
        used.add(member.user.id);
        await client.mojoCall(`/api/group/member/${member.id}`, { method: 'POST', body: { permissions: Object.fromEntries(names.map((name) => [name, true])) } });
        return member.user.email;
    };
    const groupAdmin = (await members(branch.group_id)).find((row) => row.permissions.admin).user.email;
    const branchStaff = await grant(branch.group_id, 'view_billing'), parentStaff = await grant(parent.group_id, 'view_billing', 'manage_billing');
    const customer = await grant(branch.group_id, 'view_account_billing');

    await signIn(branchStaff);
    assert.deepEqual((await get('account')).map((row) => row.id), [branch.id], 'a permission on one group opens that group');
    await refused(() => client.mojoCall(`/api/billing/account/${parent.id}`), 403, null, 'and not the one above it');
    await refused(() => get('issuer'), 403, null, 'nor what is business-wide');
    await refused(() => create(InvoiceModel, { account: branch.id, lines: [{ description: 'x', quantity: 1, unit_amount: 1 }] }), 403, null, 'nor writing');
    assert.deepEqual(await get('my/accounts'), [], 'a staff permission opens no customer page');

    await signIn(groupAdmin);
    await refused(() => get('account'), 403, null, 'a group\'s `admin` flag opens no billing record');
    assert.deepEqual(await get('my/accounts'), [], 'and no customer page');

    await signIn(parentStaff);
    assert.deepEqual((await get('account')).map((row) => row.id).sort(), under, 'a permission on the group above opens both');
    assert.deepEqual((await get('account', { group: branch.group_id })).map((row) => row.id), [branch.id], '`group` narrows the list');
    has((await create(InvoiceModel, { group: branch.group_id, account: branch.id, lines: [{ description: 'x', quantity: 1, unit_amount: 1 }] })).row, { state: 'draft' }, 'and lets them bill it');

    await signIn(customer);
    assert.deepEqual((await get('my/accounts')).map((row) => row.uuid), [branch.uuid], 'a customer sees the account of their own group');
    const mine = await get('my/invoices');
    assert(mine.length && mine.every((row) => row.status !== 'draft'));
    await refused(() => get('account'), 403, null, 'and no staff record');
    await refused(() => my('pay', { uuid: mine[0].uuid, values: { return_url: 'x' } }), 404, 'not_found', 'seeing is not paying');
    const foreign = mainInvoice.uuid;
    const answers = [];
    for (const uuid of [foreign, '0'.repeat(32), 'nope']) answers.push((await refused(() => get(`my/invoice/${uuid}`), 404, 'not_found', 'another customer\'s invoice')).message);
    assert.equal(new Set(answers).size, 1, 'an unknown and a foreign invoice look the same');

    client.clearTokens({ silent: true });
    await refused(() => client.mojoCall('/api/billing/account'), 401, null, 'nobody is signed in');
    await signIn(SHOWCASE);
}

try {
    if (LIVE) { billing = await load('billing/index.ts'); admin = await load('admin/public/billing.ts'); } else await part('imports', imports);
    client = await load('client/runtime.ts');
    client.initAuth();
    if (!LIVE) mock = await load('client/mock.ts');
    await part('money', moneyText);

    await client.login(LIVE ? env('USER') : SHOWCASE, LIVE ? env('PASSWORD') : 'mojo', { remember: false });
    const me = (await client.mojoCall('/api/user/me')).data.id;
    if (!LIVE) {
        await part('examples', examples);
        const accounts = await list(admin.BillingAccountModel, { size: 100 });
        const mine = (await read(() => billing.useMyAccounts())).rows;
        const row = accounts.find((account) => account.mode === 'live' && account.currency === 'USD' && account.group_id && mine.some((own) => own.uuid === account.uuid));
        mainAccount = { uuid: row.uuid, group: row.group_id };
        [mainInvoice] = await list(admin.InvoiceModel, { account: row.id, state: 'issued' });
        await part('customer pays', customerPays);
        await part('request IDs', requestIds);
        await part('approvals', approvals);
        await part('payload actions', payloads);
        await part('access', access);
    }
    const group = LIVE ? Number(env('GROUP')) : mainAccount.group;
    await part(`journey (${LIVE ? LANDED.join(', ') : 'all'})`, () => journey(group, me));
    console.log(`verify:billing ${LIVE ? 'live' : 'mock'}: ${done.join(', ')}`);
} catch (error) {
    console.error = originalError;
    console.error(`verify:billing failed after: ${done.join(', ') || 'nothing'}`);
    console.error(error);
    process.exitCode = 1;
} finally {
    await server.close();
}
process.exit(process.exitCode ?? 0);
