// Money that went back to a customer through the payment provider.
import { useState } from 'react';
import { AmountInput, money, useBillingAction, type RefundStatus } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DetailView, ModelTable, StatusPanel, fmt, type FilterDef, type Preset } from '../../ui';
import { CustomerFact } from './AccountDetail';
import { PaymentModel, RefundModel } from './models';
import { openPayment } from './PaymentDetail';
import { Fact, Field, KIND_FILTER, ReasonField, RecordPending, StatusBadge, TEST_CHIP, TestBadge, customerName, listColumns, statusChip, statusOptions } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { Payment, RefundRow } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

const SOURCES: Record<RefundRow['source'], string> = { staff: 'Staff', provider: 'At the provider' };
const MEANS: Record<RefundStatus, string> = {
    created: 'The provider confirms it in a moment.',
    submitted: 'It can take some days to arrive.',
    action_required: 'The provider asked the customer by email for their bank details. It waits up to 45 days.',
    succeeded: 'A bank can still refuse it for some weeks.',
    failed: "It did not arrive, and went back to the customer's credit. To send it again, open the payment.",
};

const columns = listColumns<RefundRow>([
    { key: 'created', label: 'Made', sortable: true, hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}</span> },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
    { key: 'amount', label: 'Amount', sortable: true, align: 'end', render: (row) => money(row.amount, row.currency) },
    { key: 'status', label: 'Status', sortable: true, render: (row) => <StatusBadge of="refund" status={row.status} /> },
    { key: 'reason', label: 'Reason', render: (row) => row.reason || '—' },
    { key: 'source', label: 'Made by', render: (row) => SOURCES[row.source] },
]);
const filters: FilterDef[] = [
    { key: 'status', label: 'Status', type: 'select', options: statusOptions('refund') },
    { key: 'created', label: 'Made', type: 'daterange' },
    KIND_FILTER,
];
const presets: Preset[] = [
    { key: 'all', label: 'All', params: {} }, { key: 'asks', label: 'Waits for the customer', params: { status: 'action_required' } },
    { key: 'failed', label: 'Failed', params: { status: 'failed' } },
];

export function RefundList() {
    const { context, params } = useBillingScope();
    return (
        <ModelTable
            model={RefundModel} title="Refunds" embedded columns={columns} filters={filters} presets={presets} fixedParams={params()} defaultSort="-created"
            searchPlaceholder="Search customer, reason or the provider's reference" columnChooser onRowClick={(row) => void openRefund(context, row.id)}
        />
    );
}

export const openRefund = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <RefundDetail id={id} close={() => close(null)} />);

function RefundDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), { data: row, error } = RefundModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { text, tone } = statusChip('refund', row.status), { payment } = row, show = () => void openPayment(context, payment.id);
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={customerName(row)} icon="bi-arrow-counterclockwise" onClose={close}
            chips={[{ text, tone }, ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            sections={[{
                key: 'refund', label: 'Refund', icon: 'bi-arrow-counterclockwise',
                render: () => (
                    <div className="detail-section">
                        <StatusPanel
                            tone={tone} state={text} headline={`${money(row.amount, row.currency)} back to the customer`} meta={MEANS[row.status]}
                            actions={row.status === 'failed' && <button type="button" className="btn btn-primary" onClick={show}>Open payment</button>}
                        />
                        <CustomerFact row={row} />
                        <Fact label="Payment"><button type="button" className="billing-admin-link" onClick={show}>{money(payment.amount, row.currency)}, received {fmt.date(payment.received_on)}</button></Fact>
                        <Fact label="Reason">{row.reason}</Fact>
                        <Fact label="Made">{fmt.datetime(row.created)}</Fact>
                        <Fact label="Made by">{SOURCES[row.source]}</Fact>
                        <Fact label="At the provider">{row.provider_ref}</Fact>
                    </div>
                ),
            }]}
        />
    );
}

/** Sends money of an online payment back. */
export const openRefundForm = (context: GroupContextValue | null, opened: Payment) =>
    openBillingForm<Payment>(context, (dialog) => <RefundForm dialog={dialog} opened={opened} />);

function RefundForm({ dialog, opened }: { dialog: FormDialog<Payment>; opened: Payment }) {
    const row = PaymentModel.useOne(opened.id).data ?? opened, { mutateAsync } = useBillingAction(PaymentModel, 'refund');
    const most = Math.min(row.unused_amount, row.account.credit_amount), text = (value: number | null) => money(value ?? 0, row.currency);
    const [amount, setAmount] = useState<number | null>(most);
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title="Refund" submitText="Send money back" done="The money is on its way back" ready={!!amount && amount <= most && !!reason.trim()}
            write={() => mutateAsync({ row, values: { amount, reason: reason.trim() } })}
            intro="It goes back the way it came. After a bank transfer, the provider first asks the customer by email for their bank details."
            guard={{
                title: `Send ${text(amount)} back to ${customerName(row)}?`, effect: `${text(amount)} goes off their credit at once, and the provider sends it.`,
                why: ['Nobody can stop it after this. Only the customer could pay it again.'], confirmText: 'Send money back',
            }}
        >
            <div className="form-grid">
                <Field label={`Amount (${row.currency})`} required wide help={`At most ${text(most)}`}>{(id) => <AmountInput id={id} currency={row.currency} value={amount} onChange={setAmount} />}</Field>
                <ReasonField value={reason} onChange={setReason} />
            </div>
        </WriteForm>
    );
}
