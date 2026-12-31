import { money } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DetailView, StatusPanel, fmt, type Chip } from '../../ui';
import { openAccount } from './AccountDetail';
import { openInvoice } from './InvoiceDetail';
import { InvoiceModel, PaymentAttemptModel } from './models';
import { invoiceName } from './names';
import { Fact, RecordPending, TEST_CHIP, customerName, statusChip } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { AttemptStatus, PaymentAttempt, PaymentMethodRef } from './types';

export const openAttempt = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <AttemptDetail id={id} close={() => close(null)} />);

export const FAILURE_LABELS: Record<Exclude<PaymentAttempt['failure_code'], ''>, string> = {
    declined: 'Declined', insufficient_funds: 'Not enough money', expired_card: 'The card has expired', canceled: 'Canceled', other: 'Another reason',
    action_required: 'The bank wants to ask the customer', method_unusable: 'The card or bank account can no longer be used',
};

/** Who started it. */
export const SOURCE_LABELS: Record<PaymentAttempt['source'], string> = { '': 'The customer', autopay: 'Automatic payment', guest: 'Someone with a pay link', staff: 'Staff' };

/** One that waits for a bank transfer has no page open. */
export const attemptChip = ({ status, transfer }: Pick<PaymentAttempt, 'status' | 'transfer'>): Chip =>
    transfer ? { ...statusChip('attempt', status), text: 'Waits for a bank transfer' } : statusChip('attempt', status);

/** What a person should know about it, and do. */
const MEANS: Partial<Record<AttemptStatus, string>> = {
    created: 'The provider has not answered yet.',
    action_required: 'The customer has a page open to pay on. It closes by itself after 30 minutes.',
    submitted: 'The money is on its way. From a bank account that can take days.',
    unknown: 'The provider did not answer, so nobody knows yet whether it was paid. It is asked again by itself.',
    held: "The provider's record does not match this payment. Settle it at the provider, usually with a refund there. Until then the bill cannot be paid another way.",
    canceled: 'It was closed without taking money.',
};

/** "Visa ending 4242, expires 8/2029" */
export function methodText({ kind, brand, last4, exp_month, exp_year }: PaymentMethodRef): string {
    const name = brand ? brand[0]!.toUpperCase() + brand.slice(1) : kind === 'bank' ? 'Bank account' : 'Card';
    return [`${name}${last4 && ` ending ${last4}`}`, exp_month && exp_year && `expires ${exp_month}/${exp_year}`].filter(Boolean).join(', ');
}

function AttemptDetail({ id, close }: { id: number; close: () => void }) {
    const { context, params } = useBillingScope();
    const { data: row, error } = PaymentAttemptModel.useOne(id);
    // It names its bill and its customer only by id. The list: reading the bill itself would count as opening it.
    const own = params({ id: row?.invoice_id }), bill = InvoiceModel.useList(own ?? {}, { enabled: own != null && row != null }).data?.rows[0];
    if (!row) return <RecordPending error={error} close={close} />;
    const { text, tone } = attemptChip(row);
    const failure = row.failure_code && FAILURE_LABELS[row.failure_code];
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={customerName(bill ?? row)} icon="bi-credit-card" onClose={close}
            chips={[{ text, tone }, ...(bill?.mode === 'test' ? [TEST_CHIP] : [])]}
            sections={[{
                key: 'attempt', label: 'Online try', icon: 'bi-credit-card',
                render: () => (
                    <div className="detail-section">
                        <StatusPanel tone={tone} state={text} headline={failure || money(row.amount, row.currency)} meta={row.transfer ? `A bank transfer is expected until ${fmt.date(row.transfer.waits_until)}.` : MEANS[row.status]} />
                        <Fact label="Still missing">{row.transfer && money(row.transfer.missing_amount, row.currency)}</Fact>
                        <Fact label="Invoice"><button type="button" className="billing-admin-link" onClick={() => void openInvoice(context, row.invoice_id)}>{bill?.number ?? invoiceName(row)}</button></Fact>
                        <Fact label="Customer"><button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account_id)}>{customerName(bill ?? row)}</button></Fact>
                        <Fact label="Paid with">{row.payment_method && methodText(row.payment_method)}</Fact>
                        <Fact label="Started">{fmt.datetime(row.created)}</Fact>
                        <Fact label="Started by">{SOURCE_LABELS[row.source]}</Fact>
                        <Fact label="Last asked">{row.checked_at && fmt.datetime(row.checked_at)}</Fact>
                        <Fact label="At the provider">{row.provider_ref}</Fact>
                    </div>
                ),
            }]}
        />
    );
}
