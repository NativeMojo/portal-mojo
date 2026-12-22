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
// person is asked by single amount and not by the total of a day, records of
// tasks that are not built yet change in one step, and no provider is imitated.
import type { MyPaymentStatus } from '../billing/types';
import type { Params } from './types';

/** One store holds every record, so a row is untyped here. The types of the replies are in ../billing. */
type Row = Record<string, any>;
type Rows = Record<string, Row[]>;

interface Context {
    user?: { id: number; email: string; is_active: boolean; is_superuser: boolean; permissions: Record<string, unknown> };
    members: { id: number; user: number; group: number; is_active: boolean; permissions: Record<string, unknown> }[];
    groups: { id: number; name: string; parent: Record<string, unknown> | null; is_active: boolean }[];
    listRows(all: Row[], params: Params, searchText: (row: Row) => string, defaultSort?: string): Row;
    exportRows(rows: Row[], params: Params, modelName: string): unknown;
}
interface Request { method?: string; body?: Row; params?: Params }

// ── Refusals ──────────────────────────────────────────────────────────

const HTTP: Record<string, number> = {
    invalid_field: 400, idempotency_key_required: 400, not_supported: 400, own_request: 403, not_found: 404,
    record_changed: 409, idempotency_conflict: 409, wrong_state: 409, already_exists: 409, payment_in_progress: 409,
    over_limit: 422, tax_unavailable: 422, payment_refused: 422, provider_unavailable: 503,
};
class Refusal extends Error {
    reply: Row;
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
function refuse(code: string | number, message: string): never { throw new Refusal(code, message); }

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
    + 'credit_note_line approval provider provider_event method attempt tax_exemption refund dispute payout plan '
    + 'subscription notice accounting accounting_link';
let db: Rows = {};
let context: Context;
/** Days added to the clock while the examples are made. */
let shift = 0;

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000) + shift * DAY;
const today = (zone = 'UTC') => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now() * 1000);
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY * 1000).toISOString().slice(0, 10);
const hex = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const me = () => context.user?.id ?? null;
const sum = (rows: Row[], name: string): number => rows.reduce((total, row) => total + row[name], 0);
const get = (kind: string, id: unknown): Row => db[kind]!.find((row) => row.id === id)!;
const where = (kind: string, name: string, value: unknown) => db[kind]!.filter((row) => row[name] === value);

/** What a new record starts with. */
const EMPTY: Row = {
    issuer: {
        address: {}, email: '', timezone: 'UTC', currency: 'USD', invoice_prefix: 'INV-', credit_prefix: 'CN-', terms_days: 30,
        payment_instructions: '', second_approval_amount: null, is_active: true, return_origins: [], trading_name: '', phone: '',
        logo: null, footer: '', tax_ids: [], card_max_amount: null, ach_hold_days: 5, autopay_max_amount: null,
        upgrade_when: 'paid', change_timing: 'now', reminder_days: [3, 7, 14],
    },
    account: {
        group: null, user: null, email: '', extra_emails: [], billing_address: {}, shipping_address: {}, mode: 'live', terms_days: null,
        po_number: '', internal_notes: '', credit_amount: 0, default_payment_method: null, contact_name: '', phone: '', tax_ids: [],
        status: 'active', on_hold: false, hold_reason: '', customer_can_change_plan: true, customer_can_cancel: false,
        autopay: false, autopay_max_amount: null,
    },
    invoice: {
        state: 'draft', number: null, subtotal_amount: 0, discount_amount: 0, shipping_amount: 0, tax_amount: 0, total_amount: 0,
        balance_amount: 0, written_off_amount: 0, credited_amount: 0, pending_amount: 0, discounts: [], shipping: {}, ship_to: {},
        issued_on: null, due_on: null, reference: '', bill_to: {}, issued_by_profile: {}, customer_note: '', internal_notes: '',
        payment_instructions: '', tax_status: 'none', disputed: false, kind: 'purchase', period_start: null, period_end: null,
        autopay_state: 'allowed', autopay_reason: '', rebill_allowed: false, tax_bps: 0, tax_fails: false,
    },
    line: {
        kind: 'item', description: '', tax_category: '', detail: {}, list_amount: 0, discount_amount: 0, waived_amount: 0, net_amount: 0,
        discounts: [], tax_amount: 0, taxes: [], zero_tax_reason: '', period_start: null, period_end: null,
    },
    payment: {
        reference: '', hold_until: null, state: 'cleared', unused_amount: 0, attempt: null, provider_ref: '', returned_amount: 0,
        fee_amount: null, net_amount: null, payout: null,
    },
    event: { account: null, invoice: null, payment: null, actor: { credential_kind: 'jwt' }, reason: '', data: {}, request_key: null },
    discount: {
        percent_bps: null, fixed_amount: null, covers: [], starts_on: null, ends_on: null, next_invoice_only: false, used_on: null, is_active: true,
    },
    pending_item: { quantity: 1, tax_category: '', detail: {}, line: null, is_active: true },
    shipping_option: {
        speed: 'standard', description: '', rule: 'flat', amount: 0, unit_amount: 0, free_over_amount: null, min_days: null,
        max_days: null, regions: [], tax_category: '', is_active: true,
    },
    credit_note: { customer_note: '' },
    approval: {
        account: null, invoice: null, payment: null, state: 'waiting', reason: '', requested_actor: { credential_kind: 'jwt' }, decided_by: null,
        decided_actor: {}, decided_at: null, decision_reason: '', error: '', result_id: null, request_key: null,
    },
    provider: { is_active: true, account_ref: '', has_keys: false, capabilities: ['hosted_payment', 'save_method', 'refund'] },
    method: { status: 'active', exp_month: null, exp_year: null },
    attempt: { payment_method: null, status: 'action_required', provider_ref: '', failure_code: '', checked_at: null, polls: 0 },
    tax_exemption: {
        certificate_number: '', certificate_file: null, starts_on: null, expires_on: null, status: 'pending', approved_by: null, approved_at: null,
    },
    plan: { family: '', description: '', interval: 'month', tax_category: '', is_public: true, is_active: true, metadata: {}, prices: [] },
    subscription: {
        quantity: 1, custom_unit_amount: null, status: 'active', beneficiary_group: null, ends_on: null, cancel_at_period_end: false,
        end_reason: '', reference: '', detail: {}, scheduled_change: null,
    },
    notice: { invoice: null, subscription: null, due_on: null, status: 'sent' },
    accounting: {
        company_ref: '', company_name: '', status: 'disconnected', tax_mode: 'copied', clearing_account: '', fee_account: '',
        default_income_account: '', deferred_account: '', code_map: {}, closed_through: null,
    },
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

/** What a list row, one record and a nested one hold. `account:account` nests that record's `basic` shape. */
const ACCOUNT = 'id uuid revision issuer_id group_id user_id name email currency mode terms_days po_number credit_amount';
const INVOICE = 'mode currency state status number subtotal_amount discount_amount shipping_amount total_amount paid_amount '
    + 'balance_amount written_off_amount credited_amount pending_amount issued_on due_on reference po_number tax_amount tax_status '
    + 'disputed kind period_start period_end';
const PAYMENT = 'method_kind amount unused_amount currency state reference received_on hold_until attempt_id provider_ref returned_amount '
    + 'fee_amount net_amount payout_id';
const LINE = 'kind description quantity unit_amount list_amount discount_amount waived_amount net_amount detail tax_amount taxes '
    + 'zero_tax_reason period_start period_end';
const DISCOUNT = 'name percent_bps fixed_amount covers starts_on ends_on next_invoice_only used_on_id reason is_active';
const PENDING = 'description quantity unit_amount tax_category reason line_id is_active';
const SHIPPING = 'slug name speed currency rule amount unit_amount free_over_amount min_days max_days regions is_active';
const NOTE = 'id uuid account_id invoice_id mode currency number total_amount issued_on';
const APPROVAL = 'status kind account_id invoice_id payment_id amount currency reason expires_at requested_by_id decided_by_id decided_at';
const MINE = 'uuid number mode currency total_amount balance_amount issued_on due_on revision customer:status disputed';
const GRAPHS: Record<string, Record<string, string>> = {
    issuer: {
        basic: 'id slug legal_name',
        list: 'id slug legal_name is_active revision created',
        full: `id created modified revision slug legal_name ${Object.keys(EMPTY.issuer).join(' ')}`,
    },
    account: {
        basic: ACCOUNT,
        list: `${ACCOUNT} created`,
        full: `id uuid revision created modified name currency issuer:issuer default_payment_method:method `
            + Object.keys(EMPTY.account).filter((name) => name !== 'default_payment_method').join(' '),
        mine: 'uuid name mode currency credit_amount can autopay autopay_max_amount',
    },
    invoice: {
        list: `id uuid revision created account_id issuer_id ${INVOICE} account:account`,
        full: `id uuid revision created modified ${INVOICE} bill_to ship_to discounts shipping issued_by_profile customer_note internal_notes `
            + 'payment_instructions autopay_state autopay_reason rebill_allowed account:account issuer:issuer lines allocations credit_notes',
        mine: MINE,
        one: `${MINE} subtotal_amount discount_amount shipping_amount credited_amount tax_amount paid_amount po_number reference bill_to ship_to `
            + 'customer_note payment_instructions period_start period_end issuer shipping_name can_pay_online needs_approval tax_notes '
            + 'customer:lines payments customer:credit_notes',
    },
    line: { full: `id position tax_category discounts ${LINE}`, preview: `position tax_category discounts ${LINE}`, mine: LINE },
    payment: {
        list: `id uuid revision created account_id ${PAYMENT} account:account`,
        full: `id uuid revision created modified ${PAYMENT} account:account allocations`,
    },
    allocation: { full: 'id created payment_id invoice_id amount kind' },
    event: {
        list: 'id uuid created issuer_id account_id invoice_id payment_id kind user_id reason',
        full: 'id uuid created modified issuer:issuer account invoice payment kind user actor reason data sent_at',
    },
    discount: { list: `id revision created account_id ${DISCOUNT}`, full: `id revision created modified account:account ${DISCOUNT}` },
    pending_item: { list: `id revision created account_id ${PENDING}`, full: `id revision created modified account:account detail ${PENDING}` },
    shipping_option: {
        list: `id revision created issuer_id ${SHIPPING}`,
        full: `id revision created modified issuer:issuer description tax_category ${SHIPPING}`,
    },
    credit_note: {
        basic: NOTE, list: `${NOTE} created reason`, full: `${NOTE} created modified reason customer_note issuer:issuer lines`,
        mine: 'number issued_on total_amount customer_note',
    },
    credit_note_line: { full: 'id invoice_line_id net_amount' },
    approval: {
        basic: 'id revision status kind issuer_id account_id invoice_id payment_id amount currency expires_at requested_by_id',
        list: `id revision created issuer_id ${APPROVAL}`,
        full: `id revision created modified issuer:issuer values requested_actor decided_actor decision_reason error result_id ${APPROVAL}`,
    },
    provider: {
        list: 'id uuid revision created issuer_id kind mode is_active account_ref has_keys',
        full: 'id uuid revision created modified issuer:issuer kind mode is_active account_ref has_keys capabilities webhook_path',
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
        list: 'id uuid revision created account_id invoice_id provider_id amount currency status provider_ref failure_code expires_at checked_at',
        full: 'id uuid revision created modified account_id invoice_id provider_id payment_method:method amount currency status provider_ref '
            + 'failure_code expires_at checked_at',
    },
    tax_exemption: {
        full: 'id revision created modified account_id region reason certificate_number certificate_file starts_on expires_on status approved_by approved_at',
    },
    refund: { full: 'id uuid created modified account_id payment_id amount currency reason source status provider_ref' },
    dispute: {
        full: 'id uuid created modified account_id payment_id amount fee_amount currency reason status provider_ref evidence_due_at opened_at closed_at',
    },
    payout: { full: 'id uuid created modified provider_id mode amount currency status arrives_on provider_ref trace_ref items' },
    plan: {
        basic: 'id slug name interval',
        full: 'id uuid revision created modified issuer:issuer slug family name description interval tax_category is_public is_active metadata prices',
        mine: 'uuid name interval',
    },
    subscription: {
        full: 'id uuid revision created modified account_id plan:plan quantity custom_unit_amount unit_amount currency status beneficiary_group '
            + 'starts_on period_start period_end ends_on cancel_at_period_end end_reason reference detail scheduled_change',
        mine: 'uuid customer:plan quantity unit_amount currency status period_start period_end ends_on customer:scheduled_change revision',
    },
    notice: { full: 'id created modified account_id invoice_id subscription_id kind recipient due_on status' },
    accounting: {
        full: 'id revision created modified issuer:issuer kind company_ref company_name mode status tax_mode clearing_account fee_account '
            + 'default_income_account deferred_account code_map closed_through',
    },
    accounting_link: { full: 'id created modified connection_id source_kind source_id remote_kind remote_ref status error sent_at' },
};

/** Values that are worked out. `customer:` is what a customer reads under the same name. */
const WORKED: Record<string, Record<string, (row: Row) => unknown>> = {
    account: {
        can: (row) => ({
            view: true, pay: mine('pay_account_billing').includes(row),
            change_plan: row.customer_can_change_plan && mine('change_account_plan').includes(row),
            cancel: row.customer_can_cancel && mine('change_account_plan').includes(row),
        }),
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
        issuer: (row) => ({ ...row.issued_by_profile, tax_ids: [], logo: null }),
        shipping_name: (row) => row.shipping.name ?? '',
        tax_notes: () => [],
        needs_approval: (row) => row.autopay_state === 'held',
        can_pay_online: (row) => row.balance_amount > 0 && !row.pending_amount && takesOnline(get('account', row.account))
            && !where('attempt', 'invoice', row.id).some((attempt) => attempt.status === 'held'),
        // One row for each payment, also when part of it came as credit later.
        payments: (row) => {
            const paid = new Map<number, Row>();
            for (const part of net('invoice', row)) paid.set(part.payment, { ...part, net: part.net + (paid.get(part.payment)?.net ?? 0) });
            return [...paid.values()].sort((a, b) => a.received_on.localeCompare(b.received_on) || a.payment - b.payment).map((part) => ({
                uuid: part.uuid, status: part.state, amount: part.net, currency: part.currency, method_kind: part.method_kind,
                received_on: part.received_on, last4: '',
            }));
        },
    },
    payment: { allocations: (row) => where('allocation', 'payment', row.id).map((move) => show('allocation', move)) },
    credit_note: { lines: (row) => where('credit_note_line', 'credit_note', row.id).map((line) => show('credit_note_line', line)) },
    approval: { status: (row) => row.state === 'waiting' && row.expires_at <= now() ? 'expired' : row.state },
    provider: { webhook_path: (row) => `/api/billing/webhook/${row.uuid}` },
    method: {
        is_default: (row) => get('account', row.account).default_payment_method === row.id,
        needs_action: (row) => row.status === 'needs_action',
    },
    subscription: {
        unit_amount: (row) => row.custom_unit_amount ?? priceOf(get('plan', row.plan), row.currency),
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
        const nested = token.split(':')[1];
        if (nested) return [name, row[name] == null ? null : show(nested, get(nested, row[name]), 'basic')];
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
    const refunds = where('refund', 'payment', payment.id).filter((row) => row.status !== 'failed');
    const spent = sum(net('payment', payment), 'net') + sum(refunds, 'amount');
    bump(payment, { unused_amount: payment.state === 'cleared' ? payment.amount - spent : 0 });
}
function recountInvoice(invoice: Row) {
    let owed = 0;
    if (invoice.state === 'issued') {
        invoice.credited_amount = sum(where('credit_note', 'invoice', invoice.id), 'total_amount');
        owed = invoice.total_amount - invoice.credited_amount - sum(net('invoice', invoice), 'net');
    }
    invoice.written_off_amount = Math.min(invoice.written_off_amount, owed);
    bump(invoice, { balance_amount: owed - invoice.written_off_amount });
}
function recountAccount(account: Row) {
    bump(account, { credit_amount: sum(where('payment', 'account', account.id), 'unused_amount') });
}

/** One line of history. */
const record = (kind: string, values: Row) => add('event', { kind, user: me(), sent_at: now(), ...values });
/** A plain create or edit, with field names only. */
function logEdit(kind: string, row: Row, verb: string, fields: string[] = []) {
    if (!['issuer', 'account', 'invoice', 'shipping_option'].includes(kind)) return;
    record(`${kind}.${verb}`, {
        issuer: kind === 'issuer' ? row.id : row.issuer, account: accountOf(kind, row)?.id ?? null, invoice: kind === 'invoice' ? row.id : null,
        data: { fields, ...(kind === 'shipping_option' ? { shipping_option: row.id } : {}) },
    });
}
function make(kind: string, values: Row): Row {
    const row = add(kind, values);
    logEdit(kind, row, 'created');
    return row;
}

interface Done { kind: string; row: Row; reason?: string; data?: Row }
/** Do the work once per request ID. A repeat gets the record that the first call made. */
function once(event: string, account: Row | null, key: string | null, input: unknown, work: () => Done): Row {
    const print = JSON.stringify([event, input]);
    const seen = key && db.event!.find((row) => row.request_key === key && row.account === (account?.id ?? null));
    if (seen) {
        if (seen.print !== print) refuse('idempotency_conflict', 'This request ID was used for something else');
        return get(seen.made[0], seen.made[1]);
    }
    const { kind, row, reason = '', data = {} } = work();
    record(event, {
        issuer: row.issuer ?? account?.issuer, account: account?.id ?? null, invoice: kind === 'invoice' ? row.id : row.invoice ?? null,
        payment: kind === 'payment' ? row.id : row.payment ?? null, reason, data, request_key: key, print, made: [kind, row.id],
    });
    return row;
}

// ── Prices ────────────────────────────────────────────────────────────

const times = (quantity: number, amount: number) => Math.floor((Math.round(quantity * 10_000) * amount * 2 + 10_000) / 20_000);
const portion = (amount: number, bps: number) => times(bps / 10_000, amount);
const forShipping = (discount: Row) => discount.covers.includes('shipping');

function takeOff(discount: Row, lines: Row[]) {
    const covers = discount.covers.length ? discount.covers : ['item', 'subscription'];
    const covered = lines.filter((line) => covers.includes(line.kind) && line.net_amount);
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
        unit_amount: shipping.amount, tax_category: shipping.tax_category,
    })] : goods;
    for (const line of lines) {
        const list_amount = times(line.quantity, line.unit_amount);
        Object.assign(line, { list_amount, net_amount: list_amount, discount_amount: 0, waived_amount: 0, discounts: [] });
    }
    const ordered = [...discounts.filter((row: Row) => row.percent_bps), ...discounts.filter((row: Row) => !row.percent_bps)];
    ordered.filter((row) => !forShipping(row)).forEach((row) => takeOff(row, lines));
    if (shipping.option && shipping.free_over_amount != null && sum(goods.filter((line) => line.kind === 'item'), 'net_amount') >= shipping.free_over_amount) {
        Object.assign(lines.at(-1)!, { waived_amount: shipping.amount, net_amount: 0 });
    }
    ordered.filter(forShipping).forEach((row) => takeOff(row, lines));
    for (const line of lines) {
        line.tax_amount = portion(line.net_amount, invoice.tax_bps);
        line.taxes = line.tax_amount ? [{ name: 'Sales tax', rate: `${invoice.tax_bps / 100}%`, amount: line.tax_amount }] : [];
    }
    Object.assign(invoice, {
        subtotal_amount: sum(goods, 'list_amount'), discount_amount: sum(goods, 'discount_amount'),
        shipping_amount: sum(lines.filter((line) => line.kind === 'shipping'), 'net_amount'), tax_amount: sum(lines, 'tax_amount'),
    });
    invoice.total_amount = invoice.subtotal_amount - invoice.discount_amount + invoice.shipping_amount + invoice.tax_amount;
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
    const line = { kind, description: '', tax_category: '', detail: {}, ...only(values, 'kind description quantity unit_amount tax_category detail') } as Row;
    if (line.kind === 'shipping') refuse('invalid_field', 'Shipping is set with a shipping option');
    if (typeof line.quantity !== 'number' || !(line.quantity > 0)) refuse('invalid_field', 'quantity must be a number above zero with at most four decimal places');
    if (whole(line.unit_amount, 'unit_amount') < 0) refuse('invalid_field', 'unit_amount: Ensure this value is greater than or equal to 0.');
    return line;
}
function copyDiscount(invoice: Row, discount: Row, from: number | null) {
    const key = Math.max(0, ...invoice.discounts.map((row: Row) => row.key)) + 1;
    invoice.discounts.push({ key, discount: from, ...Object.fromEntries(TERMS.split(' ').map((name) => [name, discount[name]])) });
}
function setShipping(invoice: Row, values: Row, shipTo?: Row | null) {
    const account = get('account', invoice.account);
    invoice.ship_to = [shipTo, invoice.ship_to, account.shipping_address, account.billing_address].find((found) => found && Object.keys(found).length) ?? {};
    const option = db.shipping_option!.find((row) => row.issuer === account.issuer && row.slug === values.option && row.is_active);
    if (!option) return refuse('not_found', 'Shipping option not found');
    if (option.currency !== account.currency) refuse('invalid_field', 'This shipping option is in another currency');
    const [country, region] = ['country', 'region'].map((name) => String(invoice.ship_to[name] ?? '').trim().toUpperCase());
    if (option.regions.length && !option.regions.some((code: string) => code === country || code === `${country}-${region}`)) {
        refuse('invalid_field', 'This shipping option does not serve that address');
    }
    if ((values.amount != null) !== (option.rule === 'quoted')) refuse('invalid_field', 'amount is for a quoted option, which needs it');
    if ((values.weight != null) !== (option.rule === 'weight')) refuse('invalid_field', 'weight is for an option priced by weight, which needs it');
    const copied = 'name speed description rule amount unit_amount free_over_amount min_days max_days tax_category'.split(' ');
    invoice.shipping = {
        option: option.slug, ...Object.fromEntries(copied.map((name) => [name, option[name]])),
        ...(values.amount == null ? {} : { amount: whole(values.amount, 'amount') }),
        ...(values.weight == null ? {} : { weight: String(values.weight) }),
    };
}

// ── Calls ─────────────────────────────────────────────────────────────

const INVOICE_TEXT = 'reference po_number customer_note internal_notes payment_instructions';
const NEW_INVOICE = `${INVOICE_TEXT} due_on lines discounts shipping ship_to include_pending`;

function createInvoice(account: Row, v: Row, key: string | null): Row {
    return once('invoice.created', account, key, v, () => {
        const { lines, discounts, shipping, include_pending = false, ship_to = {}, ...fields } = v;
        if (fields.due_on != null) day(fields.due_on, 'due_on');
        const invoice = add('invoice', {
            po_number: account.po_number, ...fields, ship_to, account: account.id, issuer: account.issuer, mode: account.mode, currency: account.currency,
        });
        const put = (line: Row) => add('line', { ...line, invoice: invoice.id, position: linesOf(invoice).length + 1 });
        rows(lines, 'lines').forEach((line) => put(readLine(line)));
        const date = today(get('issuer', account.issuer).timezone);
        if (include_pending) {
            for (const item of where('pending_item', 'account', account.id).filter((row) => row.is_active && !row.line)) {
                const { description, quantity, unit_amount, tax_category, detail } = item;
                bump(item, { line: put({ kind: 'charge', description, quantity, unit_amount, tax_category, detail }).id });
            }
        }
        if (!linesOf(invoice).length) refuse('invalid_field', 'lines must be a list with at least one line');
        for (const row of where('discount', 'account', account.id)) {
            if (!row.is_active || row.used_on || (row.starts_on && row.starts_on > date) || (row.ends_on && row.ends_on < date)) continue;
            if (row.next_invoice_only && !include_pending) continue;
            copyDiscount(invoice, row, row.id);
            if (row.next_invoice_only) bump(row, { used_on: invoice.id });
        }
        rows(discounts, 'discounts').forEach((row) => copyDiscount(invoice, readDiscount(only(row, TERMS)), null));
        if (shipping != null) setShipping(invoice, only(shipping, 'option weight amount'), ship_to);
        price(invoice);
        return { kind: 'invoice', row: invoice, data: { total_amount: invoice.total_amount } };
    });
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
        if (invoice.tax_fails) refuse('tax_unavailable', 'Tax could not be worked out. Nothing was issued. Try again.');
        keepUnused(invoice);
        const issuer = get('issuer', account.issuer);
        const issued_on = today(issuer.timezone);
        const due_on = v.due_on != null ? day(v.due_on, 'due_on') : invoice.due_on ?? addDays(issued_on, account.terms_days ?? issuer.terms_days);
        if (due_on < issued_on) refuse('invalid_field', 'due_on is before the issue date');
        const number = nextNumber(issuer, invoice.mode, 'invoice');
        Object.assign(invoice, {
            issued_on, due_on, number, state: 'issued', tax_status: invoice.tax_bps ? 'pending' : 'none',
            payment_instructions: invoice.payment_instructions || issuer.payment_instructions,
            bill_to: { name: account.name, address: account.billing_address, email: account.email },
            issued_by_profile: { name: issuer.legal_name, address: issuer.address, email: issuer.email, timezone: issuer.timezone },
        });
        recountInvoice(invoice);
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
            customer_note: v.customer_note ?? '', total_amount: total, issued_on: today(issuer.timezone), number: nextNumber(issuer, invoice.mode, 'credit_note'),
        });
        asked.forEach((taken, invoice_line) => add('credit_note_line', { credit_note: note.id, invoice_line, ...taken }));
        let release = Math.max(0, total - invoice.balance_amount - invoice.written_off_amount);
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
        recountAccount(account);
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
        return { kind: 'payment', row: payment, reason: v.reason, data: { amount: v.amount } };
    });
}

function returnPayment(payment: Row, v: Row, key: string, revision?: number): Row {
    const account = get('account', payment.account);
    // Goodwill that is taken back is no returned money.
    return once(payment.method_kind === 'goodwill' ? 'credit.taken_back' : 'payment.returned', account, key, [payment.id, v], () => {
        const reason = text(v.reason, 'reason');
        check(payment, revision, 'cleared');
        if (payment.attempt) refuse('wrong_state', 'This payment came through a provider. Refund it instead.');
        for (const part of net('payment', payment)) {
            const invoice = get('invoice', part.invoice);
            move(payment, invoice, -part.net, part.kind);
            recountInvoice(invoice);
        }
        payment.state = 'returned';
        recountPayment(payment);
        recountAccount(account);
        return { kind: 'payment', row: payment, reason, data: { amount: payment.amount } };
    });
}

function createDiscount(account: Row, v: Row, key: string): Row {
    return once('discount.created', account, key, v, () => {
        const { starts_on = null, ends_on = null, next_invoice_only = false } = v;
        if (starts_on) day(starts_on, 'starts_on');
        if (ends_on && day(ends_on, 'ends_on') < (starts_on ?? '')) refuse('invalid_field', 'ends_on is before starts_on');
        const row = add('discount', { account: account.id, ...readDiscount(v), starts_on, ends_on, next_invoice_only });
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
    bump(attempt, { status: 'canceled' });
}
function customerPayment(attempt: Row): Row {
    const status: MyPaymentStatus = attempt.status === 'submitted' ? 'pending' : attempt.status === 'succeeded' ? 'cleared'
        : attempt.status === 'failed' || attempt.status === 'canceled' ? attempt.status : 'waiting';
    return { uuid: attempt.uuid, status, amount: attempt.amount, currency: attempt.currency };
}
const priceOf = (plan: Row, currency: string): number => plan.prices.filter((row: Row) => row.currency === currency).at(-1)?.unit_amount ?? 0;
const planOf = (value: unknown) => db.plan!.find((row) => row.uuid === value || row.slug === value || row.id === value) ?? refuse('not_found', 'Plan not found');

/** The cost and the date of a plan change. More money applies now, anything else at the period end. */
function planChange(row: Row, v: Row): Row {
    const plan = v.plan == null ? get('plan', row.plan) : planOf(v.plan);
    const quantity = v.quantity == null ? row.quantity : whole(v.quantity, 'quantity');
    const next = priceOf(plan, row.currency) * quantity;
    const last = (WORKED.subscription!.unit_amount!(row) as number) * row.quantity;
    const up = next > last && plan.interval === get('plan', row.plan).interval;
    return {
        kind: up ? 'upgrade' : plan.interval === get('plan', row.plan).interval ? 'downgrade' : 'interval',
        plan: plan.id, quantity, amount: up ? next - last : 0, currency: row.currency, effective_on: up ? today() : row.period_end,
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

const accountOf = (kind: string, row: Row): Row | undefined =>
    kind === 'account' ? row : row.account == null ? undefined : get('account', row.account);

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
interface Action { perm: string; takes: string; run: (row: Row, v: Row, key: string, revision: number) => Row | { reply: Row } }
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
const ACCOUNT_FIELDS = 'name email extra_emails billing_address shipping_address terms_days po_number internal_notes';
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
        view: MONEY_VIEW, save: 'manage_billing', search: 'name email po_number', edits: `${ACCOUNT_FIELDS} customer_can_change_plan customer_can_cancel`,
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
            close: step('account.close', 'reason', () => ({ status: 'closed' })),
            stop_autopay: step('account.stop_autopay', 'reason', () => ({ autopay: false })),
            set_parent_access: step('account.set_parent_access', 'parent allowed', () => undefined),
        },
    },
    invoice: {
        view: MONEY_VIEW, save: 'manage_billing', search: 'number reference po_number', edits: INVOICE_TEXT,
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
            add_line: manage('kind description quantity unit_amount tax_category detail reason', (row, v, key, revision) => {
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
            rebill: step('invoice.rebill', 'reason', () => ({ rebill_allowed: true })),
            send: step('invoice.send', 'recipient', (row, v) => {
                add('notice', { account: row.account, invoice: row.id, kind: 'invoice', recipient: v.recipient ?? get('account', row.account).email });
            }),
            create_link: manage('recipient', (row, _v, _key, revision) => {
                check(row, revision, 'issued');
                return { reply: { url: `https://billing.example.com/pay#${hex()}`, expires_at: now() + 30 * DAY } };
            }),
            revoke_links: step('invoice.revoke_links', 'reason', () => undefined),
        },
    },
    payment: {
        view: MONEY_VIEW, save: 'record_payments', search: 'reference',
        create: (body) => {
            const account = accountFor(body, 'record_payments');
            const { account: _account, expected_revision, idempotency_key, ...v } = only(body, `account expected_revision idempotency_key ${PAYMENT_FIELDS}`);
            const revision = whole(expected_revision, 'expected_revision');
            return runOrAsk(v.method_kind === 'goodwill' ? 'goodwill' : 'manual_payment', account, v, requestKey(idempotency_key), revision);
        },
        actions: {
            return_payment: manage('reason', (row, v, key, revision) => runOrAsk('payment_return', row, v, key, revision), 'record_payments'),
            refund: manage('amount reason', (row, v, key, revision) => {
                const account = get('account', row.account);
                const refund = once('payment.refunded', account, key, [row.id, v], () => {
                    check(row, revision, 'cleared');
                    if (!row.attempt) refuse('wrong_state', 'Only a payment through a provider can be refunded. Return it instead.');
                    const amount = v.amount == null ? row.unused_amount : whole(v.amount, 'amount');
                    if (!(amount > 0 && amount <= row.unused_amount)) refuse('over_limit', 'More than is left on this payment');
                    const made = add('refund', {
                        account: account.id, payment: row.id, amount, currency: row.currency, reason: text(v.reason, 'reason'), source: 'staff',
                        status: 'submitted', provider_ref: `re_${hex()}`,
                    });
                    recountPayment(row);
                    recountAccount(account);
                    return { kind: 'refund', reason: v.reason, data: { amount }, row: made };
                });
                return { reply: show('refund', refund) };
            }, 'refund_payments'),
        },
    },
    event: { view: VIEW, search: 'kind' },
    discount: {
        view: VIEW, save: 'manage_billing', search: 'name',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const { account: _account, idempotency_key, ...v } = only(body, `account idempotency_key ${TERMS} starts_on ends_on next_invoice_only`);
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
        view: VIEW, save: 'manage_billing', search: 'description',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const { account: _account, idempotency_key, ...v } = only(body, 'account idempotency_key description quantity unit_amount tax_category detail reason');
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
    credit_note: { view: VIEW, search: 'number' },
    approval: {
        view: `${MONEY_VIEW} approve_money`, save: 'approve_money', search: 'kind reason',
        actions: {
            approve: manage('', (row, _v, _key, revision) => decide(row, null, revision), 'approve_money'),
            reject: manage('reason', (row, v, _key, revision) => decide(row, v.reason, revision), 'approve_money'),
        },
    },
    provider: {
        global: true, view: `${VIEW} configure_billing`, save: 'configure_billing', search: 'kind account_ref', edits: 'is_active',
        create: (body) => {
            const issuer = issuerFor(body.issuer).id, mode = body.mode ?? 'live';
            if (where('provider', 'issuer', issuer).some((row) => row.mode === mode && row.is_active)) refuse('already_exists', 'This issuer already has an active provider for this mode');
            return add('provider', { issuer, kind: text(body.kind, 'kind'), mode });
        },
        actions: {
            // The keys themselves are not kept.
            set_keys: step('provider.set_keys', 'api_key webhook_secret', (row) => ({ has_keys: true, account_ref: row.account_ref || `acct_${hex()}` }), 'configure_billing'),
        },
    },
    provider_event: { global: true, view: `${VIEW} configure_billing`, search: 'event_ref kind object_ref' },
    attempt: { view: MONEY_VIEW, search: 'provider_ref' },
    tax_exemption: {
        view: VIEW, save: 'manage_billing', search: 'region certificate_number',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const v = known(body, 'region reason certificate_number certificate_file starts_on expires_on');
            return once('tax_exemption.created', account, requestKey(body.idempotency_key), v, () => ({
                kind: 'tax_exemption', row: add('tax_exemption', { reason: '', ...v, region: text(v.region, 'region'), account: account.id }),
            }));
        },
        actions: {
            approve: step('tax_exemption.approve', 'reason', () => ({ status: 'approved', approved_by: me(), approved_at: now() })),
            reject: step('tax_exemption.reject', 'reason', () => ({ status: 'rejected' })),
        },
    },
    refund: { view: VIEW, search: 'reason provider_ref' },
    dispute: { view: VIEW, search: 'reason provider_ref' },
    payout: { global: true, view: VIEW, search: 'provider_ref trace_ref' },
    plan: {
        global: true, view: VIEW, save: 'manage_billing', search: 'slug name', edits: 'name description family tax_category is_public is_active metadata',
        create: (body) => {
            const issuer = issuerFor(body.issuer);
            if (where('plan', 'slug', text(body.slug, 'slug')).length) refuse('already_exists', 'That slug is taken');
            return add('plan', { ...known(body, 'slug family name description interval tax_category is_public is_active metadata'), name: text(body.name, 'name'), issuer: issuer.id });
        },
        actions: {
            add_price: step('plan.add_price', 'currency unit_amount starts_on', (row, v) => ({
                prices: [...row.prices, {
                    id: row.prices.length + 1, currency: text(v.currency, 'currency'), unit_amount: whole(v.unit_amount, 'unit_amount'),
                    starts_on: v.starts_on ?? today(),
                }],
            })),
        },
    },
    subscription: {
        view: VIEW, save: 'manage_billing', search: 'reference',
        create: (body) => {
            const account = accountFor(body, 'manage_billing');
            const v = known(body, 'plan quantity custom_unit_amount starts_on reference detail');
            return once('subscription.created', account, requestKey(body.idempotency_key), v, () => {
                const plan = planOf(v.plan);
                const starts_on = v.starts_on ?? today();
                return {
                    kind: 'subscription', row: add('subscription', {
                        ...v, plan: plan.id, account: account.id, currency: account.currency, starts_on, period_start: starts_on,
                        period_end: addDays(starts_on, plan.interval === 'year' ? 365 : 30),
                    }),
                };
            });
        },
        actions: {
            change: manage('plan quantity preview reason', (row, { preview, ...v }, key, revision) => preview
                ? { reply: previewOf(planChange(row, v)) }
                : once('subscription.change', get('account', row.account), key, [row.id, v], () => {
                    check(row, revision);
                    return { kind: 'subscription', row: changePlan(row, v), reason: v.reason };
                })),
            force_change: step('subscription.force_change', 'plan quantity reason', (row, v) => { changePlan(row, v, true); }),
            cancel_change: step('subscription.cancel_change', 'reason', () => ({ scheduled_change: null })),
            cancel: step('subscription.cancel', 'reason ends_on', (row, v) => ({ ends_on: v.ends_on ?? row.period_end, cancel_at_period_end: v.ends_on == null, end_reason: v.reason ?? '' })),
        },
    },
    notice: { view: VIEW, search: 'kind recipient' },
    accounting: {
        global: true, view: 'manage_billing configure_billing', save: 'configure_billing', search: 'company_name',
        edits: 'tax_mode clearing_account fee_account default_income_account deferred_account code_map closed_through',
        create: (body) => add('accounting', { issuer: issuerFor(body.issuer).id, kind: text(body.kind, 'kind'), mode: body.mode ?? 'live' }),
        actions: {
            connect: manage('return_url', (row, v, _key, revision) => { check(row, revision); return { reply: { redirect_url: v.return_url ?? null } }; }, 'configure_billing'),
            disconnect: step('accounting.disconnect', 'reason', () => ({ status: 'disconnected' }), 'configure_billing'),
        },
    },
    accounting_link: { global: true, view: VIEW, search: 'source_kind remote_ref' },
};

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
    bump(row, values);
    logEdit(name, row, 'updated', Object.keys(values));
    return row;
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
        const visible = db[name]!.filter((row) => (group == null || kind.global || groupOf(row) === group) && may(kind.view, groupOf(row)));
        const names = kind.view.split(' ');
        const somewhere = everywhere(names) || (!kind.global && (group == null
            ? context.members.some((row) => row.user === me() && holds(row.group, names)) : may(kind.view, group)));
        if (!somewhere) refuse(403, 'permission denied');
        // A filter that is not a stored field has no effect, as on the server.
        const stored = Object.fromEntries(Object.entries(params).filter(([key]) =>
            /^(start|size|sort|search|dr_\w+|download_format|filename)$/.test(key) || visible.some((row) => key !== 'group' && key.split('__')[0]! in row)));
        const search = (row: Row) => kind.search.split(' ').map((field) => row[field] ?? '').join(' ');
        const all = params.download_format != null;
        const found = context.listRows(visible, { size: 10, ...stored, ...(all ? { start: 0, size: visible.length } : {}) }, search, '-id');
        const graph = params.graph === 'default' ? 'full' : 'list';
        const rows = found.data.map((row: Row) => show(name, row, graph));
        return all ? context.exportRows(rows, params, name) : { ...found, data: rows, graph: params.graph ?? 'list' };
    }
    const row = db[name]!.find((found) => found.id === id) ?? refuse(404, `${name} not found`);
    if (method !== 'POST') {
        need(kind.view, groupOf(row));
        return { status: true, data: show(name, row), graph: 'default' };
    }
    const posted = Object.keys(body).filter((key) => !TRANSPORT.has(key));
    const action = posted.find((key) => kind.actions?.[key]);
    if (!action) {
        if (!kind.save) refuse(403, `UPDATE not allowed: ${name}`);
        need(kind.save!, groupOf(row));
        return { status: true, data: show(name, editRecord(name, row, body)), graph: 'default' };
    }
    const { perm, takes, run } = kind.actions![action]!;
    need(perm, groupOf(row));
    if (posted.length > 1) refuse('invalid_field', 'Send one action at a time, with no other fields');
    const { idempotency_key, expected_revision, ...v } = only(body[action], `idempotency_key expected_revision ${takes}`.trim());
    const done = run(row, v, requestKey(idempotency_key), whole(expected_revision, 'expected_revision'));
    return { status: true, data: 'reply' in done ? done.reply : show(name, done), graph: 'default' };
}

// ── What a customer sees and does ─────────────────────────────────────

const GONE = () => refuse('not_found', 'Not found');
const owned = (kind: string, uuid: unknown, permission: string) => {
    const accounts = mine(permission).map((row) => row.id);
    return db[kind]!.find((row) => row.uuid === uuid && accounts.includes(kind === 'account' ? row.id : row.account)) ?? GONE();
};
const CHANGES = 'change preview_change cancel_change cancel';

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
    if (name === 'invoices') return page('invoice', numbered());
    if (name === 'subscriptions') return page('subscription', of('subscription').filter((row) => row.status !== 'ended'));
    if (name === 'methods') return page('method', of('method').filter((row) => row.status !== 'removed'), { can_save: accounts.some(takesOnline) });
    if (name === 'invoice') {
        const invoice = owned('invoice', uuid, view);
        return { status: true, data: invoice.number ? show('invoice', invoice, 'one') : GONE(), graph: 'customer_detail' };
    }
    if (name === 'payment') {
        const attempt = owned('attempt', uuid, view);
        if (attempt.status === 'action_required' && (attempt.polls += 1) >= 2) {
            bump(attempt, { status: 'submitted' });
            bump(get('invoice', attempt.invoice), { pending_amount: attempt.amount });
        }
        return { status: true, data: customerPayment(attempt) };
    }
    if (name === 'covered') {
        // Plans that another account pays for a group this person belongs to.
        const covered = db.subscription!.filter((row) => row.beneficiary_group != null && (holds(row.beneficiary_group, [view])
            || accounts.some((account) => account.group === row.beneficiary_group || account.id === row.account)));
        const data = covered.map((row) => ({ plan: { name: get('plan', row.plan).name }, status: row.status, billed_to: 'Your parent organization' }));
        return { status: true, count: data.length, start: 0, size: 10, data };
    }
    if (name === 'overview') {
        const [account] = accounts;
        if (!account) return GONE();
        const open = numbered().filter((row) => row.account === account.id && row.state === 'issued');
        const plans = where('subscription', 'account', account.id).filter((row) => row.status !== 'ended');
        const next = plans.map((row) => show('subscription', row)).sort((a, b) => a.period_end.localeCompare(b.period_end))[0];
        return {
            status: true, data: {
                balance_amount: sum(open, 'balance_amount'), overdue_amount: sum(open.filter((row) => statusOf(row) === 'overdue'), 'balance_amount'),
                credit_amount: account.credit_amount, currency: account.currency,
                next_invoice: next ? { date: next.period_end, estimated_amount: next.unit_amount * next.quantity } : null,
                subscriptions: plans.map((row) => show('subscription', row, 'mine')),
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
        const { v, key } = read('return_url method amount');
        const attempt = once('payment.started', account, key, [invoice.id, v], () => {
            check(invoice, undefined, 'issued');
            if (!invoice.balance_amount) refuse('wrong_state', 'This invoice has no balance');
            const provider = providerOf(account) ?? refuse('not_supported', 'This invoice cannot be paid online');
            const amount = v.amount == null ? invoice.balance_amount : whole(v.amount, 'amount');
            if (!(amount > 0 && amount <= invoice.balance_amount)) refuse('over_limit', 'More than the invoice owes');
            const method = v.method == null ? null : owned('method', v.method, PAY).id;
            endAttempt(invoice);
            return {
                kind: 'attempt', data: { amount }, row: add('attempt', {
                    account: account.id, invoice: invoice.id, provider: provider.id, payment_method: method, amount, currency: account.currency,
                    provider_ref: `pi_${hex()}`, expires_at: now() + 1800,
                }),
            };
        });
        // Straight back to the page that asked: there is no provider here.
        return { payment: customerPayment(attempt), redirect_url: OPEN.includes(attempt.status) ? v.return_url ?? null : null };
    }
    if (name === 'use_credit') {
        const invoice = owned('invoice', uuid, PAY);
        const { v, key, revision } = read('amount');
        return show('invoice', useCredit(invoice, v, key, revision), 'one');
    }
    if (name === 'approve_charge') {
        const invoice = owned('invoice', uuid, PAY);
        read('');
        return show('invoice', bump(invoice, { autopay_state: 'approved' }), 'one');
    }
    if (name === 'save_method') {
        const { v } = read('account return_url');
        owned('account', v.account, PAY);
        return { redirect_url: v.return_url ?? null };
    }
    if (name === 'default_method' || name === 'remove_method') {
        const method = owned('method', uuid, PAY);
        read('');
        const account = get('account', method.account);
        if (name === 'default_method') bump(account, { default_payment_method: method.id });
        else {
            bump(method, { status: 'removed' });
            if (account.default_payment_method === method.id) bump(account, { default_payment_method: null });
        }
        return show('method', method, 'mine');
    }
    if (name === 'autopay') {
        const { v } = read('account enabled method max_amount consent_version');
        const account = owned('account', v.account, PAY);
        return show('account', bump(account, { autopay: v.enabled === true, autopay_max_amount: v.max_amount ?? null }), 'mine');
    }
    if (CHANGES.split(' ').includes(name)) {
        const row = owned('subscription', uuid, 'change_account_plan');
        const { v, key, revision } = read(name.includes('cancel') ? '' : 'plan quantity');
        if (name === 'preview_change') return previewOf(planChange(row, v));
        return show('subscription', once(`subscription.${name}`, get('account', row.account), key, [row.id, v], () => {
            check(row, revision);
            if (name === 'change') changePlan(row, v);
            else bump(row, name === 'cancel' ? { ends_on: row.period_end, cancel_at_period_end: true } : { scheduled_change: null });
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
    const at = <T>(days: number, run: () => T): T => { shift = days; try { return run(); } finally { shift = 0; } };
    const address = { line1: '200 Market Street', city: 'San Antonio', region: 'TX', postal_code: '78205', country: 'US' };

    const north = add('issuer', {
        slug: 'northwind', legal_name: 'Northwind Services LLC', email: 'billing@northwind.example', timezone: 'America/New_York', second_approval_amount: 500_000,
        address: { line1: '10 Harbor Way', city: 'Portland', region: 'ME', postal_code: '04101', country: 'US' },
        payment_instructions: 'Pay by bank transfer. Put the invoice number in the reference.', return_origins: ['https://portal.example.com'],
    });
    const sakura = add('issuer', { slug: 'sakura', legal_name: 'Sakura Trading KK', email: 'billing@sakura.example', timezone: 'Asia/Tokyo', currency: 'JPY', invoice_prefix: 'SK-' });

    const org = context.groups[0]!;
    const team = context.groups.find((group) => group.parent?.id === org.id)!;
    const accountFor = (values: Row) => at(-200, () => add('account', {
        issuer: north.id, currency: 'USD', email: 'accounts@acme.example', billing_address: address, ...values,
    }));
    const main = accountFor({ group: org.id, name: org.name, po_number: 'PO-1042', extra_emails: ['ap@acme.example'] });
    const branch = accountFor({ group: team.id, name: `${org.name} ${team.name}` });
    const trial = accountFor({ group: org.id, name: `${org.name} (test)`, mode: 'test' });
    const yen = accountFor({ group: org.id, name: `${org.name} Japan`, issuer: sakura.id, currency: 'JPY' });
    const person = accountFor({ user: 14, name: 'Showcase Operator', email: 'showcase.operator@nativemojo.com' });

    const draft = (account: Row, days: number, unit_amount: number, description: string, more: Row = {}) => at(days, () => createInvoice(account, {
        lines: [{ description, quantity: 1, unit_amount }], ...more,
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
    const taxed = draft(main, -2, 50_000, 'Door controller', { reference: 'ORDER-1009' });
    taxed.tax_bps = 825;
    price(taxed);
    at(-2, () => issue(taxed, {}, hex()));
    pay(main, -10, 25_000, [], { method_kind: 'check', reference: 'Check 2210' }); // account credit

    const bounced = bill(branch, -21, 36_000, 'Consulting');
    const returned = pay(branch, -15, 36_000, [bounced]);
    at(-3, () => returnPayment(returned, { reason: 'Not enough funds' }, hex()));
    const wrong = bill(branch, -25, 18_000, 'Wrong item');
    at(-22, () => creditInvoice(wrong, { reason: 'Sent back', customer_note: 'Thank you for returning it.' }, hex()));
    const partly = bill(branch, -18, 60_000, 'Cabling');
    at(-16, () => creditInvoice(partly, { reason: 'Shorter run than quoted', lines: [{ line: linesOf(partly)[0]!.id, amount: 15_000 }] }, hex()));
    pay(branch, -12, 5_000, [], { method_kind: 'goodwill', reference: '', reason: 'Late delivery' });

    bill(trial, -3, 1_000, 'Test order');
    pay(yen, -2, 200_000, [bill(yen, -4, 350_000, 'Import handling')]);
    bill(person, -5, 4_900, 'Personal plan');

    add('shipping_option', { issuer: north.id, slug: 'ground', name: 'Ground', currency: 'USD', amount: 1_500, free_over_amount: 200_000, min_days: 3, max_days: 6 });
    add('shipping_option', { issuer: north.id, slug: 'freight', name: 'Freight', speed: 'expedited', currency: 'USD', rule: 'quoted', min_days: 1, max_days: 2, regions: ['US'] });
    draft(main, -1, 24_900, 'Badge printer', {
        lines: [{ description: 'Badge printer', quantity: 2, unit_amount: 24_900 }, { kind: 'charge', description: 'Setup', quantity: 1.5, unit_amount: 9_000 }],
        discounts: [{ name: 'Loyal customer', percent_bps: 1000, reason: 'Agreed by phone' }], shipping: { option: 'ground' },
    });
    draft(main, -1, 73_000, 'Tax service is down').tax_fails = true;
    at(-60, () => createDiscount(branch, { name: 'Partner', percent_bps: 500, reason: 'Partner program' }, hex()));
    at(-7, () => createPending(branch, { description: 'Extra visit', unit_amount: 12_500, reason: 'Asked for on site' }, hex()));

    const provider = add('provider', { issuer: north.id, kind: 'fake', mode: 'live', has_keys: true, account_ref: `acct_${hex()}` });
    const card = add('method', { account: main.id, provider: provider.id, kind: 'card', brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2029 });
    const bank = add('method', { account: main.id, provider: provider.id, kind: 'bank', brand: 'First Bank', last4: '6789' });
    main.default_payment_method = card.id;
    const tried = (invoice: Row, status: string, more: Row = {}) => add('attempt', {
        account: main.id, invoice: invoice.id, provider: provider.id, payment_method: bank.id, amount: invoice.total_amount, currency: 'USD', status,
        provider_ref: `pi_${hex()}`, expires_at: now() + 1800, ...more,
    });
    tried(waiting, 'failed', { failure_code: 'declined', payment_method: card.id });
    tried(waiting, 'submitted');
    waiting.pending_amount = waiting.balance_amount; // processing
    add('provider_event', { provider: provider.id, event_ref: `evt_${hex()}`, kind: 'payment.updated', object_kind: 'payment', object_ref: db.attempt!.at(-1)!.provider_ref, status: 'done', error: '' });

    // A payment that came through the provider, with money left to refund.
    const online = pay(main, -35, 40_000, [], { method_kind: 'other', reference: '' });
    const payout = add('payout', { provider: provider.id, mode: 'live', amount: 38_810, currency: 'USD', status: 'paid', arrives_on: addDays(today(), -33), provider_ref: `po_${hex()}`, trace_ref: '091000012345678', items: [] });
    Object.assign(online, { method_kind: 'card', attempt: tried(paid, 'succeeded', { amount: 40_000 }).id, provider_ref: `pi_${hex()}`, fee_amount: 1_190, net_amount: 38_810, payout: payout.id });
    payout.items = [{ id: 1, kind: 'payment', payment_id: online.id, gross_amount: 40_000, fee_amount: 1_190, net_amount: 38_810 }];
    const back = { account: main.id, payment: online.id, currency: 'USD', reason: 'Ordered twice' };
    add('refund', { ...back, amount: 10_000, source: 'staff', status: 'succeeded', provider_ref: `re_${hex()}` });
    recountPayment(online);
    recountAccount(main);
    add('dispute', { ...back, amount: 5_000, fee_amount: 1_500, reason: 'not_recognized', status: 'won', provider_ref: `dp_${hex()}`, evidence_due_at: now() - 5 * DAY, opened_at: now() - 20 * DAY, closed_at: now() - 4 * DAY });

    const plan = (slug: string, name: string, unit_amount: number, interval = 'month') => add('plan', {
        issuer: north.id, slug, name, interval, family: 'support', prices: [{ id: 1, currency: 'USD', unit_amount, starts_on: '2026-01-01' }],
    });
    const basic = plan('basic', 'Basic', 9_900), pro = plan('pro', 'Pro', 14_900);
    plan('pro-year', 'Pro, yearly', 149_000, 'year');
    const started = addDays(today(), -12);
    const subscribed = { account: main.id, currency: 'USD', starts_on: addDays(started, -90), period_start: started, period_end: addDays(started, 30) };
    // Moves to the smaller plan when the period ends.
    changePlan(add('subscription', { ...subscribed, plan: pro.id, quantity: 2 }), { plan: basic.id });
    add('subscription', { ...subscribed, plan: basic.id, beneficiary_group: team.id });

    add('tax_exemption', { account: main.id, region: 'US-TX', reason: 'Resale', certificate_number: 'TX-88-1204', starts_on: '2026-01-01', expires_on: '2027-12-31' });
    add('notice', { account: main.id, invoice: waiting.id, kind: 'invoice', recipient: main.email });
    const books = add('accounting', { issuer: north.id, kind: 'quickbooks', mode: 'live', status: 'connected', company_name: 'Northwind Services', company_ref: '9130354', clearing_account: 'Undeposited Funds' });
    add('accounting_link', { connection: books.id, source_kind: 'invoice', source_id: paid.id, remote_kind: 'Invoice', remote_ref: '1187', status: 'sent', error: '', sent_at: now() - 30 * DAY });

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
            const shown = 'currency subtotal_amount discount_amount shipping_amount total_amount discounts shipping ship_to'.split(' ');
            const data = structuredClone({ ...Object.fromEntries(shown.map((key) => [key, invoice[key]])), lines: linesOf(invoice).map((line) => show('line', line, 'preview')) });
            db = before; // it saves nothing
            return { status: true, data };
        }
        if (!STAFF[name] || more.length || (rest != null && !/^\d+$/.test(rest))) refuse(404, 'Not found');
        return structuredClone(staff(name, rest == null ? null : Number(rest), method, body, params));
    } catch (error) {
        if (error instanceof Waiting) return structuredClone({ status: true, data: { approval: show('approval', error.approval, 'basic') } });
        db = before;
        if (error instanceof Refusal) return error.reply;
        throw error;
    }
}
