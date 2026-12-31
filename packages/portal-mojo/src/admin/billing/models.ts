import { defineModel, mojoCall, type ModelActionDef, type Params } from '../../client/runtime';
import { requireRow, type BillingModel } from '../../billing/request';
import type {
    AccountingConnection, AccountingConnectionRow, AccountingLink, AccountingLinkRow, Approval, ApprovalRow, BillingAccount,
    BillingAccountRow, BillingEvent, BillingEventRow, BillingNotice, BillingPlan, BillingPlanRow, BillingProvider, BillingProviderRow,
    CreditNote, CreditNoteRow, Discount, DiscountRow, Dispute, DisputeRow, Invoice, InvoicePreview, InvoiceRow, InvoiceViewRow, Issuer, IssuerRow,
    Payment, PaymentAttempt, PaymentAttemptRow, PaymentRow, Payout, PayoutItem, PayoutRow, PendingItem, PendingItemRow, ProviderEvent,
    ProviderEventRow, Refund, RefundRow, ShippingOption, ShippingOptionRow, Subscription, SubscriptionRow, TaxExemption,
    TaxExemptionRow, TaxRecord, TaxRecordRow,
} from './types';

// An account's records take a permission held on its group, so these are bare
// names and the pages also work inside one business's portal. In global Admin
// there is no active group, so the same names check the person only.
const VIEW = ['view_billing', 'manage_billing'];
const VIEW_MONEY = [...VIEW, 'record_payments'];
const MANAGE = ['manage_billing'];
const RECORD = ['record_payments'];
const REFUND = ['refund_payments'];
const VIEW_PAID = [...VIEW_MONEY, ...REFUND];
const APPROVE = ['approve_money'];
// Business-wide records are not for a member of one group.
const SYS_VIEW = ['sys.view_billing', 'sys.manage_billing'];
const SYS_MANAGE = ['sys.manage_billing'];
const SYS_CONFIGURE = ['sys.configure_billing'];

// Worked out for each reply, so the server cannot filter or sort on them.
const without = (...shown: string[]) => (params: Params): Params => Object.fromEntries(Object.entries(params).filter(([key, value]) =>
    !shown.includes(key.split('__')[0]!) && !(key === 'sort' && shown.includes(String(value).replace('-', '')))));
const dropShown = without('status', 'paid_amount');

interface BillingConfig {
    view: string[];
    manage?: string[];
    actions?: Record<string, ModelActionDef>;
    normalizeListParams?: (params: Params) => Params;
}

function billingModel<Row extends { id: number }, Full extends { id: number } = Row>(name: string, config: BillingConfig) {
    const { view, manage, actions, normalizeListParams } = config;
    return defineModel<Row>({
        name: `billing-${name}`,
        endpoint: `/api/billing/${name}`,
        permissions: { view, ...(manage ? { manage } : {}) },
        actions,
        normalizeListParams,
        sanitizeRow: requireRow,
    }) as BillingModel<Row, Full>;
}

/** Actions that answer with their record. */
const rows = (permissions: string[], ...names: string[]) =>
    Object.fromEntries(names.map((name): [string, ModelActionDef] => [name, { permissions }]));

export const IssuerModel = billingModel<IssuerRow, Issuer>('issuer', {
    view: [...SYS_VIEW, ...SYS_CONFIGURE], manage: SYS_CONFIGURE,
});

export const BillingAccountModel = billingModel<BillingAccountRow, BillingAccount>('account', {
    view: VIEW_MONEY, manage: MANAGE,
    actions: {
        ...rows(MANAGE, 'stop_autopay', 'confirm_tax_number'),
        ...rows(MANAGE, 'hold', 'release_hold'), // #14837
    },
});

export const InvoiceModel = billingModel<InvoiceRow, Invoice>('invoice', {
    view: VIEW_MONEY, manage: MANAGE,
    actions: {
        ...rows(MANAGE, 'issue', 'void', 'write_off', 'use_credit'),
        ...rows(MANAGE, 'add_line', 'remove_line', 'add_discount', 'remove_discount', 'set_shipping'),
        // Answers with the invoice. The note itself is in `credit_notes`.
        ...rows(MANAGE, 'credit'),
        // A void bill of a plan: answers with the new draft, not with this invoice.
        ...rows(MANAGE, 'rebill'),
        ...rows(MANAGE, 'send', 'revoke_links', 'use_transfer'),
        // Takes no request ID: `useAction('calculate_tax')` with `payload: true`, then `invalidateBilling`.
        ...rows(MANAGE, 'calculate_tax'),
        // `url` and `expires_at`. The address cannot be shown again.
        create_link: { permissions: MANAGE, response: 'payload' },
    },
    normalizeListParams: dropShown,
});

export const PaymentModel = billingModel<PaymentRow, Payment>('payment', {
    view: VIEW_PAID, manage: RECORD,
    actions: {
        ...rows(RECORD, 'return_payment'),
        ...rows(REFUND, 'refund'),
    },
});
/** Made by `refund` of a payment. */
export const RefundModel = billingModel<RefundRow, Refund>('refund', { view: VIEW_PAID });
/** `set_payment` says which payment a returned bank transfer had paid. */
export const DisputeModel = billingModel<DisputeRow, Dispute>('dispute', { view: VIEW_PAID, actions: rows(RECORD, 'set_payment') });
export const PayoutModel = billingModel<PayoutRow, Payout>('payout', { view: SYS_VIEW });
export const PayoutItemModel = billingModel<PayoutItem>('payout_item', { view: SYS_VIEW });

export const BillingEventModel = billingModel<BillingEventRow, BillingEvent>('event', { view: VIEW });
export const InvoiceViewModel = billingModel<InvoiceViewRow>('invoice_view', { view: VIEW });

export const DiscountModel = billingModel<DiscountRow, Discount>('discount', {
    view: VIEW, manage: MANAGE, actions: rows(MANAGE, 'end'),
});
export const PendingItemModel = billingModel<PendingItemRow, PendingItem>('pending_item', {
    view: VIEW, manage: MANAGE, actions: rows(MANAGE, 'remove'),
});
export const ShippingOptionModel = billingModel<ShippingOptionRow, ShippingOption>('shipping_option', {
    view: SYS_VIEW, manage: SYS_MANAGE,
});
export const CreditNoteModel = billingModel<CreditNoteRow, CreditNote>('credit_note', { view: VIEW });
/** Whoever asked can never approve. Filter lists on `state`, not `status`. */
export const ApprovalModel = billingModel<ApprovalRow, Approval>('approval', {
    view: [...VIEW_PAID, ...APPROVE], manage: APPROVE, actions: rows(APPROVE, 'approve', 'reject'),
    normalizeListParams: dropShown,
});

export const PaymentAttemptModel = billingModel<PaymentAttemptRow, PaymentAttempt>('attempt', { view: VIEW_MONEY });
export const BillingProviderModel = billingModel<BillingProviderRow, BillingProvider>('provider', {
    view: [...SYS_VIEW, ...SYS_CONFIGURE], manage: SYS_CONFIGURE, actions: rows(SYS_CONFIGURE, 'set_keys'),
});
export const ProviderEventModel = billingModel<ProviderEventRow, ProviderEvent>('provider_event', {
    view: [...SYS_VIEW, ...SYS_CONFIGURE],
});

/** `create` takes no request ID: `useSave`, then `invalidateBilling`. An edit takes the revision. */
export const TaxExemptionModel = billingModel<TaxExemptionRow, TaxExemption>('tax_exemption', { view: VIEW, manage: MANAGE });
/** `retry` takes no request ID: see `AccountingLinkModel`. */
export const TaxRecordModel = billingModel<TaxRecordRow, TaxRecord>('tax_record', {
    view: VIEW, actions: rows(MANAGE, 'retry'),
});

export const BillingPlanModel = billingModel<BillingPlanRow, BillingPlan>('plan', {
    view: SYS_VIEW, manage: SYS_MANAGE, actions: rows(SYS_MANAGE, 'add_price'),
});
/** Filter lists on `state`, not `status`. */
export const SubscriptionModel = billingModel<SubscriptionRow, Subscription>('subscription', {
    view: VIEW, manage: MANAGE,
    actions: {
        ...rows(MANAGE, 'cancel', 'undo_cancel'),
        ...rows(MANAGE, 'change', 'force_change', 'cancel_change'), // #14835
        /** Sent as `change` with `preview: true`, which `useBillingAction` adds. It answers with the cost and changes nothing. */
        preview_change: { key: 'change', permissions: MANAGE, response: 'payload' }, // #14835
    },
    normalizeListParams: dropShown,
});

/** Filter lists on `sent_at__isnull`, not `status`. `kind` cannot be filtered either. */
export const BillingNoticeModel = billingModel<BillingNotice>('notice', { view: VIEW, normalizeListParams: without('status', 'kind') });

export const AccountingConnectionModel = billingModel<AccountingConnectionRow, AccountingConnection>('accounting', {
    view: [...SYS_VIEW, ...SYS_CONFIGURE], manage: SYS_CONFIGURE,
});
/** `retry` takes no request ID: `useAction('retry')` with `payload: true`, then `invalidateBilling`. */
export const AccountingLinkModel = billingModel<AccountingLinkRow, AccountingLink>('accounting_link', {
    view: SYS_VIEW, manage: SYS_MANAGE, actions: rows(SYS_MANAGE, 'retry'),
});

/**
 * What an invoice would cost. Takes the same body as a new invoice, saves
 * nothing and needs no request ID.
 */
export async function previewInvoice(body: Record<string, unknown>): Promise<InvoicePreview> {
    const { data } = await mojoCall('/api/billing/preview', { method: 'POST', body, unscoped: true });
    return data as InvoicePreview;
}
