// Stateful mock of django-mojo `/api/billing/`, loaded by mock.ts on the first
// billing request. Rules, order of checks and replies follow the server:
//
//   permission → request ID → repeat → revision → state → amount
//
// `npm run verify:billing` runs one journey against this file, and against a
// local server with `--live`. When they differ, the server is right.
//
// Simpler than the server, on purpose: an odd cent of a shared discount goes to
// the first line, every shipping option costs its flat amount, the second
// person is asked by single amount and not by the total of a day, and a change of
// a plan is one step. A provider's page sends the person straight back, its form
// for your own page has a secret that no provider knows, and `armMockPayment` in
// mock.ts says how the payment ends. The tax service knows
// three places (`PLACES`), needs no keys and has recorded every sale at once.
// Nothing happens by itself either: no plan is billed, no card is charged, no
// document is sent and no transfer arrives while the page is open, and an
// automatic charge waits only when it is above the customer's own limit.
import { currencyDecimals } from '../billing/money';
import type { MyInvoice, MyPaymentStatus } from '../billing/types';
import type { Params } from './types';

/** One store holds every record, so a row is untyped here. The types of the replies are in ../billing. */
type Row = Record<string, any>;
type Rows = Record<string, Row[]>;

interface Context {
    user?: { id: number; email: string; is_active: boolean; is_superuser: boolean; permissions: Record<string, unknown> };
    members: { id: number; user: number; group: number; is_active: boolean; permissions: Record<string, unknown> }[];
    groups: { id: number; name: string; parent: Record<string, unknown> | null; is_active: boolean }[];
    users: { id: number; display_name: string | null }[];
    listRows(all: Row[], params: Params, searchText: (row: Row) => string, defaultSort?: string): Row;
    exportRows(rows: Row[], params: Params, modelName: string): unknown;
    /** How the next payment of a customer ends, when a page asked for it with `armMockPayment`. */
    takePayment(): MyPaymentStatus | null;
}
interface Request { method?: string; body?: Row; params?: Params }

// ── Refusals ──────────────────────────────────────────────────────────

const HTTP: Record<string, number> = {
    invalid_field: 400, idempotency_key_required: 400, not_supported: 400, own_request: 403, not_found: 404,
    record_changed: 409, idempotency_conflict: 409, wrong_state: 409, already_exists: 409, payment_in_progress: 409,
    dispute_open: 409, tax_needed: 409, over_limit: 422, payment_refused: 422, tax_problem: 422, provider_unavailable: 503, tax_unavailable: 503,
};
class Refusal extends Error {
    reply: Row;
    /** What was done before it stays, as with a card that was declined. */
    keeps = false;
    constructor(code: string | number, message: string) {
        super(message);
        // A refusal by the framework itself has no `error_code`.
        this.reply = { status: false, error: message, ...(typeof code === 'number' ? { code } : { code: HTTP[code], error_code: code }) };
    }
}
/** The call waits for a second person. The request itself is kept. */
class Waiting extends Error {
    approval: Row;
    constructor(approval: Row) { super('This needs a second person'); this.approval = approval; }
}
function refuse(code: string | number, message: string, keeps = false): never {
    const refusal = new Refusal(code, message);
    refusal.keeps = keeps;
    throw refusal;
}

// ── Reading posted values ─────────────────────────────────────────────

const TRANSPORT = new Set(['graph', 'group', 'group_uuid', '_mtab']);
/** The named values. Any other name is refused, so a misspelled one cannot be missed. */
function only(data: unknown, names: string): Row {
    if (!data || typeof data !== 'object' || Array.isArray(data)) refuse('invalid_field', 'Expected an object');
    const allowed = names.split(' ');
    const unknown = Object.keys(data as Row).filter((name) => !allowed.includes(name) && !TRANSPORT.has(name));
    if (unknown.length) refuse('invalid_field', `Unknown field: ${unknown.sort().join(', ')}`);
    return Object.fromEntries(allowed.filter((name) => name in (data as Row)).map((name) => [name, (data as Row)[name]]));
}
function whole(value: unknown, name: string): number {
    return Number.isSafeInteger(value) ? value as number : refuse('invalid_field', `${name} must be a whole number`);
}
function text(value: unknown, name: string): string {
    return typeof value === 'string' && value.trim() ? value : refuse('invalid_field', `${name} is required`);
}
function day(value: unknown, name: string): string {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
        ? value : refuse('invalid_field', `${name} must be YYYY-MM-DD`);
}
function rows(value: unknown, name: string): unknown[] {
    return value == null ? [] : Array.isArray(value) ? value : refuse('invalid_field', `${name} must be a list`);
}
function requestKey(value: unknown): string {
    if (value == null || value === '') refuse('idempotency_key_required', 'idempotency_key is required');
    const key = String(value).replace(/-/g, '');
    return /^[0-9a-f]{32}$/i.test(key) ? key : refuse('invalid_field', 'idempotency_key must be a UUID');
}

// ── State ─────────────────────────────────────────────────────────────

const KINDS = 'issuer account invoice line payment allocation event discount pending_item shipping_option credit_note '
    + 'credit_note_line approval provider provider_event method attempt tax_exemption tax_record refund dispute payout payout_item '
    + 'plan subscription notice invoice_view accounting accounting_link';
let db: Rows = {};
let context: Context;
/** Days added to the clock while the examples are made. */
let shift = 0;

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000) + shift * DAY;
const dayOf = (time: number, zone = 'UTC') => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(time * 1000);
const today = (zone?: string) => dayOf(now(), zone);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY / 1000);
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY * 1000).toISOString().slice(0, 10);
/** The same day of a later month, or the last day of a shorter one. */
function addMonths(date: string, months: number): string {
    const [year, month, dayOfMonth] = date.split('-').map(Number) as [number, number, number];
    const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + months, Math.min(dayOfMonth, last))).toISOString().slice(0, 10);
}
const hex = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const me = () => context.user?.id ?? null;
const sum = (rows: Row[], name: string): number => rows.reduce((total, row) => total + row[name], 0);
const get = (kind: string, id: unknown): Row => db[kind]!.find((row) => row.id === id)!;
const where = (kind: string, name: string, value: unknown) => db[kind]!.filter((row) => row[name] === value);

const NO_TAX = { tax_amount: 0, taxable_amount: 0, tax_name: '', tax_percent: '', zero_tax_reason: '', tax_part: '' };
/** What a new record starts with. */
const EMPTY: Row = {
    issuer: {
        address: {}, email: '', timezone: 'UTC', currency: 'USD', invoice_prefix: 'INV-', credit_prefix: 'CN-', terms_days: 30,
        payment_instructions: '', second_approval_amount: null, is_active: true, return_origins: [], auto_issue_days: null, customer_can_cancel: false,
        logo_url: '', brand_color: '', footer: '', card_max_amount: null, bank_debit_max_amount: null, bank_transfer_min_amount: null, bank_hold_days: 5,
        transfer_wait_days: 14, tax_provider: '', tax_rates: [], default_tax_category: '', tax_ids: [], ships_from: {},
        reverse_charge_note: 'Reverse charge: the customer accounts for the tax.', tax_exchange_rates: [],
        upgrade_when: 'paid', change_timing: 'now', reminder_days: [3, 7, 14],
    },
    account: {
        group: null, user: null, email: '', extra_emails: [], billing_address: {}, shipping_address: {}, mode: 'live', terms_days: null,
        po_number: '', internal_notes: '', credit_amount: 0, default_payment_method: null, tax_number: '', tax_number_confirmed: false,
        autopay: null, unplaced_amount: 0, on_hold: false, hold_reason: '',
    },
    invoice: {
        state: 'draft', number: null, subtotal_amount: 0, discount_amount: 0, shipping_amount: 0, tax_amount: 0, total_amount: 0,
        balance_amount: 0, written_off_amount: 0, credited_amount: 0, pending_amount: 0, discounts: [], shipping: {}, ship_to: {},
        issued_on: null, due_on: null, reference: '', bill_to: {}, issued_by_profile: {}, customer_note: '', internal_notes: '',
        payment_instructions: '', tax_status: '', tax_problem: '', tax_warning: false, tax_provider: '', tax_facts: {}, supplied_on: null,
        is_disputed: false, recurring_on: null, autopay_state: '',
        // The tax service does not answer about this one.
        tax_fails: false,
        // How it had no balance at the last count, or empty.
        settled: '',
    },
    line: {
        kind: 'item', description: '', tax_category: '', detail: {}, list_amount: 0, discount_amount: 0, waived_amount: 0, net_amount: 0,
        discounts: [], ...NO_TAX, subscription: null, period_start: null, period_end: null, accounting_code: '',
    },
    payment: {
        reference: '', hold_until: null, state: 'cleared', unused_amount: 0, refunded_amount: 0, returned_amount: 0, shortfall_amount: 0,
        attempt: null, provider_ref: '',
    },
    refund: { reason: '', source: 'staff', status: 'submitted', provider_ref: '', failure_code: '' },
    dispute: { kind: 'dispute', payment: null, reason: '', status: 'open', due_at: null, closed_at: null },
    payout_item: { payment: null, fee_amount: 0 },
    event: { account: null, invoice: null, payment: null, reason: '', data: {}, request_key: null },
    discount: {
        percent_bps: null, fixed_amount: null, covers: [], starts_on: null, ends_on: null, next_invoice_only: false, used_on: null, is_active: true,
        subscription: null,
    },
    pending_item: { quantity: 1, tax_category: '', detail: {}, line: null, is_active: true, accounting_code: '' },
    shipping_option: {
        speed: 'standard', description: '', rule: 'flat', amount: 0, unit_amount: 0, free_over_amount: null, min_days: null,
        max_days: null, regions: [], tax_category: '', is_active: true, accounting_code: '',
    },
    credit_note: { customer_note: '', tax_amount: 0 },
    approval: {
        account: null, invoice: null, payment: null, state: 'waiting', reason: '', requested_actor: { credential_kind: 'jwt' }, decided_by: null,
        decided_actor: {}, decided_at: null, decision_reason: '', error: '', result_id: null, request_key: null,
    },
    provider: {
        is_active: true, account_ref: '', public_key: '', has_keys: false, checked_through: null,
        capabilities: ['bank_transfer', 'charge_saved_method', 'embedded_form', 'hosted_payment', 'payouts', 'refund', 'save_method', 'transactions'],
    },
    method: { status: 'active', exp_month: null, exp_year: null },
    attempt: { payment_method: null, status: 'action_required', provider_ref: '', failure_code: '', checked_at: null, source: '', transfer: null, polls: 0, result: 'cleared' },
    tax_exemption: { certificate_number: '', certificate_file: null, expires_on: null, is_active: true },
    tax_record: { credit_note: null, calculation_ref: '', remote_ref: '', posted_at: null, status: 'recorded', error: '', tried_at: null },
    plan: { description: '', interval: 'month', calendar_month: false, tax_category: '', is_active: true, accounting_code: '', prices: [] },
    subscription: {
        quantity: 1, custom_unit_amount: null, state: 'active', period_start: null, period_end: null, bills_on: null, ends_on: null, reference: '',
        detail: {}, scheduled_change: null,
    },
    notice: { invoice: null, sent_at: null },
    invoice_view: { user: null, actor: {}, recipient: '', ip: '203.0.113.20', user_agent: '' },
    accounting: { is_active: true },
    accounting_link: { status: 'unknown', remote_ref: '', error: '', tried_at: null },
};

function add(kind: string, values: Row): Row {
    const rows = db[kind]!;
    const row = {
        ...structuredClone(EMPTY[kind] ?? {}), id: (rows.at(-1)?.id ?? 0) + 1, uuid: hex(), revision: 1, created: now(), modified: now(), ...values,
    };
    rows.push(row);
    return row;
}
function bump(row: Row, values: Row = {}): Row {
    return Object.assign(row, values, { revision: row.revision + 1, modified: now() });
}
function check(row: Row, revision?: number, ...states: string[]) {
    if (revision != null && row.revision !== revision) refuse('record_changed', 'This record changed. Reload and try again.');
    if (states.length && !states.includes(row.state)) refuse('wrong_state', `This record is ${row.state}`);
}

// ── Replies ───────────────────────────────────────────────────────────

const linesOf = (invoice: Row) => where('line', 'invoice', invoice.id).sort((a, b) => a.position - b.position);
const paidOn = (invoice: Row) => invoice.state === 'issued'
    ? invoice.total_amount - invoice.balance_amount - invoice.written_off_amount - invoice.credited_amount : 0;
function statusOf(invoice: Row): string {
    if (invoice.state !== 'issued') return invoice.state;
    if (invoice.total_amount && invoice.credited_amount === invoice.total_amount) return 'credited';
    if (!invoice.balance_amount) return invoice.written_off_amount ? 'written_off' : 'paid';
    if (invoice.pending_amount >= invoice.balance_amount) return 'processing';
    if (invoice.due_on < today(invoice.issued_by_profile.timezone)) return 'overdue';
    return paidOn(invoice) ? 'part_paid' : 'open';
}
const customerStatus = (invoice: Row) => statusOf(invoice).replace('written_off', 'closed');

/** What a list row, one record and a nested one hold. `account:account` nests that record's `basic` shape,
 * and `account:account:name` its `name` shape. */
const ACCOUNT = 'id uuid revision issuer_id group_id user_id name email currency mode terms_days po_number credit_amount';
const INVOICE = 'mode currency state status number subtotal_amount discount_amount shipping_amount tax_amount tax_status tax_warning total_amount '
    + 'paid_amount balance_amount written_off_amount credited_amount pending_amount is_disputed issued_on due_on reference po_number';
const RECURRING = 'recurring_on autopay_state';
const PAYMENT = 'method_kind amount unused_amount refunded_amount returned_amount shortfall_amount currency state reference received_on hold_until '
    + 'attempt_id provider_ref';
const REFUND = 'id uuid revision created amount currency reason source status provider_ref failure_code';
const DISPUTE = 'id uuid revision created provider_id provider_ref kind amount taken_amount currency reason status due_at opened_at closed_at';
const PAYOUT = 'id uuid created provider_ref amount currency status arrives_on contents';
const EXEMPTION = 'id revision created region reason starts_on expires_on is_active';
const TAX_RECORD = 'id created invoice_id invoice:invoice credit_note_id provider_id part kind reference remote_ref posted_at status error tried_at';
const LINE = 'kind description quantity unit_amount list_amount discount_amount waived_amount net_amount tax_amount tax_name tax_percent detail';
const STAFF_LINE = `${LINE} position tax_category taxable_amount zero_tax_reason tax_part discounts accounting_code`;
const PERIOD = 'period_start period_end';
const DISCOUNT = 'name percent_bps fixed_amount covers starts_on ends_on next_invoice_only used_on_id reason is_active subscription_id';
const PENDING = 'description quantity unit_amount tax_category reason line_id is_active accounting_code';
const SHIPPING = 'slug name speed currency rule amount unit_amount free_over_amount min_days max_days regions is_active accounting_code';
const NOTE = 'id uuid account_id invoice_id mode currency number tax_amount total_amount issued_on';
const APPROVAL = 'status kind account_id invoice_id invoice_number payment_id amount currency reason expires_at requested_by_id requested_by_name '
    + 'decided_by_id decided_by_name decided_at';
const ATTEMPT = 'id uuid revision created account_id invoice_id invoice_number provider_id amount currency status provider_ref failure_code source '
    + 'transfer expires_at checked_at';
const PLAN = 'id revision issuer_id slug name interval calendar_month is_active';
const SUBSCRIPTION = 'id uuid revision created account_id plan_id quantity state status reference account:account plan:plan unit_amount '
    + 'custom_unit_amount currency starts_on period_start period_end bills_on ends_on scheduled_change';
const CONNECTION = 'id revision kind mode starts_on is_active created';
const DOCUMENT = 'id created connection_id status remote_ref error tried_at event';
const MINE = 'uuid number mode currency tax_amount total_amount balance_amount issued_on due_on revision customer:status needs_approval charge_on';
const GRAPHS: Record<string, Record<string, string>> = {
    issuer: {
        basic: 'id slug legal_name',
        list: 'id slug legal_name is_active revision created',
        full: `id created modified revision slug legal_name ${Object.keys(EMPTY.issuer).join(' ')}`,
    },
    account: {
        name: 'id uuid name mode',
        basic: ACCOUNT,
        list: `${ACCOUNT} created unplaced_amount`,
        full: `id uuid revision created modified name currency issuer:issuer default_payment_method:method `
            + Object.keys(EMPTY.account).filter((name) => name !== 'default_payment_method').join(' '),
        mine: 'uuid name mode currency credit_amount billing_address shipping_address tax_number tax_number_confirmed can group tax_exemptions',
    },
    invoice: {
        basic: `id uuid revision account_id issuer_id ${INVOICE}`,
        list: `id uuid revision created account_id issuer_id ${INVOICE} ${RECURRING} account:account`,
        full: `id uuid revision created modified ${INVOICE} ${RECURRING} bill_to ship_to discounts shipping issued_by_profile customer_note `
            + 'internal_notes payment_instructions account:account issuer:issuer lines allocations credit_notes tax_problem tax_provider tax_facts '
            + 'supplied_on taxes',
        mine: MINE,
        one: `${MINE} subtotal_amount discount_amount shipping_amount credited_amount paid_amount po_number reference bill_to ship_to `
            + 'customer_note payment_instructions customer:account issuer shipping_name can_pay_online pay_with taxes tax_notes customer:lines payments '
            + 'customer:credit_notes refunds transfer is_disputed',
    },
    line: {
        full: `id subscription_id ${PERIOD} ${STAFF_LINE}`, preview: STAFF_LINE, mine: `${PERIOD} ${LINE} customer:zero_tax_reason`,
    },
    payment: {
        basic: `id uuid revision account_id ${PAYMENT}`,
        list: `id uuid revision created account_id ${PAYMENT} account:account`,
        full: `id uuid revision created modified ${PAYMENT} account:account allocations refunds disputes`,
    },
    allocation: { full: 'id created payment_id invoice_id amount kind' },
    event: {
        list: 'id uuid created issuer_id account_id invoice_id payment_id kind user_id reason actor_name',
        full: 'id uuid created modified issuer:issuer account invoice payment kind user actor reason data sent_at actor_name',
        document: 'id uuid created kind reason account:account invoice:invoice payment:payment',
    },
    discount: { list: `id revision created account_id account:account ${DISCOUNT}`, full: `id revision created modified account:account ${DISCOUNT}` },
    pending_item: { list: `id revision created account_id account:account ${PENDING}`, full: `id revision created modified account:account detail ${PENDING}` },
    shipping_option: {
        list: `id revision created issuer_id ${SHIPPING}`,
        full: `id revision created modified issuer:issuer description tax_category ${SHIPPING}`,
    },
    credit_note: {
        basic: NOTE, list: `${NOTE} created reason account:account`, full: `${NOTE} created modified reason customer_note issuer:issuer lines`,
        mine: 'number issued_on tax_amount total_amount customer_note',
    },
    credit_note_line: { full: 'id invoice_line_id net_amount tax_amount' },
    approval: {
        basic: 'id revision status kind issuer_id account_id invoice_id payment_id amount currency expires_at requested_by_id',
        list: `id revision created issuer_id account:account:name ${APPROVAL}`,
        full: `id revision created modified issuer:issuer values requested_actor decided_actor decision_reason error result_id ${APPROVAL}`,
    },
    provider: {
        basic: 'id uuid revision issuer_id kind mode is_active',
        list: 'id uuid revision created issuer_id kind mode is_active account_ref public_key has_keys',
        full: 'id uuid revision created modified issuer:issuer kind mode is_active account_ref public_key has_keys capabilities webhook_path checked_through',
    },
    provider_event: {
        list: 'id created provider_id event_ref kind object_kind object_ref status error',
        full: 'id created modified provider_id event_ref kind object_kind object_ref status error',
    },
    method: {
        basic: 'id uuid kind brand last4 exp_month exp_year status', full: 'id uuid kind brand last4 exp_month exp_year status',
        mine: 'uuid kind brand last4 exp_month exp_year is_default needs_action',
    },
    attempt: {
        list: `${ATTEMPT} account:account`, full: `${ATTEMPT} modified payment_method:method`,
    },
    tax_exemption: {
        list: `${EXEMPTION} account_id account:account`, full: `${EXEMPTION} modified certificate_number certificate_file_id account:account`,
    },
    tax_record: { list: TAX_RECORD, full: `${TAX_RECORD} modified calculation_ref` },
    refund: {
        basic: `${REFUND} account_id payment_id`, list: `${REFUND} account_id payment_id account:account`,
        full: `${REFUND} modified account:account payment:payment`,
    },
    dispute: {
        basic: `${DISPUTE} account_id payment_id`, list: `${DISPUTE} account_id payment_id account:account`,
        full: `${DISPUTE} modified account:account payment:payment`,
    },
    payout: { list: `${PAYOUT} provider_id`, full: `${PAYOUT} modified provider:provider items` },
    payout_item: { full: 'id created payout_id provider_ref kind payment_id gross_amount fee_amount net_amount' },
    plan: {
        basic: PLAN, list: `${PLAN} created current_prices accounting_code`,
        full: `${PLAN} created modified current_prices accounting_code description tax_category issuer:issuer prices`,
        mine: 'name description interval',
    },
    subscription: {
        list: SUBSCRIPTION, full: `${SUBSCRIPTION} modified detail pay_invoice`,
        mine: 'uuid revision customer:plan quantity unit_amount currency status reference starts_on period_start period_end bills_on ends_on pay_invoice '
            + 'customer:scheduled_change',
    },
    notice: { full: 'id created kind recipient status sent_at account_id invoice_id invoice_number account:account' },
    invoice_view: { full: 'id created invoice_id way actor_name user_id actor recipient ip user_agent' },
    accounting: { list: `${CONNECTION} issuer_id`, full: `${CONNECTION} modified issuer:issuer queue` },
    accounting_link: { list: DOCUMENT, full: `${DOCUMENT} modified` },
};

/** null when billing did it by itself, or nobody has decided yet. */
const nameOf = (user: number | null) => context.users.find((row) => row.id === user)?.display_name || null;
const numberOf = (row: Row) => row.invoice == null ? null : get('invoice', row.invoice).number;

/** Values that are worked out. `customer:` is what a customer reads under the same name. */
const WORKED: Record<string, Record<string, (row: Row) => unknown>> = {
    account: {
        can: (row) => ({
            pay: mine('pay_account_billing').includes(row),
            cancel: get('issuer', row.issuer).customer_can_cancel && mine('change_account_plan').includes(row),
        }),
        tax_exemptions: (row) => exemptionsOf(row, today(zoneOf(row))).map(({ region, expires_on }) => ({ region, expires_on })),
    },
    invoice: {
        status: statusOf,
        paid_amount: paidOn,
        lines: (row) => linesOf(row).map((line) => show('line', line)),
        allocations: (row) => where('allocation', 'invoice', row.id).map((move) => show('allocation', move)),
        credit_notes: (row) => where('credit_note', 'invoice', row.id).map((note) => show('credit_note', note, 'basic')),
        'customer:status': customerStatus,
        'customer:lines': (row) => linesOf(row).map((line) => show('line', line, 'mine')),
        'customer:credit_notes': (row) => where('credit_note', 'invoice', row.id).map((note) => show('credit_note', note, 'mine')),
        'customer:account': (row) => get('account', row.account).uuid,
        issuer: (row) => row.issued_by_profile,
        shipping_name: (row) => row.shipping.name ?? '',
        taxes: (row) => taxesOf(linesOf(row)),
        tax_notes: (row) => row.tax_facts.notes ?? [],
        transfer: (row) => transferOf(where('attempt', 'invoice', row.id).find(transferOf)),
        // Of the online payments that were started for it.
        refunds: (row) => db.refund!.filter((back) => billOf(back) === row.id).map(({ amount, currency, status, created }) => ({ amount, currency, status, created })),
        needs_approval: (row) => row.autopay_state === 'held' && row.balance_amount > 0,
        charge_on: chargeOn,
        can_pay_online: (row) => payWith(row).length > 0,
        pay_with: payWith,
        // One row for each payment, also when part of it came as credit later.
        payments: (row) => {
            const paid = new Map<number, Row>();
            for (const part of net('invoice', row)) paid.set(part.payment, { ...part, net: part.net + (paid.get(part.payment)?.net ?? 0) });
            return [...paid.values()].sort((a, b) => a.received_on.localeCompare(b.received_on) || a.payment - b.payment).map((part) => ({
                uuid: part.uuid, status: part.state, amount: part.net, currency: part.currency, method_kind: part.method_kind,
                received_on: part.received_on,
            }));
        },
    },
    line: { 'customer:zero_tax_reason': (row) => NO_RATE.includes(row.zero_tax_reason) ? '' : row.zero_tax_reason },
    payment: {
        allocations: (row) => where('allocation', 'payment', row.id).map((move) => show('allocation', move)),
        refunds: (row) => where('refund', 'payment', row.id).map((back) => show('refund', back, 'basic')),
        disputes: (row) => where('dispute', 'payment', row.id).map((found) => show('dispute', found, 'basic')),
    },
    payout: { items: (row) => where('payout_item', 'payout', row.id).map((item) => show('payout_item', item)) },
    credit_note: { lines: (row) => where('credit_note_line', 'credit_note', row.id).map((line) => show('credit_note_line', line)) },
    event: { actor_name: (row) => nameOf(row.user) },
    approval: {
        status: (row) => row.state === 'waiting' && row.expires_at <= now() ? 'expired' : row.state,
        invoice_number: numberOf, requested_by_name: (row) => nameOf(row.requested_by), decided_by_name: (row) => nameOf(row.decided_by),
    },
    attempt: { invoice_number: numberOf, transfer: (row) => transferOf(row) },
    provider: { webhook_path: (row) => `/api/billing/webhook/${row.uuid}` },
    method: {
        is_default: (row) => get('account', row.account).default_payment_method === row.id,
        needs_action: (row) => row.status === 'needs_action',
    },
    plan: {
        prices: (row) => [...row.prices].sort(latest),
        current_prices: (row) => [...new Set<string>(row.prices.map((old: Row) => old.currency))].sort()
            .map((currency) => ({ currency, unit_amount: priceOf(row, currency) })).filter((found) => found.unit_amount != null),
    },
    notice: { kind: (row) => row.about, status: (row) => row.sent_at ? 'sent' : 'unknown', invoice_number: numberOf },
    invoice_view: { actor_name: (row) => nameOf(row.user) ?? (row.recipient || null) },
    accounting: { queue: queueOf },
    accounting_link: { event: (row) => show('event', get('event', row.event), 'document') },
    subscription: {
        status: (row) => row.state === 'active' && db.invoice!.some((bill) => statusOf(bill) === 'overdue'
            && linesOf(bill).some((line) => line.subscription === row.id)) ? 'past_due' : row.state,
        unit_amount: (row) => unitAmount(row, today(zoneOf(get('account', row.account)))),
        pay_invoice: (row) => signUpBill(row)?.uuid ?? null,
        scheduled_change: (row) => row.scheduled_change && { ...row.scheduled_change, plan: show('plan', get('plan', row.scheduled_change.plan), 'basic') },
        'customer:plan': (row) => show('plan', get('plan', row.plan), 'mine'),
        'customer:scheduled_change': (row) => row.scheduled_change && {
            plan: show('plan', get('plan', row.scheduled_change.plan), 'mine'), quantity: row.scheduled_change.quantity,
            effective_on: row.scheduled_change.effective_on, invoice: null, expires_at: row.scheduled_change.expires_at,
        },
    },
};

function show(kind: string, row: Row, graph = 'full'): Row {
    const names = GRAPHS[kind]![graph] ?? GRAPHS[kind]!.full!;
    return Object.fromEntries(names.split(' ').map((token) => {
        const name = token.split(':').at(token.startsWith('customer:') ? 1 : 0)!;
        const worked = WORKED[kind]?.[token];
        if (worked) return [name, worked(row)];
        const [, nested, inner = 'basic'] = token.split(':');
        if (nested) return [name, row[name] == null ? null : show(nested, get(nested, row[name]), inner)];
        return [name, (name in row ? row[name] : row[name.replace(/_id$/, '')]) ?? null];
    }));
}

// ── The books: every balance comes from the allocation rows ───────────

/** What is still allocated, per payment, invoice and kind. Holds the payment's own fields too. */
function net(side: 'invoice' | 'payment', row: Row): Row[] {
    const parts = new Map<string, Row>();
    for (const move of where('allocation', side, row.id)) {
        const key = `${move.payment} ${move.invoice} ${move.kind}`;
        const part = parts.get(key) ?? { ...get('payment', move.payment), payment: move.payment, invoice: move.invoice, kind: move.kind, net: 0 };
        part.net += move.amount;
        parts.set(key, part);
    }
    return [...parts.values()].filter((part) => part.net > 0);
}
const move = (payment: Row, invoice: Row, amount: number, kind: string) =>
    add('allocation', { payment: payment.id, invoice: invoice.id, amount, kind });
function recountPayment(payment: Row) {
    // One that was recorded by hand has none of these rows, so what `takeBack` set stays.
    if (payment.attempt) {
        payment.refunded_amount = sum(where('refund', 'payment', payment.id).filter((row) => row.status !== 'failed'), 'amount');
        payment.returned_amount = sum(where('dispute', 'payment', payment.id), 'taken_amount');
    }
    const gone = payment.refunded_amount + payment.returned_amount, left = payment.amount - gone - sum(net('payment', payment), 'net');
    bump(payment, {
        state: payment.returned_amount && gone >= payment.amount ? 'returned' : 'cleared', unused_amount: Math.max(left, 0), shortfall_amount: Math.max(-left, 0),
    });
}
function recountInvoice(invoice: Row) {
    const { settled } = invoice;
    let owed = 0;
    if (invoice.state === 'issued') {
        invoice.credited_amount = sum(where('credit_note', 'invoice', invoice.id), 'total_amount');
        owed = invoice.total_amount - invoice.credited_amount - sum(net('invoice', invoice), 'net');
    }
    invoice.written_off_amount = Math.min(invoice.written_off_amount, owed);
    const pending_amount = sum(where('attempt', 'invoice', invoice.id).filter((row) => row.status === 'submitted'), 'amount');
    bump(invoice, { balance_amount: owed - invoice.written_off_amount, pending_amount });
    if (invoice.state !== 'issued') return;
    invoice.settled = invoice.balance_amount ? '' : statusOf(invoice);
    const kind = invoice.settled === 'paid' && settled !== 'paid' ? 'invoice.paid' : settled && !invoice.settled ? 'invoice.reopened' : null;
    if (!kind) return;
    record(kind, { ...ofInvoice(invoice), user: null, data: { total_amount: invoice.total_amount, balance_amount: invoice.balance_amount } });
    if (kind === 'invoice.paid') signUpsOn(invoice).forEach((row) => begin(row, null));
}
function recountAccount(account: Row) {
    bump(account, { credit_amount: sum(where('payment', 'account', account.id), 'unused_amount') });
}

/** One line of history. */
function record(kind: string, values: Row): Row {
    const row = add('event', { kind, user: me(), sent_at: now(), ...values });
    row.actor = { credential_kind: row.user == null ? 'system' : 'jwt' };
    return row;
}
/** Someone opened a bill. A page that is open and reads it again by itself says `refresh`, and adds nothing. */
function viewed(invoice: Row, way: string, { refresh }: Params) {
    const same = (row: Row) => row.invoice === invoice.id && row.way === way && row.user === me() && row.created > now() - DAY;
    if (refresh && db.invoice_view!.some(same)) return;
    add('invoice_view', { invoice: invoice.id, way, user: me(), actor: { credential_kind: 'user', user_id: me() }, user_agent: globalThis.navigator?.userAgent ?? '' });
}
/** A plain create or edit, with field names only. */
function logEdit(kind: string, row: Row, verb: string, fields: string[] = []) {
    const linked = ['issuer', 'account', 'invoice'].includes(kind);
    if (!linked && !['shipping_option', 'plan', 'subscription', 'provider', 'accounting', 'tax_exemption'].includes(kind)) return;
    const account = accountOf(kind, row), name = kind.replace('tax_', '');
    record(`${name}.${verb}`, {
        issuer: kind === 'issuer' ? row.id : row.issuer ?? account?.issuer, account: account?.id ?? null, invoice: kind === 'invoice' ? row.id : null,
        data: { fields, ...(linked ? {} : { [name]: row.id }) },
    });
}
function make(kind: string, values: Row): Row {
    const row = add(kind, values);
    logEdit(kind, row, 'created');
    return row;
}

interface Done {
    kind: string;
    row: Row;
    reason?: string;
    data?: Row;
    /** When only the work itself shows what happened. */
    event?: string;
}
/** Do the work once per request ID. A repeat gets the record that the first call made. */
function once(event: string, account: Row | null, key: string | null, input: unknown, work: () => Done): Row {
    const print = JSON.stringify([event, input]);
    const seen = key && db.event!.find((row) => row.request_key === key && row.account === (account?.id ?? null));
    if (seen) {
        if (seen.print !== print) refuse('idempotency_conflict', 'This request ID was used for something else');
        return get(seen.made[0], seen.made[1]);
    }
    const { kind, row, reason = '', data = {}, event: happened = event } = work();
    record(happened, {
        issuer: row.issuer ?? account?.issuer, account: account?.id ?? null, invoice: kind === 'invoice' ? row.id : row.invoice ?? billOf(row),
        payment: kind === 'payment' ? row.id : row.payment ?? null, reason, data, request_key: key, print, made: [kind, row.id],
    });
    return row;
}

// ── Prices ────────────────────────────────────────────────────────────

const times = (quantity: number, amount: number) => Math.floor((Math.round(quantity * 10_000) * amount * 2 + 10_000) / 20_000);
const portion = (amount: number, bps: number) => times(bps / 10_000, amount);
const forShipping = (discount: Row) => discount.covers.includes('shipping');
const inside = ({ starts_on, ends_on }: Row, date: string) => !(starts_on && starts_on > date) && !(ends_on && ends_on < date);
/** The discount of one plan takes only that plan's lines, for the periods that start inside its dates. */
const discounted = (discount: Row, line: Row) => discount.subscription != null
    ? line.subscription === discount.subscription && inside(discount, line.period_start)
    : (discount.covers.length ? discount.covers : ['item', 'subscription']).includes(line.kind);

function takeOff(discount: Row, lines: Row[]) {
    const covered = lines.filter((line) => discounted(discount, line) && line.net_amount);
    const total = sum(covered, 'net_amount');
    const fixed = Math.min(discount.fixed_amount ?? 0, total);
    const shares = covered.map((line) => discount.percent_bps
        ? Math.min(portion(line.list_amount, discount.percent_bps), line.net_amount)
        : Math.floor(fixed * line.net_amount / total));
    let odd = discount.percent_bps ? 0 : fixed - shares.reduce((a, b) => a + b, 0);
    covered.forEach((line, i) => {
        const amount = shares[i]! + (odd-- > 0 ? 1 : 0);
        if (!amount) return;
        line.discounts.push({ key: discount.key, name: discount.name, amount });
        line.discount_amount += amount;
        line.net_amount -= amount;
    });
}

/** Price a draft: items, percent discounts, fixed ones, then shipping. */
function price(invoice: Row) {
    db.line = db.line!.filter((line) => line.invoice !== invoice.id || line.kind !== 'shipping');
    const goods = linesOf(invoice);
    const { shipping, discounts } = invoice;
    const lines = shipping.option ? [...goods, add('line', {
        invoice: invoice.id, position: (goods.at(-1)?.position ?? 0) + 1, kind: 'shipping', description: shipping.name, quantity: 1,
        unit_amount: shipping.amount, tax_category: shipping.tax_category, accounting_code: shipping.accounting_code,
    })] : goods;
    for (const line of lines) {
        const [days, all] = line.part ?? [1, 1];
        const list_amount = Math.floor((times(line.quantity, line.unit_amount) * days * 2 + all) / (all * 2));
        Object.assign(line, { list_amount, net_amount: list_amount, discount_amount: 0, waived_amount: 0, discounts: [] });
    }
    const ordered = [...discounts.filter((row: Row) => row.percent_bps), ...discounts.filter((row: Row) => !row.percent_bps)];
    ordered.filter((row) => !forShipping(row)).forEach((row) => takeOff(row, lines));
    if (shipping.option && shipping.free_over_amount != null && sum(goods.filter((line) => line.kind === 'item'), 'net_amount') >= shipping.free_over_amount) {
        Object.assign(lines.at(-1)!, { waived_amount: shipping.amount, net_amount: 0 });
    }
    ordered.filter(forShipping).forEach((row) => takeOff(row, lines));
    Object.assign(invoice, {
        subtotal_amount: sum(goods, 'list_amount'), discount_amount: sum(goods, 'discount_amount'),
        shipping_amount: sum(lines.filter((line) => line.kind === 'shipping'), 'net_amount'),
    });
    forgetTax(invoice);
    workOutTax(invoice);
}

// ── Tax ───────────────────────────────────────────────────────────────

/** What the tax service knows. Anywhere else the business is not registered. */
const PLACES: Row[] = [
    { region: 'US-TX', name: 'Sales tax', percent: '8.25' },
    { region: 'US-OR', name: '', percent: '0', zero_reason: 'no_tax_here' },
    { region: 'DE', name: 'VAT', percent: '19', reverse_charge: true },
];
/** The business may have to register there. A customer is not told. */
const NO_RATE = ['not_registered', 'not_supported'];
const PROBLEMS: Record<string, [code: string, text: string]> = {
    no_answer: ['tax_unavailable', 'The tax service did not answer. Try again later.'],
    address_incomplete: ['tax_problem', 'The address is not complete enough to work out the tax'],
    category_missing: ['tax_problem', 'A line has no tax category'],
};
/** `US-TX`, or the country alone. Empty when the country is not a code. */
function regionOf(address: Row): string {
    const [country, region] = ['country', 'region'].map((name) => String(address[name] ?? '').trim().toUpperCase());
    return [`${country}-${region}`, country!].find((code) => /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(code)) ?? '';
}
/** Those that count on a day. */
const exemptionsOf = (account: Row, date: string) => where('tax_exemption', 'account', account.id)
    .filter((row) => row.is_active && row.starts_on <= date && !(row.expires_on && row.expires_on < date));

function setTax(invoice: Row, values: Row) {
    Object.assign(invoice, { tax_problem: '', tax_warning: false, tax_provider: '', tax_facts: {}, ...values });
    invoice.tax_amount = sum(linesOf(invoice), 'tax_amount');
    invoice.total_amount = invoice.subtotal_amount - invoice.discount_amount + invoice.shipping_amount + invoice.tax_amount;
}
function forgetTax(invoice: Row) {
    linesOf(invoice).forEach((line) => Object.assign(line, NO_TAX));
    setTax(invoice, { tax_status: get('issuer', invoice.issuer).tax_provider ? 'needed' : '' });
}
/** Work out the tax of a draft for today. A problem changes no figure, and is what it answers. */
function workOutTax(invoice: Row): string {
    const issuer = get('issuer', invoice.issuer), account = get('account', invoice.account), lines = linesOf(invoice);
    if (!issuer.tax_provider) {
        forgetTax(invoice);
        return '';
    }
    // The one for trying it out has the business's rates too.
    const own = issuer.tax_provider !== 'stripe', exemptions = exemptionsOf(account, today(issuer.timezone));
    const goods = firstAddress(invoice.ship_to, account.shipping_address, account.billing_address);
    const service = firstAddress(account.billing_address, account.shipping_address);
    const asked = lines.map((line) => {
        const isGoods = ['item', 'shipping'].includes(line.kind), category = line.tax_category || (line.kind === 'shipping' ? '' : issuer.default_tax_category);
        return { line, category, region: regionOf(isGoods ? goods : service), part: isGoods ? 'goods' : 'service' };
    });
    const open = asked.filter(({ line, category }) => line.net_amount && category !== 'nontaxable');
    const problem = open.some(({ region }) => !region) ? 'address_incomplete'
        : !own && open.some(({ line, category }) => !category && line.kind !== 'shipping') ? 'category_missing'
            : invoice.tax_fails ? 'no_answer' : '';
    if (problem) {
        Object.assign(invoice, { tax_problem: problem, tax_status: PROBLEMS[problem]![0] === 'tax_unavailable' ? 'waiting' : 'held' });
        return problem;
    }
    const rates = new Map<string, Row[]>();
    for (const { line, category, region, part } of asked) {
        Object.assign(line, NO_TAX, { zero_tax_reason: line.net_amount ? 'nontaxable' : 'no_amount' });
        if (!open.some((found) => found.line === line)) continue;
        // A region counts before its country, and a category before any.
        const rate = [region, region.slice(0, 2)].flatMap((place) => [category, ''].map((kind) => (own ? issuer.tax_rates : PLACES)
            .find((row: Row) => row.region === place && (row.category ?? '') === kind))).find(Boolean);
        const reason = !rate ? 'not_registered' : !Number(rate.percent) ? rate.zero_reason
            : exemptions.some((row) => [region, region.slice(0, 2)].includes(row.region)) ? 'customer_exempt'
                : rate.reverse_charge && account.tax_number_confirmed ? 'reverse_charge' : '';
        const taxable_amount = ['', 'zero_rated'].includes(reason) ? line.net_amount : 0;
        Object.assign(line, { zero_tax_reason: reason, taxable_amount, tax_name: rate?.name ?? '', tax_percent: reason ? '0' : rate.percent, tax_part: part });
        if (reason) continue;
        const key = `${part} ${line.tax_name} ${line.tax_percent}`;
        rates.set(key, [...rates.get(key) ?? [], line]);
    }
    // Rounded once for each rate, and an odd cent goes to the first lines.
    for (const taxed of rates.values()) {
        const total = sum(taxed, 'taxable_amount'), tax = portion(total, Number(taxed[0]!.tax_percent) * 100);
        const shares = taxed.map((line) => Math.floor(tax * line.taxable_amount / total));
        let odd = tax - shares.reduce((a, b) => a + b, 0);
        taxed.forEach((line, i) => {
            line.tax_amount = shares[i]! + (odd-- > 0 ? 1 : 0);
            if (!line.tax_amount) line.zero_tax_reason = 'too_small';
        });
    }
    setTax(invoice, {
        tax_status: 'ready', tax_provider: issuer.tax_provider, tax_warning: lines.some((line) => NO_RATE.includes(line.zero_tax_reason)),
        tax_facts: { parts: [...new Map(open.map(({ part, region }) => [part, { key: part, region }])).values()] },
    });
    return '';
}
/** Work it out, or say what is wrong. The draft keeps what was found. */
function needTax(invoice: Row): Row {
    const was = invoice.tax_amount, problem = workOutTax(invoice);
    if (invoice.tax_amount !== was) bump(invoice);
    return problem ? refuse(...PROBLEMS[problem]!, true) : invoice;
}
/** The tax of each name and percent. */
function taxesOf(lines: Row[]): Row[] {
    const found = new Map<string, Row>();
    for (const { tax_name: name, tax_percent: percent, taxable_amount, tax_amount } of lines) {
        if (!tax_amount && !(taxable_amount && name)) continue;
        const row = found.get(`${name} ${percent}`) ?? { name, percent, taxable_amount: 0, amount: 0 };
        found.set(`${name} ${percent}`, { ...row, taxable_amount: row.taxable_amount + taxable_amount, amount: row.amount + tax_amount });
    }
    return [...found.values()];
}
/** What the tax service is told: a sale, or that all or a part of one was taken back. Own rates tell nobody. */
function report(invoice: Row, kind: 'sale' | 'reversal', note: Row | null = null) {
    const provider = providerOf(get('account', invoice.account));
    if (!provider || !['stripe', 'fake'].includes(invoice.tax_provider)) return;
    const lines = note ? where('credit_note_line', 'credit_note', note.id).map((row) => get('line', row.invoice_line)) : linesOf(invoice);
    for (const part of new Set(lines.map((line) => line.tax_part).filter(Boolean))) {
        if (kind === 'reversal' && !where('tax_record', 'invoice', invoice.id).some((row) => row.kind === 'sale' && row.part === part)) continue;
        add('tax_record', {
            invoice: invoice.id, credit_note: note?.id ?? null, provider: provider.id, part, kind, posted_at: now(), tried_at: now(), remote_ref: `tax_${hex()}`,
            reference: `${(note ?? invoice).uuid}-${part}${kind === 'reversal' && !note ? '-void' : ''}`, calculation_ref: kind === 'sale' ? `taxcalc_${hex()}` : '',
        });
    }
}

const TERMS = 'name percent_bps fixed_amount covers reason';
function readDiscount(values: Row): Row {
    const { percent_bps = null, fixed_amount = null, covers = [] } = values;
    if ((percent_bps == null) === (fixed_amount == null)) refuse('invalid_field', 'Send percent_bps or fixed_amount, not both');
    const name = percent_bps == null ? 'fixed_amount' : 'percent_bps', value = whole(percent_bps ?? fixed_amount, name);
    if (value < 1) refuse('invalid_field', `${name}: Ensure this value is greater than or equal to 1.`);
    if (percent_bps != null && value > 10_000) refuse('invalid_field', 'percent_bps: Ensure this value is less than or equal to 10000.');
    if (covers.includes('shipping') && covers.length > 1) refuse('invalid_field', 'A shipping discount cannot cover anything else');
    return { name: text(values.name, 'name'), reason: text(values.reason, 'reason'), percent_bps, fixed_amount, covers };
}
function readLine(values: unknown, kind = 'item'): Row {
    const line = {
        kind, description: '', tax_category: '', detail: {}, accounting_code: '',
        ...only(values, 'kind description quantity unit_amount tax_category detail accounting_code'),
    } as Row;
    if (line.kind === 'shipping') refuse('invalid_field', 'Shipping is set with a shipping option');
    if (typeof line.quantity !== 'number' || !(line.quantity > 0)) refuse('invalid_field', 'quantity must be a number above zero with at most four decimal places');
    if (whole(line.unit_amount, 'unit_amount') < 0) refuse('invalid_field', 'unit_amount: Ensure this value is greater than or equal to 0.');
    return line;
}
function copyDiscount(invoice: Row, discount: Row, from: number | null) {
    const key = Math.max(0, ...invoice.discounts.map((row: Row) => row.key)) + 1;
    const copied = discount.subscription == null ? TERMS : `${TERMS} subscription starts_on ends_on`;
    invoice.discounts.push({ key, discount: from, ...Object.fromEntries(copied.split(' ').map((name) => [name, discount[name]])) });
}
const firstAddress = (...found: (Row | null | undefined)[]): Row => found.find((address) => address && Object.keys(address).length) ?? {};
function serves(option: Row, address: Row): boolean {
    const [country, region] = ['country', 'region'].map((name) => String(address[name] ?? '').trim().toUpperCase());
    return !option.regions.length || option.regions.some((code: string) => code === country || code === `${country}-${region}`);
}
function setShipping(invoice: Row, values: Row, shipTo?: Row | null) {
    const account = get('account', invoice.account);
    invoice.ship_to = firstAddress(shipTo, invoice.ship_to, account.shipping_address, account.billing_address);
    const option = db.shipping_option!.find((row) => row.issuer === account.issuer && row.slug === values.option && row.is_active);
    if (!option) return refuse('not_found', 'Shipping option not found');
    if (option.currency !== account.currency) refuse('invalid_field', 'This shipping option is in another currency');
    if (!serves(option, invoice.ship_to)) refuse('invalid_field', 'This shipping option does not serve that address');
    if ((values.amount != null) !== (option.rule === 'quoted')) refuse('invalid_field', 'amount is for a quoted option, which needs it');
    if ((values.weight != null) !== (option.rule === 'weight')) refuse('invalid_field', 'weight is for an option priced by weight, which needs it');
    const copied = 'name speed description rule amount unit_amount free_over_amount min_days max_days tax_category accounting_code'.split(' ');
    invoice.shipping = {
        option: option.slug, ...Object.fromEntries(copied.map((name) => [name, option[name]])),
        ...(values.amount == null ? {} : { amount: whole(values.amount, 'amount') }),
        ...(values.weight == null ? {} : { weight: String(values.weight) }),
    };
}

// ── Calls ─────────────────────────────────────────────────────────────

const INVOICE_TEXT = 'reference po_number customer_note internal_notes payment_instructions';
const NEW_INVOICE = `${INVOICE_TEXT} due_on supplied_on lines discounts shipping ship_to include_pending`;

function createInvoice(account: Row, v: Row, key: string | null): Row {
    return once('invoice.created', account, key, v, () => {
        const invoice = build(account, v);
        return { kind: 'invoice', row: invoice, data: { total_amount: invoice.total_amount } };
    });
}
/** `made` holds ready lines, and `recurring_on` the billing date they are for. */
function build(account: Row, v: Row, made: Row[] = [], recurring_on: string | null = null): Row {
    const { lines, discounts, shipping, include_pending = false, ship_to = {}, ...fields } = v;
    if (fields.due_on != null) day(fields.due_on, 'due_on');
    const invoice = add('invoice', {
        po_number: account.po_number, ...fields, ship_to, account: account.id, issuer: account.issuer, mode: account.mode, currency: account.currency,
        recurring_on,
    });
    const put = (line: Row) => add('line', { ...line, invoice: invoice.id, position: linesOf(invoice).length + 1 });
    made.forEach(put);
    rows(lines, 'lines').forEach((line) => put(readLine(line)));
    const date = recurring_on ?? today(get('issuer', account.issuer).timezone);
    if (include_pending) {
        for (const item of where('pending_item', 'account', account.id).filter((row) => row.is_active && !row.line)) {
            const { description, quantity, unit_amount, tax_category, detail, accounting_code } = item;
            bump(item, { line: put({ kind: 'charge', description, quantity, unit_amount, tax_category, detail, accounting_code }).id });
        }
    }
    if (!linesOf(invoice).length) refuse('invalid_field', 'lines must be a list with at least one line');
    for (const row of where('discount', 'account', account.id)) {
        const fits = row.subscription == null ? inside(row, date) : linesOf(invoice).some((line) => discounted(row, line));
        if (!row.is_active || row.used_on || !fits || (row.next_invoice_only && !include_pending)) continue;
        copyDiscount(invoice, row, row.id);
        if (row.next_invoice_only) bump(row, { used_on: invoice.id });
    }
    rows(discounts, 'discounts').forEach((row) => copyDiscount(invoice, readDiscount(only(row, TERMS)), null));
    if (shipping != null) setShipping(invoice, only(shipping, 'option weight amount'), ship_to);
    price(invoice);
    return invoice;
}

/** Change a draft and price it again. */
function editDraft(event: string, invoice: Row, v: Row, key: string, revision: number | undefined, change: () => void): Row {
    return once(event, get('account', invoice.account), key, [invoice.id, v], () => {
        check(invoice, revision, 'draft');
        change();
        price(invoice);
        return { kind: 'invoice', row: bump(invoice), reason: v.reason, data: { total_amount: invoice.total_amount } };
    });
}
function free(invoice: Row, test: (row: Row) => boolean = () => true) {
    const lines = linesOf(invoice).map((line) => line.id);
    db.pending_item!.filter((row) => lines.includes(row.line) && test(row)).forEach((row) => bump(row, { line: null }));
}

function nextNumber(issuer: Row, mode: string, kind: 'invoice' | 'credit_note'): string {
    const used = db[kind]!.filter((row) => row.issuer === issuer.id && row.mode === mode && row.number).length;
    const prefix = kind === 'invoice' ? issuer.invoice_prefix : issuer.credit_prefix;
    return `${mode === 'test' ? 'TEST-' : ''}${prefix}${String(used + 1).padStart(5, '0')}`;
}

/** A one-time discount that took nothing off waits for the next invoice. */
function keepUnused(invoice: Row) {
    const used = linesOf(invoice).flatMap((line) => line.discounts.map((share: Row) => share.key));
    for (const discount of where('discount', 'used_on', invoice.id)) {
        const copy = invoice.discounts.find((row: Row) => row.discount === discount.id);
        if (!copy || used.includes(copy.key)) continue;
        bump(discount, { used_on: null });
        invoice.discounts = invoice.discounts.filter((row: Row) => row !== copy);
    }
}

function issue(invoice: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', invoice.account);
    return once('invoice.issued', account, key, [invoice.id, v], () => {
        check(invoice, revision, 'draft');
        if (!linesOf(invoice).some((line) => line.kind !== 'shipping')) refuse('wrong_state', 'This invoice has no lines');
        needTax(invoice);
        // Whoever saw another total is told to look again.
        if (revision != null && invoice.revision !== revision) refuse('record_changed', 'This record changed. Reload and try again.', true);
        keepUnused(invoice);
        const issuer = get('issuer', account.issuer);
        const issued_on = today(issuer.timezone);
        const due_on = v.due_on != null ? day(v.due_on, 'due_on') : invoice.due_on ?? addDays(issued_on, account.terms_days ?? issuer.terms_days);
        if (due_on < issued_on) refuse('invalid_field', 'due_on is before the issue date');
        const number = nextNumber(issuer, invoice.mode, 'invoice');
        Object.assign(invoice, {
            issued_on, due_on, number, state: 'issued', supplied_on: invoice.supplied_on ?? issued_on,
            payment_instructions: invoice.payment_instructions || issuer.payment_instructions,
            bill_to: { name: account.name, address: account.billing_address, email: account.email, tax_number: account.tax_number },
            issued_by_profile: {
                name: issuer.legal_name, address: issuer.address, email: issuer.email, timezone: issuer.timezone,
                logo_url: issuer.logo_url, brand_color: issuer.brand_color, footer: issuer.footer, tax_ids: issuer.tax_ids,
            },
        });
        if (invoice.tax_status) {
            const isReversed = linesOf(invoice).some((line) => line.zero_tax_reason === 'reverse_charge');
            invoice.tax_facts = { ...invoice.tax_facts, notes: isReversed && issuer.reverse_charge_note ? [issuer.reverse_charge_note] : [] };
        }
        report(invoice, 'sale');
        recountInvoice(invoice);
        review(invoice);
        mail('invoice', account, invoice);
        return { kind: 'invoice', row: invoice, data: { total_amount: invoice.total_amount } };
    });
}

function voidInvoice(invoice: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', invoice.account);
    return once('invoice.voided', account, key, [invoice.id, v], () => {
        const reason = text(v.reason, 'reason');
        check(invoice, revision, 'draft', 'issued');
        if (invoice.credited_amount) refuse('wrong_state', 'This invoice has a credit note. Credit the rest instead.');
        const used = net('invoice', invoice);
        if (used.some((part) => part.kind === 'payment')) refuse('wrong_state', 'Return the payment on this invoice first');
        endAttempt(invoice);
        for (const part of used) {
            move(get('payment', part.payment), invoice, -part.net, 'credit');
            recountPayment(get('payment', part.payment));
        }
        free(invoice);
        where('discount', 'used_on', invoice.id).forEach((row) => bump(row, { used_on: null }));
        invoice.state = 'void';
        report(invoice, 'reversal');
        recountInvoice(invoice);
        if (used.length) recountAccount(account);
        return { kind: 'invoice', row: invoice, reason };
    });
}

function writeOff(invoice: Row, v: Row, key: string, revision?: number): Row {
    return once('invoice.written_off', get('account', invoice.account), key, [invoice.id, v], () => {
        const reason = text(v.reason, 'reason');
        check(invoice, revision, 'issued');
        const amount = invoice.balance_amount;
        if (!amount) refuse('wrong_state', 'This invoice has no balance');
        invoice.written_off_amount += amount;
        recountInvoice(invoice);
        return { kind: 'invoice', row: invoice, reason, data: { amount } };
    });
}

function useCredit(invoice: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', invoice.account);
    return once('invoice.credit_used', account, key, [invoice.id, v], () => {
        check(invoice, revision, 'issued');
        const limit = Math.min(invoice.balance_amount, account.credit_amount);
        const amount = v.amount == null ? limit : whole(v.amount, 'amount');
        if (!(amount > 0 && amount <= limit)) refuse('over_limit', 'More than the balance or the credit');
        endAttempt(invoice);
        let left = amount;
        const oldest = where('payment', 'account', account.id).filter((row) => row.unused_amount)
            .sort((a, b) => a.received_on.localeCompare(b.received_on) || a.id - b.id);
        for (const payment of oldest) {
            const used = Math.min(left, payment.unused_amount);
            if (!used) break;
            move(payment, invoice, used, 'credit');
            recountPayment(payment);
            left -= used;
        }
        recountInvoice(invoice);
        recountAccount(account);
        return { kind: 'invoice', row: invoice, data: { amount } };
    });
}

/** Lower an issued invoice. Money that already covered it becomes credit. Returns the credit note. */
function creditInvoice(invoice: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', invoice.account);
    return once('credit_note.issued', account, key, [invoice.id, v], () => {
        const reason = text(v.reason, 'reason');
        check(invoice, revision, 'issued');
        const lines = linesOf(invoice);
        const credited = (line: Row, name: string) => sum(where('credit_note_line', 'invoice_line', line.id), name);
        const left = (line: Row) => line.net_amount - credited(line, 'net_amount');
        const asked = new Map<number, Row>();
        for (const values of v.lines == null ? lines.filter(left).map((line) => ({ line: line.id })) : rows(v.lines, 'lines')) {
            const { line: id, amount } = only(values, 'line amount');
            const line = lines.find((row) => row.id === id) ?? refuse('not_found', 'Line not found on this invoice');
            if (asked.has(id)) refuse('invalid_field', 'Name each line once');
            const net_amount = amount == null ? left(line) : whole(amount, 'amount');
            if (!(net_amount > 0 && net_amount <= left(line))) refuse('over_limit', 'More than is left on this line');
            // Its tax goes back in proportion. The last credit on a line takes what is left of it.
            const share = line.tax_amount * (credited(line, 'net_amount') + net_amount) / line.net_amount;
            asked.set(id, { net_amount, tax_amount: Math.round(share) - credited(line, 'tax_amount') });
        }
        const total = sum([...asked.values()], 'net_amount') + sum([...asked.values()], 'tax_amount');
        if (!total) refuse('over_limit', 'Nothing is left to credit');
        endAttempt(invoice);
        const issuer = get('issuer', account.issuer);
        const note = add('credit_note', {
            account: account.id, issuer: issuer.id, invoice: invoice.id, mode: invoice.mode, currency: invoice.currency, reason,
            customer_note: v.customer_note ?? '', tax_amount: sum([...asked.values()], 'tax_amount'), total_amount: total,
            issued_on: today(issuer.timezone), number: nextNumber(issuer, invoice.mode, 'credit_note'),
        });
        asked.forEach((taken, invoice_line) => add('credit_note_line', { credit_note: note.id, invoice_line, ...taken }));
        report(invoice, 'reversal', note);
        // What the invoice still owes takes the credit first. The rest was paid.
        const paid = Math.max(0, total - invoice.balance_amount - invoice.written_off_amount);
        let release = paid;
        const newest = net('invoice', invoice).sort((a, b) => Number(b.method_kind === 'goodwill') - Number(a.method_kind === 'goodwill')
            || b.received_on.localeCompare(a.received_on) || b.payment - a.payment);
        for (const part of newest) {
            const amount = Math.min(release, part.net);
            if (!amount) break;
            move(get('payment', part.payment), invoice, -amount, part.kind);
            recountPayment(get('payment', part.payment));
            release -= amount;
        }
        recountInvoice(invoice);
        if (paid) recountAccount(account);
        return { kind: 'credit_note', row: note, reason, data: { credit_note: note.id, amount: total } };
    });
}

function recordPayment(account: Row, v: Row, key: string, revision?: number): Row {
    const goodwill = v.method_kind === 'goodwill';
    return once(goodwill ? 'credit.granted' : 'payment.cleared', account, key, v, () => {
        check(account, revision);
        if (goodwill) text(v.reason, 'reason');
        if (whole(v.amount, 'amount') < 1) refuse('invalid_field', 'amount: Ensure this value is greater than or equal to 1.');
        if (!['bank', 'check', 'cash', 'other', 'goodwill'].includes(v.method_kind)) refuse('invalid_field', 'method_kind is not a valid choice');
        if (v.hold_until != null && Number.isNaN(Date.parse(v.hold_until))) refuse('invalid_field', 'hold_until must be a date and time with a time zone');
        const payment = add('payment', {
            account: account.id, amount: v.amount, currency: account.currency, method_kind: v.method_kind, reference: v.reference ?? '',
            received_on: day(v.received_on, 'received_on'), hold_until: v.hold_until == null ? null : Date.parse(v.hold_until) / 1000,
        });
        let left = v.amount;
        for (const values of rows(v.invoices, 'invoices')) {
            const { invoice: id, amount: asked } = only(values, 'invoice amount');
            const invoice = db.invoice!.find((row) => row.id === Number(id) && row.account === account.id);
            if (!invoice) return refuse('not_found', 'Invoice not found on this account');
            check(invoice, undefined, 'issued');
            const limit = Math.min(left, invoice.balance_amount + invoice.written_off_amount);
            const amount = asked == null ? limit : whole(asked, 'amount');
            if (!(amount > 0 && amount <= limit)) refuse('over_limit', 'More than the invoice owes or the payment has left');
            endAttempt(invoice);
            move(payment, invoice, amount, 'payment');
            recountInvoice(invoice);
            left -= amount;
        }
        recountPayment(payment);
        recountAccount(account);
        const paid = net('payment', payment);
        if (!goodwill) mail('receipt', account, paid.length === 1 ? get('invoice', paid[0]!.invoice) : null);
        return { kind: 'payment', row: payment, reason: v.reason, data: { amount: v.amount } };
    });
}

function returnPayment(payment: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', payment.account);
    // Goodwill that is taken back is no returned money.
    return once(payment.method_kind === 'goodwill' ? 'credit.taken_back' : 'payment.returned', account, key, [payment.id, v], () => {
        const reason = text(v.reason, 'reason');
        check(payment, revision, 'cleared');
        if (payment.attempt) refuse('wrong_state', 'The payment provider reports when this one is returned');
        takeBack(payment, payment.amount);
        return { kind: 'payment', row: payment, reason, data: { amount: payment.amount } };
    });
}
/** The money is gone: what is unused first, then what it paid last. That is owed again. */
function takeBack(payment: Row, amount: number) {
    let left = amount - Math.min(amount, payment.unused_amount);
    for (const part of net('payment', payment).reverse()) {
        const used = Math.min(left, part.net), invoice = get('invoice', part.invoice);
        if (!used) break;
        move(payment, invoice, -used, part.kind);
        recountInvoice(invoice);
        left -= used;
    }
    if (!payment.attempt) payment.returned_amount = amount;
    recountPayment(payment);
    recountAccount(get('account', payment.account));
}

// ── Money that goes back to a customer ────────────────────────────────

/** The invoice that an online payment was started for. */
const billOf = (row: Row): number | null => {
    const attempt = row.payment == null ? null : get('payment', row.payment).attempt;
    return attempt == null ? null : get('attempt', attempt).invoice;
};
function sendBack(payment: Row, values: Row): Row {
    const row = add('refund', { account: payment.account, payment: payment.id, currency: payment.currency, provider_ref: `re_${hex()}`, ...values });
    recountPayment(payment);
    recountAccount(get('account', payment.account));
    return row;
}
const unmatched = (account: Row) => where('dispute', 'account', account.id).some((row) => row.payment == null);
const SAY_FIRST = 'A bank took a transfer back. Say first which payment it had paid';

/** Returns the refund. The answer to the call is its payment. */
function refundPayment(payment: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', payment.account);
    return once('refund.started', account, key, [payment.id, v], () => {
        const reason = text(v.reason, 'reason');
        check(payment, revision);
        if (!payment.attempt) refuse('wrong_state', 'Only an online payment can be sent back from here');
        if (payment.hold_until > now()) refuse('wrong_state', `This bank payment can still be taken back until ${dayOf(payment.hold_until, zoneOf(account))}`);
        if (where('dispute', 'payment', payment.id).some((row) => row.status === 'open' && row.taken_amount)) {
            refuse('dispute_open', "The customer's bank has taken money of this payment back");
        }
        if (payment.method_kind === 'bank' && unmatched(account)) refuse('wrong_state', SAY_FIRST);
        const limit = Math.min(payment.unused_amount, account.credit_amount), amount = v.amount == null ? limit : whole(v.amount, 'amount');
        if (!(amount > 0 && amount <= limit)) refuse('over_limit', 'More than what is left of this payment');
        const row = sendBack(payment, { amount, reason });
        return { kind: 'refund', row, reason, data: { amount, refund: row.uuid, source: 'staff' } };
    });
}

/** The customer's bank asks about a payment, or takes money of it back. */
function dispute(payment: Row, values: Row = {}): Row {
    const { kind = 'dispute', amount = payment.amount, taken_amount = amount } = values, attempt = get('attempt', payment.attempt);
    const row = add('dispute', {
        account: payment.account, payment: payment.id, provider: attempt.provider, provider_ref: `${kind === 'return' ? 'py' : 'dp'}_${hex()}`, amount, taken_amount,
        currency: payment.currency, opened_at: now(), ...values,
    });
    const about = { ...ofInvoice(get('invoice', attempt.invoice)), payment: payment.id, user: null };
    if (kind === 'dispute') record('dispute.opened', { ...about, data: { amount, dispute: row.uuid } });
    if (taken_amount) {
        record('payment.returned', { ...about, reason: 'Returned by the bank', data: { amount: taken_amount, dispute: row.uuid } });
        takeBack(payment, taken_amount);
    }
    if (row.status !== 'open' && kind === 'dispute') record('dispute.closed', { ...about, data: { amount, dispute: row.uuid, status: row.status } });
    if (row.status === 'open') where('allocation', 'payment', payment.id).forEach((part) => { get('invoice', part.invoice).is_disputed = true; });
    return row;
}
/** Say which payment a returned transfer had paid. What is more than that payment becomes a return of its own. */
function setPayment(row: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', row.account);
    return once('payment.returned', account, key, [row.id, v], () => {
        check(row, revision);
        if (row.payment) refuse('wrong_state', 'This return has a payment already');
        const payment = where('payment', 'account', account.id).find((found) => found.id === Number(v.payment) && found.method_kind === 'bank' && found.attempt
            && get('attempt', found.attempt).provider === row.provider) ?? refuse('not_found', 'No bank payment of this account and provider');
        const amount = Math.min(row.amount, payment.amount - payment.returned_amount), rest = row.amount - amount;
        if (!amount) refuse('wrong_state', 'The bank has taken all of this payment back already');
        const { id: _id, uuid: _uuid, revision: _revision, ...same } = row;
        if (rest) add('dispute', { ...same, amount: rest, taken_amount: rest });
        bump(row, { payment: payment.id, amount, taken_amount: amount });
        takeBack(payment, amount);
        return { kind: 'dispute', row, reason: 'Returned by the bank', data: { amount, dispute: row.uuid } };
    });
}

function createDiscount(account: Row, v: Row, key: string): Row {
    return once('discount.created', account, key, v, () => {
        const { starts_on = null, ends_on = null, next_invoice_only = false, subscription = null } = v;
        if (subscription != null) {
            const own = where('subscription', 'account', account.id).some((row) => row.id === subscription);
            if (!own || v.percent_bps == null || v.covers?.length) refuse('invalid_field', 'A discount for one of the account\'s subscriptions takes percent_bps, and no covers');
        }
        if (starts_on) day(starts_on, 'starts_on');
        if (ends_on && day(ends_on, 'ends_on') < (starts_on ?? '')) refuse('invalid_field', 'ends_on is before starts_on');
        const row = add('discount', { account: account.id, ...readDiscount(v), starts_on, ends_on, next_invoice_only, subscription });
        return { kind: 'discount', row, reason: row.reason, data: { discount: row.id } };
    });
}
function createPending(account: Row, v: Row, key: string): Row {
    return once('pending_item.created', account, key, v, () => {
        const { reason, ...line } = v;
        const { kind: _kind, ...values } = readLine({ quantity: 1, ...line });
        text(values.description, 'description');
        const row = add('pending_item', { account: account.id, ...values, reason: text(reason, 'reason') });
        return { kind: 'pending_item', row, reason, data: { pending_item: row.id } };
    });
}

// ── A second person ───────────────────────────────────────────────────

interface MoneyCall {
    /** What the call is made on. */
    on: string;
    run: (target: Row, values: Row, key: string, revision?: number) => Row;
    /** The amount to compare with the issuer's limit. null: always ask. */
    amount: (row: Row) => number | null;
}
const MONEY: Record<string, MoneyCall> = {
    manual_payment: { on: 'account', run: recordPayment, amount: (row) => row.amount },
    goodwill: { on: 'account', run: recordPayment, amount: (row) => row.amount },
    payment_return: { on: 'payment', run: returnPayment, amount: (row) => row.amount },
    refund: { on: 'payment', run: refundPayment, amount: (row) => row.amount },
    credit_note: { on: 'invoice', run: creditInvoice, amount: (row) => row.total_amount },
    discount: { on: 'account', run: createDiscount, amount: (row) => row.fixed_amount },
    pending_item: { on: 'account', run: createPending, amount: (row) => times(row.quantity, row.unit_amount) },
    // Only what was added by hand: the rest had its own check.
    invoice_issue: {
        on: 'invoice', run: issue,
        amount: (row) => {
            const byHand = row.discounts.filter((copy: Row) => copy.discount == null).map((copy: Row) => copy.key);
            const lines = linesOf(row);
            const billed = db.pending_item!.map((item) => item.line);
            return sum(lines.flatMap((line) => line.discounts.filter((share: Row) => byHand.includes(share.key))), 'amount')
                + sum(lines.filter((line) => line.kind === 'charge' && !billed.includes(line.id)), 'list_amount');
        },
    },
    limit_change: {
        on: 'issuer', amount: () => null,
        run: (row, { second_approval_amount, was }) => {
            if (row.second_approval_amount !== was) refuse('record_changed', 'The limit changed since this was asked for');
            logEdit('issuer', bump(row, { second_approval_amount }), 'updated', ['second_approval_amount']);
            return row;
        },
    },
};

function runOrAsk(kind: string, target: Row, values: Row, key: string, revision?: number): Row {
    const { on, run, amount } = MONEY[kind]!;
    const account = on === 'account' ? target : get('account', target.account);
    // Once it is done, a repeat gets the record. Until then it gets the request.
    if (db.event!.some((row) => row.account === account.id && row.request_key === key)) return run(target, values, key, revision);
    const print = JSON.stringify([kind, target.id, values]);
    const asked = db.approval!.find((row) => row.account === account.id && row.request_key === key);
    if (asked) {
        if (asked.print !== print) refuse('idempotency_conflict', 'This request ID was used for something else');
        throw new Waiting(asked);
    }
    const limit = get('issuer', account.issuer).second_approval_amount;
    const before = structuredClone(db);
    const row = run(target, values, key, revision);
    const found = amount(row);
    if (limit == null || (found != null && (found === 0 || found < limit))) return row;
    db = before;
    // What is approved for an invoice is the draft as it is now.
    const asking = kind === 'invoice_issue' ? { ...values, expected_revision: revision } : values;
    throw new Waiting(ask(kind, account.issuer, found, asking, {
        account: account.id, currency: account.currency, request_key: key, print, ...(on === 'account' ? {} : { [on]: target.id }),
    }));
}
function ask(kind: string, issuer: number, amount: number | null, values: Row, more: Row = {}): Row {
    const row = add('approval', {
        kind, issuer, amount, values, currency: '', reason: values.reason ?? '', requested_by: me(), expires_at: now() + 7 * DAY, ...more,
    });
    logApproval(row, 'requested', row.reason);
    return row;
}
function logApproval(row: Row, verb: string, reason: string) {
    const { id, issuer, account, invoice, payment, kind, amount } = row;
    record(`approval.${verb}`, { issuer, account, invoice, payment, reason, data: { approval: id, kind, amount } });
}

/** `reason` null approves. A repeat returns the request as it is. */
function decide(approval: Row, reason: unknown, revision?: number): Row {
    const { kind, invoice, amount } = approval;
    const status = WORKED.approval!.status!(approval);
    if (status === (reason === null ? 'approved' : 'rejected')) return approval;
    if (status !== 'waiting') refuse('wrong_state', `This request is ${status}`);
    check(approval, revision);
    const end = (row: Row, state: string, found: Row = {}) => {
        bump(row, { state, decided_by: me(), decided_actor: { credential_kind: 'jwt' }, decided_at: now(), ...found });
        logApproval(row, state, row.decision_reason);
        return row;
    };
    if (reason !== null) return end(approval, 'rejected', { decision_reason: text(reason, 'reason') });
    // Deciding an earlier request about a draft is not work on it.
    const worked = kind === 'invoice_issue'
        && db.event!.some((event) => event.invoice === invoice && event.user === me() && !event.kind.startsWith('approval.'));
    if (approval.requested_by === me() || worked) refuse('own_request', 'Someone who was not part of this must approve it');
    const call = MONEY[kind]!;
    const before = structuredClone(db);
    try {
        const { expected_revision, ...values } = approval.values;
        const row = call.run(get(call.on, approval[call.on]), values, approval.request_key, expected_revision);
        if (call.amount(row) !== amount) refuse('record_changed', 'The amount changed since this was asked for');
        return end(approval, 'approved', { result_id: row.id });
    } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        db = before;
        return end(get('approval', approval.id), 'failed', { error: error.message });
    }
}

// ── Paying online, and plans ──────────────────────────────────────────

const OPEN = ['created', 'action_required', 'submitted', 'unknown', 'held'];
const providerOf = (account: Row) => db.provider!.find((row) => row.issuer === account.issuer && row.mode === account.mode && row.is_active && row.has_keys);
/** A page at the provider needs an address to come back to, so an issuer without one takes no online payment. */
const takesOnline = (account: Row) => providerOf(account) != null && get('issuer', account.issuer).return_origins.length > 0;
/** Another way of paying first ends the page that is still open. Money already on its way stops it. */
function endAttempt(invoice: Row) {
    const attempt = where('attempt', 'invoice', invoice.id).find((row) => OPEN.includes(row.status));
    if (!attempt) return;
    if (attempt.status !== 'action_required') refuse('payment_in_progress', 'A payment on this invoice is in progress');
    // What arrived of a transfer stays at the provider.
    const account = get('account', attempt.account);
    if (attempt.transfer) bump(account, { unplaced_amount: account.unplaced_amount + arrived(attempt) });
    bump(attempt, { status: 'canceled' });
}
/** The bank transfer that a try waits for. */
const transferOf = (attempt?: Row): Row | null => attempt?.status === 'action_required' ? attempt.transfer : null;
const arrived = (attempt: Row): number => attempt.amount - attempt.transfer.missing_amount;
/** What can pay this much online, within the limits of the business. Only dollars come from a bank. */
function waysToPay(issuer: Row, currency: string, amount: number): MyInvoice['pay_with'] {
    const card = issuer.card_max_amount ?? Infinity, debit = issuer.bank_debit_max_amount ?? Infinity, transfer = issuer.bank_transfer_min_amount ?? Infinity;
    const ways = { card: amount <= card, bank_debit: currency === 'USD' && amount <= debit, bank_transfer: currency === 'USD' && amount >= transfer };
    return (Object.keys(ways) as MyInvoice['pay_with']).filter((way) => ways[way]);
}
/** Nothing while money is on its way, a person must look, or an automatic charge has no answer yet. */
function payWith(row: Row): MyInvoice['pay_with'] {
    const busy = row.pending_amount || where('attempt', 'invoice', row.id).some((attempt) => attempt.status === 'held'
        || (attempt.source === 'autopay' && ['created', 'unknown'].includes(attempt.status)));
    return row.balance_amount > 0 && !busy && takesOnline(get('account', row.account)) ? waysToPay(get('issuer', row.issuer), row.currency, row.balance_amount) : [];
}
/** A saved method pays in one of those ways. */
const wayOf = (method: Row) => method.kind === 'bank' ? 'bank_debit' : 'card';
function customerPayment(attempt: Row): Row {
    const back = where('payment', 'attempt', attempt.id).some((row) => row.state === 'returned');
    const status: MyPaymentStatus = attempt.status === 'submitted' ? 'pending' : attempt.status === 'succeeded' ? back ? 'returned' : 'cleared'
        : attempt.status === 'failed' || attempt.status === 'canceled' ? attempt.status : transferOf(attempt) ? 'awaiting_transfer' : 'waiting';
    return { uuid: attempt.uuid, status, amount: attempt.amount, currency: attempt.currency, transfer: transferOf(attempt) };
}
/** The provider says how it ended, and the money moves with it. */
function settle(attempt: Row, result: MyPaymentStatus) {
    // A transfer that waits already goes on waiting.
    if (result === 'waiting' || (result === 'awaiting_transfer' && attempt.transfer)) return;
    const account = get('account', attempt.account), invoice = get('invoice', attempt.invoice), { amount } = attempt, issuer = get('issuer', account.issuer);
    const say = (kind: string, more: Row = {}, data: Row = {}) => record(kind, { ...ofInvoice(invoice), user: null, data: { attempt: attempt.uuid, amount, ...data }, ...more });
    if (result === 'canceled') bump(attempt, { status: 'canceled' });
    else if (result === 'failed') {
        bump(attempt, { status: 'failed', failure_code: 'declined' });
        say('payment.failed', {}, { failure_code: 'declined' });
        mail('payment_failed', account, invoice);
    } else if (result === 'pending') {
        bump(attempt, { status: 'submitted' });
        recountInvoice(invoice);
        say('payment.pending');
    } else if (result === 'awaiting_transfer') {
        const waits_until = addDays([invoice.due_on, today(issuer.timezone)].sort()[1]!, issuer.transfer_wait_days);
        bump(attempt, {
            transfer: { url: `https://pay.example.com/transfer#${hex()}`, waits_until, missing_amount: amount }, expires_at: Date.parse(waits_until) / 1000 + DAY,
        });
    } else {
        bump(attempt, { status: 'succeeded' });
        const method_kind = attempt.transfer || attempt.source === 'staff' ? 'bank' : attempt.payment_method ? get('method', attempt.payment_method).kind : 'card';
        const payment = add('payment', {
            account: account.id, amount, currency: attempt.currency, method_kind, received_on: today(issuer.timezone), attempt: attempt.id,
            provider_ref: attempt.provider_ref, hold_until: method_kind === 'bank' ? now() + issuer.bank_hold_days * DAY : null,
        });
        move(payment, invoice, amount, 'payment');
        recountInvoice(invoice);
        recountPayment(payment);
        recountAccount(account);
        say('payment.cleared', { payment: payment.id });
        mail('receipt', account, invoice);
        if (result === 'cleared') return;
        dispute(payment, { kind: 'return', status: 'lost', closed_at: now() });
        mail('payment_failed', account, invoice);
    }
}
/** Pay an invoice with a bank transfer that arrived, short or not, and that no payment took. */
function useTransfer(invoice: Row, _v: Row, key: string, revision?: number): Row {
    const account = get('account', invoice.account);
    const attempt = once('payment.started', account, key, [invoice.id, 'staff'], () => {
        check(invoice, revision, 'issued');
        if (!invoice.balance_amount) refuse('wrong_state', 'This invoice has no balance');
        if (unmatched(account)) refuse('wrong_state', SAY_FIRST);
        const waits = where('attempt', 'invoice', invoice.id).find(transferOf);
        if (!account.unplaced_amount && !(waits && arrived(waits))) refuse('wrong_state', 'No bank transfer has arrived that could pay this invoice');
        endAttempt(invoice);
        const amount = Math.min(account.unplaced_amount, invoice.balance_amount);
        bump(account, { unplaced_amount: account.unplaced_amount - amount });
        return {
            kind: 'attempt', data: { amount }, row: add('attempt', {
                account: account.id, invoice: invoice.id, provider: providerOf(account)!.id, amount, currency: account.currency, provider_ref: `pi_${hex()}`,
                expires_at: now() + 1800, status: 'created', source: 'staff',
            }),
        };
    });
    if (attempt.status === 'created') settle(attempt, 'cleared');
    return invoice;
}
/** A saved method. The first one that works becomes the default. */
function keepMethod(account: Row, values: Row) {
    const method = add('method', { account: account.id, provider: providerOf(account)!.id, ...values });
    const is_default = !workingMethod(account);
    if (is_default) bump(account, { default_payment_method: method.id });
    noteMethod('saved', method, { is_default }, null);
}
const noteMethod = (verb: string, method: Row, data: Row = {}, user = me()) =>
    record(`method.${verb}`, { issuer: get('account', method.account).issuer, account: method.account, user, data: { method: method.uuid, ...data } });

/** The latest first. Of two prices for one day the newer counts. */
const latest = (a: Row, b: Row) => b.starts_on.localeCompare(a.starts_on) || b.id - a.id;
/** The plan's price on a day, by default today where its issuer is, or null. */
const priceOf = (plan: Row, currency: string, date = today(get('issuer', plan.issuer).timezone)): number | null => plan.prices
    .filter((row: Row) => row.currency === currency && row.starts_on <= date).sort(latest)[0]?.unit_amount ?? null;
/** What one costs on a day, at its own price or the plan's. null when the plan has none yet. */
const unitAmount = (row: Row, date: string): number | null => row.custom_unit_amount ?? priceOf(get('plan', row.plan), row.currency, date);
const planOf = (value: unknown) => db.plan!.find((row) => row.slug === value || row.id === value) ?? refuse('not_found', 'Plan not found');
const zoneOf = (account: Row) => get('issuer', account.issuer).timezone as string;

/** The bill of a sign-up that is not paid yet. */
const signUpBill = (row: Row) => row.state === 'pending' && row.period_start
    ? db.invoice!.find((bill) => bill.state === 'issued' && linesOf(bill).some((line) => line.subscription === row.id)) : undefined;
/** The unpaid sign-ups on a bill. */
function signUpsOn(invoice: Row): Row[] {
    const billed = linesOf(invoice).map((line) => line.subscription);
    return db.subscription!.filter((row) => row.state === 'pending' && row.period_start && billed.includes(row.id));
}
/** Change a subscription, and work out when it is billed next. Every period but the last billed one is still to come. */
function schedule(row: Row, values: Row, from = ''): Row {
    bump(row, values);
    let next = row.period_end ?? row.starts_on;
    const nothing = (row.state === 'pending' && row.period_start) || (row.ends_on && next >= row.ends_on);
    if (get('plan', row.plan).calendar_month) {
        if (next < from) next = from;
        if (!next.endsWith('-01')) next = addMonths(`${next.slice(0, 7)}-01`, 1);
    }
    row.bills_on = nothing ? null : next;
    return row;
}
/** It runs from now on. The days until a late first payment are not billed. */
function begin(row: Row, user = me(), from = '') {
    const account = get('account', row.account), date = today(zoneOf(account));
    schedule(row, { state: 'active', ...(row.period_end && row.period_end < date ? { period_end: date } : {}) }, from);
    record('subscription.started', { issuer: account.issuer, account: account.id, user, data: { subscription: row.id, ends_on: row.ends_on } });
}
/** One period of a plan as an invoice line. `part` is how many of its days are billed. */
function planLine(row: Row, period_start: string): Row {
    const plan = get('plan', row.plan), months = plan.interval === 'year' ? 12 : 1;
    const base = plan.calendar_month ? `${row.starts_on.slice(0, 7)}-01` : row.starts_on;
    let count = 0;
    while (addMonths(base, (count + 1) * months) <= period_start) count += 1;
    const first = addMonths(base, count * months), next = addMonths(base, (count + 1) * months);
    const period_end = row.ends_on && row.ends_on < next ? row.ends_on : next;
    const part = [daysBetween(period_start, period_end), daysBetween(first, next)];
    return {
        kind: 'subscription', description: `${plan.name}${row.reference && `: ${row.reference}`}${part[0]! < part[1]! ? ` (${part[0]} of ${part[1]} days)` : ''}`,
        quantity: row.quantity, unit_amount: unitAmount(row, period_start) ?? 0, tax_category: plan.tax_category, detail: row.detail,
        accounting_code: plan.accounting_code, subscription: row.id, period_start, period_end, part,
    };
}
/** The draft that a billing date makes: every period of these subscriptions that has started and is not billed. */
function billPlans(account: Row, subscriptions: Row[], date: string, include_pending = true): Row {
    const made = subscriptions.flatMap((row) => {
        const lines: Row[] = [];
        for (let start = row.period_end ?? row.starts_on; start <= date && !(row.ends_on && start >= row.ends_on); start = lines.at(-1)!.period_end) {
            lines.push(planLine(row, start));
        }
        const { period_start, period_end } = lines.at(-1)!;
        schedule(row, { period_start, period_end });
        return lines;
    });
    const invoice = build(account, { include_pending }, made, date);
    record('invoice.created', { issuer: account.issuer, account: account.id, invoice: invoice.id, data: { total_amount: invoice.total_amount, recurring_on: date } });
    return invoice;
}

function subscribe(account: Row, v: Row, key: string): Row {
    const created = once('subscription.created', account, key, v, () => {
        const { plan: slug, quantity = 1, starts_on, custom_unit_amount = null, pay_first = false, ...more } = v;
        const plan = db.plan!.find((row) => row.issuer === account.issuer && row.slug === slug && row.is_active) ?? refuse('not_found', 'Plan not found');
        const date = today(zoneOf(account)), first = starts_on == null ? date : day(starts_on, 'starts_on');
        if (whole(quantity, 'quantity') < 1) refuse('invalid_field', 'quantity: Ensure this value is greater than or equal to 1.');
        if (pay_first && first !== date) refuse('invalid_field', 'With pay_first it starts today');
        if (custom_unit_amount == null && priceOf(plan, account.currency, first) == null) refuse('invalid_field', 'This plan has no price in this currency on that day');
        const row = add('subscription', {
            ...more, account: account.id, plan: plan.id, currency: account.currency, quantity, custom_unit_amount, starts_on: first,
            state: 'pending',
        });
        if (pay_first) issue(billPlans(account, [row], date, false), { due_on: date }, hex());
        else schedule(row, {}, date);
        return { kind: 'subscription', row, data: { subscription: row.id } };
    });
    const date = today(zoneOf(account));
    if (created.state === 'pending' && !created.period_start && created.starts_on <= date) begin(created, me(), date);
    return created;
}
/** `ends_on` is the first day without it. By default that is where the last billed period ends, or an earlier end that is set. */
function cancelPlan(row: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', row.account);
    return once('subscription.end_set', account, key, [row.id, v], () => {
        check(row, revision, 'pending', 'active');
        // An unpaid sign-up ends now, and so does its bill if it is still there.
        const date = today(zoneOf(account)), unpaid = row.state === 'pending' && row.period_start, bill = signUpBill(row);
        const paidUntil = [row.period_end ?? date, date].sort()[1]!;
        const ends_on = unpaid ? row.starts_on : v.ends_on != null ? day(v.ends_on, 'ends_on') : [row.ends_on ?? paidUntil, paidUntil].sort()[0]!;
        if (bill) voidInvoice(bill, { reason: v.reason || 'The sign-up ended unpaid' }, hex());
        schedule(row, { ends_on, state: ends_on <= date ? 'ended' : row.state });
        const ended = row.state === 'ended';
        return {
            kind: 'subscription', row, reason: v.reason, event: ended ? 'subscription.ended' : 'subscription.end_set', data: { subscription: row.id, ends_on },
        };
    });
}
/** The void bill of a plan once more: a new draft for the same periods, at the prices of those days. */
function rebill(invoice: Row, _v: Row, key: string, revision?: number): Row {
    const account = get('account', invoice.account);
    return once('invoice.created', account, key, ['rebill', invoice.id], () => {
        check(invoice, revision, 'void');
        if (!invoice.recurring_on) refuse('wrong_state', 'Only the bill of a plan can be made again');
        const old = linesOf(invoice).filter((line) => line.subscription);
        if (db.line!.some((line) => old.some((one) => line.subscription === one.subscription && line.period_start === one.period_start)
            && get('invoice', line.invoice).state !== 'void')) refuse('wrong_state', 'These periods are on another invoice');
        const made = old.map((line) => planLine(get('subscription', line.subscription), line.period_start)).filter((line) => line.part[0] > 0);
        if (!made.length) refuse('wrong_state', 'Nothing is left to bill');
        for (const { subscription, period_start, period_end } of made) {
            const row = get('subscription', subscription);
            if (row.period_start === period_start && row.period_end !== period_end) schedule(row, { period_end });
        }
        const row = build(account, { include_pending: true }, made, invoice.recurring_on);
        return { kind: 'invoice', row, data: { total_amount: row.total_amount, recurring_on: row.recurring_on, rebill_of: invoice.id } };
    });
}

// ── Automatic payment ─────────────────────────────────────────────────

/** The words a customer agrees to, and their version. */
function consent(account: Row): { text: string; version: string } {
    const words = `I allow ${get('issuer', account.issuer).legal_name} to charge my default payment method for each recurring invoice on its due date. `
        + 'If a payment fails, it may be tried again within about a week. A charge above my limit, or much larger than usual, waits for my approval. '
        + 'I can turn this off at any time.';
    const hash = [...words].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 2 ** 44, 7);
    return { text: words, version: hash.toString(16).padStart(12, '0') };
}
/** The default method, when the provider that takes payments now can charge it. */
function workingMethod(account: Row): Row | null {
    const method = account.default_payment_method == null ? null : get('method', account.default_payment_method);
    return method?.status === 'active' && method.provider === providerOf(account)?.id ? method : null;
}
function autopayOf(account: Row): Row {
    const { max_amount = null, starts_on = null } = account.autopay ?? {}, method = workingMethod(account);
    return { enabled: account.autopay != null, max_amount, starts_on, method: method && show('method', method, 'mine'), ...consent(account) };
}
const isCovered = (invoice: Row, { autopay }: Row) => invoice.recurring_on != null && autopay != null && invoice.due_on >= autopay.starts_on;
/** Above the customer's limit the charge waits for them. */
function review(invoice: Row) {
    const account = get('account', invoice.account);
    if (invoice.autopay_state && invoice.autopay_state !== 'held') return;
    const { max_amount = null } = account.autopay ?? {};
    const held = isCovered(invoice, account) && !signUpsOn(invoice).length && max_amount != null && invoice.balance_amount > max_amount;
    if (held && !invoice.autopay_state) record('autopay.held', { ...ofInvoice(invoice), data: { amount: invoice.balance_amount, why: 'limit' } });
    invoice.autopay_state = held ? 'held' : '';
}
const ofInvoice = (invoice: Row) => ({ issuer: invoice.issuer, account: invoice.account, invoice: invoice.id });
const openBills = (account: Row) => where('invoice', 'account', account.id).filter((row) => row.recurring_on && row.state === 'issued' && row.balance_amount);
function setAutopay(account: Row, autopay: Row | null): Row {
    if (!autopay) openBills(account).filter((row) => row.autopay_state !== 'failed').forEach((row) => { row.autopay_state = ''; });
    bump(account, { autopay });
    openBills(account).forEach(review);
    return account;
}
/** For the customer or for staff. Off already: nothing happens. */
function stopAutopay(account: Row, v: Row, key: string, revision?: number): Row {
    const repeat = db.event!.some((row) => row.request_key === key && row.account === account.id);
    if (!repeat) check(account, revision);
    return account.autopay || repeat ? once('autopay.turned_off', account, key, v, () => ({ kind: 'account', row: setAutopay(account, null), reason: v.reason })) : account;
}
/** Days to wait after each failed try. After any other code, or the last one, it gives up. */
const WAITS: Record<string, number[]> = { 'card declined': [3, 2, 2], 'card insufficient_funds': [3, 2, 2], 'bank insufficient_funds': [3] };
/** The due date, or the day of the next try. null: it is not charged by itself. */
function chargeOn(invoice: Row): string | null {
    const account = get('account', invoice.account), zone = zoneOf(account), attempts = where('attempt', 'invoice', invoice.id);
    if (invoice.state !== 'issued' || !invoice.balance_amount || !isCovered(invoice, account) || !['', 'approved'].includes(invoice.autopay_state)
        || !workingMethod(account) || !waysToPay(get('issuer', invoice.issuer), invoice.currency, invoice.balance_amount).includes(wayOf(workingMethod(account)!)) || invoice.is_disputed
        || attempts.some((row) => OPEN.includes(row.status)) || signUpsOn(invoice).length
        || where('allocation', 'invoice', invoice.id).some((part) => get('payment', part.payment).state === 'returned')) return null;
    const tries = attempts.filter((row) => row.source === 'autopay' && (row.status !== 'canceled' || row.failure_code)), last = tries.at(-1);
    const wait = last && WAITS[`${get('method', last.payment_method).kind} ${last.failure_code}`]?.[tries.length - 1];
    if (last && wait == null) return null;
    const date = last ? addDays(dayOf(last.created, zone), wait!) : invoice.due_on;
    return date < today(zone) ? today(zone) : date;
}
/** The next bill for plans, with its discounts and what waits for it. Nothing is kept. */
function upcoming(account: Row): Row | null {
    const date = where('subscription', 'account', account.id).map((row) => row.bills_on).filter(Boolean).sort()[0];
    if (!date) return null;
    const before = db;
    db = structuredClone(db);
    const { total_amount, tax_amount } = billPlans(account, where('subscription', 'account', account.id).filter((row) => row.bills_on === date), date);
    db = before;
    return { date, estimated_amount: total_amount - tax_amount, plus_tax: Boolean(get('issuer', account.issuer).tax_provider) };
}

/** One email to each address of an account. */
function mail(kind: string, account: Row, invoice: Row | null) {
    for (const recipient of [account.email, ...account.extra_emails].filter(Boolean)) {
        add('notice', { account: account.id, invoice: invoice?.id ?? null, about: kind, recipient, sent_at: now() });
    }
}

/** The cost and the date of a plan change. More money applies now, anything else at the period end. */
function planChange(row: Row, v: Row): Row {
    const plan = v.plan == null ? get('plan', row.plan) : planOf(v.plan);
    const quantity = v.quantity == null ? row.quantity : whole(v.quantity, 'quantity');
    const next = (priceOf(plan, row.currency) ?? 0) * quantity;
    const last = (unitAmount(row, today(zoneOf(get('account', row.account)))) ?? 0) * row.quantity;
    const up = next > last && plan.interval === get('plan', row.plan).interval;
    return {
        kind: up ? 'upgrade' : plan.interval === get('plan', row.plan).interval ? 'downgrade' : 'interval',
        plan: plan.id, quantity, amount: up ? next - last : 0, currency: row.currency, effective_on: up ? today() : row.period_end ?? row.starts_on,
    };
}
const previewOf = ({ amount, currency, effective_on }: Row) => ({ amount, currency, effective_on });
function changePlan(row: Row, v: Row, forced = false): Row {
    const { kind, plan, quantity, effective_on } = planChange(row, v);
    return bump(row, {
        scheduled_change: { id: row.id, kind: forced ? 'forced' : kind, plan, quantity, effective_on, status: 'scheduled', invoice_id: null, expires_at: null },
    });
}

// ── Who may do what ───────────────────────────────────────────────────

const parentOf = (id: number) => context.groups.find((group) => group.id === id)?.parent?.id as number | undefined;
/** The newest membership decides, as in the framework. A member's `admin` flag opens nothing here. */
const holds = (group: number, names: string[]) => {
    const found = context.members.filter((row) => row.user === me() && row.group === group && row.is_active).sort((a, b) => b.id - a.id)[0];
    return names.some((name) => found?.permissions[name]);
};
const everywhere = (names: string[]) => context.user!.is_superuser || names.some((name) => context.user!.permissions[name]);
/** Staff: held globally, or on that group or one above it. `null` takes the global one only. */
function may(perms: string, group: number | null): boolean {
    const names = perms.split(' ');
    if (everywhere(names)) return true;
    for (let id: number | null | undefined = group; id != null; id = parentOf(id)) if (holds(id, names)) return true;
    return false;
}
const need = (perms: string, group: number | null) => { if (!may(perms, group)) refuse(403, 'permission denied'); };

const accountOf = (kind: string, row: Row): Row | undefined => kind === 'account' ? row
    : ['tax_record', 'invoice_view'].includes(kind) ? get('account', get('invoice', row.invoice).account) : row.account == null ? undefined : get('account', row.account);

/** Customers: their own account, and groups where their own membership has the permission. */
function mine(permission: string): Row[] {
    const showcase = context.user!.email === 'showcase.operator@nativemojo.com';
    return db.account!.filter((row) => row.user === me() || (row.group != null && context.groups.some((group) => group.id === row.group && group.is_active)
        // An example account: the showcase has no second person to sign in as.
        && (holds(row.group, [permission]) || (showcase && row.group === context.groups[0]!.id))));
}

// ── Staff records ─────────────────────────────────────────────────────

const VIEW = 'view_billing manage_billing';
const MONEY_VIEW = `${VIEW} record_payments`;
const PAID_VIEW = `${MONEY_VIEW} refund_payments`;
interface Action {
    perm: string;
    takes: string;
    run: (row: Row, v: Row, key: string, revision: number) => Row | { reply: Row };
    /** Sent as `true`, without a request ID. */
    plain?: true;
}
interface Kind {
    view: string;
    search: string;
    /** Business-wide: a permission on a group is not enough. */
    global?: true;
    save?: string;
    edits?: string;
    create?: (body: Row) => Row;
    actions?: Record<string, Action>;
}

const manage = (takes: string, run: Action['run'], perm = 'manage_billing'): Action => ({ perm, takes, run });
/** An action that only changes fields of its own record. */
const step = (event: string, takes: string, change: (row: Row, v: Row) => Row | void, perm?: string) => manage(takes, (row, v, key, revision) => {
    const kind = event.split('.')[0]!;
    return once(event, accountOf(kind, row) ?? null, key, [row.id, v], () => {
        check(row, revision);
        return { kind, row: bump(row, change(row, v) ?? {}), reason: v.reason };
    });
}, perm);

function accountFor(body: Row, perm: string): Row {
    const account = db.account!.find((row) => row.id === Number(body.account)) ?? refuse(404, 'BillingAccount not found');
    need(perm, account.group);
    return account;
}
function issuerFor(slug: unknown): Row {
    const found = db.issuer!.filter((row) => row.is_active && (slug == null || row.slug === slug));
    return found.length === 1 ? found[0]! : refuse('invalid_field', 'Name one active issuer');
}
const known = (body: Row, names: string) => Object.fromEntries(names.split(' ').filter((name) => body[name] !== undefined).map((name) => [name, body[name]]));

const ISSUER_FIELDS = `slug legal_name ${Object.keys(EMPTY.issuer).join(' ')}`;
const ACCOUNT_FIELDS = 'name email extra_emails billing_address shipping_address terms_days po_number internal_notes tax_number';
const EXEMPTION_FIELDS = 'reason certificate_number certificate_file starts_on expires_on is_active';
const PLAN_FIELDS = 'slug name description tax_category is_active accounting_code';
const LINE_FIELDS = 'description quantity unit_amount tax_category detail accounting_code reason';
const SHIPPING_FIELDS = `${SHIPPING} description tax_category`;
const PAYMENT_FIELDS = 'amount method_kind received_on reference hold_until invoices reason';

const STAFF: Record<string, Kind> = {
    issuer: {
        global: true, view: `${VIEW} configure_billing`, save: 'configure_billing', search: 'slug legal_name', edits: ISSUER_FIELDS,
        create: (body) => {
            text(body.slug, 'slug');
            text(body.legal_name, 'legal_name');
            if (where('issuer', 'slug', body.slug).length) refuse('already_exists', 'That slug is taken');
            return make('issuer', known(body, ISSUER_FIELDS));
        },
    },
    account: {
        view: MONEY_VIEW, save: 'manage_billing', search: 'name email po_number', edits: ACCOUNT_FIELDS,
        create: (body) => {
            // `group` also names a request's group, so `only` leaves it out.
            const v = only(body, `user issuer currency mode ${ACCOUNT_FIELDS}`);
            const group = body.group == null ? null : Number(body.group), user = v.user == null ? null : Number(v.user);
            if ((group == null) === (user == null)) refuse('invalid_field', 'Send a group or a user, not both');
            need('manage_billing', group);
            if (group != null && !context.groups.some((row) => row.id === group)) refuse(404, 'Group not found');
            const issuer = issuerFor(v.issuer);
            text(v.name, 'name');
            const row = { ...v, group, user, issuer: issuer.id, currency: v.currency ?? issuer.currency, mode: v.mode ?? 'live' };
            if (db.account!.some((old) => ['group', 'user', 'issuer', 'currency', 'mode'].every((name) => old[name] === (row as Row)[name]))) {
                refuse('already_exists', 'This payer already has an account');
            }
            return make('account', row);
        },
        actions: {
            hold: step('account.hold', 'reason', (_row, v) => ({ on_hold: true, hold_reason: text(v.reason, 'reason') })),
            release_hold: step('account.release_hold', 'reason', () => ({ on_hold: false, hold_reason: '' })),
            confirm_tax_number: step('account.tax_number_confirmed', 'reason', (row, v) => {
                text(v.reason, 'reason');
                return row.tax_number ? { tax_number_confirmed: true } : refuse('wrong_state', 'This account has no tax number');
            }),
            stop_autopay: manage('reason', (row, v, key, revision) => stopAutopay(row, { reason: text(v.reason, 'reason') }, key, revision)),
        },
    },
    invoice: {
        view: MONEY_VIEW, save: 'manage_billing', search: 'number reference po_number account__name', edits: INVOICE_TEXT,
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const { account: _account, idempotency_key, ...v } = only(body, `account idempotency_key ${NEW_INVOICE}`);
            return createInvoice(account, v, requestKey(idempotency_key));
        },
        actions: {
            issue: manage('due_on', (row, v, key, revision) => runOrAsk('invoice_issue', row, v, key, revision)),
            void: manage('reason', voidInvoice),
            write_off: manage('reason', writeOff),
            use_credit: manage('amount', useCredit),
            credit: manage('reason lines customer_note', (row, v, key, revision) => get('invoice', runOrAsk('credit_note', row, v, key, revision).invoice)),
            add_line: manage(`kind ${LINE_FIELDS}`, (row, v, key, revision) => {
                const { reason, ...line } = v;
                text(reason, 'reason');
                return editDraft('invoice.line_added', row, v, key, revision, () => {
                    add('line', { ...readLine(line, 'charge'), invoice: row.id, position: Math.max(0, ...linesOf(row).map((old) => old.position)) + 1 });
                });
            }),
            remove_line: manage('line', (row, v, key, revision) => editDraft('invoice.line_removed', row, v, key, revision, () => {
                const line = linesOf(row).find((old) => old.id === v.line && old.kind !== 'shipping');
                if (!line) return refuse('not_found', 'Line not found. Shipping is changed with set_shipping.');
                free(row, (item) => item.line === line.id);
                db.line = db.line!.filter((old) => old !== line);
            })),
            add_discount: manage(TERMS, (row, v, key, revision) => editDraft('invoice.discount_added', row, v, key, revision,
                () => copyDiscount(row, readDiscount(v), null))),
            remove_discount: manage('discount', (row, v, key, revision) => editDraft('invoice.discount_removed', row, v, key, revision, () => {
                const found = row.discounts.find((old: Row) => old.key === v.discount) ?? refuse('not_found', 'Discount not found on this draft');
                where('discount', 'used_on', row.id).filter((old) => old.id === found.discount).forEach((old) => bump(old, { used_on: null }));
                row.discounts = row.discounts.filter((old: Row) => old !== found);
            })),
            set_shipping: manage('option weight amount ship_to', (row, v, key, revision) => {
                if (!('option' in v)) refuse('invalid_field', 'option is required. Send null for no shipping.');
                return editDraft('invoice.shipping_set', row, v, key, revision, () => {
                    if (v.option == null) Object.assign(row, { shipping: {}, ship_to: v.ship_to ?? {} });
                    else setShipping(row, v, v.ship_to);
                });
            }),
            rebill: manage('', rebill),
            use_transfer: manage('', useTransfer),
            calculate_tax: {
                perm: 'manage_billing', takes: '', plain: true,
                run: (row) => row.state === 'draft' ? needTax(row) : refuse('wrong_state', 'The tax of an issued invoice is final'),
            },
            // These three say something about the invoice and do not change it.
            send: manage('', (row, _v, key, revision) => once('invoice.send_requested', get('account', row.account), key, [row.id], () => {
                check(row, revision, 'issued');
                const account = get('account', row.account);
                if (!account.email && !account.extra_emails.length) refuse('invalid_field', 'This account has no email address');
                mail('invoice', account, row);
                return { kind: 'invoice', row };
            })),
            create_link: manage('', (row, _v, key, revision) => {
                once('link.created', get('account', row.account), key, [row.id], () => {
                    check(row, revision, 'issued');
                    return { kind: 'invoice', row };
                });
                return { reply: link(Math.max(now(), Date.parse(row.due_on) / 1000) + 30 * DAY) };
            }),
            revoke_links: manage('', (row, _v, key, revision) => once('link.revoked', get('account', row.account), key, [row.id], () => {
                check(row, revision, 'issued');
                return { kind: 'invoice', row };
            })),
        },
    },
    payment: {
        view: PAID_VIEW, save: 'record_payments', search: 'reference provider_ref account__name',
        create: (body) => {
            const account = accountFor(body, 'record_payments');
            const { account: _account, expected_revision, idempotency_key, ...v } = only(body, `account expected_revision idempotency_key ${PAYMENT_FIELDS}`);
            const revision = whole(expected_revision, 'expected_revision');
            return runOrAsk(v.method_kind === 'goodwill' ? 'goodwill' : 'manual_payment', account, v, requestKey(idempotency_key), revision);
        },
        actions: {
            return_payment: manage('reason', (row, v, key, revision) => runOrAsk('payment_return', row, v, key, revision), 'record_payments'),
            refund: manage('amount reason', (row, v, key, revision) => get('payment', runOrAsk('refund', row, v, key, revision).payment), 'refund_payments'),
        },
    },
    event: { view: VIEW, search: 'kind' },
    discount: {
        view: VIEW, save: 'manage_billing', search: 'name account__name',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const { account: _account, idempotency_key, ...v } = only(body, `account idempotency_key ${TERMS} starts_on ends_on next_invoice_only subscription`);
            return runOrAsk('discount', account, v, requestKey(idempotency_key));
        },
        actions: {
            end: step('discount.ended', 'reason ends_on', (row, v) => {
                text(v.reason, 'reason');
                if (!row.is_active) refuse('wrong_state', 'This discount has ended');
                if (v.ends_on == null) return { is_active: false };
                const ends_on = day(v.ends_on, 'ends_on');
                // A longer discount is a new one, with its own check.
                if (row.ends_on && ends_on > row.ends_on) refuse('invalid_field', 'ends_on can only come sooner');
                if (row.starts_on && ends_on < row.starts_on) refuse('invalid_field', 'ends_on is before starts_on');
                return { ends_on };
            }),
        },
    },
    pending_item: {
        view: VIEW, save: 'manage_billing', search: 'description account__name',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const { account: _account, idempotency_key, ...v } = only(body, `account idempotency_key ${LINE_FIELDS}`);
            return runOrAsk('pending_item', account, v, requestKey(idempotency_key));
        },
        actions: {
            remove: step('pending_item.removed', 'reason', (row, v) => {
                text(v.reason, 'reason');
                if (row.line || !row.is_active) refuse('wrong_state', 'This charge is on an invoice, or was removed already');
                return { is_active: false };
            }),
        },
    },
    shipping_option: {
        global: true, view: VIEW, save: 'manage_billing', search: 'slug name', edits: SHIPPING_FIELDS,
        create: (body) => {
            const issuer = issuerFor(body.issuer);
            if (db.shipping_option!.some((row) => row.issuer === issuer.id && row.slug === text(body.slug, 'slug'))) refuse('already_exists', 'That slug is taken');
            return make('shipping_option', { currency: issuer.currency, ...known(body, SHIPPING_FIELDS), issuer: issuer.id });
        },
    },
    credit_note: { view: VIEW, search: 'number account__name' },
    approval: {
        view: `${PAID_VIEW} approve_money`, save: 'approve_money', search: 'kind reason account__name',
        actions: {
            approve: manage('', (row, _v, _key, revision) => decide(row, null, revision), 'approve_money'),
            reject: manage('reason', (row, v, _key, revision) => decide(row, v.reason, revision), 'approve_money'),
        },
    },
    provider: {
        global: true, view: `${VIEW} configure_billing`, save: 'configure_billing', search: 'kind account_ref', edits: 'is_active',
        create: (body) => {
            const { issuer: slug, kind, mode } = only(body, 'issuer kind mode is_active'), issuer = issuerFor(slug).id;
            if (!['fake', 'stripe'].includes(kind)) refuse('invalid_field', 'kind is not a known provider');
            if (!['live', 'test'].includes(mode)) refuse('invalid_field', 'mode is live or test');
            if (where('provider', 'issuer', issuer).some((row) => row.mode === mode && row.is_active)) refuse('already_exists', 'This issuer already has an active provider');
            return make('provider', { issuer, kind, mode });
        },
        actions: {
            // The keys themselves are not kept.
            set_keys: step('provider.keys_set', 'api_key webhook_secret public_key', (row, v) => ({
                has_keys: true, account_ref: row.account_ref || `acct_${hex()}`, public_key: v.public_key ?? row.public_key,
            }), 'configure_billing'),
        },
    },
    provider_event: { global: true, view: `${VIEW} configure_billing`, search: 'event_ref kind object_ref' },
    attempt: { view: MONEY_VIEW, search: 'uuid provider_ref account__name' },
    tax_exemption: {
        view: VIEW, save: 'manage_billing', search: 'region account__name', edits: EXEMPTION_FIELDS,
        create: (body) => {
            const { account: _account, starts_on, ...v } = only(body, `account region ${EXEMPTION_FIELDS}`), account = accountFor(body, 'manage_billing');
            text(v.reason, 'reason');
            if (!/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(v.region)) refuse('invalid_field', 'region must be a code such as US or US-CA');
            return make('tax_exemption', { ...v, starts_on: day(starts_on, 'starts_on'), account: account.id });
        },
    },
    tax_record: {
        view: VIEW, save: 'manage_billing', search: 'reference remote_ref invoice__number',
        actions: {
            retry: {
                perm: 'manage_billing', takes: '', plain: true,
                run: (row) => row.status === 'failed' ? Object.assign(row, { status: 'waiting', tried_at: null, error: '', modified: now() })
                    : refuse('wrong_state', 'Only a failed record can be sent again'),
            },
        },
    },
    refund: { view: PAID_VIEW, search: 'provider_ref reason account__name' },
    dispute: { view: PAID_VIEW, search: 'provider_ref reason account__name', actions: { set_payment: manage('payment', setPayment, 'record_payments') } },
    payout: { global: true, view: VIEW, search: 'provider_ref' },
    payout_item: { global: true, view: VIEW, search: 'provider_ref' },
    plan: {
        global: true, view: VIEW, save: 'manage_billing', search: 'slug name', edits: PLAN_FIELDS,
        create: (body) => {
            const issuer = issuerFor(body.issuer), { interval, calendar_month = false } = body;
            if (where('plan', 'slug', text(body.slug, 'slug')).some((row) => row.issuer === issuer.id)) refuse('already_exists', 'That slug is taken');
            text(body.name, 'name');
            if (!['month', 'year'].includes(interval)) refuse('invalid_field', 'interval is not a valid choice');
            if (calendar_month && interval !== 'month') refuse('invalid_field', 'Only a monthly plan can follow the calendar');
            return make('plan', { ...known(body, PLAN_FIELDS), interval, calendar_month, issuer: issuer.id });
        },
        actions: {
            add_price: step('plan.price_added', 'currency unit_amount starts_on', (row, v) => ({
                prices: [...row.prices, {
                    id: row.prices.length + 1, created: now(), currency: text(v.currency, 'currency'), unit_amount: whole(v.unit_amount, 'unit_amount'),
                    starts_on: day(v.starts_on, 'starts_on'),
                }],
            })),
        },
    },
    subscription: {
        view: VIEW, save: 'manage_billing', search: 'reference account__name', edits: 'custom_unit_amount reference detail',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const { account: _account, idempotency_key, ...v } = only(body, 'account idempotency_key plan quantity starts_on custom_unit_amount pay_first reference detail');
            return subscribe(account, v, requestKey(idempotency_key));
        },
        actions: {
            cancel: manage('reason ends_on', cancelPlan),
            undo_cancel: manage('reason', (row, v, key, revision) => once('subscription.end_cleared', get('account', row.account), key, [row.id, v], () => {
                check(row, revision, 'pending', 'active');
                if (!row.ends_on) refuse('wrong_state', 'This subscription has no end');
                return { kind: 'subscription', row: schedule(row, { ends_on: null }), reason: v.reason, data: { subscription: row.id, ends_on: null } };
            })),
            change: manage('plan quantity preview reason', (row, { preview, ...v }, key, revision) => preview
                ? { reply: previewOf(planChange(row, v)) }
                : once('subscription.change', get('account', row.account), key, [row.id, v], () => {
                    check(row, revision);
                    return { kind: 'subscription', row: changePlan(row, v), reason: v.reason };
                })),
            force_change: step('subscription.force_change', 'plan quantity reason', (row, v) => { changePlan(row, v, true); }),
            cancel_change: step('subscription.cancel_change', 'reason', () => ({ scheduled_change: null })),
        },
    },
    notice: { view: VIEW, search: 'recipient account__name' },
    invoice_view: { view: VIEW, search: 'recipient ip' },
    accounting: {
        global: true, view: `${VIEW} configure_billing`, save: 'configure_billing', search: 'kind', edits: 'starts_on is_active',
        create: (body) => {
            const v = only(body, 'issuer kind mode starts_on'), issuer = issuerFor(v.issuer).id, { kind, mode } = v;
            const starts_on = day(v.starts_on, 'starts_on');
            if (kind !== 'fake') refuse('invalid_field', 'kind is not a known accounting system');
            if (mode !== 'test') refuse('not_supported', 'The fake accounting system is only for tests');
            if (where('accounting', 'issuer', issuer).some((row) => row.kind === kind && row.mode === mode)) refuse('already_exists', 'This issuer already has this connection');
            return make('accounting', { issuer, kind, mode, starts_on });
        },
    },
    accounting_link: {
        global: true, view: VIEW, save: 'manage_billing', search: 'remote_ref',
        actions: {
            retry: {
                perm: 'manage_billing', takes: '', plain: true,
                run: (row) => row.status === 'failed' ? Object.assign(row, { status: 'unknown', tried_at: null, error: '', modified: now() })
                    : refuse('wrong_state', 'Only a failed document can be tried again'),
            },
        },
    },
};

/** A page to pay on or to print. There is none behind the mock's address. */
const link = (expires_at: number) => ({ url: `https://billing.example.com/api/billing/pay#${hex()}`, expires_at });

function editRecord(name: string, row: Row, body: Row): Row {
    const changed = Object.entries(known(body, STAFF[name]!.edits ?? '')).filter(([field, value]) => JSON.stringify(row[field]) !== JSON.stringify(value));
    if (!changed.length) return row;
    if (name === 'invoice' && row.state !== 'draft') refuse('wrong_state', 'An issued invoice cannot be edited');
    if (body.slug != null && where(name, 'slug', body.slug).some((old) => old !== row && old.issuer === row.issuer)) refuse('already_exists', 'That slug is taken');
    const values = Object.fromEntries(changed.map(([field, value]) => [field, value ?? EMPTY[name][field] ?? null]));
    const { second_approval_amount: limit } = values, was = row.second_approval_amount;
    // One person could otherwise lift the limit, act, and put it back.
    const lifts = limit !== undefined && was != null && (limit == null || limit > was);
    if (lifts && changed.length > 1) refuse('invalid_field', 'Raise the approval limit in an edit of its own');
    check(row, whole(body.expected_revision, 'expected_revision'));
    if (lifts) {
        const waiting = where('approval', 'issuer', row.id).find((old) => old.kind === 'limit_change' && old.state === 'waiting'
            && old.values.second_approval_amount === limit && old.values.was === was && old.requested_by === me());
        throw new Waiting(waiting ?? ask('limit_change', row.id, null, { second_approval_amount: limit, was }));
    }
    bump(row, name === 'account' && 'tax_number' in values ? { ...values, tax_number_confirmed: false } : values);
    logEdit(name, row, 'updated', Object.keys(values));
    return row;
}

/** A filter that is not a stored field has no effect, as on the server. */
const stored = (rows: Row[], params: Params): Params => Object.fromEntries(Object.entries(params).filter(([key]) =>
    /^(start|size|sort|search|dr_\w+|download_format|filename)$/.test(key) || rows.some((row) => key !== 'group' && key.split('__')[0]! in row)));

const ADD: Record<string, (values: number[]) => number | null> = {
    count: (values) => values.length,
    sum: (values) => values.length ? values.reduce((a, b) => a + b, 0) : null,
    avg: (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
    min: (values) => values.length ? Math.min(...values) : null,
    max: (values) => values.length ? Math.max(...values) : null,
};
/** `_mode`: what a list adds up to, after its filters. django-mojo has this on every list. */
function addUp(rows: Row[], params: Params, count: (rows: Row[], filters: Params) => number): Row {
    const { _mode: mode, _field: field, _agg: agg = 'count', _agg_field: over = mode === 'summary' ? field : undefined } = params as Record<string, string>;
    if (mode === 'count') {
        const bundles: Record<string, Params> | undefined = typeof params._stats === 'string' ? JSON.parse(params._stats) : params._stats;
        return { status: true, count: rows.length, ...(bundles ? { stats: Object.fromEntries(Object.entries(bundles).map(([name, filters]) => [name, count(rows, filters)])) } : {}) };
    }
    const add = ADD[agg] ?? refuse(400, `unknown _agg: ${agg}`);
    if (agg !== 'count' && !over) refuse(400, `_agg_field required when _agg=${agg}`);
    const column = field?.replace(/__id$/, '');
    for (const name of [column, over]) if (name && rows.length && !(name in rows[0]!)) refuse(400, `_field='${name}' is not a field`);
    const numbers = (found: Row[]) => agg === 'count' ? found.map(() => 1) : found.map((row) => row[over!]).filter((value) => value != null) as number[];
    if (mode === 'summary') {
        const values = numbers(rows);
        return {
            status: true, graph: 'summary', field: field ?? over, agg, value: add(values), n: rows.length,
            ...(agg === 'count' ? {} : { min: ADD.min!(values), max: ADD.max!(values) }),
        };
    }
    if (mode !== 'top' || !column) return refuse(400, `unknown _mode: ${mode}, or no _field`);
    const size = Number(params._size ?? 10), groups = new Map<unknown, Row[]>();
    for (const row of rows) groups.set(row[column], [...groups.get(row[column]) ?? [], row]);
    const data = [...groups].map(([key, found]) => ({ key: String(key), value: add(numbers(found)) })).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    return { status: true, graph: 'top', field, agg, size, data: data.slice(0, size) };
}

function staff(name: string, id: number | null, method: string, body: Row, params: Params): unknown {
    const kind = STAFF[name]!;
    const groupOf = (row: Row) => kind.global ? null : accountOf(name, row)?.group ?? null;
    if (method === 'DELETE') refuse(403, `DELETE not allowed: ${name}`);
    if (id == null) {
        if (method === 'POST') {
            if (!kind.create) refuse(403, `CREATE not allowed: ${name}`);
            if (kind.global) need(kind.save!, null);
            return { status: true, data: show(name, kind.create!(body)), graph: 'default' };
        }
        const group = params.group == null ? null : Number(params.group);
        const visible = db[name]!.filter((row) => (group == null || kind.global || groupOf(row) === group) && may(kind.view, groupOf(row))
            && !(name === 'account' && params.unplaced && !row.unplaced_amount));
        const names = kind.view.split(' ');
        const somewhere = everywhere(names) || (!kind.global && (group == null
            ? context.members.some((row) => row.user === me() && holds(row.group, names)) : may(kind.view, group)));
        if (!somewhere) refuse(403, 'permission denied');
        // `account__mode` is the only filter on another record.
        const shown = ['payment', 'refund', 'dispute'].includes(name) ? visible.map((row) => ({ ...row, account: get('account', row.account) })) : visible;
        const search = (row: Row) => kind.search.split(' ').map((field) => (field === 'account__name' ? accountOf(name, get(name, row.id))?.name
            : field === 'invoice__number' ? numberOf(row) : row[field]) ?? '').join(' ');
        const find = (rows: Row[], asked: Params) => context.listRows(rows, { size: 10, ...stored(rows, asked) }, search, '-id');
        const everything = { ...params, start: 0, size: visible.length };
        if (params._mode && params._mode !== 'list') return addUp(find(shown, everything).data, params, (rows, asked) => find(rows, asked).count);
        const all = params.download_format != null;
        const found = find(shown, all ? everything : params);
        const graph = params.graph === 'default' ? 'full' : 'list';
        const rows = found.data.map((row: Row) => show(name, get(name, row.id), graph));
        return all ? context.exportRows(rows, params, name) : { ...found, data: rows, graph: params.graph ?? 'list' };
    }
    const row = db[name]!.find((found) => found.id === id) ?? refuse(404, `${name} not found`);
    if (method !== 'POST') {
        need(kind.view, groupOf(row));
        if (name === 'invoice') viewed(row, 'staff', params);
        return { status: true, data: show(name, row), graph: 'default' };
    }
    const posted = Object.keys(body).filter((key) => !TRANSPORT.has(key));
    const action = posted.find((key) => kind.actions?.[key]);
    if (!action) {
        if (!kind.save) refuse(403, `UPDATE not allowed: ${name}`);
        need(kind.save!, groupOf(row));
        return { status: true, data: show(name, editRecord(name, row, body)), graph: 'default' };
    }
    const { perm, takes, run, plain } = kind.actions![action]!;
    need(perm, groupOf(row));
    if (posted.length > 1) refuse('invalid_field', 'Send one action at a time, with no other fields');
    if (plain) return { status: true, data: show(name, run(row, {}, '', 0)), graph: 'default' };
    const { idempotency_key, expected_revision, ...v } = only(body[action], `idempotency_key expected_revision ${takes}`.trim());
    const done = run(row, v, requestKey(idempotency_key), whole(expected_revision, 'expected_revision'));
    return { status: true, data: 'reply' in done ? done.reply : show(name, done), graph: 'default' };
}

// ── Accounting: each bill, credit, payment and payout as one document ─

/** The document an event makes, its sign, and the event that it undoes or reduces. */
const DOCUMENTS: Record<string, { kind: string; sign: 1 | -1; corrects?: string }> = {
    'invoice.issued': { kind: 'invoice', sign: 1 },
    'invoice.voided': { kind: 'void', sign: -1, corrects: 'invoice.issued' },
    'credit_note.issued': { kind: 'credit_note', sign: -1, corrects: 'invoice.issued' },
    'payment.cleared': { kind: 'payment', sign: -1 },
    'payment.returned': { kind: 'payment_return', sign: 1, corrects: 'payment.cleared' },
    'payment.return_reversed': { kind: 'payment_return_reversed', sign: -1, corrects: 'payment.cleared' },
    'refund.started': { kind: 'refund', sign: 1, corrects: 'payment.cleared' },
    'refund.failed': { kind: 'refund_failed', sign: -1, corrects: 'payment.cleared' },
    'credit.granted': { kind: 'goodwill', sign: -1 },
    'credit.taken_back': { kind: 'goodwill_return', sign: 1, corrects: 'credit.granted' },
    'payout.paid': { kind: 'payout', sign: 1 },
};
/** The one line of money that went back, or came again after that. */
const WENT_BACK: Record<string, [line_kind: string, description: string]> = {
    payment_return: ['returned', 'Taken back'], goodwill_return: ['returned', 'Taken back'], payment_return_reversed: ['returned', 'No longer taken back'],
    refund: ['refunded', 'Refunded'], refund_failed: ['refunded', 'Refund that failed'],
};
const PAID_OUT = { payment: 'Payments', refund: 'Refunds', return: 'Taken back', other: 'Other' };
/** Whose document it is. A payout has no customer. */
const partyOf = (event: Row): Row => event.account == null
    ? { mode: event.data.mode, currency: event.data.currency, uuid: '', name: '' } : get('account', event.account);
/** By the day it was recorded, both days included. A voided draft is no document. */
function documents(issuer: Row, mode: string, since = '', until = '9999'): Row[] {
    return db.event!.filter((event) => {
        const date = dayOf(event.created, issuer.timezone);
        return event.issuer === issuer.id && DOCUMENTS[event.kind] && partyOf(event).mode === mode && date >= since && date <= until
            && (event.kind !== 'invoice.voided' || get('invoice', event.invoice).number);
    });
}
function queueOf(connection: Row): Row {
    const links = where('accounting_link', 'connection', connection.id), count = (status: string) => links.filter((row) => row.status === status).length;
    const all = documents(get('issuer', connection.issuer), connection.mode, connection.starts_on);
    return { waiting: all.filter((event) => !links.some((row) => row.event === event.id)).length, unknown: count('unknown'), failed: count('failed') };
}
function totalOf(event: Row): number {
    const { sign } = DOCUMENTS[event.kind]!;
    if (event.payment || event.data.payout) return sign * event.data.amount;
    return sign * (event.data.credit_note ? get('credit_note', event.data.credit_note) : get('invoice', event.invoice)).total_amount;
}
/** One row for each line, with every value as text. Later columns go at the end. */
function documentRows(event: Row): Row[] {
    const { kind, sign, corrects } = DOCUMENTS[event.kind]!, issuer = get('issuer', event.issuer), account = partyOf(event);
    const payment: Row = event.payment ? get('payment', event.payment) : {}, invoice: Row = event.payment || !event.invoice ? {} : get('invoice', event.invoice);
    const note: Row = event.data.credit_note ? get('credit_note', event.data.credit_note) : {}, payout: Row = event.data.payout ? get('payout', event.data.payout) : {};
    const recorded_on = dayOf(event.created, issuer.timezone), decimals = currencyDecimals(account.currency);
    const plain = (amount: number | null | undefined) => amount == null ? '' : (amount / 10 ** decimals).toFixed(decimals);
    const lineOf = (line: Row) => ({
        line_kind: line.kind, description: line.description, accounting_code: line.accounting_code, period_start: line.period_start, period_end: line.period_end,
        zero_tax_reason: line.zero_tax_reason,
    });
    // The tax of a bill comes after its lines, once for each rate.
    const taxed = (lines: Row[], shown: boolean) => taxesOf(lines).map((row) => ({
        line_kind: 'tax', description: `${row.name || 'Tax'} ${row.percent}%`, amount: sign * row.amount, tax_name: row.name, tax_percent: row.percent,
        taxable_amount: shown ? plain(sign * row.taxable_amount) : '',
    }));
    let lines: Row[];
    if (note.id) {
        const taken = where('credit_note_line', 'credit_note', note.id).map((row) => ({ ...get('line', row.invoice_line), ...row }));
        lines = [...taken.map((row) => ({ ...lineOf(row), amount: -row.net_amount })), ...taxed(taken, false)];
    } else if (invoice.id) {
        lines = [...linesOf(invoice).map((line) => ({
            ...lineOf(line), quantity: sign * line.quantity, unit_amount: plain(line.unit_amount), discounts: line.discounts.map((share: Row) => share.name).join('; '),
            ...Object.fromEntries(['list_amount', 'discount_amount', 'waived_amount'].map((name) => [name, plain(sign * line[name])])),
            amount: sign * line.net_amount,
        })), ...taxed(linesOf(invoice), true)];
    } else if (payout.id) {
        const items = where('payout_item', 'payout', payout.id), of = (name: string) => items.filter((item) => item.kind === name);
        const fees = sum(of('fee'), 'gross_amount') - sum(items, 'fee_amount');
        lines = [
            ...Object.entries(PAID_OUT).filter(([name]) => of(name).length).map(([name, description]) => ({ line_kind: name, description, amount: sum(of(name), 'gross_amount') })),
            ...(fees ? [{ line_kind: 'fee', description: 'Fees', amount: fees }] : []),
        ];
    } else if (WENT_BACK[kind]) {
        const [line_kind, description] = WENT_BACK[kind]!;
        lines = [{ line_kind, description, amount: totalOf(event) }];
    } else {
        const parts = where('allocation', 'payment', payment.id).filter((part) => part.kind === 'payment' && part.amount > 0);
        const rest = payment.amount - sum(parts, 'amount');
        lines = [...parts.map((part) => {
            const { number } = get('invoice', part.invoice);
            return { line_kind: 'applied', description: `Applied to ${number}`, amount: -part.amount, invoice_number: number };
        }), ...(rest ? [{ line_kind: 'credit', description: 'Kept as credit', amount: -rest }] : [])];
    }
    const undone = corrects && db.event!.find((row) => row.kind === corrects && row.payment === event.payment && (event.payment || row.invoice === event.invoice));
    const date = note.issued_on ?? payout.arrives_on ?? (kind === 'invoice' ? invoice.issued_on : payment.id && !corrects ? payment.received_on : recorded_on);
    return lines.map((line, i) => ({
        mode: account.mode, kind, reference: event.uuid, recorded_on, date,
        due_on: kind === 'invoice' ? invoice.due_on : '', number: note.number ?? (corrects ? '' : invoice.number), invoice_number: line.invoice_number ?? (corrects ? invoice.number : ''),
        corrects: undone ? undone.uuid : '', customer_ref: account.uuid, customer_name: invoice.bill_to?.name ?? account.name, currency: account.currency,
        document_total: i ? '' : plain(totalOf(event)), line_kind: line.line_kind, description: line.description, quantity: line.quantity, unit_amount: line.unit_amount,
        list_amount: line.list_amount, discount_amount: line.discount_amount, waived_amount: line.waived_amount, amount: plain(line.amount), discounts: line.discounts,
        accounting_code: line.accounting_code, period_start: line.period_start, period_end: line.period_end, method_kind: payment.method_kind,
        payment_reference: payment.reference, provider_ref: payment.provider_ref ?? payout.provider_ref, po_number: invoice.po_number, project_reference: invoice.reference,
        reason: event.reason, tax_name: line.tax_name, tax_percent: line.tax_percent, taxable_amount: line.taxable_amount, zero_tax_reason: line.zero_tax_reason,
    }));
}
/** What the CSV shows for a value. Text that a spreadsheet would read as a formula gets an apostrophe. */
function cell(name: string, value: unknown): string {
    const own = /amount|total|quantity/.test(name), shown = value == null ? '' : `${!own && /^[=+\-@\t\r]/.test(String(value)) ? "'" : ''}${value}`;
    return /[",\n]/.test(shown) ? `"${shown.replace(/"/g, '""')}"` : shown;
}

/** Reads for the whole business: `summary`, `export` and `missing`. */
function accounting(name: string, params: Params): unknown {
    need(VIEW, null);
    const issuer = issuerFor(params.issuer), mode = String(params.mode ?? '');
    if (!['live', 'test'].includes(mode)) refuse('invalid_field', 'mode is live or test');
    if (name === 'missing') {
        const numbered = db.invoice!.filter((row) => row.issuer === issuer.id && row.mode === mode && row.number)
            .sort((a, b) => a.issued_on.localeCompare(b.issued_on));
        const missing = numbered.flatMap((row) => linesOf(row).filter((line) => line.net_amount > 0 && !line.accounting_code).map((line) => ({
            invoice: row.id, number: row.number, line: line.id, kind: line.kind, description: line.description, net_amount: line.net_amount, currency: row.currency,
        })));
        const start = Number(params.start ?? 0), size = Math.min(100, Number(params.size ?? 10));
        return { status: true, count: missing.length, start, size, data: missing.slice(start, start + size) };
    }
    const starts_on = day(params.starts_on, 'starts_on'), ends_on = day(params.ends_on, 'ends_on');
    if (ends_on < starts_on || daysBetween(starts_on, ends_on) >= 366) refuse('invalid_field', 'Choose at most 366 days');
    const found = documents(issuer, mode, starts_on, ends_on);
    if (name === 'summary') {
        const totals = new Map<string, Row>();
        for (const event of found) {
            const { kind } = DOCUMENTS[event.kind]!, { currency } = partyOf(event);
            const row = totals.get(`${kind} ${currency}`) ?? { kind, currency, count: 0, total_amount: 0 };
            totals.set(`${kind} ${currency}`, { ...row, count: row.count + 1, total_amount: row.total_amount + totalOf(event) });
        }
        const order = Object.values(DOCUMENTS).map(({ kind }) => kind);
        return { status: true, data: [...totals.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.currency.localeCompare(b.currency)) };
    }
    const lines = found.flatMap(documentRows).map((row) => Object.entries(row).map(([column, value]) => cell(column, value)).join(','));
    const content = `\uFEFF${[CSV.replaceAll(' ', ','), ...lines].join('\r\n')}\r\n`;
    return { status: true, data: { filename: `accounting-${issuer.slug}-${mode}-${starts_on}-${ends_on}.csv`, content, mime: 'text/csv' } };
}
const CSV = 'mode kind reference recorded_on date due_on number invoice_number corrects customer_ref customer_name currency document_total line_kind description quantity '
    + 'unit_amount list_amount discount_amount waived_amount amount discounts accounting_code period_start period_end method_kind payment_reference provider_ref '
    + 'po_number project_reference reason tax_name tax_percent taxable_amount zero_tax_reason';

/** What an account can choose from, for whoever may bill it. */
function choices(params: Params): Row {
    const account = accountFor(params as Row, 'manage_billing'), { issuer, currency } = account, date = today(zoneOf(account));
    const byName = (a: Row, b: Row) => a.name.localeCompare(b.name) || a.id - b.id;
    const plans = db.plan!.filter((row) => row.issuer === issuer && row.is_active && priceOf(row, currency, date) != null).sort(byName)
        .map((row) => ({ slug: row.slug, name: row.name, interval: row.interval, calendar_month: row.calendar_month, unit_amount: priceOf(row, currency, date) }));
    const address = firstAddress(account.shipping_address, account.billing_address);
    const shipping_options = db.shipping_option!.filter((row) => row.issuer === issuer && row.is_active && row.currency === currency && serves(row, address)).sort(byName)
        .map(({ slug, name, rule, amount, unit_amount }) => ({ slug, name, rule, amount, unit_amount }));
    return { plans, shipping_options };
}

// ── What a customer sees and does ─────────────────────────────────────

const GONE = () => refuse('not_found', 'Not found');
const owned = (kind: string, uuid: unknown, permission: string) => {
    const accounts = mine(permission).map((row) => row.id);
    const row = db[kind]!.find((found) => found.uuid === uuid && accounts.includes(kind === 'account' ? found.id : found.account));
    // A draft has no number yet, and a removed method is gone.
    return row && !(kind === 'invoice' && !row.number) && row.status !== 'removed' ? row : GONE();
};
const CHANGES = 'change preview_change cancel_change';

function customer(path: string, method: string, body: Row, params: Params): unknown {
    const [name = '', uuid] = path.split('/');
    if (method === 'POST') return { status: true, data: customerAction(name, uuid, body) };
    const view = 'view_account_billing';
    const accounts = params.account == null ? mine(view) : [owned('account', params.account, view)];
    const ids = accounts.map((row) => row.id);
    const page = (kind: string, rows: Row[], more: Row = {}) => {
        const start = Math.max(0, Number(params.start) || 0), size = Math.min(100, Math.max(1, Number(params.size ?? 10) || 1));
        const data = rows.sort((a, b) => b.id - a.id).slice(start, start + size).map((row) => show(kind, row, 'mine'));
        return { status: true, count: rows.length, start, size, data, ...more };
    };
    const of = (kind: string) => db[kind]!.filter((row) => ids.includes(row.account));
    const numbered = () => of('invoice').filter((row) => row.number);
    if (name === 'accounts') return page('account', mine(view));
    if (name === 'invoices') return page('invoice', numbered().filter((row) => !params.open || (row.state === 'issued' && row.balance_amount)));
    if (name === 'subscriptions') return page('subscription', of('subscription'));
    if (name === 'autopay') return { status: true, data: autopayOf(owned('account', params.account, view)) };
    if (name === 'methods') {
        const account = owned('account', params.account, view), provider = providerOf(account);
        if (params.refresh && account.saving) {
            account.saving = false;
            keepMethod(account, { kind: 'card', brand: 'mastercard', last4: '4444', exp_month: 12, exp_year: 2031 });
        }
        const working = where('method', 'account', account.id).filter((row) => row.provider === provider?.id && row.status !== 'removed');
        return page('method', working, { can_save: takesOnline(account) });
    }
    if (name === 'invoice') {
        const invoice = owned('invoice', uuid, view);
        viewed(invoice, 'customer', params);
        return { status: true, data: show('invoice', invoice, 'one'), graph: 'customer_detail' };
    }
    if (name === 'payment') {
        const attempt = owned('attempt', uuid, view);
        // The first read shows a payment that waits. The second one hears from the provider.
        if (attempt.status === 'action_required' && (attempt.polls += 1) >= 2) settle(attempt, attempt.result);
        return { status: true, data: customerPayment(attempt) };
    }
    if (name === 'overview') {
        const account = owned('account', params.account, view);
        const open = numbered().filter((row) => row.account === account.id && row.state === 'issued');
        return {
            status: true, data: {
                balance_amount: sum(open, 'balance_amount'), overdue_amount: sum(open.filter((row) => statusOf(row) === 'overdue'), 'balance_amount'),
                credit_amount: account.credit_amount, currency: account.currency,
                next_invoice: upcoming(account),
            },
        };
    }
    return refuse(404, 'Not found');
}

function customerAction(name: string, uuid: string | undefined, body: Row): Row {
    const read = (takes: string) => {
        const { idempotency_key, expected_revision, ...v } = only(body, `idempotency_key expected_revision ${takes}`.trim());
        return { v, key: requestKey(idempotency_key), revision: expected_revision as number | undefined };
    };
    const PAY = 'pay_account_billing';
    if (name === 'pay') {
        const invoice = owned('invoice', uuid, PAY);
        const account = get('account', invoice.account);
        const { v: { return_url, ...v }, key, revision } = read('return_url method amount embedded transfer');
        const attempt = once('payment.started', account, key, [invoice.id, v], () => {
            check(invoice, revision, 'issued');
            if (!invoice.balance_amount) refuse('wrong_state', 'This invoice has no balance');
            const amount = v.amount == null ? invoice.balance_amount : whole(v.amount, 'amount');
            if (!(amount > 0 && amount <= invoice.balance_amount)) refuse('over_limit', 'More than the invoice owes');
            const provider = providerOf(account) ?? refuse('not_supported', 'This account cannot pay online');
            if (v.embedded && v.method == null && !provider.public_key) refuse('not_supported', 'Set the public key first');
            if (!v.transfer) text(return_url, 'return_url');
            const saved = v.method == null ? null : where('method', 'account', account.id)
                .find((row) => row.uuid === v.method && row.provider === provider.id && row.status === 'active') ?? refuse('not_found', 'Payment method not found');
            const ways = waysToPay(get('issuer', account.issuer), account.currency, amount);
            if (!(v.transfer ? ways.includes('bank_transfer') : saved ? ways.includes(wayOf(saved)) : ways.some((way) => way !== 'bank_transfer'))) {
                refuse('over_limit', 'This amount cannot be paid online in this way');
            }
            endAttempt(invoice);
            return {
                kind: 'attempt', data: { amount }, row: add('attempt', {
                    account: account.id, invoice: invoice.id, provider: provider.id, payment_method: saved && saved.id, amount, currency: account.currency,
                    provider_ref: `pi_${hex()}`, expires_at: now() + 1800, status: 'created',
                }),
            };
        });
        if (attempt.status === 'created') {
            const saved = attempt.payment_method && get('method', attempt.payment_method);
            attempt.result = context.takePayment() ?? (v.transfer ? 'awaiting_transfer' : saved?.kind === 'bank' ? 'pending' : 'cleared');
            attempt.status = 'action_required';
            if (v.transfer) {
                settle(attempt, 'awaiting_transfer');
                // It takes what arrived before.
                const there = Math.min(account.unplaced_amount, attempt.amount);
                if (there) bump(account, { unplaced_amount: account.unplaced_amount - there });
                attempt.transfer.missing_amount -= there;
                if (!attempt.transfer.missing_amount) attempt.result = 'cleared';
            }
            // A saved method is charged at once, and the others at the provider.
            if (saved || v.transfer) settle(attempt, attempt.result);
            if (saved && attempt.result === 'failed') refuse('payment_refused', 'The payment was declined', true);
        }
        const open = attempt.status === 'action_required' && !attempt.transfer, { kind, public_key } = get('provider', attempt.provider);
        // The page of the provider is the page that asked, so the person comes straight back.
        return {
            payment: customerPayment(attempt), redirect_url: open && !v.embedded ? return_url : null,
            form: open && v.embedded ? { provider: kind, client_secret: `${attempt.provider_ref}_secret_${attempt.uuid}`, public_key } : null,
        };
    }
    if (name === 'use_credit') {
        const invoice = owned('invoice', uuid, PAY);
        const { v, key, revision } = read('amount');
        return show('invoice', useCredit(invoice, v, key, revision), 'one');
    }
    if (name === 'approve_charge') {
        const invoice = owned('invoice', uuid, PAY);
        const { key, revision } = read('');
        return show('invoice', once('autopay.approved', get('account', invoice.account), key, [invoice.id], () => {
            check(invoice, revision, 'issued');
            if (invoice.autopay_state !== 'held') refuse('wrong_state', 'This invoice does not wait for approval');
            return { kind: 'invoice', row: bump(invoice, { autopay_state: 'approved' }), data: { amount: invoice.balance_amount } };
        }), 'one');
    }
    if (name === 'print') {
        // Both are allowed and neither has an effect.
        only(body, 'idempotency_key expected_revision');
        check(owned('invoice', uuid, 'view_account_billing'), undefined, 'issued');
        return link(now() + 900);
    }
    if (name === 'save_method') {
        // No request ID is needed for a method. It is kept once the person comes back.
        const account = owned('account', body.account, PAY), v = only(body, 'account return_url idempotency_key expected_revision');
        if (!providerOf(account)) refuse('not_supported', 'This account cannot pay online');
        account.saving = true;
        return { redirect_url: text(v.return_url, 'return_url') };
    }
    if (name === 'default_method' || name === 'remove_method') {
        const method = owned('method', uuid, PAY), account = get('account', method.account);
        const was_default = account.default_payment_method === method.id;
        only(body, 'idempotency_key expected_revision');
        if (name === 'remove_method') {
            bump(method, { status: 'removed' });
            if (was_default) bump(account, { default_payment_method: null });
            noteMethod('removed', method, { was_default });
        } else if (method.status !== 'active') refuse('wrong_state', 'This payment method cannot be used');
        else if (!was_default) {
            bump(account, { default_payment_method: method.id });
            noteMethod('default_changed', method);
        }
        return show('method', method, 'mine');
    }
    if (name === 'autopay') {
        const { v, key } = read('account enabled version max_amount');
        const account = owned('account', v.account, PAY);
        if (typeof v.enabled !== 'boolean') refuse('invalid_field', 'enabled must be true or false');
        if (!v.enabled) return autopayOf(stopAutopay(account, {}, key));
        return autopayOf(once('autopay.turned_on', account, key, v, () => {
            const max_amount = v.max_amount == null ? null : whole(v.max_amount, 'max_amount');
            if (max_amount != null && max_amount < 1) refuse('invalid_field', 'max_amount: Ensure this value is greater than or equal to 1.');
            if (v.version !== consent(account).version) refuse('record_changed', 'This text changed. Read it and agree again.');
            if (!workingMethod(account)) refuse('wrong_state', 'Save a payment method first');
            // A new limit keeps the day it started.
            const starts_on = account.autopay?.starts_on ?? today(zoneOf(account));
            return { kind: 'account', row: setAutopay(account, { max_amount, starts_on }), data: { max_amount } };
        }));
    }
    if (name === 'cancel') {
        const row = owned('subscription', uuid, 'change_account_plan');
        if (!get('issuer', get('account', row.account).issuer).customer_can_cancel) refuse('not_supported', 'Ask the business to end this subscription');
        const { v, key, revision } = read('reason');
        return show('subscription', cancelPlan(row, v, key, revision), 'mine');
    }
    if (CHANGES.split(' ').includes(name)) {
        const row = owned('subscription', uuid, 'change_account_plan');
        const { v, key, revision } = read(name === 'cancel_change' ? '' : 'plan quantity');
        if (name === 'preview_change') return previewOf(planChange(row, v));
        return show('subscription', once(`subscription.${name}`, get('account', row.account), key, [row.id, v], () => {
            check(row, revision);
            if (name === 'change') changePlan(row, v);
            else bump(row, { scheduled_change: null });
            return { kind: 'subscription', row };
        }), 'mine');
    }
    return refuse(404, 'Not found');
}

// ── Examples ──────────────────────────────────────────────────────────

/** Built with the calls above, so every example follows the same rules. Dates are counted from today. */
function seed() {
    db = Object.fromEntries(KINDS.split(' ').map((kind) => [kind, []]));
    const real = context;
    // Someone else made these, so the person who is signed in may approve what waits.
    context = { ...real, user: { id: 12, email: '', is_active: true, is_superuser: true, permissions: {} } };
    // Northwind turned its tax on two days ago, so what is older has none.
    const at = <T>(days: number, run: () => T): T => {
        shift = days;
        north.tax_provider = days < -2 ? '' : 'stripe';
        try { return run(); } finally { shift = 0; north.tax_provider = 'stripe'; }
    };
    const address = { line1: '200 Market Street', city: 'San Antonio', region: 'TX', postal_code: '78205', country: 'US' };

    const north: Row = add('issuer', {
        slug: 'northwind', legal_name: 'Northwind Services LLC', email: 'billing@northwind.example', timezone: 'America/New_York', second_approval_amount: 500_000,
        address: { line1: '10 Harbor Way', city: 'Portland', region: 'ME', postal_code: '04101', country: 'US' },
        payment_instructions: 'Pay by bank transfer. Put the invoice number in the reference.', return_origins: ['https://portal.example.com'],
        auto_issue_days: 3, customer_can_cancel: true, brand_color: '#0b5cad',
        footer: 'Northwind Services LLC, registered in Maine\nThank you for your business',
        bank_transfer_min_amount: 0, tax_ids: [{ name: 'EIN', value: '12-3456789' }], default_tax_category: 'txcd_20030000',
    });
    const sakura = add('issuer', { slug: 'sakura', legal_name: 'Sakura Trading KK', email: 'billing@sakura.example', timezone: 'Asia/Tokyo', currency: 'JPY', invoice_prefix: 'SK-' });

    const org = context.groups[0]!;
    const team = context.groups.find((group) => group.parent?.id === org.id)!;
    const accountFor = (values: Row) => at(-200, () => add('account', {
        issuer: north.id, currency: 'USD', email: 'accounts@acme.example', billing_address: address, ...values,
    }));
    const main = accountFor({ group: org.id, name: org.name, po_number: 'PO-1042', extra_emails: ['ap@acme.example'] });
    const branch = accountFor({ group: team.id, name: `${org.name} ${team.name}` });
    const trial = accountFor({
        group: org.id, name: `${org.name} (test)`, mode: 'test', billing_address: { line1: '1 Test Way', city: 'Portland', region: 'OR', postal_code: '97201', country: 'US' },
    });
    const yen = accountFor({ group: org.id, name: `${org.name} Japan`, issuer: sakura.id, currency: 'JPY', tax_number: 'JP1234567890123' });
    const person = accountFor({
        user: 14, name: 'Showcase Operator', email: 'showcase.operator@nativemojo.com', tax_number: 'DE123456789', tax_number_confirmed: true,
        billing_address: { line1: 'Beispielweg 1', city: 'Berlin', postal_code: '10115', country: 'DE' },
    });
    // A customer that only staff can see.
    const globex = accountFor({
        group: context.groups.find((group) => !group.parent && group !== org)!.id, name: 'Globex', email: 'globex@example.com',
        billing_address: { line1: '5 Desert Road', city: 'Las Vegas', region: 'NV', postal_code: '89101', country: 'US' },
    });
    const provider = add('provider', { issuer: north.id, kind: 'stripe', mode: 'live', has_keys: true, account_ref: `acct_${hex()}`, checked_through: now() - 5 * 3600 });
    const exempt = (account: Row, region: string, starts: number, ends: number | null, more: Row = {}) => add('tax_exemption', {
        account: account.id, region, reason: 'Resale', starts_on: addDays(today(north.timezone), starts),
        expires_on: ends == null ? null : addDays(today(north.timezone), ends), ...more,
    });
    exempt(main, 'US-TX', -1, 20, { certificate_number: 'TX-88-1204' });
    exempt(main, 'US-NM', -90, null);
    exempt(branch, 'US-CA', -400, -10);
    exempt(globex, 'US-UT', -30, 300, { is_active: false });

    const draft = (account: Row, days: number, unit_amount: number, description: string, more: Row = {}) => at(days, () => createInvoice(account, {
        lines: [{ description, quantity: 1, unit_amount, accounting_code: '4000-SERVICES' }], ...more,
    }, null));
    const bill = (...args: Parameters<typeof draft>) => { const row = draft(...args); return at(args[1], () => issue(row, {}, hex())); };
    const pay = (account: Row, days: number, amount: number, invoices: Row[] = [], more: Row = {}) => at(days, () => recordPayment(account, {
        amount, method_kind: 'bank', received_on: today(), reference: 'Transfer 88120', invoices: invoices.map((row) => ({ invoice: row.id })), ...more,
    }, hex()));

    const lost = bill(main, -120, 42_000, 'On-site training');
    at(-20, () => writeOff(lost, { reason: 'Customer closed this location' }, hex()));
    const paid = bill(main, -48, 129_900, 'Annual support', { reference: 'ORDER-1001' });
    pay(main, -30, paid.total_amount, [paid]);
    bill(main, -45, 88_000, 'Site survey'); // overdue
    const dropped = bill(main, -28, 15_000, 'Duplicate order');
    at(-27, () => voidInvoice(dropped, { reason: 'Billed twice' }, hex()));
    pay(main, -14, 30_000, [bill(main, -20, 90_000, 'Hardware refresh', { lines: [{ description: 'Tablet', quantity: 3, unit_amount: 30_000, detail: { sku: 'TAB-10' } }] })]); // part paid
    const waiting = bill(main, -6, 64_000, 'Installation');
    bill(main, -2, 50_000, 'Door controller', { reference: 'ORDER-1009' }); // taxed: the exemption starts a day later
    pay(main, -10, 25_000, [], { method_kind: 'check', reference: 'Check 2210' }); // account credit

    const bounced = bill(branch, -21, 36_000, 'Consulting');
    const returned = pay(branch, -15, 36_000, [bounced]);
    at(-3, () => returnPayment(returned, { reason: 'Not enough funds' }, hex()));
    const wrong = bill(branch, -25, 18_000, 'Wrong item');
    at(-22, () => creditInvoice(wrong, { reason: 'Sent back', customer_note: 'Thank you for returning it.' }, hex()));
    const partly = bill(branch, -18, 60_000, 'Cabling');
    at(-16, () => creditInvoice(partly, { reason: 'Shorter run than quoted', lines: [{ line: linesOf(partly)[0]!.id, amount: 15_000 }] }, hex()));
    pay(branch, -12, 5_000, [], { method_kind: 'goodwill', reference: '', reason: 'Late delivery' });

    pay(trial, -2, 1_000, [bill(trial, -3, 1_000, 'Test order')]);
    bill(trial, -2, 2_500, 'Second test order');
    pay(yen, -2, 200_000, [bill(yen, -4, 350_000, 'Import handling')]);
    bill(person, -5, 4_900, 'Personal plan');

    add('shipping_option', { issuer: north.id, slug: 'ground', name: 'Ground', currency: 'USD', amount: 1_500, free_over_amount: 200_000, min_days: 3, max_days: 6, accounting_code: '4100-SHIPPING' });
    add('shipping_option', { issuer: north.id, slug: 'freight', name: 'Freight', speed: 'expedited', currency: 'USD', rule: 'quoted', min_days: 1, max_days: 2, regions: ['US'] });
    draft(main, -1, 24_900, 'Badge printer', {
        lines: [{ description: 'Badge printer', quantity: 2, unit_amount: 24_900 }, { kind: 'charge', description: 'Setup', quantity: 1.5, unit_amount: 9_000 }],
        discounts: [{ name: 'Loyal customer', percent_bps: 1000, reason: 'Agreed by phone' }], shipping: { option: 'ground' },
    });
    const unanswered = draft(main, -1, 73_000, 'Tax service is down');
    unanswered.tax_fails = true;
    at(-1, () => price(unanswered));
    at(-60, () => createDiscount(branch, { name: 'Partner', percent_bps: 500, reason: 'Partner program' }, hex()));
    const card = add('method', { account: main.id, provider: provider.id, kind: 'card', brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2029 });
    const bank = add('method', { account: main.id, provider: provider.id, kind: 'bank', brand: 'First Bank', last4: '6789' });
    main.default_payment_method = card.id;
    const tried = (invoice: Row, status: string, more: Row = {}) => add('attempt', {
        account: invoice.account, invoice: invoice.id, provider: provider.id, payment_method: bank.id, amount: invoice.total_amount, currency: 'USD', status,
        provider_ref: `pi_${hex()}`, expires_at: now() + 1800, ...more,
    });
    tried(waiting, 'failed', { failure_code: 'declined', payment_method: null, source: 'guest' });
    tried(waiting, 'submitted');
    recountInvoice(waiting); // processing
    // The provider says something else than the attempt does: a person has to look.
    const unclear = bill(main, -9, 52_000, 'Projector', { lines: [{ description: 'Projector', quantity: 1, unit_amount: 52_000 }] });
    const heard = (attempt: Row, status: string, error = '') => add('provider_event', {
        provider: provider.id, event_ref: `evt_${hex()}`, kind: 'payment.updated', object_kind: 'payment', object_ref: attempt.provider_ref, status, error,
    });
    heard(tried(unclear, 'held', { payment_method: null }), 'held', 'mismatch');
    heard(db.attempt!.find((row) => row.status === 'submitted')!, 'done');

    // A payment that came through the provider, with money left to refund.
    const online = pay(main, -35, 40_000, [], { method_kind: 'other', reference: '' });
    Object.assign(online, { method_kind: 'card', attempt: tried(paid, 'succeeded', { amount: 40_000 }).id, provider_ref: `pi_${hex()}` });
    const refunded = (payment: Row, days: number, values: Row) => at(days, () => {
        const row = sendBack(payment, values), about = { ...ofInvoice(get('invoice', billOf(row))), payment: payment.id, reason: row.reason, data: { amount: row.amount, refund: row.uuid, source: row.source } };
        record('refund.started', about);
        if (['succeeded', 'failed'].includes(row.status)) record(`refund.${row.status}`, { ...about, user: null });
        if (row.status === 'succeeded') mail('refund', get('account', row.account), get('invoice', billOf(row)));
        return row;
    });
    refunded(online, -30, { amount: 10_000, reason: 'Ordered twice', status: 'succeeded' });
    // The bank took a part of it, and gave it back.
    const won = at(-20, () => dispute(online, { amount: 5_000, taken_amount: 0, reason: 'unrecognized', status: 'won', due_at: now() + 15 * DAY, closed_at: now() + 16 * DAY }));
    for (const [days, kind] of [[-20, 'payment.returned'], [-4, 'payment.return_reversed']] as const) {
        at(days, () => record(kind, { ...ofInvoice(paid), user: null, payment: online.id, data: { amount: 5_000, dispute: won.uuid } }));
    }

    // Plans. Bills are three days old when they issue themselves, so a newer one is still a draft.
    const plan = (slug: string, name: string, unit_amount: number, more: Row = {}) => at(-200, () => add('plan', {
        issuer: north.id, slug, name, accounting_code: '4200-PLANS', prices: [{ id: 1, created: now(), currency: 'USD', unit_amount, starts_on: '2020-01-01' }], ...more,
    }));
    const basic = plan('basic', 'Basic', 9_900, { description: 'One kiosk, support by email' });
    plan('pro', 'Pro', 14_900, { description: 'One kiosk, support by phone' });
    plan('kiosk', 'Kiosk', 7_900, { description: 'Billed on the 1st', calendar_month: true });
    plan('pro-year', 'Pro, yearly', 149_000, { interval: 'year', accounting_code: '' });
    basic.prices.push({ id: 2, created: now(), currency: 'USD', unit_amount: 10_900, starts_on: addDays(today(), 60) });
    const date = today(north.timezone);
    const start = (account: Row, days: number, slug: string, reference: string, more: Row = {}) => at(days, () => subscribe(account, { plan: slug, reference, ...more }, hex()));
    /** Every bill of a plan until today, as the server makes them by itself. */
    const run = (row: Row) => {
        const by = context;
        context = { ...by, user: undefined };
        while (row.bills_on && row.bills_on <= date) {
            const days = daysBetween(date, row.bills_on), invoice = at(days, () => billPlans(get('account', row.account), [row], row.bills_on));
            if (days <= -3) at(days + 3, () => issue(invoice, {}, hex()));
        }
        if (row.ends_on && row.ends_on <= date) row.state = 'ended';
        context = by;
        return where('invoice', 'account', row.account).filter((invoice) => invoice.recurring_on);
    };
    at(-54, () => setAutopay(main, { max_amount: 20_000, starts_on: today(north.timezone) }));
    const kiosk = start(main, -53, 'basic', 'Kiosk K-1042');
    at(-53, () => createDiscount(main, { name: 'First month', percent_bps: 2000, reason: 'Agreed at sign-up', subscription: kiosk.id, ends_on: addDays(date, -40) }, hex()));
    // Its first charge failed for good. The second bill is charged when it is due.
    const failed = run(kiosk)[0]!;
    at(-20, () => tried(failed, 'failed', { source: 'autopay', failure_code: 'insufficient_funds', payment_method: card.id }));
    at(-17, () => tried(failed, 'canceled', { source: 'autopay', failure_code: 'action_required', payment_method: card.id }));
    at(-17, () => record('payment.action_required', { ...ofInvoice(failed), user: null, data: { amount: failed.balance_amount } }));
    at(-17, () => mail('payment_failed', main, failed));
    failed.autopay_state = 'failed';
    // Above the limit, so it waits for the customer. Moves to the smaller plan when the period ends.
    const office = start(main, -6, 'pro', 'Head office', { quantity: 2 });
    run(office);
    changePlan(office, { plan: basic.id });
    start(main, 0, 'basic', 'Kiosk K-1077', { pay_first: true });
    // An agreed price and a last day.
    const agreed = start(branch, -40, 'kiosk', 'Kiosk K-2001', { custom_unit_amount: 6_900 });
    at(-2, () => cancelPlan(agreed, { reason: 'Moves to another office', ends_on: addDays(date, 40) }, hex()));
    run(agreed);
    const cut = start(branch, -25, 'basic', 'Kiosk K-2002');
    const wrongPrice = run(cut).at(-1)!;
    at(-20, () => voidInvoice(wrongPrice, { reason: 'Wrong price' }, hex()));
    start(branch, 0, 'pro', 'New branch', { starts_on: addDays(date, 14) });
    const over = start(branch, -33, 'basic', 'Pop-up store');
    const last = run(Object.assign(over, { ends_on: addDays(date, -5) })).at(-1)!;
    pay(branch, -8, last.balance_amount, [last]);
    at(-7, () => createPending(branch, { description: 'Extra visit', unit_amount: 12_500, reason: 'Asked for on site' }, hex()));

    // What comes after a payment, and tax. Customers see the bills of the second Acme account.
    const onlineBy = (kind: 'card' | 'bank', invoice: Row, days: number) => at(days, () => {
        settle(tried(invoice, 'action_required', { payment_method: null, ...(kind === 'bank' ? { transfer: { missing_amount: 0 } } : {}) }), 'cleared');
        return where('payment', 'account', invoice.account).at(-1)!;
    });
    const creditOf = (invoice: Row, days: number, amount: number, reason: string) =>
        at(days, () => creditInvoice(invoice, { reason, lines: [{ line: linesOf(invoice)[0]!.id, amount }] }, hex()));
    const code = { accounting_code: '4000-SERVICES' };

    creditOf(bill(branch, -2, 0, '', {
        lines: [{ description: 'Sensor kit', quantity: 2, unit_amount: 30_000, ...code }, { description: 'Training', quantity: 1, unit_amount: 15_000, tax_category: 'nontaxable', ...code }],
    }), -1, 20_000, 'One sensor was missing');
    // $900 of a transfer has arrived.
    const short = tried(bill(branch, -2, 120_000, 'Rack and cabling'), 'action_required', { payment_method: null, result: 'awaiting_transfer' });
    at(-2, () => settle(short, 'awaiting_transfer'));
    short.transfer.missing_amount -= 90_000;
    const forSensors = onlineBy('card', bill(branch, -2, 26_000, 'Door sensors'), -2), forCables = onlineBy('card', bill(branch, -2, 9_500, 'Cable set'), -2);
    at(-1, () => dispute(forSensors, { reason: 'fraudulent', due_at: now() + 10 * DAY }));
    at(-1, () => dispute(forCables, { taken_amount: 0, reason: 'product_not_received', due_at: now() + 6 * DAY })); // the bank only asks
    const camera = bill(branch, -2, 48_000, 'Spare camera'), forCamera = onlineBy('card', camera, -2);
    at(-1, () => creditInvoice(camera, { reason: 'Sent back' }, hex()));
    refunded(forCamera, -1, { amount: 20_000, reason: 'Sent back', status: 'failed', failure_code: 'other' });
    refunded(forCamera, 0, { amount: forCamera.unused_amount, reason: 'Sent back' });
    const cards = bill(branch, -12, 31_000, 'Access cards'), forCards = onlineBy('bank', cards, -11);
    creditOf(cards, -5, 12_000, 'Fewer cards than ordered');
    refunded(forCards, -5, { amount: 7_000, reason: 'Fewer cards than ordered', status: 'succeeded' });
    refunded(forCards, -4, { amount: 5_000, reason: 'Fewer cards than ordered', status: 'action_required' });
    // The first bill of this sign-up was cancelled, so it never starts.
    const never = start(branch, -1, 'basic', 'Front desk', { pay_first: true });
    at(-1, () => voidInvoice(signUpBill(never)!, { reason: 'Ordered by mistake' }, hex()));
    // Drafts: not worked out yet, no registration there, and an address of its own that is not complete.
    forgetTax(draft(branch, -1, 8_000, 'Spare keys'));
    draft(branch, -1, 22_000, 'Camera for Reno', { ship_to: { line1: '8 Lake Street', city: 'Reno', region: 'NV', postal_code: '89501', country: 'US' } });
    draft(branch, -1, 17_500, 'Camera for Austin', { ship_to: { line1: '40 River Road', city: 'Austin', region: 'Texas', postal_code: '78701', country: 'United States' } });

    bill(person, -1, 2_400, 'Second seat'); // reverse charge
    person.unplaced_amount = 10_000;

    const asks = onlineBy('card', bill(globex, -9, 50_000, 'Badge readers'), -9);
    at(-2, () => dispute(asks, { taken_amount: 0, reason: 'duplicate', due_at: now() + 5 * DAY }));
    const gone = onlineBy('card', bill(globex, -40, 80_000, 'Gate motor'), -40);
    at(-30, () => dispute(gone, { reason: 'fraudulent', status: 'lost', due_at: now() + 10 * DAY, closed_at: now() + 12 * DAY }));
    onlineBy('bank', bill(globex, -14, 50_000, 'Intercom'), -13);
    onlineBy('bank', bill(globex, -13, 20_000, 'Intercom cables'), -12);
    // More than either of the two payments, and the bank does not say which.
    const returnedTransfer = { kind: 'return', status: 'lost', currency: 'USD', amount: 60_000, taken_amount: 60_000 };
    at(-1, () => add('dispute', { ...returnedTransfer, account: globex.id, provider: provider.id, provider_ref: `py_${hex()}`, opened_at: now(), closed_at: now() }));
    const debit = onlineBy('bank', bill(globex, -10, 30_000, 'Visitor badges'), -9);
    at(-6, () => dispute(debit, { kind: 'return', status: 'lost', closed_at: now() }));
    // Sent back at the provider, although the bill had used all of it.
    refunded(onlineBy('card', bill(globex, -8, 12_000, 'Lanyards'), -8), -3, { amount: 2_000, source: 'provider', status: 'succeeded' });
    const printer = bill(globex, -7, 15_000, 'Label printer'), forPrinter = onlineBy('card', printer, -7);
    creditOf(printer, -1, 5_000, 'Price agreed by phone');
    refunded(forPrinter, 0, { amount: 5_000, reason: 'Price agreed by phone', status: 'created', provider_ref: '' });
    // The bank can still take this one back.
    const turnstile = bill(globex, -1, 64_000, 'Turnstile');
    onlineBy('bank', turnstile, -1);
    creditOf(turnstile, -1, 10_000, 'Delivered late');

    // One sale was refused, and one waits for the service.
    Object.assign(db.tax_record![0]!, { status: 'failed', error: 'The calculation has expired', remote_ref: '' });
    Object.assign(db.tax_record!.at(-1)!, { status: 'waiting', remote_ref: '', posted_at: null, tried_at: null });

    type Item = [kind: string, gross_amount: number, fee_amount: number, payment?: Row];
    const payout = (days: number, contents: string, items: Item[], values: Row = {}) => at(days, () => {
        const amount = items.reduce((total, [, gross, fee]) => total + gross - fee, 0);
        const row = add('payout', { provider: provider.id, currency: 'USD', status: 'paid', arrives_on: today(north.timezone), provider_ref: `po_${hex()}`, amount, contents, ...values });
        items.forEach(([kind, gross_amount, fee_amount, paid]) => add('payout_item', {
            payout: row.id, provider_ref: `txn_${hex()}`, kind, payment: paid?.id ?? null, gross_amount, fee_amount, net_amount: gross_amount - fee_amount,
        }));
        if (contents === 'complete') record('payout.paid', { issuer: north.id, user: null, data: { payout: row.id, mode: provider.mode, amount: row.amount, currency: row.currency } });
    });
    payout(-33, 'complete', [['payment', 40_000, 1_190, online], ['fee', -500, 0]]);
    payout(-28, 'not_listed', [], { amount: 21_000 });
    payout(-11, 'mismatch', [['payment', 50_000, 500, asks]], { amount: 48_000 });
    payout(-5, 'complete', [
        ['payment', 15_000, 465, forPrinter], ['payment', 31_000, 310, forCards], ['refund', -7_000, 0, forCards], ['return', -30_000, 400, debit], ['fee', -200, 0], ['other', 1_000, 0],
    ]);
    payout(1, 'waiting', [], { status: 'pending', amount: 62_960 });
    // Billed before a business could have a tax number.
    delete lost.issued_by_profile.tax_ids;
    delete lost.bill_to.tax_number;

    // Who opened a bill: signed in, with a link from an email, to print it, and with a link that was passed on.
    const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0 Safari/537.36 Edg/148.0';
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
    const looked = (way: string, values: Row) => add('invoice_view', { invoice: waiting.id, way, ...values });
    at(-3, () => looked('link', { recipient: 'pat@example.com', ip: '192.0.2.44', user_agent: IPHONE }));
    at(-3, () => looked('link', { ip: '192.0.2.81', user_agent: EDGE }));
    at(-2, () => looked('customer', { user: me(), actor: { credential_kind: 'user', user_id: me() }, ip: '198.51.100.7', user_agent: EDGE }));
    at(-2, () => looked('print', { user: me(), actor: { credential_kind: 'user', user_id: me() }, ip: '198.51.100.7', user_agent: EDGE }));

    // The mail service gave no clear answer about this one.
    where('notice', 'invoice', waiting.id).at(-1)!.sent_at = null;
    const books = at(-30, () => make('accounting', { issuer: north.id, kind: 'fake', mode: 'test', starts_on: today(north.timezone) }));
    const [first, second, third] = documents(north, 'test');
    const posted = (event: Row, status: string, more: Row) => add('accounting_link', { connection: books.id, event: event.id, status, tried_at: now() - DAY, ...more });
    posted(first!, 'sent', { remote_ref: 'FAKE-1' });
    posted(second!, 'failed', { error: 'This customer is closed in the accounting system' });
    posted(third!, 'unknown', {});

    // Above the limit, so it waits for someone else.
    try {
        runOrAsk('manual_payment', main, { amount: 900_000, method_kind: 'bank', received_on: today(), reference: 'Wire 5521' }, hex());
    } catch (error) {
        if (!(error instanceof Waiting)) throw error;
    }
    context = real;
}

/** Answers every `/api/billing/` request, all or nothing: a refusal leaves the state as it was. */
export function billingMock(path: string, options: Request, from: Context): unknown {
    context = from;
    if (!db.issuer) seed();
    const before = structuredClone(db);
    try {
        if (!from.user?.is_active) refuse(401, 'Authentication required');
        const method = (options.method ?? 'GET').toUpperCase(), body = options.body ?? {}, params = options.params ?? {};
        const [name = '', rest, ...more] = path.slice('/api/billing/'.length).split('/');
        if (name === 'my') return structuredClone(customer([rest, ...more].join('/'), method, body, params));
        if (name === 'preview' && method === 'POST') {
            const account = accountFor(body, 'manage_billing');
            const invoice = createInvoice(account, only(body, 'account lines discounts shipping ship_to include_pending'), null);
            const shown = 'currency subtotal_amount discount_amount shipping_amount total_amount tax_status tax_problem tax_warning discounts shipping ship_to'.split(' ');
            const data = structuredClone({
                ...Object.fromEntries(shown.map((key) => [key, invoice[key]])), tax_amount: invoice.tax_problem ? null : invoice.tax_amount,
                taxes: taxesOf(linesOf(invoice)), lines: linesOf(invoice).map((line) => show('line', line, 'preview')),
            });
            db = before; // it saves nothing
            return { status: true, data };
        }
        if (name === 'options' && method === 'GET') return { status: true, data: choices(params) };
        if (name === 'accounting' && method === 'GET' && ['summary', 'export', 'missing'].includes(rest ?? '')) return accounting(rest!, params);
        if (!STAFF[name] || more.length || (rest != null && !/^\d+$/.test(rest))) refuse(404, 'Not found');
        return structuredClone(staff(name, rest == null ? null : Number(rest), method, body, params));
    } catch (error) {
        if (error instanceof Waiting) return structuredClone({ status: true, data: { approval: show('approval', error.approval, 'basic') } });
        if (!(error instanceof Refusal && error.keeps)) db = before;
        if (error instanceof Refusal) return error.reply;
        throw error;
    }
}
