import { money } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, FlatRow, StatusPanel, fmt, type Tone } from '../../ui';
import { openAccount } from './AccountDetail';
import { History } from './History';
import { openInvoice } from './InvoiceDetail';
import { BillingEventModel, PaymentModel } from './models';
import { useInvoiceNumbers } from './names';
import { openReturnForm } from './PaymentForms';
import { Fact, METHOD_LABELS, RecordPending, TEST_CHIP, customerName, statusChip } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { Payment, PaymentRow } from './types';

export const openPayment = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <PaymentDetail id={id} close={() => close(null)} />);

/** Nobody paid credit that was given, so it was not received either. */
export function paymentChip({ state, method_kind }: Pick<PaymentRow, 'state' | 'method_kind'>): { text: string; tone: Tone } {
    const chip = statusChip('payment', state);
    return method_kind === 'goodwill' ? { ...chip, text: state === 'returned' ? 'Taken back' : 'Given' } : chip;
}

function PaymentDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), canReturn = useCan(PaymentModel.actions.return_payment!.permissions!).can;
    const { data: row, error } = PaymentModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const goodwill = row.method_kind === 'goodwill', { text, tone } = paymentChip(row);
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={customerName(row)} icon="bi-cash-coin" onClose={close}
            chips={[{ text, tone }, ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                // The provider reports it when money that came through it goes back.
                { label: goodwill ? 'Take credit back' : 'Return payment', icon: 'bi-arrow-counterclockwise', danger: true, when: () => canReturn && row.state === 'cleared' && row.attempt_id == null, onSelect: () => void openReturnForm(context, row) },
            ]}
            sections={[
                {
                    key: 'payment', label: 'Payment', icon: 'bi-cash-coin',
                    render: () => (
                        <div className="detail-section">
                            <StatusPanel
                                tone={tone} state={text} headline={row.state === 'returned' ? `${money(row.amount, row.currency)}, taken back` : `${money(row.amount, row.currency)}, ${row.unused_amount ? `${money(row.unused_amount, row.currency)} not used yet` : 'all of it used'}`}
                                meta={goodwill ? 'Credit that the business gave. It is not money received.' : row.attempt_id != null ? 'It came through the payment provider, which reports it when the money goes back.' : undefined}
                            />
                            <Fact label="Customer"><button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account.id)}>{customerName(row)}</button></Fact>
                            <Fact label="How it was paid">{METHOD_LABELS[row.method_kind]}</Fact>
                            <Fact label={goodwill ? 'Given on' : 'Received on'}>{fmt.date(row.received_on)}</Fact>
                            <Fact label="Wait with shipping until">{row.hold_until && fmt.datetime(row.hold_until)}</Fact>
                            <Fact label="Reference">{row.reference}</Fact>
                            <Fact label="At the provider">{row.provider_ref}</Fact>
                        </div>
                    ),
                },
                { key: 'invoices', label: 'What it paid', icon: 'bi-receipt', render: () => <Paid row={row} /> },
                { key: 'history', label: 'History', icon: 'bi-clock-history', permissions: BillingEventModel.permissions.view, render: () => <History own={{ payment: row.id }} /> },
            ]}
        />
    );
}

function Paid({ row }: { row: Payment }) {
    const { context } = useBillingScope(), number = useInvoiceNumbers(row.allocations.map((part) => part.invoice_id));
    return (
        <div className="detail-section">
            {row.allocations.length === 0 && <p className="dim">It has not paid any bill. The customer can use it as credit.</p>}
            {row.allocations.map((part) => (
                <FlatRow key={part.id} label={number(part.invoice_id)} actionIcon="bi-chevron-right" actionTitle={`Open ${number(part.invoice_id)}`} action={() => void openInvoice(context, part.invoice_id)}>
                    {money(part.amount, row.currency)} <span className="dim">{part.amount < 0 ? 'taken back' : part.kind === 'credit' ? 'from credit' : 'payment'}, {fmt.date(part.created)}</span>
                </FlatRow>
            ))}
        </div>
    );
}
