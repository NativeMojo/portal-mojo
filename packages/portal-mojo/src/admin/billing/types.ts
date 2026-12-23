// Staff billing records, field for field as django-mojo `mojo/apps/billing`
// sends them. A list answers with the `…Row` shape, one record and every write
// with the full one. The server does not send a field or a record with a `#`
// number yet: that task adds it.
import type {
    BillingAddress, BillingApproval, BillingDate, BillingMode, BillingTime, BillTo, InvoiceIssuer, LineKind, LineTax,
    PaymentMethodKind, PlanInterval, SubscriptionStatus,
} from '../../billing/types';

// ── Issuers: the companies that send invoices ─────────────────────────

export interface IssuerRef { id: number; slug: string; legal_name: string }

export interface IssuerRow extends IssuerRef {
    is_active: boolean;
    revision: number;
    created: BillingTime;
}

export interface Issuer extends IssuerRow {
    modified: BillingTime;
    address: BillingAddress;
    email: string;
    timezone: string;
    /** Only the default for new accounts. */
    currency: string;
    invoice_prefix: string;
    credit_prefix: string;
    terms_days: number;
    payment_instructions: string;
    /** At or above this amount someone else must approve. null: never. */
    second_approval_amount: number | null;
    return_origins: string[];
    tax_ids?: string[]; // #14832
    card_max_amount?: number | null; // #14833
    ach_hold_days?: number; // #14833
    /** Days that the draft of a plan waits before it issues itself. null: staff issue it. */
    auto_issue_days: number | null;
    customer_can_cancel: boolean;
    upgrade_when?: 'paid' | 'now'; // #14835
    change_timing?: 'now' | 'next_period'; // #14835
    /** An `https` address, or empty. */
    logo_url: string;
    /** `#` and six hex digits, or empty. */
    brand_color: string;
    /** Printed at the bottom of new bills, at most 1,000 characters. An issued bill keeps what it had. */
    footer: string;
    reminder_days?: number[]; // #14837
}

// ── Accounts: who pays ────────────────────────────────────────────────

/** An account inside an invoice or a payment. */
export interface BillingAccountRef {
    id: number;
    uuid: string;
    revision: number;
    issuer_id: number;
    /** One of the two is set. */
    group_id: number | null;
    user_id: number | null;
    name: string;
    email: string;
    currency: string;
    mode: BillingMode;
    /** null uses the issuer's. */
    terms_days: number | null;
    po_number: string;
    /** Money left over, to use on a later invoice. */
    credit_amount: number;
}

export interface BillingAccountRow extends BillingAccountRef { created: BillingTime }

export interface BillingAccount extends Omit<BillingAccountRow, 'issuer_id' | 'group_id' | 'user_id'> {
    modified: BillingTime;
    group: number | null;
    user: number | null;
    issuer: IssuerRef;
    extra_emails: string[];
    billing_address: BillingAddress;
    internal_notes: string;
    shipping_address: BillingAddress;
    default_payment_method: PaymentMethodRef | null;
    contact_name?: string; // #14832
    phone?: string; // #14832
    tax_ids?: string[]; // #14832
    /** Only the customer can turn it on. null: off. */
    autopay: { max_amount: number | null; starts_on: BillingDate } | null;
    on_hold?: boolean; // #14837
    hold_reason?: string; // #14837
}

// ── Invoices ──────────────────────────────────────────────────────────

export type InvoiceState = 'draft' | 'issued' | 'void';
/** What people see. Worked out for each reply: filter lists on `state`, `balance_amount` and `due_on`. */
export type InvoiceStatus =
    | 'draft' | 'open' | 'part_paid' | 'processing' | 'overdue' | 'paid' | 'credited' | 'written_off' | 'void';

interface InvoiceBase {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    mode: BillingMode;
    currency: string;
    state: InvoiceState;
    status: InvoiceStatus;
    /** Set when it is issued. */
    number: string | null;
    subtotal_amount: number;
    total_amount: number;
    /** Money received, from payments and credit. Worked out for each reply. */
    paid_amount: number;
    balance_amount: number;
    written_off_amount: number;
    issued_on: BillingDate | null;
    due_on: BillingDate | null;
    /** The project's own name for what was sold. Customers see it. */
    reference: string;
    po_number: string;
    discount_amount: number;
    shipping_amount: number;
    credited_amount: number;
    /** Money on its way from a provider. */
    pending_amount: number;
    tax_amount?: number; // #14832
    /** `pending`: issued, and the tax record is not confirmed yet. #14832 */
    tax_status?: 'none' | 'pending' | 'done' | 'failed';
    disputed?: boolean; // #14833
    /** The billing date of a bill for plans. null on any other. */
    recurring_on: BillingDate | null;
    /** `held`: too large to charge without the customer's yes. `failed`: no more tries. */
    autopay_state: '' | 'held' | 'approved' | 'failed';
}

export interface InvoiceRow extends InvoiceBase {
    account_id: number;
    issuer_id: number;
    account: BillingAccountRef;
}

export interface Invoice extends InvoiceBase {
    modified: BillingTime;
    account: BillingAccountRef;
    issuer: IssuerRef;
    bill_to: BillTo;
    issued_by_profile: InvoiceIssuer;
    customer_note: string;
    internal_notes: string;
    payment_instructions: string;
    lines: InvoiceLine[];
    allocations: PaymentAllocation[];
    ship_to: BillingAddress;
    discounts: DraftDiscount[];
    /** The shipping choice, with the price rule it had. Empty without shipping. */
    shipping: DraftShipping | Record<string, never>;
    credit_notes: CreditNoteRef[];
}

/** `net = list - discount - waived`. `waived_amount` is shipping that became free. */
export interface InvoiceLine {
    id: number;
    position: number;
    description: string;
    quantity: number;
    unit_amount: number;
    net_amount: number;
    /** A small copy from the project, such as a serial number. Customers see it. */
    detail: Record<string, unknown>;
    kind: LineKind;
    list_amount: number;
    discount_amount: number;
    waived_amount: number;
    discounts: { key: number; name: string; amount: number }[];
    tax_category: string;
    tax_amount?: number; // #14832
    taxes?: LineTax[]; // #14832
    zero_tax_reason?: string; // #14832
    subscription_id: number | null;
    period_start: BillingDate | null;
    /** The first day after the period. */
    period_end: BillingDate | null;
    /** Staff only. */
    accounting_code: string;
}

/** Money moved between a payment and an invoice. A negative amount was taken back. */
export interface PaymentAllocation {
    id: number;
    created: BillingTime;
    payment_id: number;
    invoice_id: number;
    amount: number;
    /** `credit`: money left over earlier. */
    kind: 'payment' | 'credit';
}

/** A discount as the invoice keeps it. `remove_discount` takes its `key`. */
export interface DraftDiscount {
    key: number;
    /** The standing discount it came from, or null when added by hand. */
    discount: number | null;
    name: string;
    percent_bps: number | null;
    fixed_amount: number | null;
    covers: LineKind[];
    reason: string;
    /** The plan it is for, and its dates. Only on the discount of one plan. */
    subscription?: number;
    starts_on?: BillingDate | null;
    ends_on?: BillingDate | null;
}

export interface DraftShipping {
    option: string;
    name: string;
    speed: 'standard' | 'expedited';
    description: string;
    rule: ShippingRule;
    amount: number;
    unit_amount: number;
    free_over_amount: number | null;
    min_days: number | null;
    max_days: number | null;
    tax_category: string;
    weight?: string;
    accounting_code: string;
}

/** What an invoice would cost: the reply of `previewInvoice`. Nothing is saved. */
export interface InvoicePreview {
    currency: string;
    subtotal_amount: number;
    discount_amount: number;
    shipping_amount: number;
    total_amount: number;
    ship_to: BillingAddress;
    discounts: DraftDiscount[];
    shipping: DraftShipping | Record<string, never>;
    lines: Omit<InvoiceLine, 'id' | 'subscription_id' | 'period_start' | 'period_end'>[];
}

// ── Payments and events ───────────────────────────────────────────────

interface PaymentBase {
    id: number;
    uuid: string;
    /** 2 on a new payment. */
    revision: number;
    created: BillingTime;
    /** `goodwill` is credit the business gives: nobody paid it. */
    method_kind: PaymentMethodKind;
    amount: number;
    unused_amount: number;
    currency: string;
    state: 'cleared' | 'returned';
    /** Staff only, for example a check number. */
    reference: string;
    received_on: BillingDate;
    /** The money may still come back until then: wait before shipping. */
    hold_until: BillingTime | null;
    attempt_id: number | null;
    provider_ref: string;
    returned_amount?: number; // #14833
    fee_amount?: number | null; // #14833
    net_amount?: number | null; // #14833
    payout_id?: number | null; // #14833
}

export interface PaymentRow extends PaymentBase { account_id: number; account: BillingAccountRef }

export interface Payment extends PaymentBase {
    modified: BillingTime;
    account: BillingAccountRef;
    allocations: PaymentAllocation[];
}

/** One line of the history. Never show it to customers. */
export interface BillingEventRow {
    id: number;
    uuid: string;
    created: BillingTime;
    issuer_id: number;
    account_id: number | null;
    invoice_id: number | null;
    payment_id: number | null;
    /** Such as `invoice.issued` or `payment.cleared`. */
    kind: string;
    user_id: number | null;
    reason: string;
    /** The person, or `API key <id>`. null when billing did it by itself. */
    actor_name: string | null;
}

export interface BillingEvent {
    id: number;
    uuid: string;
    created: BillingTime;
    modified: BillingTime;
    issuer: IssuerRef;
    account: number | null;
    invoice: number | null;
    payment: number | null;
    kind: string;
    user: number | null;
    /** How the caller signed in, and the API key when one was used. */
    actor: Record<string, unknown>;
    reason: string;
    data: Record<string, unknown>;
    /** When the project's own code heard of it. */
    sent_at: BillingTime | null;
    actor_name: string | null;
}

// ── Discounts, waiting charges, shipping, credit notes, approvals ──────

interface DiscountBase {
    id: number;
    revision: number;
    created: BillingTime;
    name: string;
    /** Hundredths of a percent: 1000 is 10%. One of the two is set. */
    percent_bps: number | null;
    fixed_amount: number | null;
    /** Empty covers items and subscriptions. */
    covers: LineKind[];
    starts_on: BillingDate | null;
    /** The last day it applies. */
    ends_on: BillingDate | null;
    next_invoice_only: boolean;
    used_on_id: number | null;
    reason: string;
    is_active: boolean;
    /** Only for this plan: percent, without `covers`. */
    subscription_id: number | null;
}
/** A discount an account keeps. New drafts copy it. */
export interface DiscountRow extends DiscountBase {
    account_id: number;
    account: BillingAccountRef;
}
export interface Discount extends DiscountBase { modified: BillingTime; account: BillingAccountRef }

interface PendingItemBase {
    id: number;
    revision: number;
    created: BillingTime;
    description: string;
    quantity: number;
    unit_amount: number;
    tax_category: string;
    reason: string;
    /** The invoice line it became. */
    line_id: number | null;
    is_active: boolean;
    accounting_code: string;
}
/** A charge that waits for the next invoice made with `include_pending`, or for the next bill of a plan. */
export interface PendingItemRow extends PendingItemBase {
    account_id: number;
    account: BillingAccountRef;
}
export interface PendingItem extends PendingItemBase {
    modified: BillingTime;
    account: BillingAccountRef;
    detail: Record<string, unknown>;
}

export type ShippingRule = 'flat' | 'quantity' | 'weight' | 'quoted';
interface ShippingOptionBase {
    id: number;
    revision: number;
    created: BillingTime;
    slug: string;
    name: string;
    speed: 'standard' | 'expedited';
    currency: string;
    rule: ShippingRule;
    amount: number;
    /** For each item or unit of weight, under those two rules. */
    unit_amount: number;
    free_over_amount: number | null;
    min_days: number | null;
    max_days: number | null;
    /** `US` or `US-CA`. Empty: everywhere. */
    regions: string[];
    is_active: boolean;
    accounting_code: string;
}
export interface ShippingOptionRow extends ShippingOptionBase { issuer_id: number }
export interface ShippingOption extends ShippingOptionBase {
    modified: BillingTime;
    issuer: IssuerRef;
    description: string;
    tax_category: string;
}

/** A credit note inside an invoice. */
export interface CreditNoteRef {
    id: number;
    uuid: string;
    account_id: number;
    invoice_id: number;
    mode: BillingMode;
    currency: string;
    number: string;
    total_amount: number;
    issued_on: BillingDate;
}
export interface CreditNoteRow extends CreditNoteRef {
    created: BillingTime;
    reason: string;
    account: BillingAccountRef;
}
/** The only way to reduce an issued invoice. */
export interface CreditNote extends Omit<CreditNoteRow, 'account'> {
    modified: BillingTime;
    issuer: IssuerRef;
    customer_note: string;
    lines: { id: number; invoice_line_id: number; net_amount: number }[];
}

/** Whoever asked can never approve it. */
export interface ApprovalRow extends BillingApproval {
    created: BillingTime;
    reason: string;
    decided_by_id: number | null;
    decided_at: BillingTime | null;
    /** No more than the name: whoever approves may not read accounts. */
    account: Pick<BillingAccountRef, 'id' | 'uuid' | 'name'> | null;
    invoice_number: string | null;
    /** The person, or `API key <id>`. null when nobody decided yet. */
    requested_by_name: string | null;
    decided_by_name: string | null;
}
export interface Approval extends Omit<ApprovalRow, 'issuer_id' | 'account'> {
    modified: BillingTime;
    issuer: IssuerRef;
    /** What was asked, as it was typed. */
    values: Record<string, unknown>;
    requested_actor: Record<string, unknown>;
    decided_actor: Record<string, unknown>;
    decision_reason: string;
    /** Why it is `failed`. */
    error: string;
    /** The record it made or changed. */
    result_id: number | null;
}

// ── Online payment ────────────────────────────────────────────────────

/** A saved card or bank account. Never the number. */
export interface PaymentMethodRef {
    id: number;
    uuid: string;
    kind: 'card' | 'bank' | 'other';
    brand: string;
    last4: string;
    exp_month: number | null;
    exp_year: number | null;
    status: 'active' | 'needs_action' | 'removed';
}

export type AttemptStatus =
    | 'created' | 'action_required' | 'submitted' | 'unknown' | 'held' | 'succeeded' | 'failed' | 'canceled';
/** One try at paying. A `Payment` exists only once the money arrived. */
export interface PaymentAttemptRow {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    account_id: number;
    invoice_id: number;
    provider_id: number;
    amount: number;
    currency: string;
    status: AttemptStatus;
    provider_ref: string;
    /** `action_required`: the bank wants the customer, so nothing was charged without them. */
    failure_code: '' | 'declined' | 'insufficient_funds' | 'expired_card' | 'canceled' | 'other' | 'action_required';
    expires_at: BillingTime;
    /** When the server last asked the provider about it. */
    checked_at: BillingTime | null;
    account: BillingAccountRef;
    invoice_number: string | null;
    /** `autopay`: by itself. `guest`: through a link, without signing in. Empty: the customer. */
    source: '' | 'autopay' | 'guest';
}
export interface PaymentAttempt extends Omit<PaymentAttemptRow, 'account'> {
    modified: BillingTime;
    payment_method: PaymentMethodRef | null;
}

/** Keys are sent with `set_keys` and never come back. */
export interface BillingProviderRow {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    issuer_id: number;
    kind: string;
    mode: BillingMode;
    is_active: boolean;
    account_ref: string;
    has_keys: boolean;
}
export interface BillingProvider extends Omit<BillingProviderRow, 'issuer_id'> {
    modified: BillingTime;
    issuer: IssuerRef;
    capabilities: string[];
    webhook_path: string;
}

/** One message from a provider. Its body is not kept. */
export interface ProviderEventRow {
    id: number;
    created: BillingTime;
    provider_id: number;
    event_ref: string;
    kind: string;
    object_kind: string;
    object_ref: string;
    status: 'received' | 'done' | 'ignored' | 'held';
    error: string;
}
export interface ProviderEvent extends ProviderEventRow { modified: BillingTime }

// ── Records of later server tasks. Lists and single records look the same. ─

/** #14832 */
export interface TaxExemption {
    id: number;
    revision: number;
    created: BillingTime;
    modified: BillingTime;
    account_id: number;
    region: string;
    reason: string;
    certificate_number: string;
    certificate_file: number | null;
    starts_on: BillingDate | null;
    expires_on: BillingDate | null;
    status: 'pending' | 'approved' | 'rejected' | 'expired';
    approved_by: number | null;
    approved_at: BillingTime | null;
}

/** #14833. Money given back through the provider. */
export interface Refund {
    id: number;
    uuid: string;
    created: BillingTime;
    modified: BillingTime;
    account_id: number;
    payment_id: number;
    amount: number;
    currency: string;
    reason: string;
    source: 'staff' | 'provider';
    status: 'submitted' | 'succeeded' | 'failed' | 'unknown';
    provider_ref: string;
}

/** #14833 */
export interface Dispute {
    id: number;
    uuid: string;
    created: BillingTime;
    modified: BillingTime;
    account_id: number;
    payment_id: number;
    amount: number;
    fee_amount: number;
    currency: string;
    reason: string;
    status: 'open' | 'won' | 'lost';
    provider_ref: string;
    evidence_due_at: BillingTime | null;
    opened_at: BillingTime;
    closed_at: BillingTime | null;
}

/** #14833. One transfer from a provider to the business. */
export interface Payout {
    id: number;
    uuid: string;
    created: BillingTime;
    modified: BillingTime;
    provider_id: number;
    mode: BillingMode;
    amount: number;
    currency: string;
    status: 'pending' | 'paid' | 'failed';
    arrives_on: BillingDate;
    provider_ref: string;
    trace_ref: string;
    items: PayoutItem[];
}
export interface PayoutItem {
    id: number;
    kind: 'payment' | 'refund' | 'dispute' | 'fee' | 'adjustment';
    payment_id: number | null;
    gross_amount: number;
    fee_amount: number;
    net_amount: number;
}

// ── Plans ─────────────────────────────────────────────────────────────

/** A plan inside a subscription. */
export interface PlanRef {
    id: number;
    revision: number;
    issuer_id: number;
    slug: string;
    name: string;
    interval: PlanInterval;
    /** Billed on the 1st of each month. Otherwise from the day it started. */
    calendar_month: boolean;
    /** Off: no new subscriptions. Those that run go on. */
    is_active: boolean;
}
export interface BillingPlanRow extends PlanRef {
    created: BillingTime;
    /** What it costs today, once for each currency. */
    current_prices: { currency: string; unit_amount: number }[];
    accounting_code: string;
}
export interface BillingPlan extends BillingPlanRow {
    modified: BillingTime;
    issuer: IssuerRef;
    description: string;
    tax_category: string;
    /** The latest day first. `add_price` adds one. Of two for the same day the newer counts. */
    prices: PlanPrice[];
}

export interface PlanPrice {
    id: number;
    created: BillingTime;
    currency: string;
    unit_amount: number;
    /** Periods that start on or after this day cost this. */
    starts_on: BillingDate;
}

/** `period_end` and `ends_on` are the first day after. */
export interface SubscriptionRow {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    account_id: number;
    plan_id: number;
    quantity: number;
    state: 'pending' | 'active' | 'ended';
    /** `past_due`: active, with an overdue invoice. Worked out for each reply: filter lists on `state`. */
    status: SubscriptionStatus;
    reference: string;
    account: BillingAccountRef;
    plan: PlanRef;
    /** The full price of one today. null when the plan has none yet. */
    unit_amount: number | null;
    /** An agreed price, in place of the plan's. */
    custom_unit_amount: number | null;
    currency: string;
    starts_on: BillingDate;
    /** The last period that was billed. null before the first one. */
    period_start: BillingDate | null;
    period_end: BillingDate | null;
    bills_on: BillingDate | null;
    ends_on: BillingDate | null;
    scheduled_change?: ScheduledChange | null; // #14835
}
export interface Subscription extends SubscriptionRow {
    modified: BillingTime;
    detail: Record<string, unknown>;
    /** `uuid` of the invoice to pay before it starts. */
    pay_invoice: string | null;
}
/** #14835 */
export interface ScheduledChange {
    id: number;
    kind: 'upgrade' | 'downgrade' | 'interval' | 'forced';
    plan: PlanRef;
    quantity: number;
    effective_on: BillingDate;
    status: 'awaiting_payment' | 'scheduled';
    /** The invoice to pay before an upgrade starts. */
    invoice_id: number | null;
    expires_at: BillingTime | null;
}

/** What one account can choose from: `GET options?account=<id>`. Prices are in its currency. */
export interface BillingOptions {
    plans: { slug: string; name: string; interval: PlanInterval; calendar_month: boolean; unit_amount: number }[];
    shipping_options: { slug: string; name: string; rule: ShippingRule; amount: number; unit_amount: number }[];
}

/** The answer to `create_link`. The address cannot be read again. */
export interface PayLink { url: string; expires_at: BillingTime }

/** One email about billing. `unknown`: no known result, and never sent again by itself. */
export interface BillingNotice {
    id: number;
    created: BillingTime;
    kind: 'invoice' | 'receipt' | 'payment_failed';
    recipient: string;
    status: 'sent' | 'unknown';
    /** null when the result is unknown. Lists filter on this one. */
    sent_at: BillingTime | null;
    account_id: number;
    /** null when one payment paid several invoices, or none. */
    invoice_id: number | null;
    invoice_number: string | null;
    account: BillingAccountRef;
}

// ── Accounting ────────────────────────────────────────────────────────

/** An issuer's books in one accounting system. */
export interface AccountingConnectionRow {
    id: number;
    revision: number;
    issuer_id: number;
    /** `fake` is for trying it out, and only with `test`. */
    kind: string;
    mode: BillingMode;
    /** What was recorded on or after this day is sent. */
    starts_on: BillingDate;
    is_active: boolean;
    created: BillingTime;
}
export interface AccountingConnection extends Omit<AccountingConnectionRow, 'issuer_id'> {
    modified: BillingTime;
    issuer: IssuerRef;
    /** Documents that were not sent. `failed` needs a person. */
    queue: { waiting: number; unknown: number; failed: number };
}

/** The bill, credit or payment that a document is about. */
export interface AccountingEvent {
    id: number;
    uuid: string;
    created: BillingTime;
    /** Such as `invoice.issued` or `payment.cleared`. */
    kind: string;
    reason: string;
    account: BillingAccountRef;
    invoice: Omit<InvoiceRow, 'created' | 'account' | 'recurring_on' | 'autopay_state'> | null;
    payment: Omit<PaymentRow, 'created' | 'account'> | null;
}
/** One document at one connection. */
export interface AccountingLinkRow {
    id: number;
    created: BillingTime;
    connection_id: number;
    /** `unknown`: being sent, or no answer. `failed`: refused, `retry` sends it again. */
    status: 'unknown' | 'sent' | 'failed';
    remote_ref: string;
    error: string;
    /** The last try. */
    tried_at: BillingTime | null;
    event: AccountingEvent;
}
export interface AccountingLink extends AccountingLinkRow { modified: BillingTime }

/** A row of `GET accounting/summary`. Positive: the customer owes more. */
export interface AccountingTotal {
    kind: 'invoice' | 'void' | 'credit_note' | 'payment' | 'payment_return' | 'goodwill' | 'goodwill_return';
    currency: string;
    count: number;
    total_amount: number;
}
/** A row of `GET accounting/missing`: a line of a numbered invoice without a code. */
export interface MissingCode {
    /** The invoice's `id`. */
    invoice: number;
    number: string;
    /** The line's `id`. */
    line: number;
    kind: LineKind;
    description: string;
    net_amount: number;
    currency: string;
}
