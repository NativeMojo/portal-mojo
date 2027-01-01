// Staff billing records, field for field as django-mojo `mojo/apps/billing`
// sends them. A list answers with the `…Row` shape, one record and every write
// with the full one. The server does not send a field with a `#` number yet:
// that task adds it.
import type {
    BillingAddress, BillingApproval, BillingDate, BillingMode, BillingTime, BillTo, InvoiceIssuer, InvoiceTax, LineKind, MyTransfer,
    PaymentMethodKind, PlanInterval, RefundStatus, SubscriptionStatus, TaxId, ZeroTaxReason,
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
    /** The largest bill a card may pay, and a bank debit. null: no limit. 0: never. */
    card_max_amount: number | null;
    bank_debit_max_amount: number | null;
    /** The smallest bill a bank transfer may pay. null: not offered. */
    bank_transfer_min_amount: number | null;
    /** How long the money of a bank payment may still come back. */
    bank_hold_days: number;
    /** How long a bill waits for a bank transfer after its due date. */
    transfer_wait_days: number;
    /** Who works the tax out: nobody, `fixed` (`tax_rates`) or `stripe`. `fake` is for trying it out. */
    tax_provider: '' | 'fixed' | 'stripe' | 'fake';
    /** The business's own rates, for `fixed`. */
    tax_rates: TaxRate[];
    /** For a line without a category of its own. `stripe` needs one. */
    default_tax_category: string;
    /** Printed on bills. At most five. */
    tax_ids: TaxId[];
    /** Where goods are sent from. Empty: from `address`. */
    ships_from: BillingAddress;
    /** Printed when the customer accounts for the tax. */
    reverse_charge_note: string;
    /** For a country that wants its tax on the bill in its own currency too. */
    tax_exchange_rates: { country: string; from: string; to: string; rate: string }[];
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

/** One of the business's own tax rates. `region` is `US` or `US-TX`. */
export interface TaxRate {
    region: string;
    name: string;
    /** Text, such as `8.25`. */
    percent: string;
    /** Only for lines with this category. */
    category?: string;
    /** Needed when `percent` is 0. */
    zero_reason?: 'no_tax_here' | 'product_exempt' | 'zero_rated';
    /** A customer with a confirmed tax number pays none. */
    reverse_charge?: boolean;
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

export interface BillingAccountRow extends BillingAccountRef {
    created: BillingTime;
    /** Arrived by bank transfer and pays no bill. It is not credit. `unplaced=1` lists the accounts with some. */
    unplaced_amount: number;
}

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
    /** It starts with the letters of the country. */
    tax_number: string;
    /** Someone looked it up. A new number is not confirmed. */
    tax_number_confirmed: boolean;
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

/**
 * Empty: the business adds no tax. `needed`: not worked out yet. `waiting`: asked again by
 * itself. `held`: a person must correct something. An issued invoice is empty or `ready`.
 */
export type TaxStatus = '' | 'needed' | 'ready' | 'waiting' | 'held';
/** Why a draft is `waiting` (the first two) or `held`. */
export type TaxProblem =
    | 'no_answer' | 'not_set_up'
    | 'address_incomplete' | 'address_unknown' | 'place_mismatch' | 'category_missing' | 'category_unknown'
    | 'tax_number_invalid' | 'refused';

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
    tax_amount: number;
    tax_status: TaxStatus;
    /** A line has no tax because the business has no registration or rate there. */
    tax_warning: boolean;
    /** The customer's bank has an open dispute about a payment on it. */
    is_disputed: boolean;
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
    tax_problem: '' | TaxProblem;
    tax_provider: Issuer['tax_provider'];
    /** How the tax was worked out. `notes` are the sentences on the bill. */
    tax_facts: Record<string, unknown>;
    /** A row for each tax. Empty when nothing was taxed. */
    taxes: InvoiceTax[];
    /** The tax date. The day of issue when it was not given. */
    supplied_on: BillingDate | null;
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
    /** On top of `net_amount`. */
    tax_amount: number;
    taxable_amount: number;
    tax_name: string;
    /** Text without the sign, such as `8.25`. */
    tax_percent: string;
    zero_tax_reason: '' | ZeroTaxReason;
    /** The part of the bill it was worked out with: goods and services can go to two places. */
    tax_part: string;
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
    /** null when it could not be worked out: `tax_problem`. `total_amount` is before tax then. */
    tax_amount: number | null;
    total_amount: number;
    tax_status: TaxStatus;
    tax_problem: '' | TaxProblem;
    tax_warning: boolean;
    taxes: InvoiceTax[];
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
    /** Sent back by the business. */
    refunded_amount: number;
    /** Taken back by the customer's bank. */
    returned_amount: number;
    /** More went back than was left of it: a bill it paid needs a credit note. */
    shortfall_amount: number;
    currency: string;
    /** `returned`: the bank took it all back. A refunded one stays `cleared`. */
    state: 'cleared' | 'returned';
    /** Staff only, for example a check number. */
    reference: string;
    received_on: BillingDate;
    /** The money may still come back until then: wait before shipping. */
    hold_until: BillingTime | null;
    attempt_id: number | null;
    provider_ref: string;
}

export interface PaymentRow extends PaymentBase { account_id: number; account: BillingAccountRef }
/** A payment inside a refund or a dispute. */
export type PaymentRef = Omit<PaymentRow, 'created' | 'account'>;

export interface Payment extends PaymentBase {
    modified: BillingTime;
    account: BillingAccountRef;
    allocations: PaymentAllocation[];
    refunds: Omit<RefundRow, 'account'>[];
    disputes: Omit<DisputeRow, 'account'>[];
}

interface RefundBase {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    amount: number;
    currency: string;
    reason: string;
    /** `provider`: made on the provider's site. */
    source: 'staff' | 'provider';
    /** `created`: the provider did not confirm it yet. `action_required`: it needs the customer's bank details. */
    status: RefundStatus;
    provider_ref: string;
    failure_code: string;
}
/** Money sent back through the provider. The `refund` action of a payment makes one. */
export interface RefundRow extends RefundBase { account_id: number; payment_id: number; account: BillingAccountRef }
export interface Refund extends RefundBase { modified: BillingTime; account: BillingAccountRef; payment: PaymentRef }

interface DisputeBase {
    id: number;
    uuid: string;
    revision: number;
    created: BillingTime;
    provider_id: number;
    provider_ref: string;
    /** `return`: a bank payment that came back. Nobody can contest it. */
    kind: 'dispute' | 'return';
    amount: number;
    /** What the bank holds of it now. 0 when it only asks, and after `won`. */
    taken_amount: number;
    currency: string;
    /** What the bank said. */
    reason: string;
    status: 'open' | 'won' | 'lost';
    /** Answer on the provider's site before then. */
    due_at: BillingTime | null;
    opened_at: BillingTime;
    closed_at: BillingTime | null;
}
/** The customer's bank asks for a payment back, or took it back. */
export interface DisputeRow extends DisputeBase {
    account_id: number;
    /** null: the bank did not say which payment it was. `set_payment` does. */
    payment_id: number | null;
    account: BillingAccountRef;
}
export interface Dispute extends DisputeBase { modified: BillingTime; account: BillingAccountRef; payment: PaymentRef | null }

/** One transfer from the provider to the business's bank. Its `mode` is the provider's. */
export interface PayoutRow {
    id: number;
    uuid: string;
    created: BillingTime;
    provider_id: number;
    provider_ref: string;
    amount: number;
    currency: string;
    status: 'pending' | 'paid' | 'failed';
    arrives_on: BillingDate;
    /** Whether `items` add up to it. `waiting`: not known yet. `not_listed`: the provider does not say. */
    contents: 'waiting' | 'complete' | 'mismatch' | 'not_listed';
}
export interface Payout extends Omit<PayoutRow, 'provider_id'> {
    modified: BillingTime;
    provider: Pick<BillingProviderRow, 'id' | 'uuid' | 'revision' | 'issuer_id' | 'kind' | 'mode' | 'is_active'>;
    items: PayoutItem[];
}
/** `net = gross - fee`. Below zero it left the business. */
export interface PayoutItem {
    id: number;
    created: BillingTime;
    payout_id: number;
    provider_ref: string;
    kind: 'payment' | 'refund' | 'return' | 'fee' | 'other';
    payment_id: number | null;
    gross_amount: number;
    fee_amount: number;
    net_amount: number;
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
    tax_amount: number;
    /** With its tax. */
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
    lines: { id: number; invoice_line_id: number; net_amount: number; tax_amount: number }[];
}

/** Whoever asked can never approve it. */
export interface ApprovalRow extends BillingApproval {
    created: BillingTime;
    reason: string;
    decided_by_id: number | null;
    decided_at: BillingTime | null;
    /** No more than the name: whoever approves may not read accounts. */
    account: Pick<BillingAccountRef, 'id' | 'uuid' | 'name' | 'mode'> | null;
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
    failure_code:
        | '' | 'declined' | 'insufficient_funds' | 'expired_card' | 'method_unusable' | 'canceled' | 'other' | 'action_required';
    expires_at: BillingTime;
    /** When the server last asked the provider about it. */
    checked_at: BillingTime | null;
    account: BillingAccountRef;
    invoice_number: string | null;
    /** `autopay`: by itself. `guest`: through a link, without signing in. `staff`: `use_transfer`. Empty: the customer. */
    source: '' | 'autopay' | 'guest' | 'staff';
    /** The bank transfer it waits for, or null. */
    transfer: MyTransfer | null;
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
    /** For a provider's form on your own page. Not secret. */
    public_key: string;
    has_keys: boolean;
}
export interface BillingProvider extends Omit<BillingProviderRow, 'issuer_id'> {
    modified: BillingTime;
    issuer: IssuerRef;
    capabilities: string[];
    webhook_path: string;
    /** The daily check has read everything up to then. null before the first one. */
    checked_through: BillingTime | null;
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

// ── Tax ───────────────────────────────────────────────────────────────

/** An account that pays no tax in one place. It needs no approval, and `create` takes no request ID. */
export interface TaxExemptionRow {
    id: number;
    revision: number;
    created: BillingTime;
    account_id: number;
    /** `US` or `US-TX`. It cannot be changed. */
    region: string;
    reason: string;
    starts_on: BillingDate;
    /** The last day. null has no end. */
    expires_on: BillingDate | null;
    is_active: boolean;
    account: BillingAccountRef;
}
export interface TaxExemption extends Omit<TaxExemptionRow, 'account_id'> {
    modified: BillingTime;
    certificate_number: string;
    certificate_file_id: number | null;
}

/** One sale, or its correction, as the tax service was told of it. The business's own rates make none. */
export interface TaxRecordRow {
    id: number;
    created: BillingTime;
    invoice_id: number;
    /** Set on the correction of a credit note. */
    credit_note_id: number | null;
    provider_id: number;
    part: string;
    /** `reversal`: the tax was given back. */
    kind: 'sale' | 'reversal';
    reference: string;
    remote_ref: string;
    posted_at: BillingTime | null;
    /** `failed` needs a person: `retry`. */
    status: 'waiting' | 'recorded' | 'failed';
    error: string;
    tried_at: BillingTime | null;
    invoice: Omit<InvoiceRow, 'created' | 'account' | 'recurring_on' | 'autopay_state'>;
}
export interface TaxRecord extends TaxRecordRow { modified: BillingTime; calculation_ref: string }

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
    kind: 'invoice' | 'receipt' | 'payment_failed' | 'refund';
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

/** One time that someone opened an invoice. */
export interface InvoiceViewRow {
    id: number;
    created: BillingTime;
    invoice_id: number;
    /** `customer`: signed in. `link`: from an email, or passed on. `print`: the page to print from. */
    way: 'customer' | 'link' | 'print' | 'staff';
    /** The person, `API key <id>`, or the address of the link. null when nobody knows. */
    actor_name: string | null;
    user_id: number | null;
    /** How they signed in. Empty on a `link`. It keeps the id of someone who was erased. */
    actor: { credential_kind?: string; user_id?: number; api_key_id?: number; user_api_key_id?: number };
    /** The address the link was emailed to, or empty. */
    recipient: string;
    ip: string | null;
    /** The text that the browser sends about itself. */
    user_agent: string;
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

/** The bill, credit, payment or payout that a document is about. */
export interface AccountingEvent {
    id: number;
    uuid: string;
    created: BillingTime;
    /** Such as `invoice.issued` or `payment.cleared`. */
    kind: string;
    reason: string;
    /** null for a payout. */
    account: BillingAccountRef | null;
    invoice: Omit<InvoiceRow, 'created' | 'account' | 'recurring_on' | 'autopay_state'> | null;
    payment: PaymentRef | null;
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

/** A row of `GET accounting/summary`. Positive: customers owe more. A `payout` is money to the business's bank. */
export interface AccountingTotal {
    kind:
        | 'invoice' | 'void' | 'credit_note' | 'payment' | 'payment_return' | 'payment_return_reversed'
        | 'refund' | 'refund_failed' | 'goodwill' | 'goodwill_return' | 'payout';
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
