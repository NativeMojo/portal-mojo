// verify:billing — the billing models, hooks and mock (#14841).
//
//   npm run verify:billing             against the built-in mock
//   npm run verify:billing -- --live   the same journey against a local django-mojo
//
// The live run needs BILLING_LIVE_API (localhost or 127.0.0.1 only), _USER,
// _PASSWORD and _GROUP (a group's id). The user needs view_billing,
// manage_billing, record_payments, refund_payments and configure_billing, held
// globally. The server needs BILLING_ALLOW_FAKE_PROVIDER and MOJO_SENSITIVE_BODY_PATHS, which
// django-mojo's test project has. Links also need BASE_URL, and emails
// BILLING_EMAIL_ENABLED: without them the run says what it did not check. Billing
// rows cannot be deleted: use a throwaway database. Refunds, disputes and payouts are
// checked when the database has some: only a provider makes them. Each run makes its own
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
const LANDED = ['14829', '14830', '14831', '14832', '14833', '14834', '14836', '14838'];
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
    14830: 'discount_amount:n shipping_amount:n credited_amount:n', 14831: 'pending_amount:n', 14832: 'tax_amount:n tax_status:s tax_warning:b',
    14833: 'is_disputed:b', 14834: 'recurring_on:d? autopay_state:s',
};
const PAYMENT = {
    14829: 'id:n uuid:s revision:n created:t method_kind:s amount:n unused_amount:n currency:s state:s reference:s received_on:d hold_until:t? account:o',
    14831: 'attempt_id:n? provider_ref:s', 14833: 'refunded_amount:n returned_amount:n shortfall_amount:n',
};
const MY_INVOICE = {
    14829: 'uuid:s number:s mode:s currency:s total_amount:n balance_amount:n issued_on:d due_on:d revision:n status:s', 14832: 'tax_amount:n',
    14834: 'needs_approval:b charge_on:d?',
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
const ATTEMPT = 'id:n uuid:s revision:n created:t account_id:n invoice_id:n provider_id:n amount:n currency:s status:s provider_ref:s failure_code:s expires_at:t checked_at:t?';
const NAMES = 'requested_by_name:s? decided_by_name:s? invoice_number:s?';
const REFUND = 'id:n uuid:s revision:n created:t amount:n currency:s reason:s source:s status:s provider_ref:s failure_code:s account:o';
const DISPUTE = 'id:n uuid:s revision:n created:t provider_id:n provider_ref:s kind:s amount:n taken_amount:n currency:s reason:s status:s due_at:t? opened_at:t closed_at:t? account:o';
const PAYOUT = 'id:n uuid:s created:t provider_ref:s amount:n currency:s status:s arrives_on:d contents:s';
const EXEMPTION = 'id:n revision:n created:t region:s reason:s starts_on:d expires_on:d? is_active:b account:o';
const TAX_RECORD = 'id:n created:t invoice_id:n invoice:o credit_note_id:n? provider_id:n part:s kind:s reference:s remote_ref:s posted_at:t? status:s error:s tried_at:t?';
const PLAN = 'id:n revision:n issuer_id:n slug:s name:s interval:s calendar_month:b is_active:b';
const PLAN_ROW = { 14834: `${PLAN} created:t current_prices:a`, 14838: 'accounting_code:s' };
const SUBSCRIPTION = {
    14834: 'id:n uuid:s revision:n created:t account_id:n plan_id:n quantity:n state:s status:s reference:s account:o plan:o unit_amount:n? custom_unit_amount:n? '
        + 'currency:s starts_on:d period_start:d? period_end:d? bills_on:d? ends_on:d?',
    14835: 'scheduled_change:o?',
};
const CONNECTION = 'id:n revision:n kind:s mode:s starts_on:d is_active:b created:t';
const DOCUMENT = 'id:n created:t connection_id:n status:s remote_ref:s error:s tried_at:t? event:o';
const PROVIDER_EVENT = 'id:n created:t provider_id:n event_ref:s kind:s object_kind:s object_ref:s status:s error:s';
const REPLIES = {
    'issuer ref': { 14829: 'id:n slug:s legal_name:s' },
    'issuer list': { 14829: 'id:n slug:s legal_name:s is_active:b revision:n created:t' },
    issuer: {
        14829: 'id:n created:t modified:t revision:n slug:s legal_name:s address:o email:s timezone:s currency:s invoice_prefix:s credit_prefix:s terms_days:n '
            + 'payment_instructions:s is_active:b',
        14830: 'second_approval_amount:n?', 14831: 'return_origins:a', 14836: 'logo_url:s brand_color:s footer:s', 14837: 'reminder_days:a',
        14832: 'tax_provider:s tax_rates:a default_tax_category:s tax_ids:a ships_from:o reverse_charge_note:s tax_exchange_rates:a',
        14833: 'card_max_amount:n? bank_debit_max_amount:n? bank_transfer_min_amount:n? bank_hold_days:n transfer_wait_days:n',
        14834: 'auto_issue_days:n? customer_can_cancel:b', 14835: 'upgrade_when:s change_timing:s',
    },
    'account ref': { 14829: ACCOUNT },
    'account list': { 14829: `${ACCOUNT} created:t`, 14833: 'unplaced_amount:n' },
    account: {
        14829: 'id:n uuid:s revision:n created:t modified:t group:n? user:n? name:s email:s extra_emails:a billing_address:o currency:s mode:s terms_days:n? '
            + 'po_number:s internal_notes:s credit_amount:n issuer:o',
        14830: 'shipping_address:o', 14831: 'default_payment_method:o?', 14832: 'tax_number:s tax_number_confirmed:b', 14833: 'unplaced_amount:n',
        14834: 'autopay:o?', 14837: 'on_hold:b hold_reason:s',
    },
    'invoice list': more(INVOICE, { 14829: 'account_id:n issuer_id:n' }),
    invoice: more(INVOICE, {
        14829: 'modified:t bill_to:o issued_by_profile:o customer_note:s internal_notes:s payment_instructions:s issuer:o lines:a allocations:a',
        14830: 'ship_to:o discounts:a shipping:o credit_notes:a', 14832: 'tax_problem:s tax_provider:s tax_facts:o taxes:a supplied_on:d?',
    }),
    'invoice tax': { 14832: 'name:s percent:s taxable_amount:n amount:n' },
    line: {
        14829: 'id:n position:n description:s quantity:n unit_amount:n net_amount:n detail:o',
        14830: 'kind:s list_amount:n discount_amount:n waived_amount:n discounts:a tax_category:s',
        14832: 'tax_amount:n taxable_amount:n tax_name:s tax_percent:s zero_tax_reason:s tax_part:s',
        14834: 'subscription_id:n? period_start:d? period_end:d?', 14838: 'accounting_code:s',
    },
    allocation: { 14829: 'id:n created:t payment_id:n invoice_id:n amount:n kind:s' },
    'payment list': more(PAYMENT, { 14829: 'account_id:n' }),
    payment: more(PAYMENT, { 14829: 'modified:t allocations:a', 14833: 'refunds:a disputes:a' }),
    'payment ref': more(Object.fromEntries(Object.entries(PAYMENT).map(([task, keys]) => [task, keys.replace(' created:t', '').replace(' account:o', '')])), { 14829: 'account_id:n' }),
    'event list': { 14829: 'id:n uuid:s created:t issuer_id:n account_id:n? invoice_id:n? payment_id:n? kind:s user_id:n? reason:s', 14834: 'actor_name:s?' },
    event: { 14829: 'id:n uuid:s created:t modified:t account:n? invoice:n? payment:n? kind:s user:n? actor:o reason:s data:o issuer:o', 14831: 'sent_at:t?', 14834: 'actor_name:s?' },
    'my account': {
        14829: 'uuid:s name:s mode:s currency:s credit_amount:n', 14834: 'can:o group:n?',
        14832: 'billing_address:o shipping_address:o tax_number:s tax_number_confirmed:b tax_exemptions:a',
    },
    'my invoice list': MY_INVOICE,
    'my invoice': more(MY_INVOICE, {
        14829: 'subtotal_amount:n paid_amount:n po_number:s reference:s bill_to:o issuer:o customer_note:s payment_instructions:s lines:a payments:a',
        14830: 'discount_amount:n shipping_amount:n credited_amount:n ship_to:o shipping_name:s credit_notes:a', 14831: 'can_pay_online:b',
        14832: 'taxes:a tax_notes:a', 14833: 'transfer:o? refunds:a is_disputed:b pay_with:a', 14834: 'account:s',
    }),
    'my line': {
        14829: 'description:s quantity:n unit_amount:n net_amount:n detail:o', 14830: 'kind:s list_amount:n discount_amount:n waived_amount:n',
        14832: 'tax_amount:n tax_name:s tax_percent:s zero_tax_reason:s', 14834: 'period_start:d? period_end:d?',
    },
    'my transfer': { 14833: 'url:s waits_until:d missing_amount:n' },
    'my refund': { 14833: 'amount:n currency:s status:s created:t' },
    'my issuer': { 14829: 'name:s address:o email:s timezone:s', 14832: 'tax_ids:a', 14836: 'logo_url:s brand_color:s footer:s' },
    'my payment line': { 14829: 'uuid:s status:s amount:n currency:s method_kind:s received_on:d' },
    // Whole records of later tasks.
    'discount list': { 14830: `${DISCOUNT} account_id:n`, 14834: 'account:o subscription_id:n?' },
    discount: { 14830: `${DISCOUNT} modified:t account:o`, 14834: 'subscription_id:n?' },
    'pending_item list': { 14830: `${PENDING} account_id:n`, 14834: 'account:o', 14838: 'accounting_code:s' },
    pending_item: { 14830: `${PENDING} modified:t account:o detail:o`, 14838: 'accounting_code:s' },
    'shipping_option list': { 14830: `${SHIPPING} issuer_id:n`, 14838: 'accounting_code:s' },
    shipping_option: { 14830: `${SHIPPING} modified:t issuer:o description:s tax_category:s`, 14838: 'accounting_code:s' },
    'credit_note list': { 14830: `${NOTE} created:t reason:s`, 14832: 'tax_amount:n', 14834: 'account:o' },
    credit_note: { 14830: `${NOTE} created:t modified:t reason:s issuer:o customer_note:s lines:a`, 14832: 'tax_amount:n' },
    'approval ref': {
        14830: 'id:n revision:n status:s kind:s issuer_id:n account_id:n? invoice_id:n? payment_id:n? amount:n? currency:s expires_at:t requested_by_id:n?',
    },
    'approval list': { 14830: `${APPROVAL} issuer_id:n`, 14834: `account:o? ${NAMES}` },
    approval: { 14830: `${APPROVAL} modified:t issuer:o values:o requested_actor:o decided_actor:o decision_reason:s error:s result_id:n?`, 14834: NAMES },
    preview: { 14830: 'currency:s subtotal_amount:n discount_amount:n shipping_amount:n total_amount:n ship_to:o discounts:a shipping:o lines:a', 14832: 'tax_amount:n? tax_status:s tax_problem:s tax_warning:b taxes:a' },
    'attempt list': { 14831: ATTEMPT, 14833: 'transfer:o?', 14834: 'account:o invoice_number:s? source:s' },
    attempt: { 14831: `${ATTEMPT} modified:t payment_method:o?`, 14833: 'transfer:o?', 14834: 'invoice_number:s? source:s' },
    'method ref': { 14831: 'id:n uuid:s kind:s brand:s last4:s exp_month:n? exp_year:n? status:s' },
    'provider list': { 14831: 'id:n uuid:s revision:n created:t issuer_id:n kind:s mode:s is_active:b account_ref:s has_keys:b', 14833: 'public_key:s' },
    provider: {
        14831: 'id:n uuid:s revision:n created:t modified:t issuer:o kind:s mode:s is_active:b account_ref:s has_keys:b capabilities:a webhook_path:s',
        14833: 'public_key:s checked_through:t?',
    },
    'provider_event list': { 14831: PROVIDER_EVENT },
    provider_event: { 14831: `${PROVIDER_EVENT} modified:t` },
    'my method': { 14831: 'uuid:s kind:s brand:s last4:s exp_month:n? exp_year:n? is_default:b needs_action:b' },
    'my payment': { 14831: 'uuid:s status:s amount:n currency:s', 14833: 'transfer:o?' },
    'my pay': { 14831: 'payment:o redirect_url:s?', 14833: 'form:o?' },
    'tax_exemption list': { 14832: `${EXEMPTION} account_id:n` },
    tax_exemption: { 14832: `${EXEMPTION} modified:t certificate_number:s certificate_file_id:n?` },
    'tax_record list': { 14832: TAX_RECORD },
    tax_record: { 14832: `${TAX_RECORD} modified:t calculation_ref:s` },
    'refund list': { 14833: `${REFUND} account_id:n payment_id:n` },
    refund: { 14833: `${REFUND} modified:t payment:o` },
    'dispute list': { 14833: `${DISPUTE} account_id:n payment_id:n?` },
    dispute: { 14833: `${DISPUTE} modified:t payment:o?` },
    'payout list': { 14833: `${PAYOUT} provider_id:n` },
    payout: { 14833: `${PAYOUT} modified:t provider:o items:a` },
    payout_item: { 14833: 'id:n created:t payout_id:n provider_ref:s kind:s payment_id:n? gross_amount:n fee_amount:n net_amount:n' },
    'plan ref': { 14834: PLAN },
    'plan list': PLAN_ROW,
    plan: more(PLAN_ROW, { 14834: 'modified:t issuer:o description:s tax_category:s prices:a' }),
    'plan price': { 14834: 'id:n created:t currency:s unit_amount:n starts_on:d' },
    'subscription list': SUBSCRIPTION,
    subscription: more(SUBSCRIPTION, { 14834: 'modified:t detail:o pay_invoice:s?' }),
    'scheduled change': { 14835: 'id:n kind:s plan:o quantity:n effective_on:d status:s invoice_id:n? expires_at:t?' },
    options: { 14834: 'plans:a shipping_options:a' },
    'my plan': { 14834: 'name:s description:s interval:s' },
    'my subscription': {
        14834: 'uuid:s revision:n plan:o quantity:n unit_amount:n? currency:s status:s reference:s starts_on:d period_start:d? period_end:d? bills_on:d? ends_on:d? '
            + 'pay_invoice:s?',
        14835: 'scheduled_change:o?',
    },
    'my scheduled change': { 14835: 'plan:o quantity:n effective_on:d invoice:s? expires_at:t?' },
    'my overview': { 14834: 'balance_amount:n overdue_amount:n credit_amount:n currency:s next_invoice:o?' },
    'my autopay': { 14834: 'enabled:b max_amount:n? starts_on:d? method:o? text:s version:s' },
    'my print link': { 14836: 'url:s expires_at:t' },
    notice: { 14836: 'id:n created:t kind:s recipient:s status:s sent_at:t? account_id:n invoice_id:n? invoice_number:s? account:o' },
    invoice_view: { 15866: 'id:n created:t invoice_id:n way:s actor_name:s? user_id:n? actor:o recipient:s ip:s? user_agent:s' },
    'accounting list': { 14838: `${CONNECTION} issuer_id:n` },
    accounting: { 14838: `${CONNECTION} modified:t issuer:o queue:o` },
    'accounting_link list': { 14838: DOCUMENT },
    accounting_link: { 14838: `${DOCUMENT} modified:t` },
    'accounting event': { 14838: 'id:n uuid:s created:t kind:s reason:s account:o? invoice:o? payment:o?' },
    'accounting total': { 14838: 'kind:s currency:s count:n total_amount:n' },
    'missing code': { 14838: 'invoice:n number:s line:n kind:s description:s net_amount:n currency:s' },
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
// can also lose one reply after the work was done, or answer one write itself.
const SRC = '/packages/portal-mojo/src';
const wire = globalThis.__billing = { calls: [], lose: false, answer: null };
const recorder = `export * from '${SRC}/client/mock.ts'; import { mockFetch as real } from '${SRC}/client/mock.ts';
export const mockFetch = async (path, opts) => {
    const wire = globalThis.__billing;
    if (path.startsWith('/api/billing/')) wire.calls.push({ method: opts.method ?? 'GET', path, params: opts.params, body: structuredClone(opts.body) });
    if (wire.answer && opts.method === 'POST') { const reply = wire.answer; wire.answer = null; return reply; }
    const reply = await real(path, opts);
    if (wire.lose && opts.method === 'POST') { wire.lose = false; throw new TypeError('Failed to fetch'); }
    return reply;
};`;
// `watch: null`: a file saved during the run would load the mock again, with an empty state.
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, watch: null }, plugins: [{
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
const pause = () => run(() => new Promise((resolve) => setTimeout(resolve, 20)));
/** Wait until something on screen is so. */
async function wait(test, what) {
    for (let tries = 0; tries < 500 && !test(); tries += 1) await pause();
    assert(test(), what);
}
/** Mount a mutation hook, call it once and unmount it. */
async function write(hook, vars) {
    const view = await mount(hook);
    try { return await run(() => view.now.mutateAsync(vars)); } finally { await view.close(); }
}
/** Mount a query hook and wait for its answer. */
async function read(hook, until = (query) => !query.isFetching) {
    const view = await mount(hook);
    try {
        for (let tries = 0; tries < 500 && !until(view.now); tries += 1) await pause();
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
/** The day at the example company. */
const here = (days = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(Date.now() + days * 86_400_000);
const has = (row, values, what) => assert.deepEqual(Object.fromEntries(Object.keys(values).map((key) => [key, row[key]])), values, what);

/** What a live server is not set up for. The last line of the output names it. */
const unchecked = [];
/** Documents as a spreadsheet, and what the summary says it adds up to. */
function addsUp(totals, content) {
    const [head, ...lines] = content.replace(/^\uFEFF/, '').trim().split('\r\n').map((line) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
    const column = (line, name) => line[head.indexOf(name)];
    assert(lines.every((line) => line.length === head.length), 'every row has every column');
    for (const { kind, currency, total_amount } of totals) {
        const own = lines.filter((line) => column(line, 'kind') === kind && column(line, 'currency') === currency), cents = 10 ** billing.currencyDecimals(currency);
        const add = (name) => Math.round(own.reduce((sum, line) => sum + Number(column(line, name)), 0) * cents);
        assert.deepEqual([add('document_total'), add('amount')], [total_amount, total_amount], `${kind} in ${currency}: the spreadsheet adds up to the summary`);
    }
    return { head, lines, column };
}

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
        'invoice.paid', 'invoice.reopened']), 'every change is in the history');
    has(shaped('event', await one(BillingEventModel, events.at(-1).id)), { account: account.id, invoice: third.id, reason: 'Too old' }, 'one event');

    // What the person sees of their own account.
    const bill = await issued(9900, personal);
    await create(PaymentModel, { ...received, amount: 4900, invoices: [{ invoice: bill.id, amount: 2900 }] }, await one(BillingAccountModel, personal.id));
    await action(InvoiceModel, 'use_credit', await one(InvoiceModel, bill.id), { amount: 2000 });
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
    assert.equal(mine.payments.length, 1, 'a payment is one row, also when part of it came as credit');
    has(shaped('my payment line', mine.payments[0]), { status: 'cleared', amount: 4900, method_kind: 'bank' }, 'what was paid on it');
    for (const uuid of [hidden.uuid, '0'.repeat(32)]) {
        await refused(() => read(() => billing.useMyInvoice(uuid)), 404, 'not_found', 'a draft and an unknown invoice');
    }

    if (landed(14830)) await pricing(account, slug);
    if (landed(14831)) {
        const tester = await online(issuer.id, slug, me);
        if (landed(14834)) await recurring(issuer.id, slug, tester);
        if (landed(14836)) await links(issuer.id, tester);
        if (landed(14838)) await books(slug, tester);
        if (landed(14832)) await taxes(issuer.id, personal, tester);
    }
    if (LIVE) await provided();
    await edit(IssuerModel, await one(IssuerModel, issuer.id), { is_active: false });
}

/** #14830: a draft that changes, credit notes, discounts and waiting charges. */
async function pricing(account, slug) {
    const { InvoiceModel, DiscountModel, PendingItemModel, ShippingOptionModel, CreditNoteModel, PaymentModel, BillingAccountModel, BillingEventModel } = admin;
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

    // The limits of a discount.
    const terms = { account: account.id, name: 'Limits', reason: 'Check' };
    for (const wrong of [{ fixed_amount: -500 }, { fixed_amount: 0 }, { percent_bps: 0 }, { percent_bps: 10_001 }]) {
        await refused(() => create(DiscountModel, { ...terms, ...wrong }), 400, 'invalid_field', `a discount of ${JSON.stringify(wrong)}`);
    }
    await refused(() => create(InvoiceModel, { ...body, discounts: [{ name: 'More', fixed_amount: -500, reason: 'x' }] }), 400, 'invalid_field', 'a discount that adds money');
    const { row: dated } = await create(DiscountModel, { ...terms, percent_bps: 500, starts_on: today(2), ends_on: today(6) });
    await refused(() => action(DiscountModel, 'end', dated, { reason: 'Longer', ends_on: today(50) }), 400, 'invalid_field', 'a discount cannot be made longer');
    await refused(() => action(DiscountModel, 'end', dated, { reason: 'Never', ends_on: today(1) }), 400, 'invalid_field', 'nor end before it starts');
    has((await action(DiscountModel, 'end', dated, { reason: 'Sooner', ends_on: today(4) })).row, { ends_on: today(4), is_active: true }, 'it can end sooner');

    // A one-time discount that took nothing off is not used up.
    const { row: once } = await create(DiscountModel, { ...terms, name: 'Free shipping', percent_bps: 10_000, covers: ['shipping'], next_invoice_only: true });
    ({ row } = await create(InvoiceModel, { account: account.id, lines, include_pending: true }));
    assert.equal((await one(DiscountModel, once.id)).used_on_id, row.id, 'a draft takes a one-time discount');
    ({ row } = await action(InvoiceModel, 'issue', row));
    assert.deepEqual(row.discounts, [], 'it is not on the invoice, which has no shipping');
    has(await one(DiscountModel, once.id), { used_on_id: null, is_active: true }, 'and waits for the next one');
    ({ row } = await create(InvoiceModel, { ...body, discounts: [], lines: [{ description: 'Small', quantity: 1, unit_amount: 1000 }], include_pending: true }));
    has((await action(InvoiceModel, 'issue', row)).row, { shipping_amount: 0, total_amount: 1000 }, 'where it takes the shipping off');
    assert.equal((await one(DiscountModel, once.id)).used_on_id, row.id, 'and is used');

    ({ row } = await create(InvoiceModel, body));
    ({ row } = await action(InvoiceModel, 'remove_line', row, { line: row.lines[0].id }));
    await refused(() => action(InvoiceModel, 'issue', row), 409, 'wrong_state', 'issuing shipping alone');
    await save(ShippingOptionModel, { issuer: slug, slug: 'local', name: 'Local', amount: 900, regions: ['US', 'CA-ON'] });
    const local = (ship_to) => create(InvoiceModel, { account: account.id, lines, shipping: { option: 'local' }, ship_to });
    for (const ship_to of [{ country: 'MX' }, { country: 'CA', region: 'QC' }]) {
        await refused(() => local(ship_to), 400, 'invalid_field', `shipping to ${JSON.stringify(ship_to)}`);
    }
    for (const ship_to of [{ country: 'US', region: 'TX' }, { country: 'CA', region: 'ON' }]) has((await local(ship_to)).row, { shipping_amount: 900 }, 'where it does ship');

    // Goodwill that is taken back was never money.
    const { row: gift } = await create(PaymentModel, { amount: 700, method_kind: 'goodwill', received_on: today(), reason: 'Sorry' }, await one(BillingAccountModel, account.id));
    if (landed(14833)) await refused(() => action(PaymentModel, 'refund', gift, { reason: 'By mistake' }), 409, 'wrong_state', 'a refund of what did not come online');
    await action(PaymentModel, 'return_payment', gift, { reason: 'By mistake' });
    assert.deepEqual((await list(BillingEventModel, { payment: gift.id, sort: 'id' })).map((event) => event.kind), ['credit.granted', 'credit.taken_back'], 'the history of goodwill');
}

/** #14831: an issuer's provider, and a customer who starts to pay. Nobody finishes the provider's page here. */
async function online(issuer, slug, me) {
    const { IssuerModel, BillingAccountModel, InvoiceModel, BillingProviderModel, PaymentAttemptModel, BillingEventModel } = admin;
    const account = await save(BillingAccountModel, { issuer: slug, name: 'Verify Online', email: 'pay@example.com', user: me, mode: 'test' });
    let { row: bill } = await create(InvoiceModel, { account: account.id, lines: [{ description: 'Service', quantity: 1, unit_amount: 4200 }] });
    ({ row: bill } = await action(InvoiceModel, 'issue', bill));
    const fresh = async (hook) => { qc.clear(); return read(hook); };
    const button = async () => {
        const { can_pay_online, pay_with } = await fresh(() => billing.useMyInvoice(bill.uuid));
        assert.equal(can_pay_online, pay_with.length > 0, 'both say the same');
        return pay_with;
    };
    assert.deepEqual(await button(), [], 'nobody takes payments yet');

    const wanted = { issuer: slug, kind: 'fake', mode: 'test' };
    let provider = shaped('provider', await save(BillingProviderModel, wanted));
    await refused(() => save(BillingProviderModel, wanted), 409, 'already_exists', 'a second provider for the same money');
    const hex = (size) => Buffer.from(crypto.getRandomValues(new Uint8Array(size))).toString('hex');
    const webhook_secret = hex(24);
    ({ row: provider } = await action(BillingProviderModel, 'set_keys', provider, { api_key: `fk_test_${hex(12)}_${hex(24)}`, webhook_secret }));
    has(provider, { has_keys: true, is_active: true }, 'its keys are set');
    shaped('provider list', (await list(BillingProviderModel, { issuer }))[0]);
    assert.deepEqual(await button(), [], 'there is no address to come back to');
    await edit(IssuerModel, await one(IssuerModel, issuer), { return_origins: ['https://portal.example.com'] });
    assert.deepEqual(await button(), ['card', 'bank_debit'], 'now the customer can pay');

    const return_url = 'https://portal.example.com/billing';
    const pay = async (values) => (await my('pay', { uuid: bill.uuid, values: { return_url, ...values } })).result;
    const status = async (payment) => shaped('my payment', await fresh(() => billing.useMyPayment(payment.uuid))).status;
    await refused(() => pay({ amount: 4201 }), 422, 'over_limit', 'paying more than is owed');
    const first = await pay();
    has(shaped('my payment', first.payment), { status: 'waiting', amount: 4200, currency: 'USD' }, 'a payment that waits');
    assert.match(first.redirect_url, /^https:/, 'and the page to pay on');
    const second = await pay({ amount: 4000 });
    assert.deepEqual([await status(first.payment), await status(second.payment)], ['canceled', 'waiting'], 'a new try closes the page before it');
    const attempts = await list(PaymentAttemptModel, { invoice: bill.id, sort: 'id' });
    assert.deepEqual(attempts.map((row) => shaped('attempt list', row).status), ['canceled', 'action_required'], 'what staff see');
    has(shaped('attempt', await one(PaymentAttemptModel, attempts[1].id)), { amount: 4000, payment_method: null }, 'one attempt');

    has(await fresh(() => billing.useMyMethods(account.uuid)), { rows: [], can_save: true }, 'no saved method yet');
    assert.match((await my('save_method', { values: { account: account.uuid, return_url } })).result.redirect_url, /^https:/, 'the page to save one');

    // A form for the project's own page needs a public key. One hook, so what is refused keeps its request ID.
    const own = await mount(() => billing.useMyBillingAction('pay'));
    const press = async (values) => shaped('my pay', (await run(() => own.now.mutateAsync({ uuid: bill.uuid, values }))).result);
    await refused(() => press({ return_url, embedded: true }), 400, 'not_supported', 'a form without a public key');
    has(await press({ return_url }), { form: null }, 'the same request goes on without one');
    const public_key = `fpk_test_${hex(24)}`;
    ({ row: provider } = await action(BillingProviderModel, 'set_keys', provider, { public_key }));
    const { form, redirect_url, payment } = await press({ return_url, embedded: true });
    assert.deepEqual([{ ...form, client_secret: typeof form.client_secret }, redirect_url, payment.status], [{ provider: 'fake', client_secret: 'string', public_key }, null, 'waiting'], 'a form, and no page');
    // A bank transfer needs neither, from the amount that the business names.
    await edit(IssuerModel, await one(IssuerModel, issuer), { bank_transfer_min_amount: 4200 });
    assert.deepEqual(await button(), ['card', 'bank_debit', 'bank_transfer'], 'a bank transfer as well');
    await refused(() => my('pay', { uuid: bill.uuid, values: { transfer: true, amount: 4000 } }), 422, 'over_limit', 'a bank transfer of less');
    const sent = await press({ transfer: true });
    has(sent, { redirect_url: null, form: null, payment: { ...sent.payment, status: 'awaiting_transfer', amount: 4200 } }, 'it waits for the money');
    has(shaped('my transfer', sent.payment.transfer), { missing_amount: 4200 }, 'and says where to send it');
    assert.equal(await status(payment), 'canceled', 'which closes the form');
    const waits = await fresh(() => billing.useMyInvoice(bill.uuid));
    has(waits, { revision: bill.revision, status: 'open', transfer: sent.payment.transfer, pay_with: ['card', 'bank_debit', 'bank_transfer'] }, 'the bill waits, and is the same bill');
    await own.close();
    const last = await pay();
    assert.equal(await status(sent.payment), 'canceled', 'paying in another way ends the transfer');
    assert.equal((await fresh(() => billing.useMyInvoice(bill.uuid))).transfer, null, 'also on the bill');

    ({ row: bill } = await action(InvoiceModel, 'void', await one(InvoiceModel, bill.id), { reason: 'Not needed' }));
    has(bill, { status: 'void', pending_amount: 0 }, 'staff can void it while the page is open');
    assert.equal(await status(last.payment), 'canceled', 'which closes the page');
    const kinds = (await list(BillingEventModel, { invoice: bill.id, sort: 'id' })).map((row) => row.kind);
    assert.deepEqual(kinds, ['invoice.created', 'invoice.issued', ...Array(6).fill('payment.started'), 'invoice.voided'], 'the history of that invoice');
    if (LIVE) {     // the mock takes any address, so that it works on every dev server
        await refused(() => my('save_method', { values: { account: account.uuid, return_url: 'https://elsewhere.example.com/' } }), 400, 'invalid_field', 'another address to come back to');
        await webhook(provider, webhook_secret, attempts[1].provider_ref);
    }
    return account;
}

/** Only a server receives webhooks. The fake provider signs `<time>.<body>`. */
async function webhook(provider, secret, object_ref) {
    const { createHmac } = await import('node:crypto');
    const body = JSON.stringify({ id: `fevt_${Date.now()}`, type: 'payment.changed', object_kind: 'payment', object_ref, account: provider.account_ref, mode: 'test' });
    const at = Math.floor(Date.now() / 1000);
    const send = async (key) => (await fetch(new URL(provider.webhook_path, env('API')), {
        method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Fake-Signature': `t=${at},v1=${createHmac('sha256', key).update(`${at}.${body}`).digest('hex')}` },
    })).status;
    assert.equal(await send('wrong'), 400, 'a wrong signature is refused');
    assert.equal(await send(secret), 200, 'a signed webhook is accepted');
    const [event] = await list(admin.ProviderEventModel, { provider: provider.id });
    has(shaped('provider_event list', event), { kind: 'payment.changed', object_ref }, 'and is on record');
    shaped('provider_event', await one(admin.ProviderEventModel, event.id));
}

/** #14834: a plan from its first price to its last day, and what the customer reads. The server's hourly run is not part of it. */
async function recurring(issuer, slug, account) {
    const { IssuerModel, BillingPlanModel, SubscriptionModel, InvoiceModel, DiscountModel, PaymentModel, BillingAccountModel, BillingEventModel } = admin;
    const wanted = { issuer: slug, slug: 'basic', name: 'Basic', interval: 'month', accounting_code: 'PLANS' };
    let plan = shaped('plan', await save(BillingPlanModel, wanted));
    has(plan, { interval: 'month', calendar_month: false, is_active: true, prices: [], current_prices: [] }, 'a new plan has no price');
    await refused(() => save(BillingPlanModel, wanted), 409, 'already_exists', 'the same slug again');
    await refused(() => save(BillingPlanModel, { issuer: slug, slug: 'other', name: 'Other' }), 400, 'invalid_field', 'a plan without an interval');
    await refused(() => save(BillingPlanModel, { ...wanted, slug: 'other', interval: 'year', calendar_month: true }), 400, 'invalid_field', 'a yearly plan on the 1st');

    const start = async (values) => shaped('subscription', (await create(SubscriptionModel, { account: account.id, plan: 'basic', ...values })).row);
    await refused(() => start({}), 400, 'invalid_field', 'a plan without a price');
    for (const [unit_amount, starts_on] of [[2500, today()], [4000, today(40)], [3000, today()]]) {
        ({ row: plan } = await action(BillingPlanModel, 'add_price', plan, { currency: 'USD', unit_amount, starts_on }));
    }
    plan.prices.forEach((row) => shaped('plan price', row));
    assert.deepEqual(plan.prices.map((row) => row.unit_amount), [4000, 3000, 2500], 'its prices, the latest first');
    has(plan, { current_prices: [{ currency: 'USD', unit_amount: 3000 }], revision: 4 }, 'of two for one day the newer counts');
    shaped('plan list', (await list(BillingPlanModel, { issuer }))[0]);
    await refused(() => start({ plan: 'nothing' }), 404, 'not_found', 'an unknown plan');
    await refused(() => start({ pay_first: true, starts_on: today(5) }), 400, 'invalid_field', 'a sign-up on a later day');
    const later = await start({ starts_on: today(50) });
    has(later, { state: 'pending', unit_amount: 3000, period_start: null, bills_on: today(50), pay_invoice: null }, 'a plan that starts later');

    let row = await start({ pay_first: true, quantity: 2, reference: 'V-1' });
    has(row, { status: 'pending', starts_on: today(), bills_on: null }, 'a sign-up that waits for its payment');
    const billOf = async () => one(InvoiceModel, (await list(InvoiceModel, { account: account.id, recurring_on__isnull: false, sort: '-id' }))[0].id);
    let bill = shaped('invoice', await billOf());
    has(bill, { uuid: row.pay_invoice, state: 'issued', total_amount: 6000, due_on: today(), recurring_on: today() }, 'its bill');
    has(shaped('line', bill.lines[0]), { subscription_id: row.id, kind: 'subscription', period_start: today(), period_end: row.period_end, accounting_code: 'PLANS' }, 'one period on one line');
    const received = { amount: 6000, method_kind: 'bank', received_on: today(), invoices: [{ invoice: bill.id }] };
    let { row: payment } = await create(PaymentModel, received, await one(BillingAccountModel, account.id));
    row = await one(SubscriptionModel, row.id);
    has(row, { status: 'active', pay_invoice: null, bills_on: row.period_end }, 'paid, so it runs');

    // What the customer reads, and the end of a plan.
    const fresh = async (hook) => { qc.clear(); return read(hook); };
    const mine = async () => (await fresh(() => billing.useMySubscriptions(account.uuid))).rows;
    const shown = (await mine()).map((each) => shaped('my subscription', each));
    assert.deepEqual(shown.map((each) => each.status), ['active', 'pending'], 'the newest first');
    has(shaped('my plan', shown[0].plan), { name: 'Basic', interval: 'month' }, 'by the name of its plan');
    const discount = { account: account.id, name: 'Partner', reason: 'Program', subscription: row.id };
    await refused(() => create(DiscountModel, { ...discount, fixed_amount: 500 }), 400, 'invalid_field', 'a discount for one plan is a percent');
    has(shaped('discount', (await create(DiscountModel, { ...discount, percent_bps: 1000 })).row), { subscription_id: row.id }, 'and takes its account and its plan');
    const overview = shaped('my overview', await fresh(() => billing.useMyOverview(account.uuid)));
    has(overview, { balance_amount: 0, overdue_amount: 0, next_invoice: { date: row.period_end, estimated_amount: 5400, plus_tax: false } }, 'the next bill, with that discount');
    const leave = () => my('cancel', { uuid: row.uuid, revision: row.revision });
    await refused(leave, 400, 'not_supported', 'customers cannot end a plan by default');
    await edit(IssuerModel, await one(IssuerModel, issuer), { customer_can_cancel: true });
    has((await fresh(() => billing.useMyAccounts())).rows.find((each) => each.uuid === account.uuid).can, { pay: true, cancel: true }, 'now they can');
    has(shaped('my subscription', (await leave()).result), { status: 'active', ends_on: row.period_end, bills_on: null }, 'it runs until the end of what was billed');
    await refused(leave, 409, 'record_changed', 'ending an old revision');
    ({ row } = await action(SubscriptionModel, 'undo_cancel', await one(SubscriptionModel, row.id), { reason: 'Stays' }));
    has(row, { ends_on: null, bills_on: row.period_end }, 'until then that can be taken back');
    await refused(() => action(SubscriptionModel, 'undo_cancel', row, { reason: 'x' }), 409, 'wrong_state', 'once');

    // The payment bounces, the bill was wrong, and the period is billed again.
    ({ row: payment } = await action(PaymentModel, 'return_payment', payment, { reason: 'Bounced' }));
    ({ row: bill } = await action(InvoiceModel, 'void', await one(InvoiceModel, bill.id), { reason: 'Wrong price' }));
    const { row: again } = await action(InvoiceModel, 'rebill', bill);
    has(again, { state: 'draft', recurring_on: bill.recurring_on, total_amount: 5400 }, 'a void bill of a plan, once more');
    has(again.lines[0], { subscription_id: row.id, period_start: bill.lines[0].period_start, period_end: row.period_end }, 'for the same period');
    await refused(() => action(InvoiceModel, 'rebill', bill), 409, 'wrong_state', 'but only once');
    row = await one(SubscriptionModel, row.id);
    ({ row } = await action(SubscriptionModel, 'cancel', row, { reason: 'Closed', ends_on: today() }));
    has(row, { state: 'ended', ends_on: today(), bills_on: null }, 'ended today');
    await refused(() => action(SubscriptionModel, 'undo_cancel', row, { reason: 'x' }), 409, 'wrong_state', 'and not after it');

    row = await start({ pay_first: true });
    ({ row } = await action(SubscriptionModel, 'cancel', row, { reason: 'Changed their mind' }));
    has(row, { state: 'ended', ends_on: row.starts_on, pay_invoice: null }, 'a sign-up that was not paid never ran');
    has(await billOf(), { state: 'void' }, 'and nobody owes its bill');
    row = await start({ pay_first: true });
    await action(InvoiceModel, 'void', await billOf(), { reason: 'Wrong plan' });
    row = await one(SubscriptionModel, row.id);
    has(row, { state: 'pending', pay_invoice: null }, 'without its bill a sign-up goes on waiting');
    has((await action(SubscriptionModel, 'cancel', row, { reason: 'Never paid' })).row, { state: 'ended', ends_on: row.starts_on }, 'until someone ends it');
    ({ row } = await action(SubscriptionModel, 'cancel', await start({}), { reason: 'By mistake' }));
    has(row, { state: 'ended', ends_on: today() }, 'a plan that was never billed ends at once');
    (await list(SubscriptionModel, { account: account.id })).forEach((each) => shaped('subscription list', each));
    const kinds = (await list(BillingEventModel, { account: account.id, sort: 'id', size: 100 })).filter((event) => event.kind.startsWith('subscription.'));
    assert.deepEqual(kinds.map((event) => event.kind.split('.')[1]), ['created', 'created', 'started', 'end_set', 'end_cleared', 'ended', 'created', 'ended', 'created', 'ended', 'created', 'started', 'ended'],
        'the history of these plans');
    assert.deepEqual([kinds[2].user_id, kinds[2].actor_name], [null, null], 'a plan that starts because it was paid was started by nobody');

    // Automatic payment, without a saved method.
    const terms = shaped('my autopay', await fresh(() => billing.useMyAutopay(account.uuid)));
    has(terms, { enabled: false, max_amount: null, starts_on: null, method: null }, 'automatic payment is off');
    const allow = (values) => my('autopay', { values: { account: account.uuid, ...values } });
    await refused(() => allow({ enabled: true, version: 'old' }), 409, 'record_changed', 'a yes to other words');
    await refused(() => allow({ enabled: true, version: terms.version }), 409, 'wrong_state', 'a yes without a method to charge');
    has(shaped('my autopay', (await allow({ enabled: false })).result), { enabled: false }, 'no is always accepted');
    const now = await one(BillingAccountModel, account.id);
    await refused(() => action(BillingAccountModel, 'stop_autopay', now, {}), 400, 'invalid_field', 'staff turn it off with a reason');
    has((await action(BillingAccountModel, 'stop_autopay', now, { reason: 'Asked by phone' })).row, { autopay: null, revision: now.revision }, 'off already, so nothing changes');

    const { data: options } = await client.mojoCall('/api/billing/options', { params: { account: account.id } });
    assert.deepEqual(shaped('options', options).plans, [{ slug: 'basic', name: 'Basic', interval: 'month', calendar_month: false, unit_amount: 3000 }], 'what this account can choose from');
}

/** #14836: how a bill looks, and the pages that open without signing in. None of them changes the invoice. */
async function links(issuer, account) {
    const { IssuerModel, InvoiceModel, BillingNoticeModel } = admin;
    const look = { logo_url: 'https://portal.example.com/logo.png', brand_color: '#0f766e', footer: 'Company number 12345\nThank you' };
    has(shaped('issuer', (await edit(IssuerModel, await one(IssuerModel, issuer), look)).row), look, 'a logo, a colour and a footer');
    let { row: bill } = await create(InvoiceModel, { account: account.id, lines: [{ description: 'Service', quantity: 1, unit_amount: 1000 }] });
    for (const name of ['create_link', 'revoke_links']) await refused(() => action(InvoiceModel, name, bill), 409, 'wrong_state', `${name} of a draft`);
    await refused(() => my('print', { uuid: bill.uuid }), 404, 'not_found', 'a page of a draft');
    ({ row: bill } = await action(InvoiceModel, 'issue', bill));
    await edit(IssuerModel, await one(IssuerModel, issuer), { footer: 'Another one' });
    has((await one(InvoiceModel, bill.id)).issued_by_profile, look, 'an issued bill keeps how it looked');
    qc.clear();
    has(shaped('my issuer', (await read(() => billing.useMyInvoice(bill.uuid))).issuer), look, 'for the customer too');

    /** null when this live server is not set up for it. */
    const unless = async (setting, work) => {
        try { return await work(); } catch (error) {
            if (!LIVE || billing.billingErrorCode(error) !== 'not_supported') throw error;
            unchecked.push(setting);
            return null;
        }
    };
    const link = await unless('links (BASE_URL)', () => action(InvoiceModel, 'create_link', bill));
    if (link) {
        const { url, expires_at } = link.result, token = url.split('#')[1];
        assert.match(url, /^https?:.*\/api\/billing\/pay#./, 'an address to pay on');
        assert(new Date(typeof expires_at === 'number' ? expires_at * 1000 : expires_at) > Date.now(), 'which works until a day');
        shaped('my print link', (await my('print', { uuid: bill.uuid })).result);
        const open = async () => (await fetch(new URL('/api/billing/guest/invoice', env('API')), {
            method: 'POST', body: JSON.stringify({ token }), headers: { 'Content-Type': 'application/json' },
        })).json();
        if (LIVE) {
            const { data } = await open();
            has(data, { revision: bill.revision, status: 'open', can_pay: true, balance_text: 'USD 10.00' }, 'whoever holds it sees that bill');
            assert(data.html.invoice.includes(bill.number) && data.html.invoice.includes('Company number 12345'), 'as the business prints it');
        }
        has((await action(InvoiceModel, 'revoke_links', bill)).row, { revision: bill.revision }, 'and it stops working');
        if (LIVE) has(await open(), { status: false, error_code: 'not_found' }, 'for whoever has it');
    }
    const sent = await unless('emails (BILLING_EMAIL_ENABLED)', () => action(InvoiceModel, 'send', bill));
    if (sent) has(sent.row, { revision: bill.revision }, 'sent again');
    // A server sends its emails a moment later, so there may be none yet.
    (await list(BillingNoticeModel, { account: account.id })).forEach((row) => shaped('notice', row));
    ({ row: bill } = await action(InvoiceModel, 'void', await one(InvoiceModel, bill.id), { reason: 'Not needed' }));
    await refused(() => my('print', { uuid: bill.uuid }), 409, 'wrong_state', 'a page of a void invoice');
}

/** #14838: a connection for test documents, the lines without a code, and the spreadsheet. A server's own job sends the documents. */
async function books(slug, account) {
    const { AccountingConnectionModel, AccountingLinkModel, InvoiceModel } = admin;
    const connect = (values) => save(AccountingConnectionModel, { issuer: slug, kind: 'fake', mode: 'test', starts_on: today(), ...values });
    await refused(() => connect({ kind: 'paper' }), 400, 'invalid_field', 'an unknown accounting system');
    await refused(() => connect({ mode: 'live' }), 400, 'not_supported', 'the fake books take no live money');
    await refused(() => connect({ starts_on: 'soon' }), 400, 'invalid_field', 'a day that is none');
    let connection = shaped('accounting', await connect({}));
    has(connection, { kind: 'fake', mode: 'test', starts_on: today(), is_active: true, revision: 1 }, 'a new connection');
    assert.deepEqual(Object.keys(connection.queue).sort(), ['failed', 'unknown', 'waiting'], 'and what it still has to send');
    await refused(() => connect({}), 409, 'already_exists', 'a second connection for the same money');
    ({ row: connection } = await edit(AccountingConnectionModel, connection, { is_active: false }));
    has(connection, { is_active: false, revision: 2 }, 'switched off');
    shaped('accounting list', (await list(AccountingConnectionModel, { kind: 'fake', sort: '-id' }))[0]);
    for (const row of await list(AccountingLinkModel, { connection: connection.id })) shaped('accounting event', shaped('accounting_link list', row).event);

    const asked = { issuer: slug, mode: 'test' }, ask = (name, params) => client.mojoCall(`/api/billing/accounting/${name}`, { params: { ...asked, ...params } });
    const missing = await ask('missing', { size: 1 });
    const invoice = await one(InvoiceModel, shaped('missing code', missing.data[0]).invoice);
    has(missing.data[0], { number: invoice.number, line: invoice.lines[0].id, net_amount: invoice.lines[0].net_amount }, 'a line without an accounting code');
    assert.deepEqual([missing.data.length, missing.count], [1, 2], 'one of the two: the lines of plans have the code of their plan');
    const days = { starts_on: today(), ends_on: today() };
    const { data: rows } = await ask('summary', days);
    rows.forEach((row) => shaped('accounting total', row));
    assert.deepEqual(rows.map((row) => row.kind), ['invoice', 'void', 'payment', 'payment_return'], 'what happened today, by kind');
    const content = LIVE ? await (await client.mojoReadBlob(`/api/billing/accounting/export?${new URLSearchParams({ ...asked, ...days })}`)).text() : (await ask('export', days)).data.content;
    const { lines, column } = addsUp(rows, content);
    assert(lines.some((line) => column(line, 'accounting_code') === 'PLANS' && column(line, 'customer_ref') === account.uuid), 'with the code of each line and the customer');
    await refused(() => ask('summary', { ...days, starts_on: today(-400) }), 400, 'invalid_field', 'more than a year');
    await refused(() => ask('summary', { ...days, mode: undefined }), 400, 'invalid_field', 'neither live nor test');
}

/** #14832: the rates of the business itself, on a draft, a bill and a credit, and what a tax service is told. */
async function taxes(issuer, account, tester) {
    const { IssuerModel, BillingAccountModel, InvoiceModel, TaxExemptionModel, TaxRecordModel, BillingEventModel } = admin;
    const setUp = async (values) => (await edit(IssuerModel, await one(IssuerModel, issuer), values)).row;
    const tax_ids = [{ name: 'EIN', value: '12-3456789' }];
    has(shaped('issuer', await setUp({
        tax_provider: 'fixed', tax_ids, tax_rates: [{ region: 'US-TX', name: 'Sales tax', percent: '8.25' }, { region: 'DE', name: 'VAT', percent: '19', reverse_charge: true }],
    })), { tax_provider: 'fixed', tax_ids, bank_hold_days: 5, transfer_wait_days: 14 }, 'a business with rates of its own');
    const texas = { line1: '1 Main Street', city: 'Austin', region: 'TX', postal_code: '78701', country: 'US' };
    const lines = [{ description: 'Kit', quantity: 1, unit_amount: 10_010 }, { description: 'Course', quantity: 1, unit_amount: 5000, tax_category: 'nontaxable' }];
    const taxOf = async (id) => (await write(() => InvoiceModel.useAction('calculate_tax'), { id, payload: true })).row;
    const mine = async (bill) => { qc.clear(); return shaped('my invoice', await read(() => billing.useMyInvoice(bill.uuid))); };

    // Without an address nobody knows the rate.
    has(shaped('preview', await admin.previewInvoice({ account: account.id, lines })), { tax_status: 'held', tax_problem: 'address_incomplete', tax_amount: null, total_amount: 15_010, taxes: [] }, 'a preview without the tax');
    let { row: bill } = await create(InvoiceModel, { account: account.id, lines, supplied_on: today(-1) });
    await refused(() => taxOf(bill.id), 422, 'tax_problem', 'the tax without an address');
    has(await one(InvoiceModel, bill.id), { tax_status: 'held', tax_problem: 'address_incomplete', tax_amount: 0, total_amount: 15_010, revision: bill.revision }, 'and the draft says why');
    await refused(() => action(InvoiceModel, 'issue', bill), 422, 'tax_problem', 'issuing it');

    account = await one(BillingAccountModel, account.id);
    ({ row: account } = await edit(BillingAccountModel, account, { billing_address: texas }));
    const sales = [{ name: 'Sales tax', percent: '8.25', taxable_amount: 10_010, amount: 826 }];
    bill = await taxOf(bill.id);
    has(shaped('invoice', bill), { tax_status: 'ready', tax_problem: '', tax_provider: 'fixed', tax_warning: false, tax_amount: 826, total_amount: 15_836, taxes: sales }, 'now it is worked out');
    shaped('invoice tax', bill.taxes[0]);
    has(shaped('line', bill.lines[0]), { net_amount: 10_010, taxable_amount: 10_010, tax_amount: 826, tax_name: 'Sales tax', tax_percent: '8.25', zero_tax_reason: '', tax_part: 'goods' }, 'a line with tax');
    has(bill.lines[1], { tax_amount: 0, zero_tax_reason: 'nontaxable' }, 'and one that has none');
    has(await taxOf(bill.id), { revision: bill.revision }, 'asking again changes nothing');

    // An exemption that arrives before the bill is issued.
    let exemption = shaped('tax_exemption', await save(TaxExemptionModel, { account: account.id, region: 'US-TX', reason: 'Resale', certificate_number: 'R-1', starts_on: today(), expires_on: today(30) }));
    has(exemption, { revision: 1, is_active: true, certificate_file_id: null }, 'it needs no approval');
    shaped('tax_exemption list', (await list(TaxExemptionModel, { account: account.id }))[0]);
    qc.clear();
    has((await read(() => billing.useMyAccounts())).rows.map((row) => shaped('my account', row)).find((row) => row.uuid === account.uuid),
        { billing_address: texas, tax_number: '', tax_exemptions: [{ region: 'US-TX', expires_on: today(30) }] }, 'the customer sees it');
    await refused(() => action(InvoiceModel, 'issue', bill), 409, 'record_changed', 'issuing another total than was on screen');
    has(await one(InvoiceModel, bill.id), { state: 'draft', tax_amount: 0, total_amount: 15_010, taxes: [] }, 'the draft has the new one');
    ({ row: exemption } = await edit(TaxExemptionModel, exemption, { region: 'US', is_active: false }));
    has(exemption, { revision: 2, is_active: false, region: 'US-TX' }, 'switched off, and always for the same place');
    bill = await taxOf(bill.id);
    ({ row: bill } = await action(InvoiceModel, 'issue', bill));
    has(bill, { state: 'issued', tax_amount: 826, balance_amount: 15_836, supplied_on: today(-1), taxes: sales }, 'issued with its tax');
    assert.deepEqual([bill.issued_by_profile.tax_ids, bill.bill_to.tax_number], [tax_ids, ''], 'with the tax numbers of both');
    await refused(() => taxOf(bill.id), 409, 'wrong_state', 'the tax of an issued bill is final');
    let shown = await mine(bill);
    has(shown, { tax_amount: 826, taxes: sales, tax_notes: [], transfer: null, refunds: [], is_disputed: false }, 'what the customer reads');
    has(shaped('my line', shown.lines[0]), { tax_amount: 826, tax_name: 'Sales tax', tax_percent: '8.25' });
    ({ row: bill } = await action(InvoiceModel, 'credit', bill, { reason: 'Damaged', lines: [{ line: bill.lines[0].id, amount: 4004 }] }));
    has(bill, { credited_amount: 4334, balance_amount: 11_502 }, 'a credit gives its tax back');
    assert.deepEqual([bill.credit_notes[0].tax_amount, bill.credit_notes[0].total_amount], [330, 4334]);
    await refused(() => action(InvoiceModel, 'use_transfer', bill), 409, 'wrong_state', 'no bank transfer has arrived');
    assert.deepEqual(await list(BillingAccountModel, { issuer, unplaced: 1 }), [], 'and no account has one');

    // A tax number changes the tax only after someone looked it up.
    ({ row: account } = await edit(BillingAccountModel, account, { billing_address: { line1: 'Beispielweg 1', city: 'Berlin', postal_code: '10115', country: 'DE' }, tax_number: 'DE123456789' }));
    has(account, { tax_number: 'DE123456789', tax_number_confirmed: false }, 'a new tax number');
    has(await admin.previewInvoice({ account: account.id, lines }), { tax_amount: 1902, total_amount: 16_912 }, 'VAT');
    await refused(() => action(BillingAccountModel, 'confirm_tax_number', account, {}), 400, 'invalid_field', 'confirming it without a reason');
    ({ row: account } = await action(BillingAccountModel, 'confirm_tax_number', account, { reason: 'Looked up' }));
    has(account, { tax_number_confirmed: true }, 'confirmed');
    ({ row: bill } = await create(InvoiceModel, { account: account.id, lines }));
    ({ row: bill } = await action(InvoiceModel, 'issue', await taxOf(bill.id)));
    has(bill.lines[0], { tax_amount: 0, zero_tax_reason: 'reverse_charge' }, 'so the customer accounts for the VAT');
    shown = await mine(bill);
    assert.deepEqual(shown.tax_notes, [(await one(IssuerModel, issuer)).reverse_charge_note], 'and the bill says so');
    assert.equal(shown.bill_to.tax_number, 'DE123456789');
    ({ row: bill } = await create(InvoiceModel, { account: account.id, lines, ship_to: { ...texas, region: 'NV' } }));
    bill = await taxOf(bill.id);
    has(bill, { tax_status: 'ready', tax_warning: true, tax_amount: 0 }, 'a place without a rate');
    assert.equal(bill.lines[0].zero_tax_reason, 'not_registered');
    const kinds = (await list(BillingEventModel, { account: account.id, sort: 'id', size: 100 })).map((row) => row.kind);
    for (const kind of ['exemption.created', 'exemption.updated', 'account.tax_number_confirmed']) assert(kinds.includes(kind), `${kind} is in the history`);

    // A tax service is told of each sale, and of what is taken back.
    await setUp({ tax_provider: 'fake' });
    await edit(BillingAccountModel, await one(BillingAccountModel, tester.id), { billing_address: texas });
    ({ row: bill } = await create(InvoiceModel, { account: tester.id, lines }));
    ({ row: bill } = await action(InvoiceModel, 'issue', await taxOf(bill.id)));
    has(bill, { tax_provider: 'fake', tax_amount: 826 }, 'a bill whose tax came from a tax service');
    await action(InvoiceModel, 'void', bill, { reason: 'By mistake' });
    const records = await list(TaxRecordModel, { invoice: bill.id, sort: 'id' });
    assert.deepEqual(records.map((row) => [shaped('tax_record list', row).kind, row.part]), [['sale', 'goods'], ['reversal', 'goods']], 'its sale and what was taken back');
    shaped('tax_record', await one(TaxRecordModel, records[0].id));
    await refused(() => write(() => TaxRecordModel.useAction('retry'), { id: records[0].id, payload: true }), 409, 'wrong_state', 'only a failed one is sent again');
    await setUp({ tax_provider: '' });
}

/** What only a provider makes: every row that this server has. */
async function provided() {
    for (const [model, name] of [['RefundModel', 'refund'], ['DisputeModel', 'dispute'], ['PayoutModel', 'payout'], ['PayoutItemModel', 'payout_item']]) {
        const rows = await list(admin[model], { size: 100 });
        if (!rows.length) unchecked.push(`${name} (no rows)`);
        for (const row of rows) {
            shaped(REPLIES[`${name} list`] ? `${name} list` : name, row);
            shaped(name, await one(admin[model], row.id));
        }
    }
}

// ── What only the mock can show ───────────────────────────────────────

/** The type that describes each reply. */
const TYPES = {
    'billing/types.ts': {
        BillingApproval: 'approval ref', InvoiceIssuer: 'my issuer', MyAccount: 'my account', MyInvoiceRow: 'my invoice list', MyInvoice: 'my invoice', MyInvoiceLine: 'my line',
        InvoiceTax: 'invoice tax', MyTransfer: 'my transfer', MyRefund: 'my refund', MyPayResult: 'my pay', MyInvoicePayment: 'my payment line', MyPayment: 'my payment', MyPaymentMethod: 'my method', MyPlan: 'my plan', MySubscription: 'my subscription',
        MyScheduledChange: 'my scheduled change', MyOverview: 'my overview', MyAutopay: 'my autopay', MyPrintLink: 'my print link',
    },
    'admin/billing/types.ts': {
        IssuerRef: 'issuer ref', IssuerRow: 'issuer list', Issuer: 'issuer', BillingAccountRef: 'account ref', BillingAccountRow: 'account list', BillingAccount: 'account',
        InvoiceRow: 'invoice list', Invoice: 'invoice', InvoiceLine: 'line', PaymentAllocation: 'allocation', InvoicePreview: 'preview', PaymentRow: 'payment list', Payment: 'payment',
        BillingEventRow: 'event list', BillingEvent: 'event', DiscountRow: 'discount list', Discount: 'discount', PendingItemRow: 'pending_item list', PendingItem: 'pending_item',
        ShippingOptionRow: 'shipping_option list', ShippingOption: 'shipping_option', CreditNoteRow: 'credit_note list', CreditNote: 'credit_note', ApprovalRow: 'approval list',
        Approval: 'approval', PaymentAttemptRow: 'attempt list', PaymentAttempt: 'attempt', PaymentMethodRef: 'method ref', BillingProviderRow: 'provider list',
        BillingProvider: 'provider', ProviderEventRow: 'provider_event list', ProviderEvent: 'provider_event', TaxExemptionRow: 'tax_exemption list', TaxExemption: 'tax_exemption',
        TaxRecordRow: 'tax_record list', TaxRecord: 'tax_record', PaymentRef: 'payment ref', RefundRow: 'refund list', Refund: 'refund', DisputeRow: 'dispute list', Dispute: 'dispute',
        PayoutRow: 'payout list', Payout: 'payout', PayoutItem: 'payout_item', PlanRef: 'plan ref', BillingPlanRow: 'plan list', BillingPlan: 'plan', PlanPrice: 'plan price', SubscriptionRow: 'subscription list', Subscription: 'subscription',
        ScheduledChange: 'scheduled change', BillingOptions: 'options', BillingNotice: 'notice', InvoiceViewRow: 'invoice_view', AccountingConnectionRow: 'accounting list',
        AccountingConnection: 'accounting', AccountingLinkRow: 'accounting_link list', AccountingLink: 'accounting_link', AccountingEvent: 'accounting event',
        AccountingTotal: 'accounting total', MissingCode: 'missing code',
    },
};
/** The types name the same fields as REPLIES, so a page cannot read one that is never sent. */
async function types() {
    const { default: ts } = await import('typescript');
    const files = Object.keys(TYPES).map((name) => `${process.cwd()}${SRC}/${name}`);
    const program = ts.createProgram(files, { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022 });
    const checker = program.getTypeChecker();
    Object.values(TYPES).forEach((names, i) => {
        const found = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(files[i])));
        for (const [name, reply] of Object.entries(names)) {
            const symbol = found.find((each) => each.name === name) ?? assert.fail(`${name} is not exported`);
            const sent = Object.values(REPLIES[reply]).flatMap((list) => list.split(' ')).map((key) => key.split(':')[0]);
            assert.deepEqual(checker.getDeclaredTypeOfSymbol(symbol).getProperties().map((field) => field.name).sort(), sent.sort(), `${name} must have the fields of "${reply}"`);
        }
    });
    assert.deepEqual(Object.values(TYPES).flatMap(Object.values).sort(), Object.keys(REPLIES).sort(), 'every reply has a type');
}

// Who may read, write and do what, from the contract page and the plans of the
// later tasks: view, manage, then each action. `sys.` needs a global permission.
const LETTERS = { v: 'view_billing', m: 'manage_billing', r: 'record_payments', f: 'refund_payments', a: 'approve_money', c: 'configure_billing' };
const ACCESS = {
    issuer: 'sys.vmc sys.c',
    account: 'vmr m stop_autopay=m confirm_tax_number=m hold=m release_hold=m',
    invoice: 'vmr m issue=m void=m write_off=m use_credit=m add_line=m remove_line=m add_discount=m remove_discount=m set_shipping=m credit=m rebill=m send=m '
        + 'revoke_links=m create_link=m use_transfer=m calculate_tax=m',
    payment: 'vmrf r return_payment=r refund=f',
    event: 'vm -', discount: 'vm m end=m', pending_item: 'vm m remove=m', shipping_option: 'sys.vm sys.m', credit_note: 'vm -',
    approval: 'vmrfa a approve=a reject=a',
    attempt: 'vmr -', provider: 'sys.vmc sys.c set_keys=sys.c', provider_event: 'sys.vmc -',
    refund: 'vmrf -', dispute: 'vmrf - set_payment=r', payout: 'sys.vm -', payout_item: 'sys.vm -', tax_exemption: 'vm m', tax_record: 'vm - retry=m',
    plan: 'sys.vm sys.m add_price=sys.m', subscription: 'vm m cancel=m undo_cancel=m change=m force_change=m cancel_change=m preview_change=m',
    notice: 'vm -', invoice_view: 'vm -', accounting: 'sys.vmc sys.c', accounting_link: 'sys.vm sys.m retry=sys.m',
};
const spelled = (code) => [...code.replace('sys.', '')].map((letter) => `${code.startsWith('sys.') ? 'sys.' : ''}${LETTERS[letter]}`).sort();
function permitted(name, { permissions, actions }) {
    const [view, manage, ...rest] = ACCESS[name].split(' ');
    const shown = (perms) => perms && [...perms].sort();
    assert.deepEqual([shown(permissions.view), shown(permissions.manage)], [spelled(view), manage === '-' ? undefined : spelled(manage)], `${name}: who may read and write`);
    assert.deepEqual(Object.fromEntries(Object.entries(actions).map(([key, def]) => [key, shown(def.permissions)])),
        Object.fromEntries(rest.map((part) => part.split('=')).map(([key, code]) => [key, spelled(code)])), `${name}: who may do what`);
}

const SHOWCASE = 'showcase.operator@nativemojo.com';
const signIn = async (email) => { client.clearTokens({ silent: true }); await run(() => client.login(email, 'mojo', { remember: false })); qc.clear(); };
const posts = () => wire.calls.filter((call) => call.method === 'POST');
const keyOf = (call, name) => (name ? call.body[name] : call.body).idempotency_key;

async function imports() {
    const requests = [];
    const { fetch } = globalThis;
    globalThis.fetch = async (...args) => { requests.push(args); throw new Error('no request at import'); };
    billing = await load('billing/index.ts');
    // The pages load later, so they are not in the entry point.
    await load('billing/pages/BillingArea.tsx');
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

/** What a person types, and what the form gets. */
async function amounts() {
    const box = document.body.appendChild(document.createElement('div')), root = createRoot(box), form = {};
    const Form = ({ currency }) => {
        const [value, setValue] = React.useState(null);
        Object.assign(form, { value, setValue });
        return React.createElement(billing.AmountInput, { currency, value, 'aria-describedby': 'help', onChange: (next, error) => { form.error = error; setValue(next); } });
    };
    const show = (currency) => run(() => root.render(React.createElement(Form, { key: currency, currency })));
    const input = () => box.querySelector('input');
    const type = (text) => run(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input(), text);
        input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const message = () => box.querySelector('.field-error')?.textContent ?? null;
    for (const [currency, text, value, error] of [['USD', '12.5', 1250, null], ['USD', '1234567.89', 123_456_789, null], ['USD', '.07', 7, null], ['USD', '', null, null],
        ['USD', '12.345', null, 'USD has at most 2 decimals'], ['USD', '12,50', null, 'Type an amount, such as 12.50'], ['JPY', '3500', 3500, null],
        ['JPY', '12.5', null, 'JPY has no decimals'], ['KWD', '1.234', 1234, null]]) {
        await show(currency);
        await type(text);
        assert.deepEqual([form.value, form.error, message()], [value, error, error], `${currency} ${text}`);
        assert.deepEqual([input().value, input().getAttribute('aria-invalid')], [text, error && 'true'], 'what was typed stays on screen');
        assert.equal(input().getAttribute('aria-describedby').split(' ').length, error ? 2 : 1);
    }
    await run(() => form.setValue(990));
    assert.equal(input().value, '0.990', 'and follows the form');
    await run(() => root.unmount());
    box.remove();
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
    const books = (row) => row.state !== 'issued' || row.total_amount === row.paid_amount + row.balance_amount + row.written_off_amount + row.credited_amount;
    assert(invoices.every(books), 'every invoice adds up');
    const processing = invoices.find((row) => row.status === 'processing');
    const attempts = await list(admin.PaymentAttemptModel, { invoice: processing.id, status: 'submitted' });
    assert.equal(attempts.length, 1, 'the money on its way is an attempt');
    const payments = await list(admin.PaymentModel, { size: 100 });
    assert(!payments.some((row) => row.attempt_id === attempts[0].id), 'and not a payment yet');
    const returned = payments.find((row) => row.state === 'returned');
    const { allocations } = await one(admin.PaymentModel, returned.id);
    has(await one(admin.InvoiceModel, allocations[0].invoice_id), { state: 'issued', paid_amount: 0 }, 'the invoice of a returned payment is open again');
    assert((await list(admin.BillingAccountModel, { credit_amount__gt: 0 })).length, 'an account with credit');
    const untaxed = invoices.find((row) => row.state === 'draft' && row.total_amount === 73_000);
    await refused(() => action(admin.InvoiceModel, 'issue', untaxed), 503, 'tax_unavailable', 'issuing while the tax service is down');
    has(await one(admin.InvoiceModel, untaxed.id), { state: 'draft', revision: untaxed.revision, tax_status: 'waiting', tax_problem: 'no_answer' }, 'and nothing was issued');
    const subscription = (await list(admin.SubscriptionModel, {})).find((row) => row.scheduled_change);
    has(shaped('scheduled change', subscription.scheduled_change), { kind: 'downgrade', effective_on: subscription.period_end }, 'a smaller plan at the period end');
    shaped('plan ref', subscription.plan);

    // Plans and automatic payment, with the filters of the staff pages.
    const found = async (model, params) => (await list(admin[model], params))[0] ?? assert.fail(`${model}: no example for ${JSON.stringify(params)}`);
    const unpaid = await found('InvoiceModel', { autopay_state: 'failed', mode: 'live', balance_amount__gt: 0 });
    assert.deepEqual((await list(admin.PaymentAttemptModel, { invoice: unpaid.id, sort: 'id' })).map((row) => [row.source, row.status, row.failure_code]),
        [['autopay', 'failed', 'insufficient_funds'], ['autopay', 'canceled', 'action_required']], 'a charge that failed twice');
    await found('InvoiceModel', { autopay_state: 'held', mode: 'live', balance_amount__gt: 0 });
    await found('InvoiceModel', { state: 'void', recurring_on__isnull: false });
    const signUps = [];
    for (const row of await list(admin.SubscriptionModel, { state: 'pending', period_start__isnull: false })) signUps.push((await one(admin.SubscriptionModel, row.id)).pay_invoice);
    assert(signUps.includes(null), 'a sign-up whose first bill was cancelled');
    has(await found('InvoiceModel', { uuid: signUps.find(Boolean) }), { state: 'issued', due_on: here() }, 'the bill of a sign-up');
    await found('SubscriptionModel', { state: 'active', ends_on__isnull: false });
    const uncoded = { is_active: true, accounting_code__in: ',' };
    assert.deepEqual([(await found('BillingPlanModel', uncoded)).slug, (await found('ShippingOptionModel', uncoded)).slug], ['pro-year', 'freight'], 'without an accounting code');
    has(await found('BillingNoticeModel', { sent_at__isnull: true }), { status: 'unknown' }, 'an email without a known result');
    assert((await list(admin.BillingNoticeModel, { invoice: unpaid.id })).some((row) => row.kind === 'payment_failed'), 'the emails about one invoice');
    await found('PaymentAttemptModel', { status: 'held' });
    await found('ProviderEventModel', { status: 'held' });
    for (const status of ['sent', 'failed', 'unknown']) shaped('accounting event', (await found('AccountingLinkModel', { status })).event);
    has(await one(admin.AccountingConnectionModel, (await found('AccountingConnectionModel', {})).id), { kind: 'fake', mode: 'test', queue: { waiting: 0, unknown: 1, failed: 1 } }, 'the books of the test accounts');

    // Tax, and what comes after a payment.
    for (const [params, values] of [[{ tax_status: 'needed' }, { tax_amount: 0 }], [{ tax_status: 'held' }, { tax_problem: 'address_incomplete' }], [{ tax_status: 'ready', tax_warning: true }, { taxes: [] }]]) {
        has(await one(admin.InvoiceModel, (await found('InvoiceModel', { state: 'draft', ...params })).id), values, `a draft with ${JSON.stringify(params)}`);
    }
    await found('InvoiceModel', { state: 'issued', tax_warning: true });
    for (const status of ['recorded', 'failed', 'waiting']) await found('TaxRecordModel', { status });
    await found('TaxRecordModel', { kind: 'reversal', credit_note__isnull: false });
    for (const params of [{ region: 'US-TX', expires_on__gte: here(), expires_on__lte: here(30) }, { expires_on__lt: here() }, { expires_on__isnull: true }, { is_active: false }]) await found('TaxExemptionModel', params);
    assert.deepEqual((await list(admin.BillingAccountModel, { unplaced: 1 })).map((row) => row.unplaced_amount), [10_000], 'a bank transfer that pays no bill');
    for (const status of ['created', 'submitted', 'action_required', 'succeeded', 'failed']) await found('RefundModel', { status });
    await found('RefundModel', { source: 'provider' });
    await found('PaymentModel', { shortfall_amount__gt: 0 });
    for (const params of [{ status: 'open', taken_amount: 0 }, { status: 'open', taken_amount__gt: 0 }, { status: 'won' }, { kind: 'dispute', status: 'lost' }, { kind: 'return', payment__isnull: false },
        { kind: 'return', payment__isnull: true }]) await found('DisputeModel', params);
    for (const contents of ['waiting', 'complete', 'mismatch', 'not_listed']) await found('PayoutModel', { contents });
    for (const row of await list(admin.PayoutModel, { contents: 'complete' })) {
        const { items } = await one(admin.PayoutModel, row.id);
        assert.equal(items.reduce((sum, item) => sum + shaped('payout_item', item).net_amount, 0), row.amount, 'a payout adds up');
    }
    const online = await list(admin.PaymentModel, { attempt__isnull: false, size: 100 });
    for (const { data: paid } of await Promise.all(online.map((row) => client.mojoCall(`/api/billing/payment/${row.id}`)))) {
        const back = (rows, name) => rows.reduce((sum, each) => sum + (each.status === 'failed' ? 0 : each[name]), 0);
        assert.deepEqual([paid.refunded_amount, paid.returned_amount], [back(paid.refunds, 'amount'), back(paid.disputes, 'taken_amount')], 'what went back of a payment');
        const used = paid.allocations.reduce((sum, part) => sum + part.amount, 0);
        assert.equal(used + paid.unused_amount + paid.refunded_amount + paid.returned_amount - paid.shortfall_amount, paid.amount, 'every online payment adds up');
    }

    const names = {
        BillingEventModel: 'event', IssuerModel: 'issuer', BillingAccountModel: 'account', PaymentModel: 'payment', DiscountModel: 'discount', PendingItemModel: 'pending_item',
        ShippingOptionModel: 'shipping_option', CreditNoteModel: 'credit_note', ApprovalModel: 'approval', PaymentAttemptModel: 'attempt',
        BillingProviderModel: 'provider', ProviderEventModel: 'provider_event', TaxExemptionModel: 'tax_exemption', RefundModel: 'refund', DisputeModel: 'dispute',
        PayoutModel: 'payout', PayoutItemModel: 'payout_item', TaxRecordModel: 'tax_record', BillingPlanModel: 'plan', SubscriptionModel: 'subscription', BillingNoticeModel: 'notice',
        InvoiceViewModel: 'invoice_view', AccountingConnectionModel: 'accounting', AccountingLinkModel: 'accounting_link', InvoiceModel: 'invoice',
    };
    assert.deepEqual(Object.keys(names).sort(), Object.keys(admin).filter((name) => name.endsWith('Model')).sort(), 'every model is checked');
    for (const [model, name] of Object.entries(names)) {
        assert.equal(admin[model].endpoint, `/api/billing/${name}`);
        permitted(name, admin[model]);
        const rows = await list(admin[model], {});
        assert(rows.length, `${name}: at least one example`);
        rows.forEach((row) => shaped(REPLIES[`${name} list`] ? `${name} list` : name, row));
        shaped(name, await one(admin[model], rows[0].id));
    }

    const saved = await one(admin.BillingAccountModel, attempts[0].account_id);
    shaped('method ref', saved.default_payment_method);
    shaped('method ref', (await one(admin.PaymentAttemptModel, attempts[0].id)).payment_method);

    // The customer pages of the same person.
    const accounts = (await read(() => billing.useMyAccounts())).rows;
    assert.deepEqual([...new Set(accounts.map((row) => `${row.mode} ${row.currency}`))].sort(), ['live JPY', 'live USD', 'test USD'], 'my accounts');
    accounts.forEach((row) => shaped('my account', row));
    assert(accounts.some((row) => row.tax_number_confirmed) && accounts.some((row) => row.tax_number && !row.tax_number_confirmed), 'a tax number that is confirmed, and one that is not');
    const main = accounts.find((row) => row.credit_amount);
    assert.deepEqual(main.tax_exemptions.map((row) => [row.region, row.expires_on]), [['US-TX', here(20)], ['US-NM', null]], 'where the customer pays no tax now');
    const states = (await read(() => billing.useMyInvoices({ size: 100 }))).rows.map((row) => row.status);
    assert(states.includes('closed') && !states.includes('written_off') && !states.includes('draft'), 'a customer sees `closed` and no draft');
    const overview = shaped('my overview', await read(() => billing.useMyOverview(main.uuid)));
    assert(overview.overdue_amount > 0 && overview.overdue_amount < overview.balance_amount && overview.next_invoice.date > today(), 'my overview');
    const plans = (await read(() => billing.useMySubscriptions(main.uuid))).rows;
    plans.forEach((row) => shaped('my plan', shaped('my subscription', row).plan));
    assert(['active', 'past_due', 'pending'].every((status) => plans.some((row) => row.status === status)), 'my plans');
    shaped('my scheduled change', plans.find((row) => row.scheduled_change).scheduled_change);
    const methods = await read(() => billing.useMyMethods(main.uuid));
    methods.rows.forEach((row) => shaped('my method', row));
    assert(methods.can_save && methods.rows.some((row) => row.is_default));
    assert.equal(wire.calls.at(-1).params.refresh, undefined);
    await read(() => billing.useMyMethods(main.uuid, { refresh: true }));
    assert.equal(wire.calls.at(-1).params.refresh, 1, '`refresh` asks the server to read the provider again');
}

/** Everything on screen follows a write, also one that was refused. */
async function screen() {
    const { InvoiceModel } = admin;
    const [draft] = await list(InvoiceModel, { state: 'draft', total_amount: 73_000 });
    const view = await mount(() => [InvoiceModel.useOne(draft.id).data, InvoiceModel.useList({ state: 'draft' }).data?.rows.find((row) => row.id === draft.id)]);
    const shows = (revision, what) => wait(() => view.now.every((row) => row?.revision === revision), what);
    await shows(draft.revision, 'the record and the list are on screen');
    const { row } = await edit(InvoiceModel, draft, { reference: 'JOB-20' });
    await shows(row.revision, 'both follow an edit');
    // Someone else changes it, and this screen does not know.
    await client.mojoCall(`${InvoiceModel.endpoint}/${draft.id}`, { method: 'POST', body: { reference: 'JOB-21', expected_revision: row.revision } });
    assert.equal(view.now[0].revision, row.revision);
    await refused(() => edit(InvoiceModel, row, { reference: 'JOB-22' }), 409, 'record_changed', 'an edit of what is on screen');
    await shows(row.revision + 1, 'both show the current record after `record_changed`');
    await view.close();

    // With nothing mounted that could ask for it, the reply itself is kept.
    qc.removeQueries({ queryKey: InvoiceModel.keys.root });
    const { row: last } = await edit(InvoiceModel, { id: draft.id, revision: row.revision + 1 }, { reference: 'JOB-23' });
    assert.deepEqual(qc.getQueryData(InvoiceModel.keys.one(draft.id)), last, 'the record in the reply goes into the cache');
}

/** Two people on one browser, and nobody empties the cache in between. */
async function twoPeople() {
    const seen = [];
    const view = await mount(() => { seen.push([billing.useMyAccounts(), billing.useMyInvoices()].map((query) => query.data?.rows.length)); });
    await wait(() => seen.at(-1).every((count) => count > 0), 'the first person sees their bills');
    seen.length = 0;
    client.clearTokens({ silent: true });
    await run(() => client.login('groups.manager@nativemojo.com', 'mojo', { remember: false }));
    await wait(() => seen.at(-1)?.every((count) => count === 0), 'the next person has none');
    assert(seen.every((counts) => counts.every((count) => !count)), 'and never saw those of the first');
    await view.close();
    await signIn(SHOWCASE);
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
    await refused(() => send({ amount: 0 }, other), 400, 'invalid_field', 'another account meanwhile');
    assert.notEqual(last(), kept, 'which has its own ID');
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
    assert.notEqual(last(), before, 'another account has another ID');
    const held = last();
    await run(() => form.now.reset());
    assert.equal(form.now.error, null);
    await refused(() => send({ amount: 0 }, other), 400, 'invalid_field', 'after reset()');
    assert.notEqual(last(), held, 'a new ID after reset()');
    await form.close();

    // A repeat is not compared with a newer revision.
    const [draft] = await list(InvoiceModel, { account: mainInvoice.account_id, state: 'draft', total_amount__lt: 73_000 });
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
    if (landed(14834)) assert.deepEqual(Object.keys(waiting.account).sort(), ['id', 'mode', 'name', 'uuid'], 'the customer\'s name and no more: whoever approves may not read accounts');
    let account = await one(BillingAccountModel, waiting.account_id);
    const { row: agreed } = await action(ApprovalModel, 'approve', waiting);
    has(shaped('approval', agreed), { status: 'approved' }, 'approve answers with the request');
    has(await one(PaymentModel, agreed.result_id), { amount: 900_000, state: 'cleared' }, 'and does the work');
    has((await action(ApprovalModel, 'approve', waiting)).row, { status: 'approved', revision: agreed.revision }, 'approving it twice does nothing more');

    // Through the billing hooks: an answer, and nothing moved or was cached.
    account = await one(BillingAccountModel, account.id);
    const count = (await list(PaymentModel, { size: 100 })).length;
    const large = { amount: 600_000, method_kind: 'bank', received_on: today() };
    const form = await mount(() => billing.useBillingCreate(PaymentModel));
    const click = () => run(() => form.now.mutateAsync({ values: large, account }));
    const asked = await click();
    has(asked, { row: null, result: null }, 'only `approval` is filled');
    has(shaped('approval ref', asked.approval), { status: 'waiting', amount: 600_000 }, 'the request that waits');
    assert.equal((await list(PaymentModel, { size: 100 })).length, count, 'no payment was made');
    has((await click()).approval, { id: asked.approval.id, status: 'waiting' }, 'a second click finds the same request');
    assert.equal((await list(ApprovalModel, { state: 'waiting' })).length, 1, 'so nobody is asked twice');
    await refused(() => action(ApprovalModel, 'approve', { id: asked.approval.id, revision: 1 }), 403, 'own_request', 'approving your own request');
    await refused(() => action(ApprovalModel, 'reject', { id: asked.approval.id, revision: 1 }), 400, 'invalid_field', 'rejecting without a reason');
    has((await action(ApprovalModel, 'reject', { id: asked.approval.id, revision: 1 }, { reason: 'Not needed' })).row, { status: 'rejected' }, 'rejected');
    await refused(() => action(ApprovalModel, 'approve', { id: asked.approval.id, revision: 2 }), 409, 'wrong_state', 'approving a rejected request');
    has((await click()).approval, { id: asked.approval.id, status: 'rejected' }, 'the next click learns that');
    const { approval: anew } = await click();
    assert(anew.id !== asked.approval.id && anew.status === 'waiting', 'and the one after it asks again');
    await form.close();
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
    // The second person decided about this draft before. That is not work on it.
    const { approval: retried } = await action(InvoiceModel, 'issue', await one(InvoiceModel, cut.id));
    await signIn('dns.platform@nativemojo.com');
    has((await action(ApprovalModel, 'approve', retried)).row, { status: 'approved' }, 'whoever decided an earlier request can approve the next');
    await signIn(SHOWCASE);
}

/** Credit after a refund, and an invoice with tax after a credit. */
async function balances() {
    const { PaymentModel, InvoiceModel, BillingAccountModel, CreditNoteModel } = admin;
    const [card] = await list(PaymentModel, { method_kind: 'card', amount: 40_000 }), unused = async () => (await one(PaymentModel, card.id)).unused_amount;
    assert(card.refunded_amount, 'the example has a refund');
    const { credit_amount } = await one(BillingAccountModel, card.account_id);
    const part = (await list(InvoiceModel, { account: card.account_id, state: 'issued', size: 100 })).find((row) => row.status === 'part_paid' && !row.pending_amount);
    await action(InvoiceModel, 'use_credit', part, { amount: 100 });
    assert.equal(await unused(), card.unused_amount - 100, 'the oldest payment gives the credit, and no refunded money comes back');
    assert.equal((await one(BillingAccountModel, card.account_id)).credit_amount, credit_amount - 100);

    let taxed = await one(InvoiceModel, (await list(InvoiceModel, { state: 'issued', total_amount: 54_125 }))[0].id);
    has(taxed, { tax_amount: 4125, taxes: [{ name: 'Sales tax', percent: '8.25', taxable_amount: 50_000, amount: 4125 }] }, 'the example with tax');
    ({ row: taxed } = await action(InvoiceModel, 'credit', taxed, { reason: 'Part', lines: [{ line: taxed.lines[0].id, amount: 20_000 }] }));
    has(taxed, { credited_amount: 21_650, balance_amount: 32_475 }, 'a credit gives its tax back');
    ({ row: taxed } = await action(InvoiceModel, 'credit', taxed, { reason: 'The rest' }));
    has(taxed, { status: 'credited', credited_amount: 54_125, balance_amount: 0 }, 'and all of it can be credited');
    assert.deepEqual((await list(CreditNoteModel, { invoice: taxed.id, sort: 'id' })).map((note) => [note.total_amount, note.tax_amount]), [[21_650, 1650], [32_475, 2475]]);
}

/** Refunds, what a bank takes back, and a bank transfer that pays no bill. */
async function goesBack() {
    const { PaymentModel, RefundModel, DisputeModel, InvoiceModel, BillingAccountModel, PaymentAttemptModel } = admin;
    const first = async (model, params) => one(model, ((await list(model, params))[0] ?? assert.fail(`no example for ${JSON.stringify(params)}`)).id);
    let card = await first(PaymentModel, { method_kind: 'card', amount: 40_000 });
    const { unused_amount, refunded_amount } = card, sendBack = (row, values) => action(PaymentModel, 'refund', row, { reason: 'Returned one', ...values });
    await refused(() => sendBack(card, { amount: unused_amount + 1 }), 422, 'over_limit', 'more than what is left');
    ({ row: card } = await sendBack(card, { amount: 2500 }));
    has(card, { state: 'cleared', unused_amount: unused_amount - 2500, refunded_amount: refunded_amount + 2500 }, 'a refund answers with its payment');
    has(shaped('refund', await first(RefundModel, { payment: card.id })), { amount: 2500, status: 'submitted', source: 'staff', reason: 'Returned one' }, 'and is a record of its own');
    await refused(async () => sendBack(await first(PaymentModel, { method_kind: 'bank', hold_until__gt: Math.floor(Date.now() / 1000), unused_amount__gt: 0 })), 409, 'wrong_state', 'a bank payment that can still be taken back');
    const [asked] = await list(DisputeModel, { status: 'open', taken_amount__gt: 0 });
    await refused(async () => sendBack(await one(PaymentModel, asked.payment_id)), 409, 'dispute_open', 'a payment that the bank holds');

    // The bank took 60,000 back, and does not say of which payment.
    let taken = await first(DisputeModel, { kind: 'return', payment__isnull: true });
    has(taken, { amount: 60_000, taken_amount: 60_000, payment: null });
    const paid = async (amount) => first(PaymentModel, { account: taken.account.id, method_kind: 'bank', amount });
    await refused(async () => sendBack(await paid(20_000)), 409, 'wrong_state', 'a refund before someone said which');
    await refused(async () => action(DisputeModel, 'set_payment', taken, { payment: card.id }), 404, 'not_found', 'the payment of another customer');
    ({ row: taken } = await action(DisputeModel, 'set_payment', taken, { payment: (await paid(50_000)).id }));
    has(shaped('dispute', taken), { amount: 50_000, taken_amount: 50_000 }, 'as much as that payment was');
    has(shaped('payment ref', taken.payment), { state: 'returned', returned_amount: 50_000 }, 'which is gone');
    const rest = await first(DisputeModel, { account: taken.account.id, payment__isnull: true });
    has(rest, { amount: 10_000, provider_ref: taken.provider_ref }, 'the rest waits for the next answer');
    await action(DisputeModel, 'set_payment', rest, { payment: (await paid(20_000)).id });
    const part = await paid(20_000);
    has(part, { state: 'cleared', returned_amount: 10_000, unused_amount: 0 }, 'a payment of which a part was taken back');
    has(await one(InvoiceModel, part.allocations[0].invoice_id), { paid_amount: 10_000, balance_amount: 10_000 }, 'so its bill is owed again in part');

    const [owner] = await list(BillingAccountModel, { unplaced: 1 });
    let bill = await first(InvoiceModel, { account: owner.id, state: 'issued', balance_amount__gt: 0 });
    qc.clear();
    has(await read(() => billing.useMyInvoice(bill.uuid)), { tax_amount: 0, taxes: [], tax_notes: ['Reverse charge: the customer accounts for the tax.'] }, 'a bill where the customer accounts for the tax');
    const { total_amount } = bill;
    ({ row: bill } = await action(InvoiceModel, 'use_transfer', bill));
    has(bill, { status: 'paid', paid_amount: total_amount }, 'paid with money that had arrived');
    has(await one(BillingAccountModel, owner.id), { unplaced_amount: owner.unplaced_amount - total_amount, credit_amount: owner.credit_amount }, 'and the rest still pays no bill');
    has(await first(PaymentAttemptModel, { invoice: bill.id }), { source: 'staff', status: 'succeeded', transfer: null });
    await refused(() => action(InvoiceModel, 'use_transfer', bill), 409, 'wrong_state', 'a paid bill');
    const waits = (await list(PaymentAttemptModel, { status: 'action_required', size: 100 })).find((row) => row.transfer);
    has(shaped('my transfer', waits.transfer), { missing_amount: waits.amount - 90_000 }, 'a transfer that arrived in part');
    has((await action(InvoiceModel, 'use_transfer', await one(InvoiceModel, waits.invoice_id))).row, { status: 'part_paid', paid_amount: 90_000 }, 'pays what it can');
    has(await one(PaymentAttemptModel, waits.id), { status: 'canceled', transfer: null }, 'and is waited for no longer');
}

async function payloads() {
    const { SubscriptionModel, InvoiceModel, BillingProviderModel } = admin;
    const plan = (await list(SubscriptionModel, { state: 'active' })).find((entry) => !entry.scheduled_change);
    has((await action(SubscriptionModel, 'preview_change', plan, { plan: 'pro' })).result, { amount: 5000, currency: 'USD' }, 'a preview is a result');
    assert.deepEqual(Object.keys(posts().at(-1).body), ['change'], 'and is sent as `change`');
    assert.equal(posts().at(-1).body.change.preview, true, 'which the hook marks as a preview');
    assert.equal((await one(SubscriptionModel, plan.id)).revision, plan.revision, 'and changes nothing');
    has((await action(SubscriptionModel, 'change', plan, { plan: 'pro' })).row.scheduled_change, { kind: 'upgrade' }, 'the change itself is a row');
    const open = (await list(InvoiceModel, { state: 'issued' }))[0];
    assert.match((await action(InvoiceModel, 'create_link', open)).result.url, /^https:/);

    const [provider] = await list(BillingProviderModel, {});
    const secret = `fk_test_${'9'.repeat(24)}`;
    const kept = await action(BillingProviderModel, 'set_keys', provider, { api_key: secret });
    assert(kept.row.has_keys && !JSON.stringify(kept).includes(secret), 'a key never comes back');
    for (const public_key of ['fpk_live_1', '']) {
        const { row } = await action(BillingProviderModel, 'set_keys', await one(BillingProviderModel, provider.id), { public_key });
        has(row, { public_key, has_keys: true }, 'the public one does, and can be taken away');
    }
    await run(() => new Promise((resolve) => setTimeout(resolve, 10)));
    assert(!JSON.stringify(qc.getMutationCache().getAll().map((entry) => entry.state)).includes(secret), 'and is not kept in memory');
}

/** The overview and an account: every list adds up what its filters leave. */
async function totals() {
    const ask = async (name, params) => { const { status, took_ms, ...reply } = await client.mojoCall(`/api/billing/${name}`, { params }); return reply; };
    const add = (rows, name) => rows.reduce((sum, row) => sum + row[name], 0);
    const invoices = await list(admin.InvoiceModel, { size: 100, mode: 'live' }), owed = invoices.filter((row) => row.state === 'issued' && row.balance_amount > 0);
    const wanted = { _mode: 'top', _field: 'currency', _agg: 'sum', _agg_field: 'balance_amount', mode: 'live', state: 'issued', balance_amount__gt: 0 };
    const by = (rows, name) => [...new Set(rows.map((row) => row.currency))].map((key) => ({ key, value: add(rows.filter((row) => row.currency === key), name) })).sort((a, b) => b.value - a.value);
    const figures = ({ data }) => data.map(({ key, value }) => ({ key, value }));
    assert.deepEqual(figures(await ask('invoice', wanted)), by(owed, 'balance_amount'), 'owed, once for each currency');
    assert.deepEqual(figures(await ask('invoice', { ...wanted, due_on__lt: here() })), by(owed.filter((row) => row.status === 'overdue'), 'balance_amount'), 'overdue');
    const drafts = { state: 'draft' }, overdue = { state: 'issued', balance_amount__gt: 0, due_on__lt: here() };
    assert.deepEqual(await ask('invoice', { _mode: 'count', mode: 'live', _stats: { drafts, overdue } }), {
        count: invoices.length, stats: { drafts: invoices.filter((row) => row.state === 'draft').length, overdue: owed.filter((row) => row.status === 'overdue').length },
    }, 'two counts in one request');
    const received = { _mode: 'top', _field: 'currency', _agg: 'sum', _agg_field: 'amount', state: 'cleared', method_kind__not: 'goodwill', received_on__gte: here(-30), account__mode: 'live' };
    const money = (await list(admin.PaymentModel, { size: 100 })).filter((row) => row.state === 'cleared' && row.method_kind !== 'goodwill' && row.received_on >= here(-30));
    assert(money.some((row) => row.account.mode === 'test') && money.some((row) => row.account.mode === 'live'));
    assert.deepEqual(figures(await ask('payment', received)), by(money.filter((row) => row.account.mode === 'live'), 'amount'), 'received, without test accounts and goodwill');
    for (const [name, params] of [['approval', { state: 'waiting', expires_at__gt: Math.floor(Date.now() / 1000) }], ['attempt', { status: 'held' }], ['provider_event', { status: 'held' }]]) {
        assert.deepEqual(await ask(name, { _mode: 'count', ...params }), { count: 1 }, `${name}: what needs a person`);
    }
    const [{ account_id: account }] = owed;
    has(await ask('invoice', { _mode: 'summary', _field: 'balance_amount', _agg: 'sum', account, state: 'issued' }),
        { value: add(owed.filter((row) => row.account_id === account), 'balance_amount'), graph: 'summary' }, 'what one account owes');
    for (const model of ['InvoiceModel', 'PaymentModel', 'SubscriptionModel', 'PaymentAttemptModel', 'CreditNoteModel', 'DiscountModel', 'PendingItemModel']) {
        const rows = await list(admin[model], { search: 'engineering' });
        assert(rows.every((row) => row.account.name === 'Acme Corp Engineering') && (rows.length || model === 'PaymentAttemptModel'), `${model}: search by customer`);
    }
}

/** #14834: what needs a second person, and the void bill of an example. */
async function plans(account) {
    const { SubscriptionModel, InvoiceModel, DiscountModel, ApprovalModel } = admin;
    const [row] = await list(SubscriptionModel, { account, state: 'active' });
    const { approval } = await create(DiscountModel, { account, name: 'Partner', reason: 'Program', subscription: row.id, percent_bps: 1000 });
    await signIn('dns.platform@nativemojo.com');
    const { row: agreed } = await action(ApprovalModel, 'approve', approval);
    has(shaped('discount', await one(DiscountModel, agreed.result_id)), { subscription_id: row.id }, 'a discount for one plan, which someone else approves');
    await signIn(SHOWCASE);

    const [wrong] = await list(InvoiceModel, { state: 'void', recurring_on__isnull: false, account__not: account });
    const { row: again } = await action(InvoiceModel, 'rebill', wrong);
    const [{ subscription_id, period_start, net_amount }] = (await one(InvoiceModel, wrong.id)).lines;
    has(again.lines[0], { subscription_id, period_start, net_amount }, 'the void bill of a plan, once more');
    assert(again.lines.some((line) => line.kind === 'charge'), 'with the charges that wait');
}

/** #14834: what a customer allows, and what waits for them. */
async function autopay(account) {
    const { InvoiceModel, BillingAccountModel } = admin;
    const ask = async () => { qc.clear(); return shaped('my autopay', await read(() => billing.useMyAutopay(mainAccount.uuid))); };
    const allow = async (values) => shaped('my autopay', (await my('autopay', { values: { account: mainAccount.uuid, ...values } })).result);
    const before = await ask();
    has(before, { enabled: true, max_amount: 20_000 }, 'the example');
    shaped('my method', before.method);
    const [{ uuid }] = await list(InvoiceModel, { account, autopay_state: 'held' });
    const bill = async () => { qc.clear(); return read(() => billing.useMyInvoice(uuid)); };
    has(await bill(), { needs_approval: true, charge_on: null }, 'above the limit, so it waits');
    await refused(() => allow({ enabled: true, version: 'old' }), 409, 'record_changed', 'an answer to other words');
    has(await allow({ enabled: true, version: before.version, max_amount: 50_000 }), { max_amount: 50_000, starts_on: before.starts_on }, 'a higher limit');
    let shown = await bill();
    has(shown, { needs_approval: false, charge_on: shown.due_on }, 'is charged when it is due');
    await allow({ enabled: true, version: before.version, max_amount: 20_000 });
    shown = await bill();
    has((await my('approve_charge', { uuid, revision: shown.revision })).result, { needs_approval: false, charge_on: shown.due_on }, 'or the customer says yes to this one');
    await refused(() => my('approve_charge', { uuid }), 409, 'wrong_state', 'which is asked once');

    const row = await one(BillingAccountModel, account);
    await refused(() => action(BillingAccountModel, 'stop_autopay', row, {}), 400, 'invalid_field', 'staff turn it off with a reason');
    has((await action(BillingAccountModel, 'stop_autopay', row, { reason: 'Asked by phone' })).row, { autopay: null }, 'off');
    has(await ask(), { enabled: false, max_amount: null, starts_on: null }, 'for the customer too');
    has(await bill(), { charge_on: null }, 'and nothing is charged');
    has(await allow({ enabled: true, version: before.version }), { enabled: true, max_amount: null, starts_on: here() }, 'on again, without a limit');
}

/** #14836: every email is on record. */
async function emails() {
    const { InvoiceModel, BillingNoticeModel } = admin;
    const bill = await one(InvoiceModel, mainInvoice.id), sent = async () => (await list(BillingNoticeModel, { invoice: bill.id, size: 100 })).length;
    const before = await sent();
    await action(InvoiceModel, 'send', bill);
    assert.equal(await sent(), before + 2, 'one email to each address of the account');
    const [draft] = await list(InvoiceModel, { state: 'draft' });
    await refused(() => action(InvoiceModel, 'send', draft), 409, 'wrong_state', 'sending a draft');
    assert.deepEqual(Object.keys(BillingNoticeModel.normalizeListParams({ kind: 'receipt', status: 'sent', sort: '-kind', invoice: 1 })), ['invoice'], 'the kind of an email is no filter');
}

/** #14838: a document that was refused, and the examples as a spreadsheet, in two currencies. */
async function accounting(account) {
    const { AccountingLinkModel } = admin;
    const [failed] = await list(AccountingLinkModel, { status: 'failed' });
    const retry = () => write(() => AccountingLinkModel.useAction('retry'), { id: failed.id, payload: true });
    await retry();
    assert.deepEqual(posts().at(-1).body, { retry: true }, 'try again sends no request ID');
    has(await one(AccountingLinkModel, failed.id), { status: 'unknown', error: '', tried_at: null }, 'and it waits for its turn');
    await refused(retry, 409, 'wrong_state', 'once');

    const ask = (name, params) => client.mojoCall(`/api/billing/accounting/${name}`, { params: { issuer: 'northwind', mode: 'live', ...params } });
    const missing = await ask('missing', { size: 2 });
    missing.data.forEach((row) => shaped('missing code', row));
    assert(missing.data.length === 2 && missing.count > 2, 'lines without a code, a page at a time');
    const days = { starts_on: here(-300), ends_on: here() };
    const { data: rows } = await ask('summary', days);
    rows.forEach((row) => shaped('accounting total', row));
    const { data: file } = await ask('export', days);
    assert.deepEqual([file.filename, file.mime], [`accounting-northwind-live-${days.starts_on}-${days.ends_on}.csv`, 'text/csv']);
    addsUp(rows, file.content);

    const { data: options } = await client.mojoCall('/api/billing/options', { params: { account } });
    shaped('options', options);
    assert(options.plans.some((row) => row.slug === 'basic' && row.unit_amount === 9900) && options.shipping_options.some((row) => row.slug === 'freight'), 'what one account can choose from');
}

async function customerPays() {
    const account = mainAccount;
    const { rows } = await read(() => billing.useMyInvoices({ account: account.uuid, open: true, size: 100 }));
    assert.equal(wire.calls.at(-1).params.open, 1);
    assert(rows.length && rows.every((row) => row.balance_amount > 0), '`open` leaves what is still owed');
    const bill = rows.find((row) => row.status === 'overdue');
    has(await read(() => billing.useMyInvoice(bill.uuid)), { can_pay_online: true, pay_with: ['card', 'bank_debit', 'bank_transfer'] }, 'every way of paying');
    wire.calls.length = 0;
    const button = await mount(() => billing.useMyBillingAction('pay'));
    const press = () => run(() => button.now.mutateAsync({ uuid: bill.uuid, values: { return_url: 'https://portal.example.com/billing' } }));
    wire.answer = { status: false, error: 'The payment was refused', code: 422, error_code: 'payment_refused' };
    await refused(press, 422, 'payment_refused', 'a card that is declined');
    mock.armMockPayment('pending');
    const { result } = await press();
    await button.close();
    assert.deepEqual(Object.keys(posts()[0].body).sort(), ['idempotency_key', 'return_url'], 'the request ID is at the top level');
    assert.notEqual(keyOf(posts()[0]), keyOf(posts()[1]), 'trying again after a refused payment is a new one');
    has(shaped('my payment', result.payment), { status: 'waiting', amount: bill.balance_amount }, 'a payment that waits');
    has(shaped('my pay', result), { redirect_url: 'https://portal.example.com/billing', form: null }, 'and the page to pay on');
    // The page the person comes back to. Mounted once, it asks again by itself
    // until the payment moves, and then the invoice beside it follows.
    const back = await mount(() => ({ bill: billing.useMyInvoice(bill.uuid).data, payment: billing.useMyPayment(result.payment.uuid).data }));
    await wait(() => back.now.payment && back.now.bill, 'both are on screen');
    has(back.now.bill, { status: 'overdue', can_pay_online: true }, 'nothing has moved yet');
    await wait(() => back.now.payment.status !== 'waiting', 'the payment moves');
    assert.equal(back.now.payment.status, 'pending');
    await wait(() => back.now.bill.status !== 'overdue', 'the invoice on screen follows the payment');
    has(back.now.bill, { status: 'processing', can_pay_online: false, pay_with: [] }, 'the money is on its way');
    await back.close();
    await refused(() => my('pay', { uuid: bill.uuid, values: { return_url: 'x' } }), 409, 'payment_in_progress', 'paying again meanwhile');
    await payments(account);
    const [plan] = (await read(() => billing.useMySubscriptions(account.uuid))).rows.filter((row) => row.scheduled_change);
    const { result: changed } = await my('cancel_change', { uuid: plan.uuid, revision: plan.revision });
    has(changed, { scheduled_change: null, revision: plan.revision + 1 }, 'the waiting change is dropped');
    await refused(() => my('cancel', { uuid: plan.uuid, revision: plan.revision }), 409, 'record_changed', 'a plan change from an old revision');
    const [method] = (await read(() => billing.useMyMethods(account.uuid))).rows.filter((row) => !row.is_default);
    has((await my('default_method', { uuid: method.uuid })).result, { is_default: true }, 'another default method');
}

/** Every way a payment ends, at the provider and with a saved method. */
async function payments(account) {
    const { InvoiceModel, PaymentModel, PaymentAttemptModel, BillingEventModel } = admin, return_url = 'https://portal.example.com/billing';
    const lines = [{ description: 'Service', quantity: 1, unit_amount: 1000 }];
    const { row: { id, uuid } } = await action(InvoiceModel, 'issue', (await create(InvoiceModel, { account: mainInvoice.account_id, lines })).row);
    const bill = async () => { qc.clear(); return read(() => billing.useMyInvoice(uuid)); };
    const pay = async (ends, values = {}) => { if (ends) mock.armMockPayment(ends); return (await my('pay', { uuid, values: { return_url, amount: 100, ...values } })).result; };
    const comesBack = async ({ payment }) => { qc.clear(); await client.mojoCall(`/api/billing/my/payment/${payment.uuid}`); return (await client.mojoCall(`/api/billing/my/payment/${payment.uuid}`)).data.status; };
    const { revision } = await bill();
    let left = 1000;
    for (const [ends, status, paid] of [['failed', 'failed', 0], ['canceled', 'canceled', 0], ['waiting', 'waiting', 0], ['awaiting_transfer', 'awaiting_transfer', 0], ['returned', 'returned', 0],
        [null, 'cleared', 100]]) {
        const started = shaped('my pay', await pay(ends));
        has(started, { redirect_url: return_url, payment: { ...started.payment, status: 'waiting' } }, 'the page to pay on');
        assert.equal(await comesBack(started), status);
        left -= paid;
        const { transfer, ...now } = await bill();
        has(now, { balance_amount: left, can_pay_online: true }, `after a payment that is ${status}`);
        if (status === 'awaiting_transfer') has(shaped('my transfer', transfer), { missing_amount: 100 }, 'the bill says where to send the money');
        else assert.equal(transfer, null, 'no bank transfer is waited for');
    }
    await refused(() => my('pay', { uuid, revision, values: { return_url } }), 409, 'record_changed', 'paying what was on screen before');
    // The money of a transfer was there already.
    mock.armMockPayment('cleared');
    has((await my('pay', { uuid, values: { transfer: true, amount: 100 } })).result, { redirect_url: null, payment: { uuid: (await list(PaymentAttemptModel, { invoice: id }))[0].uuid, status: 'cleared', amount: 100, currency: 'USD', transfer: null } }, 'paid at once');
    assert.equal((await list(PaymentModel, { method_kind: 'bank', account: mainInvoice.account_id }))[0].amount, 100, 'by bank');

    const methods = async (more) => { qc.clear(); return (await read(() => billing.useMyMethods(account.uuid, more))).rows; };
    const [bank, card] = await methods();
    assert.deepEqual([bank.kind, card.kind], ['bank', 'card']);
    has(await pay(null, { method: card.uuid }), { redirect_url: null, payment: { uuid: (await list(PaymentAttemptModel, { invoice: id }))[0].uuid, status: 'cleared', amount: 100, currency: 'USD', transfer: null } }, 'a saved card is charged at once');
    await refused(() => pay('failed', { method: card.uuid }), 422, 'payment_refused', 'a saved card that is declined');
    has((await list(PaymentAttemptModel, { invoice: id }))[0], { status: 'failed', failure_code: 'declined' }, 'which is on record');
    has((await pay(null, { method: bank.uuid })).payment, { status: 'pending' }, 'a saved bank account takes days');
    has(await bill(), { balance_amount: 700, can_pay_online: false }, 'and until then nobody pays again');
    // The business can say how much it takes in which way.
    const issuer = await one(admin.IssuerModel, (await one(InvoiceModel, id)).issuer.id);
    const { row: limited } = await edit(admin.IssuerModel, issuer, { card_max_amount: 50, bank_debit_max_amount: 50, bank_transfer_min_amount: null });
    const other = (await action(InvoiceModel, 'issue', (await create(InvoiceModel, { account: mainInvoice.account_id, lines })).row)).row;
    qc.clear();
    has(await read(() => billing.useMyInvoice(other.uuid)), { can_pay_online: false, pay_with: [], charge_on: null }, 'too much for a card and for a bank debit');
    for (const values of [{ return_url }, { transfer: true }]) await refused(() => my('pay', { uuid: other.uuid, values }), 422, 'over_limit', 'so nobody can pay it online');
    const { row: some } = await edit(admin.IssuerModel, limited, { bank_debit_max_amount: 1000 });
    qc.clear();
    assert.deepEqual((await read(() => billing.useMyInvoice(other.uuid))).pay_with, ['bank_debit'], 'only from a bank account');
    await refused(() => my('pay', { uuid: other.uuid, values: { return_url, method: card.uuid } }), 422, 'over_limit', 'and with no saved card');
    await edit(admin.IssuerModel, some, { card_max_amount: null, bank_debit_max_amount: null, bank_transfer_min_amount: 0 });
    const received = await list(PaymentModel, { method_kind: 'card', amount: 100 });
    assert.deepEqual(received.map((row) => row.state), ['cleared', 'cleared', 'returned'], 'only what cleared is a payment');
    const kinds = (await list(BillingEventModel, { invoice: id, sort: 'id', size: 100 })).map((row) => row.kind).filter((kind) => kind.startsWith('payment.') && kind !== 'payment.started');
    assert.deepEqual(kinds, ['payment.failed', 'payment.cleared', 'payment.returned', 'payment.cleared', 'payment.cleared', 'payment.cleared', 'payment.failed', 'payment.pending'], 'and each is in the history');

    assert.equal((await my('save_method', { values: { account: account.uuid, return_url } })).result.redirect_url, return_url);
    const saved = await methods({ refresh: true });
    has(saved[0], { kind: 'card', is_default: false }, 'a card that was just saved');
    assert.equal(saved.length, 3);
    assert.equal((await methods({ refresh: true })).length, 3, 'once');
    await my('remove_method', { uuid: saved[0].uuid });
    assert.equal((await methods()).length, 2, 'and gone again');
    await refused(() => my('default_method', { uuid: saved[0].uuid }), 404, 'not_found', 'a removed method');
}

/** Who sees what. Members get their permission through the group API, as an admin gives it. */
async function access() {
    const get = async (path, params) => (await client.mojoCall(`/api/billing/${path}`, { params: { size: 100, ...params } })).data;
    const { InvoiceModel } = admin;
    const everyone = await get('account');
    const branch = everyone.find((row) => row.name === 'Acme Corp Engineering');
    const parent = everyone.find((row) => row.uuid === mainAccount.uuid);
    const under = everyone.filter((row) => row.group_id === parent.group_id || row.group_id === branch.group_id).map((row) => row.id).sort();

    await signIn('groups.manager@nativemojo.com');
    await refused(() => get('invoice'), 403, null, 'no billing permission');
    const users = (await client.mojoCall('/api/user', { params: { size: 100 } })).data;
    const billingUser = (user) => user.is_superuser || Object.keys(user.permissions ?? {}).some((name) => /billing|payments|money/.test(name));
    const members = async (group) => (await client.mojoCall('/api/group/member', { params: { group, size: 100 } })).data
        .filter((row) => row.is_active && !Object.keys(row.permissions).some((name) => name.endsWith('_billing')) && users.some((user) => user.id === row.user.id && user.is_active && !billingUser(user)));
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

    // The two people that the mock has for these pages.
    await signIn('billing.viewer@nativemojo.com');
    assert.equal((await get('account')).length, everyone.length, 'the viewer reads every account');
    await refused(() => get('options', { account: parent.id }), 403, null, 'and makes no bill');
    await signIn('billing.member@nativemojo.com');
    assert.deepEqual([...new Set((await get('account', { group: parent.group_id })).map((row) => row.group_id))], [parent.group_id], 'the member bills one business');
    assert((await get('options', { account: parent.id })).plans.length, 'and sees its choices');
    for (const path of ['plan', 'accounting', 'accounting/missing']) await refused(() => get(path), 403, null, `${path} is for the whole company`);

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
    await part('amounts', amounts);

    await client.login(LIVE ? env('USER') : SHOWCASE, LIVE ? env('PASSWORD') : 'mojo', { remember: false });
    const me = (await client.mojoCall('/api/user/me')).data.id;
    if (!LIVE) {
        await part('types', types);
        await part('examples', examples);
        await part('screen', screen);
        await part('two people', twoPeople);
        const accounts = await list(admin.BillingAccountModel, { size: 100 });
        const mine = (await read(() => billing.useMyAccounts())).rows;
        const row = accounts.find((account) => account.mode === 'live' && account.currency === 'USD' && account.group_id && mine.some((own) => own.uuid === account.uuid));
        mainAccount = { uuid: row.uuid, group: row.group_id };
        [mainInvoice] = await list(admin.InvoiceModel, { account: row.id, state: 'issued' });
        await part('totals', totals);
        await part('automatic payment', () => autopay(row.id));
        await part('customer pays', customerPays);
        await part('request IDs', requestIds);
        await part('approvals', approvals);
        await part('money that goes back', goesBack);
        await part('payload actions', payloads);
        await part('balances', balances);
        await part('plans', () => plans(row.id));
        await part('emails', emails);
        await part('accounting', () => accounting(row.id));
        await part('access', access);
    }
    const group = LIVE ? Number(env('GROUP')) : mainAccount.group;
    await part(`journey (${LIVE ? LANDED.join(', ') : 'all'})`, () => journey(group, me));
    console.log(`verify:billing ${LIVE ? 'live' : 'mock'}: ${done.join(', ')}${unchecked.length ? `. NOT checked, this server is not set up for it: ${unchecked.join(', ')}` : ''}`);
} catch (error) {
    console.error = originalError;
    console.error(`verify:billing failed after: ${done.join(', ') || 'nothing'}`);
    console.error(error);
    process.exitCode = 1;
} finally {
    await server.close();
}
process.exit(process.exitCode ?? 0);
