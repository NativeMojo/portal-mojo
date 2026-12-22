// Staff billing records, field for field as django-mojo `mojo/apps/billing`
// sends them. A list answers with the `…Row` shape, one record and every write
// with the full one. A field with a `#` number is sent once that server task is
// live; a whole record with one does not exist before it.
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
    /** At or above this amount someone else must approve. null: never. #14830 */
    second_approval_amount?: number | null;
    return_origins?: string[]; // #14831
    trading_name?: string; // #14832
    phone?: string; // #14832
    logo?: string | null; // #14832
    footer?: string; // #14832
    tax_ids?: string[]; // #14832
    card_max_amount?: number | null; // #14833
    ach_hold_days?: number; // #14833
    autopay_max_amount?: number | null; // #14834
    upgrade_when?: 'paid' | 'now'; // #14834
    change_timing?: 'now' | 'next_period'; // #14834
    reminder_days?: number[]; // #14834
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
    shipping_address?: BillingAddress; // #14830
    default_payment_method?: PaymentMethodRef | null; // #14831
    contact_name?: string; // #14832
    phone?: string; // #14832
    tax_ids?: string[]; // #14832
    status?: 'active' | 'closed'; // #14834
    on_hold?: boolean; // #14834
    hold_reason?: string; // #14834
    customer_can_change_plan?: boolean; // #14834
    customer_can_cancel?: boolean; // #14834
    autopay?: boolean; // #14834
    autopay_max_amount?: number | null; // #14834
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
    discount_amount?: number; // #14830
    shipping_amount?: number; // #14830
    credited_amount?: number; // #14830
    /** Money on its way from a provider. #14831 */
    pending_amount?: number;
    tax_amount?: number; // #14832
    /** `pending`: issued, and the tax record is not confirmed yet. #14832 */
    tax_status?: 'none' | 'pending' | 'done' | 'failed';
    disputed?: boolean; // #14833
    kind?: 'purchase' | 'recurring' | 'change'; // #14834
    period_start?: BillingDate | null; // #14834
    period_end?: BillingDate | null; // #14834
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
    ship_to?: BillingAddress; // #14830
    discounts?: DraftDiscount[]; // #14830
    /** The shipping choice, with the price rule it had. Empty without shipping. #14830 */
    shipping?: DraftShipping | Record<string, never>;
    credit_notes?: CreditNoteRef[]; // #14830
    autopay_state?: 'allowed' | 'held' | 'approved' | 'blocked'; // #14834
    autopay_reason?: string; // #14834
    rebill_allowed?: boolean; // #14834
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
    kind?: LineKind; // #14830
    list_amount?: number; // #14830
    discount_amount?: number; // #14830
    waived_amount?: number; // #14830
    discounts?: { key: number; name: string; amount: number }[]; // #14830
    tax_category?: string; // #14830
    tax_amount?: number; // #14832
    taxes?: LineTax[]; // #14832
    zero_tax_reason?: string; // #14832
    period_start?: BillingDate | null; // #14834
    period_end?: BillingDate | null; // #14834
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

/** A discount as the invoice keeps it. `remove_discount` takes its `key`. #14830 */
export interface DraftDiscount {
    key: number;
    /** The standing discount it came from, or null when added by hand. */
    discount: number | null;
    name: string;
    percent_bps: number | null;
    fixed_amount: number | null;
    covers: LineKind[];
    reason: string;
}

/** #14830 */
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
}

/** What an invoice would cost: the reply of `previewInvoice`. Nothing is saved. #14830 */
export interface InvoicePreview {
    currency: string;
    subtotal_amount: number;
    discount_amount: number;
    shipping_amount: number;
    total_amount: number;
    ship_to: BillingAddress;
    discounts: DraftDiscount[];
    shipping: DraftShipping | Record<string, never>;
    lines: Omit<InvoiceLine, 'id'>[];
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
    attempt_id?: number | null; // #14831
    provider_ref?: string; // #14831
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
    /** #14831. When the project's own code heard of it. */
    sent_at?: BillingTime | null;
}

// ── #14830: discounts, waiting charges, shipping, credit notes, approvals ─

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
}
/** A discount an account keeps. New drafts copy it. */
export interface DiscountRow extends DiscountBase { account_id: number }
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
}
/** A charge that waits for the next invoice made with `include_pending`. */
export interface PendingItemRow extends PendingItemBase { account_id: number }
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
export interface CreditNoteRow extends CreditNoteRef { created: BillingTime; reason: string }
/** The only way to reduce an issued invoice. */
export interface CreditNote extends CreditNoteRow {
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
}
export interface Approval extends Omit<ApprovalRow, 'issuer_id'> {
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

// ── #14831: online payment ────────────────────────────────────────────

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
    failure_code: '' | 'declined' | 'insufficient_funds' | 'expired_card' | 'canceled' | 'other';
    expires_at: BillingTime;
    /** When the server last asked the provider about it. */
    checked_at: BillingTime | null;
}
export interface PaymentAttempt extends PaymentAttemptRow {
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

/** #14834. `add_price` never changes a price that is in use: it adds the next one. */
export interface BillingPlan {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    modified: BillingTime;
    issuer: IssuerRef;
    slug: string;
    family: string;
    name: string;
    description: string;
    interval: PlanInterval;
    tax_category: string;
    is_public: boolean;
    is_active: boolean;
    metadata: Record<string, unknown>;
    prices: { id: number; currency: string; unit_amount: number; starts_on: BillingDate }[];
}

/** #14834 */
export interface PlanRef { id: number; slug: string; name: string; interval: PlanInterval }
/** #14834 */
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
/** #14834 */
export interface Subscription {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    modified: BillingTime;
    account_id: number;
    plan: PlanRef;
    quantity: number;
    custom_unit_amount: number | null;
    unit_amount: number;
    currency: string;
    status: SubscriptionStatus;
    beneficiary_group: number | null;
    starts_on: BillingDate;
    period_start: BillingDate;
    period_end: BillingDate;
    ends_on: BillingDate | null;
    cancel_at_period_end: boolean;
    end_reason: string;
    reference: string;
    detail: Record<string, unknown>;
    scheduled_change: ScheduledChange | null;
}

/** #14836. One email about billing. `unknown` is never sent again by itself. */
export interface BillingNotice {
    id: number;
    created: BillingTime;
    modified: BillingTime;
    account_id: number;
    invoice_id: number | null;
    subscription_id: number | null;
    kind: string;
    recipient: string;
    due_on: BillingDate | null;
    status: 'queued' | 'sending' | 'sent' | 'failed' | 'unknown';
}

/** #14838 */
export interface AccountingConnection {
    id: number;
    revision: number;
    created: BillingTime;
    modified: BillingTime;
    issuer: IssuerRef;
    kind: 'quickbooks' | 'export';
    company_ref: string;
    company_name: string;
    mode: BillingMode;
    status: 'connected' | 'disconnected';
    tax_mode: string;
    clearing_account: string;
    fee_account: string;
    default_income_account: string;
    deferred_account: string;
    code_map: Record<string, string>;
    /** Nothing dated on or before this day is changed. */
    closed_through: BillingDate | null;
}

/** #14838. One record that was sent to accounting. */
export interface AccountingLink {
    id: number;
    created: BillingTime;
    modified: BillingTime;
    connection_id: number;
    source_kind: string;
    source_id: number;
    remote_kind: string;
    remote_ref: string;
    status: 'queued' | 'sent' | 'failed' | 'unknown' | 'needs_review';
    error: string;
    sent_at: BillingTime | null;
}
