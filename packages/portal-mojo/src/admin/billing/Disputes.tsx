// Money that a customer's bank asks for, or took back.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { money, useBillingAction } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, ModelTable, Select, StatusPanel, fmt, type Chip, type FilterDef, type Preset } from '../../ui';
import { CustomerFact } from './AccountDetail';
import { DisputeModel, PaymentModel } from './models';
import { openPayment } from './PaymentDetail';
import { ChipBadge, Fact, Field, KIND_FILTER, RecordPending, TEST_CHIP, TestBadge, customerName, listColumns, sentence, statusChip, statusOptions } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { Dispute, DisputeRow } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

const WHAT: Record<DisputeRow['kind'], string> = { dispute: 'Dispute', return: 'Returned' };

/** `payment`: the payment it was, or its id. A return is over at once, and may not say which payment it was. */
export const disputeChip = ({ kind, status }: Pick<DisputeRow, 'kind' | 'status'>, payment: unknown): Chip =>
    payment == null ? { text: 'Which payment?', tone: 'warning' } : kind === 'return' ? { text: 'Taken back', tone: 'danger' } : statusChip('dispute', status);

const columns = listColumns<DisputeRow>([
    { key: 'opened_at', label: 'Opened', sortable: true, hideable: false, render: (row) => fmt.date(row.opened_at) },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
    { key: 'kind', label: 'What', sortable: true, render: (row) => WHAT[row.kind] },
    { key: 'amount', label: 'Amount', sortable: true, align: 'end', render: (row) => money(row.amount, row.currency) },
    { key: 'status', label: 'Status', sortable: true, render: (row) => <ChipBadge {...disputeChip(row, row.payment_id)} /> },
    { key: 'due_at', label: 'Answer by', sortable: true, render: (row) => row.status === 'open' && row.due_at ? <span className="billing-admin-when">{fmt.datetime(row.due_at)}</span> : '—' },
]);
const filters: FilterDef[] = [
    { key: 'kind', label: 'What', type: 'select', options: Object.entries(WHAT).map(([value, label]) => ({ value, label })) },
    { key: 'status', label: 'Status', type: 'select', options: statusOptions('dispute') },
    { key: 'opened_at', label: 'Opened', type: 'daterange' },
    KIND_FILTER,
];
const presets: Preset[] = [
    { key: 'all', label: 'All', params: {} }, { key: 'open', label: 'To answer', params: { status: 'open' } },
    { key: 'which', label: 'Which payment?', params: { payment__isnull: 'true' } },
];

export function DisputeList() {
    const { context, params } = useBillingScope(), [search, setSearch] = useSearchParams();
    const order = search.get('status') === 'open' ? 'due_at' : '-opened_at', before = useRef(order);
    // What must be answered soonest comes first. A preset keeps the order it finds, so a change of preset changes it.
    useEffect(() => {
        if (before.current === order) return;
        before.current = order;
        setSearch((now) => { now.set('sort', order); return now; }, { replace: true });
    }, [order, setSearch]);
    return (
        <ModelTable
            model={DisputeModel} title="Disputes and returns" embedded columns={columns} filters={filters} presets={presets} fixedParams={params()}
            defaultSort={order} searchPlaceholder="Search customer, reason or number" columnChooser
            onRowClick={(row) => void openDispute(context, row.id)}
        />
    );
}

export const openDispute = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <DisputeDetail id={id} close={() => close(null)} />);

/** The money may have been credit, or the customer paid again since. Then no bill is owed. */
const OWED = 'Open the payment to see if a bill is owed again.';

/** What it means for the business, and what a person must do. */
function meaning({ payment, kind, status, due_at, taken_amount, currency }: Dispute): [headline: string, meta: string] {
    if (!payment) return ['Which payment was this?', 'The bank did not say. Until you choose, transfers of this customer cannot be used or refunded.'];
    if (kind === 'return') return ['The bank took a payment back', `Nobody can contest it. ${OWED}`];
    if (status === 'won') return ['Decided for you', 'You keep the money.'];
    if (status === 'lost') return ['Decided for the customer', `The money is gone. ${OWED}`];
    return [
        `Answer ${due_at ? `by ${fmt.datetime(due_at)} ` : ''}on the provider's site`,
        taken_amount ? `The bank holds ${money(taken_amount, currency)} until it is decided. Without an answer the money is lost. ${OWED}` : 'The bank only asks. No money is gone yet.',
    ];
}

function DisputeDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), canChoose = useCan(DisputeModel.actions.set_payment!.permissions!).can;
    const { data: row, error } = DisputeModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { payment } = row, chip = disputeChip(row, payment), [headline, meta] = meaning(row);
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={customerName(row)} icon="bi-bank" onClose={close} chips={[chip, ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            sections={[{
                key: 'dispute', label: 'Dispute or return', icon: 'bi-bank',
                render: () => (
                    <div className="detail-section">
                        <StatusPanel
                            tone={chip.tone} state={chip.text} headline={headline} meta={payment || canChoose ? meta : `${meta} Someone who records payments must choose.`}
                            actions={!payment && canChoose && <button type="button" className="btn btn-primary" onClick={() => void openChoosePayment(context, row)}>Choose the payment</button>}
                        />
                        <CustomerFact row={row} />
                        <Fact label="Payment">{payment && <button type="button" className="billing-admin-link" onClick={() => void openPayment(context, payment.id)}>{money(payment.amount, row.currency)}, received {fmt.date(payment.received_on)}</button>}</Fact>
                        <Fact label="Opened">{fmt.date(row.opened_at)}</Fact>
                        <Fact label="What the bank said">{sentence(row.reason)}</Fact>
                        <Fact label="Number at the provider">{row.provider_ref}</Fact>
                    </div>
                ),
            }]}
        />
    );
}

const openChoosePayment = (context: GroupContextValue | null, opened: Dispute) =>
    openBillingForm<Dispute>(context, (dialog) => <ChoosePaymentForm dialog={dialog} opened={opened} />);

function ChoosePaymentForm({ dialog, opened }: { dialog: FormDialog<Dispute>; opened: Dispute }) {
    const row = DisputeModel.useOne(opened.id).data ?? opened, { mutateAsync } = useBillingAction(DisputeModel, 'set_payment');
    const params = useBillingScope().params({ account: row.account.id, method_kind: 'bank', attempt__isnull: false, state: 'cleared', sort: '-received_on', size: 100 });
    const { data, error } = PaymentModel.useList(params ?? {}, { enabled: params != null });
    const [payment, setPayment] = useState<number | null>(null), chosen = data?.rows.find((found) => found.id === payment);
    return (
        <WriteForm
            dialog={dialog} title="Choose the payment" submitText="Take it from this payment" done="Payment chosen" ready={!!chosen} write={() => mutateAsync({ row, values: { payment } })}
            intro="Not sure? Look it up at the provider, or ask the customer. You cannot change this later. If more was taken than this payment, you choose again for the rest."
            guard={{ title: `Take it from the payment of ${money(chosen?.amount, row.currency)}?`, effect: 'Its bills are owed again.', why: ['You cannot change this later.'], confirmText: 'Take it from this payment' }}
        >
            <div className="billing-admin-block"><b>{money(row.amount, row.currency)}</b> taken back on {fmt.date(row.opened_at)}<div className="dim billing-admin-text">{row.provider_ref}</div></div>
            {error ? <p className="field-error" role="alert">{error.message}</p>
                : data?.rows.length === 0 ? <p>This customer has no such payment. Look it up at the provider.</p>
                    : (
                        <div className="form-grid">
                            <Field label="Payment" required wide>
                                {(id) => (
                                    <Select
                                        id={id} value={payment} disabled={!data} onChange={(value) => setPayment(Number(value))}
                                        options={(data?.rows ?? []).map((found) => ({ value: found.id, label: `${money(found.amount, found.currency)}, received ${fmt.date(found.received_on)}, ${found.provider_ref}` }))}
                                    />
                                )}
                            </Field>
                        </div>
                    )}
        </WriteForm>
    );
}
