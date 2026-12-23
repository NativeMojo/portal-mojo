// Billing shapes shared by the customer and staff pages, and everything a
// customer sees (`/api/billing/my/*`). Staff records are in ../admin/billing.
//
// `*_amount` is a whole number of the currency's smallest unit: format it with
// `money()`. The server does not send a field with a `#` number yet: that task adds it.

/** `YYYY-MM-DD`, a calendar day in the issuer's time zone. */
export type BillingDate = string;
/** Epoch seconds, or ISO text on a deployment that sends text. */
export type BillingTime = number | string;
export type BillingMode = 'live' | 'test';

/** `error_code` of a refused billing call. Read it with `billingErrorCode(error)`. */
export type BillingErrorCode =
    | 'invalid_field' | 'idempotency_key_required' | 'not_found' | 'record_changed'
    | 'idempotency_conflict' | 'wrong_state' | 'already_exists' | 'over_limit'
    | 'own_request' | 'not_supported' | 'payment_in_progress' | 'payment_refused' | 'provider_unavailable'
    | 'tax_needed' | 'tax_problem' | 'tax_unavailable' | 'dispute_open'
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
export interface BillTo {
    name?: string;
    address?: BillingAddress;
    email?: string;
    /** Missing on an invoice from before it existed. */
    tax_number?: string;
}
/** A tax number of the business, such as `EIN` or `VAT number`. */
export interface TaxId { name: string; value: string }
/** Who sent an invoice, frozen when it was issued. Empty on a draft. */
export interface InvoiceIssuer {
    name?: string;
    address?: BillingAddress;
    email?: string;
    timezone?: string;
    /** These four are empty when the business has none, and missing on an invoice from before they existed. */
    tax_ids?: TaxId[];
    logo_url?: string;
    brand_color?: string;
    /** Printed at the bottom. Plain text that can have several lines. */
    footer?: string;
}

export type LineKind = 'item' | 'subscription' | 'charge' | 'shipping';
export type PaymentMethodKind = 'bank' | 'check' | 'cash' | 'other' | 'goodwill' | 'card';
export type SubscriptionStatus = 'pending' | 'active' | 'past_due' | 'ended';
export type PlanInterval = 'month' | 'year';
/** Why a line has no tax. Empty when it has. */
export type ZeroTaxReason =
    | 'not_registered' | 'not_supported' | 'no_tax_here' | 'nontaxable' | 'product_exempt' | 'customer_exempt'
    | 'reverse_charge' | 'zero_rated' | 'too_small' | 'no_amount';
/** One tax of an invoice: all lines with this name and percent. */
export interface InvoiceTax {
    name: string;
    /** Text without the sign, such as `8.25`. */
    percent: string;
    /** What it was worked out from. */
    taxable_amount: number;
    amount: number;
}
export type RefundStatus = 'created' | 'submitted' | 'action_required' | 'succeeded' | 'failed';

export type ApprovalKind =
    | 'manual_payment' | 'goodwill' | 'payment_return' | 'credit_note' | 'discount' | 'pending_item'
    | 'invoice_issue' | 'limit_change'
    | 'refund'
    | 'forced_change'; // #14835
/** A write that waits for a second person. `approve` on the `approval` model does the work. */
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
    /** What this person may do on this account. */
    can: { pay: boolean; cancel: boolean };
    /** null on a person's own account. */
    group: number | null;
    /** The five below go on new bills. Only the business can change them. */
    billing_address: BillingAddress;
    shipping_address: BillingAddress;
    tax_number: string;
    /** The business looked the number up. Until then it changes no tax. */
    tax_number_confirmed: boolean;
    /** Where the customer pays no tax now: `US` or `US-TX`, until the last day. */
    tax_exemptions: { region: string; expires_on: BillingDate | null }[];
}

/** An invoice in a list. A `test` one is not a real bill: mark it clearly. */
export interface MyInvoiceRow {
    uuid: string;
    number: string;
    status: MyInvoiceStatus;
    mode: BillingMode;
    currency: string;
    tax_amount: number;
    total_amount: number;
    balance_amount: number;
    issued_on: BillingDate;
    due_on: BillingDate;
    revision: number;
    /** An automatic charge waits for this person: `approve_charge`. */
    needs_approval: boolean;
    /** The day it is charged by itself, or null. */
    charge_on: BillingDate | null;
}

export interface MyInvoiceLine {
    description: string;
    quantity: number;
    unit_amount: number;
    net_amount: number;
    detail: Record<string, unknown>;
    kind: LineKind;
    list_amount: number;
    discount_amount: number;
    waived_amount: number;
    tax_amount: number;
    tax_name: string;
    /** Text without the sign, such as `8.25`. It can be `0` on a line without tax. */
    tax_percent: string;
    /** Empty for `not_registered` and `not_supported`, which concern only the business. */
    zero_tax_reason: '' | Exclude<ZeroTaxReason, 'not_registered' | 'not_supported'>;
    period_start: BillingDate | null;
    /** The first day after the period. */
    period_end: BillingDate | null;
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
    /** With its tax. */
    total_amount: number;
    tax_amount: number;
    customer_note: string;
}

/** The bank transfer that a bill waits for. */
export interface MyTransfer {
    /** The provider's page that says where to send it. */
    url: string;
    waits_until: BillingDate;
    /** What has not arrived yet. */
    missing_amount: number;
}
/** Money sent back, of an online payment made for this bill. */
export interface MyRefund {
    amount: number;
    currency: string;
    status: RefundStatus;
    created: BillingTime;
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
    discount_amount: number;
    shipping_amount: number;
    credited_amount: number;
    ship_to: BillingAddress;
    shipping_name: string;
    credit_notes: MyCreditNote[];
    /** `pay_with` is not empty. */
    can_pay_online: boolean;
    /** What can pay the balance online now. A bank transfer is not a page: send `transfer: true`. */
    pay_with: ('card' | 'bank_debit' | 'bank_transfer')[];
    /** A row for each tax. Empty when nothing was taxed. */
    taxes: InvoiceTax[];
    /** Sentences that the law wants on the bill. */
    tax_notes: string[];
    /** null when it waits for no bank transfer. */
    transfer: MyTransfer | null;
    refunds: MyRefund[];
    /** The customer's bank has an open dispute about a payment on it. */
    is_disputed: boolean;
    /** The account's `uuid`. */
    account: string;
}

/**
 * `pending`: the money is on its way, for example a bank debit. `awaiting_transfer`: the
 * customer chose a bank transfer and must send it. `returned`: the bank took it back.
 */
export type MyPaymentStatus = 'waiting' | 'awaiting_transfer' | 'pending' | 'cleared' | 'failed' | 'canceled' | 'returned';
export interface MyPayment {
    uuid: string;
    status: MyPaymentStatus;
    amount: number;
    currency: string;
    /** null unless it is `awaiting_transfer`. */
    transfer: MyTransfer | null;
}
/** The `result` of `useMyBillingAction('pay')`. */
export interface MyPayResult {
    payment: MyPayment;
    /** Send the person here. null with a `form`, with a bank transfer, and when nothing is left for them to do. */
    redirect_url: string | null;
    /** The provider's form for your own page, when `embedded: true` was sent. null otherwise. Do not keep the secret. */
    form: { provider: string; client_secret: string; public_key: string } | null;
}

export interface MyPaymentMethod {
    uuid: string;
    kind: 'card' | 'bank' | 'other';
    brand: string;
    last4: string;
    exp_month: number | null;
    exp_year: number | null;
    is_default: boolean;
    /** It cannot be charged until the customer adds it again. It can be removed. */
    needs_action: boolean;
}
export interface MyPaymentMethods { rows: MyPaymentMethod[]; can_save: boolean }

/** The words to agree to before an automatic payment is turned on. */
export interface MyAutopay {
    enabled: boolean;
    /** A larger charge waits for the customer. null: no limit. */
    max_amount: number | null;
    /** Bills due from this day are charged. */
    starts_on: BillingDate | null;
    /** The default method, which is what is charged. null when there is none that works. */
    method: MyPaymentMethod | null;
    /** The current words, and their version, which is sent back with a yes. */
    text: string;
    version: string;
}

/** A page to print, and until when it opens. */
export interface MyPrintLink { url: string; expires_at: BillingTime }

export interface MyPlan { name: string; description: string; interval: PlanInterval }
/** `period_end` and `ends_on` are the first day after. */
export interface MySubscription {
    uuid: string;
    revision: number;
    plan: MyPlan;
    quantity: number;
    /** The full price of one today. null when the plan has none yet. */
    unit_amount: number | null;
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

export interface MyOverview {
    balance_amount: number;
    overdue_amount: number;
    credit_amount: number;
    currency: string;
    /** `plus_tax`: tax may come on top of the estimate. */
    next_invoice: { date: BillingDate; estimated_amount: number; plus_tax: boolean } | null;
}
