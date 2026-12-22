// Billing shapes shared by the customer and staff pages, and everything a
// customer sees (`/api/billing/my/*`). Staff records are in ../admin/billing.
//
// `*_amount` is a whole number of the currency's smallest unit: format it with
// `money()`. A field with a `#` number is sent once that server task is live.

/** `YYYY-MM-DD`, a calendar day in the issuer's time zone. */
export type BillingDate = string;
/** Epoch seconds, or ISO text on a deployment that sends text. */
export type BillingTime = number | string;
export type BillingMode = 'live' | 'test';

/** `error_code` of a refused billing call. Read it with `billingErrorCode(error)`. */
export type BillingErrorCode =
    | 'invalid_field' | 'idempotency_key_required' | 'not_found' | 'record_changed'
    | 'idempotency_conflict' | 'wrong_state' | 'already_exists' | 'over_limit'
    | 'own_request' // #14830
    | 'not_supported' | 'payment_in_progress' | 'payment_refused' | 'provider_unavailable' // #14831
    | 'tax_unavailable' | 'address_incomplete' // #14832
    | 'dispute_open' // #14833
    | 'hold_active'; // #14837

export interface BillingAddress {
    line1?: string;
    line2?: string;
    city?: string;
    region?: string;
    postal_code?: string;
    /** Two letters, such as `US`. */
    country?: string;
}

/** Who an invoice is for, frozen when it was issued. Empty on a draft. */
export interface BillTo { name?: string; address?: BillingAddress; email?: string }
/** Who sent an invoice, frozen when it was issued. Empty on a draft. */
export interface InvoiceIssuer {
    name?: string;
    address?: BillingAddress;
    email?: string;
    timezone?: string;
    tax_ids?: string[]; // #14832
    /** Empty when it has none. Also on invoices from before these two existed. */
    logo_url?: string; // #14836
    brand_color?: string; // #14836
}

export type LineKind = 'item' | 'subscription' | 'charge' | 'shipping';
export type PaymentMethodKind = 'bank' | 'check' | 'cash' | 'other' | 'goodwill' | 'card';
export type SubscriptionStatus = 'pending' | 'active' | 'past_due' | 'ended';
export type PlanInterval = 'month' | 'year';
/** One tax on one line. #14832 */
export interface LineTax { name: string; rate: string; amount: number }

export type ApprovalKind =
    | 'manual_payment' | 'goodwill' | 'payment_return' | 'credit_note' | 'discount' | 'pending_item'
    | 'invoice_issue' | 'limit_change'
    | 'refund' // #14833
    | 'forced_change'; // #14835
/** #14830. A write that waits for a second person. `approve` on the `approval` model does the work. */
export interface BillingApproval {
    id: number;
    revision: number;
    status: 'waiting' | 'approved' | 'rejected' | 'failed' | 'expired';
    kind: ApprovalKind;
    issuer_id: number;
    /** null only for `limit_change`. */
    account_id: number | null;
    invoice_id: number | null;
    payment_id: number | null;
    /** null when it has no amount, as for a percent discount and a `limit_change`. */
    amount: number | null;
    currency: string;
    expires_at: BillingTime;
    /** This person can never approve it. */
    requested_by_id: number | null;
}

// ── What a customer sees ──────────────────────────────────────────────

/** `closed`: nothing more to pay, but it was not fully paid. */
export type MyInvoiceStatus =
    | 'open' | 'part_paid' | 'processing' | 'overdue' | 'paid' | 'credited' | 'closed' | 'void';

export interface MyAccount {
    uuid: string;
    name: string;
    mode: BillingMode;
    currency: string;
    credit_amount: number;
    /** What this person may do on this account. #14834 */
    can?: { pay: boolean; cancel: boolean };
    /** null on a person's own account. #14834 */
    group?: number | null;
}

/** An invoice in a list. A `test` one is not a real bill: mark it clearly. */
export interface MyInvoiceRow {
    uuid: string;
    number: string;
    status: MyInvoiceStatus;
    mode: BillingMode;
    currency: string;
    total_amount: number;
    balance_amount: number;
    issued_on: BillingDate;
    due_on: BillingDate;
    revision: number;
    disputed?: boolean; // #14833
    /** An automatic charge waits for this person: `approve_charge`. #14834 */
    needs_approval?: boolean;
    /** The day it is charged by itself, or null. #14834 */
    charge_on?: BillingDate | null;
}

export interface MyInvoiceLine {
    description: string;
    quantity: number;
    unit_amount: number;
    net_amount: number;
    detail: Record<string, unknown>;
    kind?: LineKind; // #14830
    list_amount?: number; // #14830
    discount_amount?: number; // #14830
    waived_amount?: number; // #14830
    tax_amount?: number; // #14832
    taxes?: LineTax[]; // #14832
    zero_tax_reason?: string; // #14832
    period_start?: BillingDate | null; // #14834
    /** The first day after the period. */
    period_end?: BillingDate | null; // #14834
}

/** What one payment covers on one invoice. A returned payment is not listed. */
export interface MyInvoicePayment {
    uuid: string;
    status: 'cleared';
    amount: number;
    currency: string;
    method_kind: PaymentMethodKind;
    received_on: BillingDate;
}

export interface MyCreditNote {
    number: string;
    issued_on: BillingDate;
    total_amount: number;
    customer_note: string;
}

/** One invoice or receipt. */
export interface MyInvoice extends MyInvoiceRow {
    subtotal_amount: number;
    paid_amount: number;
    po_number: string;
    reference: string;
    bill_to: BillTo;
    issuer: InvoiceIssuer;
    customer_note: string;
    payment_instructions: string;
    lines: MyInvoiceLine[];
    payments: MyInvoicePayment[];
    discount_amount?: number; // #14830
    shipping_amount?: number; // #14830
    credited_amount?: number; // #14830
    ship_to?: BillingAddress; // #14830
    shipping_name?: string; // #14830
    credit_notes?: MyCreditNote[]; // #14830
    can_pay_online?: boolean; // #14831
    tax_amount?: number; // #14832
    tax_notes?: string[]; // #14832
    /** The account's `uuid`. #14834 */
    account?: string;
}

/** #14831. `pending`: the money is on its way, for example a bank debit. */
export type MyPaymentStatus = 'waiting' | 'pending' | 'cleared' | 'failed' | 'canceled' | 'returned';
export interface MyPayment {
    uuid: string;
    status: MyPaymentStatus;
    amount: number;
    currency: string;
}
/** The `result` of `useMyBillingAction('pay')`. #14831 */
export interface MyPayResult {
    payment: MyPayment;
    /** Send the person here. null when nothing is left for them to do. */
    redirect_url: string | null;
}

/** #14831 */
export interface MyPaymentMethod {
    uuid: string;
    kind: 'card' | 'bank' | 'other';
    brand: string;
    last4: string;
    exp_month: number | null;
    exp_year: number | null;
    is_default: boolean;
    needs_action: boolean;
}
export interface MyPaymentMethods { rows: MyPaymentMethod[]; can_save: boolean }

/** #14834. The words to agree to before an automatic payment is turned on. */
export interface MyAutopay {
    enabled: boolean;
    /** A larger charge waits for the customer. null: no limit. */
    max_amount: number | null;
    /** Bills due from this day are charged. */
    starts_on: BillingDate | null;
    /** The default method, which is what is charged. */
    method: MyPaymentMethod | null;
    /** The current words, and their version, which is sent back with a yes. */
    text: string;
    version: string;
}

/** #14836. A page to print or share, and until when it opens. */
export interface MyPrintLink { url: string; expires_at: BillingTime }

/** #14834 */
export interface MyPlan { name: string; description: string; interval: PlanInterval }
/** #14834. `period_end` and `ends_on` are the first day after. */
export interface MySubscription {
    uuid: string;
    revision: number;
    plan: MyPlan;
    quantity: number;
    unit_amount: number;
    currency: string;
    status: SubscriptionStatus;
    reference: string;
    starts_on: BillingDate;
    /** The last period that was billed. null before the first one. */
    period_start: BillingDate | null;
    period_end: BillingDate | null;
    bills_on: BillingDate | null;
    ends_on: BillingDate | null;
    /** `uuid` of the invoice to pay before it starts. */
    pay_invoice: string | null;
    scheduled_change?: MyScheduledChange | null; // #14835
}
/** #14835 */
export interface MyScheduledChange {
    plan: MyPlan;
    quantity: number;
    effective_on: BillingDate;
    /** `uuid` of the invoice to pay before an upgrade starts. */
    invoice: string | null;
    expires_at: BillingTime | null;
}

/** #14834 */
export interface MyOverview {
    balance_amount: number;
    overdue_amount: number;
    credit_amount: number;
    currency: string;
    next_invoice: { date: BillingDate; estimated_amount: number } | null;
}

/** A plan that a parent organization pays for. #14834 */
export interface MyCoveredPlan { plan: { name: string }; status: SubscriptionStatus; billed_to: string }
