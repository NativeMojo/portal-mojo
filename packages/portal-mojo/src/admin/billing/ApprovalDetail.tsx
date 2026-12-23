import { useState, type ReactNode } from 'react';
import { money, useBillingAction, type ApprovalKind, type LineKind, type PaymentMethodKind } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, Eyebrow, StatusPanel, fmt } from '../../ui';
import { openAccount } from './AccountDetail';
import { openInvoice } from './InvoiceDetail';
import { ApprovalModel, BillingAccountModel, InvoiceModel, IssuerModel, PaymentModel } from './models';
import { invoiceName, personName, useInvoiceNumbers, useSubscriptionName } from './names';
import { openPayment } from './PaymentDetail';
import { Fact, METHOD_LABELS, ReasonField, RecordPending, TEST_CHIP, coversText, customerName, percent, sentence, statusChip } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { Approval, ApprovalRow } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

/** `from`: the customer. The full record holds only an id, and someone who may only approve cannot read accounts. */
export const openApproval = (context: GroupContextValue | null, id: number, from: ApprovalRow['account'] = null) =>
    openBilling<null>(context, (close) => <ApprovalDetail id={id} from={from} close={() => close(null)} />);

export const APPROVAL_LABELS: Record<ApprovalKind, string> = {
    manual_payment: 'Record a payment', goodwill: 'Give credit', payment_return: 'Return a payment', credit_note: 'Make a credit note', discount: 'Give a discount',
    pending_item: 'Add a charge', invoice_issue: 'Issue an invoice', limit_change: 'Raise the approval limit', refund: 'Refund a payment', forced_change: 'Change a plan',
};
const asked = (row: Pick<ApprovalRow, 'kind' | 'amount' | 'currency'>) =>
    `${APPROVAL_LABELS[row.kind]}${row.amount == null ? '' : `, ${money(row.amount, row.currency)}`}`;

function ApprovalDetail({ id, from, close }: { id: number; from: ApprovalRow['account']; close: () => void }) {
    const { context } = useBillingScope();
    const { can, me } = useCan(ApprovalModel.actions.approve!.permissions!);
    const seesBills = useCan(InvoiceModel.permissions.view!).can, seesAccounts = useCan(BillingAccountModel.permissions.view!).can, seesPayments = useCan(PaymentModel.permissions.view!).can;
    const { data: row, error } = ApprovalModel.useOne(id);
    const read = BillingAccountModel.useOne(seesAccounts && !from ? row?.account_id ?? null : null).data, account = from ?? read;
    if (!row) return <RecordPending error={error} close={close} />;
    const { text, tone } = statusChip('approval', row.status), waiting = row.status === 'waiting', own = row.requested_by_id != null && row.requested_by_id === me?.id;
    const customer = account?.name || customerName(row);
    const payment = row.payment_id ?? (row.kind === 'manual_payment' || row.kind === 'goodwill' ? row.result_id : null);
    const link = (label: string, open: () => void) => <button type="button" className="billing-admin-link" onClick={open}>{label}</button>;
    return (
        <DetailView
            title={APPROVAL_LABELS[row.kind]} subtitle={row.account_id == null ? row.issuer.legal_name : customer} icon="bi-person-check" onClose={close} chips={[{ text, tone }, ...(account?.mode === 'test' ? [TEST_CHIP] : [])]}
            sections={[{
                key: 'approval', label: 'Request', icon: 'bi-person-check',
                render: () => (
                    <div className="detail-section">
                        <StatusPanel
                            tone={tone} state={text} headline={asked(row)}
                            meta={waiting ? (own ? 'You asked for this, so someone else has to approve it.' : 'Nothing has happened yet.')
                                : row.status === 'failed' ? <>It was approved, but could not be done: {row.error}. Nothing was changed.</>
                                    : row.status === 'expired' ? 'Nobody decided in time, so nothing was done.' : undefined}
                            actions={waiting && can && (
                                <>
                                    <button type="button" className="btn" onClick={() => void openReject(context, row, own)}>{own ? 'Take it back' : 'Reject'}</button>
                                    {!own && <button type="button" className="btn btn-primary" onClick={() => void openApprove(context, row, customer)}>Approve</button>}
                                </>
                            )}
                        />
                        <Fact label="Customer">{row.account_id != null && (seesAccounts ? link(customer, () => void openAccount(context, row.account_id!)) : customer)}</Fact>
                        <Fact label="Invoice">{row.invoice_id != null && (seesBills ? link(invoiceName(row), () => void openInvoice(context, row.invoice_id!)) : invoiceName(row))}</Fact>
                        <Fact label="Payment">{payment != null && seesPayments && link('Open the payment', () => void openPayment(context, payment))}</Fact>
                        <Fact label="Asked by">{personName(row.requested_by_name, row.requested_by_id)}</Fact>
                        <Fact label="Asked">{fmt.datetime(row.created)}</Fact>
                        <Fact label="Reason">{row.reason}</Fact>
                        <Fact label="Open until">{waiting && fmt.datetime(row.expires_at)}</Fact>
                        <Asked row={row} />
                        {row.decided_at != null && (
                            <>
                                <Eyebrow>Decision</Eyebrow>
                                <Fact label="Decided by">{personName(row.decided_by_name, row.decided_by_id)}</Fact>
                                <Fact label="Decided">{fmt.datetime(row.decided_at)}</Fact>
                                <Fact label="Why">{row.decision_reason}</Fact>
                            </>
                        )}
                    </div>
                ),
            }]}
        />
    );
}

type Read = (value: never, amount: (value: number) => string) => ReactNode;
const day: Read = (value: string) => fmt.date(value);
/** What was typed, in the order of the form. */
const VALUES: Record<string, [label: string, read: Read]> = {
    name: ['Name', (value: string) => value],
    percent_bps: ['Takes off', (value: number) => percent(value)],
    fixed_amount: ['Takes off', (value: number, amount) => amount(value)],
    covers: ['Applies to', (value: LineKind[]) => coversText(value)],
    subscription: ['Applies to', (value: number) => <OneSubscription id={value} />],
    starts_on: ['From', day],
    ends_on: ['Until', day],
    next_invoice_only: ['How often', (value: boolean) => value && 'Only on the next invoice'],
    description: ['Description', (value: string) => value],
    quantity: ['Quantity', (value: number) => String(value)],
    unit_amount: ['Price', (value: number, amount) => amount(value)],
    method_kind: ['How it was paid', (value: PaymentMethodKind) => METHOD_LABELS[value]],
    received_on: ['Received on', day],
    reference: ['Reference', (value: string) => value],
    hold_until: ['Wait with shipping until', (value: string) => fmt.datetime(value)],
    invoices: ['Pays', (value: PaidBill[], amount) => value.length > 0 && <PaidBills bills={value} amount={amount} />],
    lines: ['Credits', (value: unknown[] | null) => value?.length ? `A part of the bill: ${value.length} ${value.length === 1 ? 'line' : 'lines'}` : 'Everything that is left of the bill'],
    customer_note: ['Note to the customer', (value: string) => value],
    due_on: ['Due on', day],
};
// Shown above, or no part of what was asked.
const SHOWN = new Set(['amount', 'reason', 'expected_revision']);

/** Someone who may only approve cannot open the bill or the customer, so this shows all that the request holds. */
function Asked({ row }: { row: Approval }) {
    const amount = (value: number) => money(value, row.currency);
    const facts = Object.entries(VALUES).filter(([key]) => row.values[key] != null).map(([key, [label, read]]) => <Fact key={key} label={label}>{read(row.values[key] as never, amount)}</Fact>);
    const others = Object.entries(row.values).filter(([key, value]) => !VALUES[key] && !SHOWN.has(key) && value != null && value !== '');
    if (row.kind === 'limit_change') return <NewLimit row={row} />;
    return (
        <>
            {row.kind === 'invoice_issue' && <Fact label="Amount">{`${amount(row.amount ?? 0)} of discounts and charges were added to this draft by hand. That is not its total.`}</Fact>}
            {facts}
            {others.map(([key, value]) => <Fact key={key} label={sentence(key)}>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</Fact>)}
        </>
    );
}

const OneSubscription = ({ id }: { id: number }) => useSubscriptionName(id);

interface PaidBill { invoice: number; amount?: number }
function PaidBills({ bills, amount }: { bills: PaidBill[]; amount: (value: number) => string }) {
    const number = useInvoiceNumbers(bills.map((bill) => bill.invoice));
    return bills.map((bill) => `${number(bill.invoice)}${bill.amount == null ? '' : `: ${amount(bill.amount)}`}`).join('\n');
}

/** The request does not say the currency of the limit. The company does. */
function NewLimit({ row }: { row: Approval }) {
    const { can } = useCan(IssuerModel.permissions.view!), issuer = IssuerModel.useOne(can ? row.issuer.id : null).data;
    const limit = (value: unknown) => value == null ? 'No limit: nobody has to approve anything' : issuer ? money(Number(value), issuer.currency) : `${fmt.number(Number(value))}, in the smallest unit such as cents`;
    return <><Fact label="Limit now">{limit(row.values.was)}</Fact><Fact label="New limit">{limit(row.values.second_approval_amount)}</Fact></>;
}

const openApprove = (context: GroupContextValue | null, opened: Approval, customer: string) =>
    openBillingForm<Approval>(context, (dialog) => <ApproveForm dialog={dialog} opened={opened} customer={customer} />);
const openReject = (context: GroupContextValue | null, opened: Approval, own: boolean) =>
    openBillingForm<Approval>(context, (dialog) => <RejectForm dialog={dialog} opened={opened} own={own} />);

function ApproveForm({ dialog, opened, customer }: { dialog: FormDialog<Approval>; opened: Approval; customer: string }) {
    const row = ApprovalModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(ApprovalModel, 'approve');
    const waiting = row.status === 'waiting';
    const write = async () => {
        const outcome = await mutateAsync({ row });
        // The answer is a success also when the work was refused.
        if (outcome.row?.status === 'failed') throw new Error(`It could not be done: ${outcome.row.error}. Nothing was changed.`);
        return outcome;
    };
    return (
        <WriteForm
            dialog={dialog} title="Approve this" submitText="Approve" done="Approved and done" ready={waiting} write={write}
            intro={waiting && <><b>{asked(row)}</b>{row.account_id != null && <> for {customer}</>}. It is done as soon as you approve.</>}
        />
    );
}

function RejectForm({ dialog, opened, own }: { dialog: FormDialog<Approval>; opened: Approval; own: boolean }) {
    const row = ApprovalModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(ApprovalModel, 'reject');
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title={own ? 'Take this back' : 'Reject this'} submitText={own ? 'Take it back' : 'Reject'} done={own ? 'Taken back' : 'Rejected'} danger
            ready={row.status === 'waiting' && !!reason.trim()} write={() => mutateAsync({ row, values: { reason: reason.trim() } })}
            intro={<><b>{asked(row)}</b>. It is not done, and has to be asked for again.</>}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}
