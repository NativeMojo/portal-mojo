import { money } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, FlatRow, StatusPanel, fmt, type Tone } from '../../ui';
import { toDateSmart } from '../../ui/date/fns';
import { CustomerFact } from './AccountDetail';
import { disputeChip, openDispute } from './Disputes';
import { History } from './History';
import { openInvoice } from './InvoiceDetail';
import { BillingEventModel, InvoiceModel, PaymentModel } from './models';
import { useInvoiceNumbers } from './names';
import { openReturnForm } from './PaymentForms';
import { Fact, METHOD_LABELS, RecordPending, TEST_CHIP, customerName, statusChip } from './parts';
import { openRefund, openRefundForm } from './Refunds';
import { openBilling, useBillingScope } from './scope';
import type { Payment, PaymentRow } from './types';

export const openPayment = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <PaymentDetail id={id} close={() => close(null)} />);

/** Nobody paid credit that was given, so it was not received either. */
export function paymentChip({ state, method_kind }: Pick<PaymentRow, 'state' | 'method_kind'>): { text: string; tone: Tone } {
    const chip = statusChip('payment', state);
    return method_kind === 'goodwill' ? { ...chip, text: state === 'returned' ? 'Taken back' : 'Given' } : chip;
}

/** What the business sent back, and what the bank took back. */
export const goneBack = ({ refunded_amount, returned_amount }: Pick<PaymentRow, 'refunded_amount' | 'returned_amount'>): number => refunded_amount + returned_amount;

function headline(row: Payment): string {
    const amount = (value: number) => money(value, row.currency), back = goneBack(row);
    if (row.state === 'returned') return `${amount(row.amount)}, taken back`;
    if (back >= row.amount) return `${amount(row.amount)}, sent back`;
    const rest = row.unused_amount ? `${amount(row.unused_amount)} not used yet` : back ? 'the rest is used' : 'all of it used';
    return [amount(row.amount), ...(back ? [`${amount(back)} sent back`] : []), rest].join(', ');
}

/** Why nothing of an online payment can be sent back now. */
function whyNoRefund(row: Payment, canCredit: boolean): string | null {
    if (row.disputes.some((dispute) => dispute.status === 'open' && dispute.taken_amount > 0)) return 'The bank has money of this payment. Wait for its decision.';
    if (row.hold_until && toDateSmart(row.hold_until)! > new Date()) return `The bank can still take this back until ${fmt.date(row.hold_until)}. It can be refunded after that.`;
    // One with a shortfall says what its bill needs, below.
    if (row.unused_amount || row.shortfall_amount) return null;
    return noneLeft(canCredit);
}

const noneLeft = (canCredit: boolean) => canCredit ? 'Nothing is left to send back. First make a credit note on the bill.' : 'It is used on a bill. Someone who makes bills must first make a credit note.';

/** What to do with money that was recorded by hand. Until the payment is returned here, what no bill uses is credit. */
function byHand(row: Payment, canReturn: boolean, canRefund: boolean, canCredit: boolean): string | null {
    if (canReturn) return row.unused_amount ? 'Recorded by hand. If you send this money back, choose Return payment, or the customer can still spend it. If you keep a part, record that part again.' : null;
    if (!canRefund) return null;
    return row.unused_amount ? 'This was recorded by hand. Send the money back yourself, then ask someone who records payments to return it here. Until then the customer can spend it as credit.' : noneLeft(canCredit);
}

function PaymentDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), { return_payment, refund } = PaymentModel.actions;
    const canReturn = useCan(return_payment!.permissions!).can, canRefund = useCan(refund!.permissions!).can;
    const canCredit = useCan(InvoiceModel.permissions.manage!).can;
    const { data: row, error } = PaymentModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const goodwill = row.method_kind === 'goodwill', online = row.attempt_id != null, { text, tone } = paymentChip(row);
    const left = !goodwill && goneBack(row) < row.amount;
    const note = left && (online ? canRefund && whyNoRefund(row, canCredit) : byHand(row, canReturn, canRefund, canCredit));
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={customerName(row)} icon="bi-cash-coin" onClose={close}
            chips={[{ text, tone }, ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                // The provider reports it when money that came through it goes back.
                { label: goodwill ? 'Take credit back' : 'Return payment', icon: 'bi-arrow-counterclockwise', danger: true, when: () => canReturn && row.state === 'cleared' && !online, onSelect: () => void openReturnForm(context, row) },
            ]}
            sections={[
                {
                    key: 'payment', label: 'Payment', icon: 'bi-cash-coin',
                    render: () => (
                        <div className="detail-section">
                            <div className="billing-admin-panels">
                                <StatusPanel
                                    tone={tone} state={text} headline={headline(row)}
                                    meta={goodwill ? 'Credit that the business gave. It is not money received.' : note || (online ? 'It came through the payment provider.' : undefined)}
                                    actions={left && online && canRefund && row.unused_amount > 0 && !note && <button type="button" className="btn btn-primary" onClick={() => void openRefundForm(context, row)}>Refund</button>}
                                />
                                {row.shortfall_amount > 0 && (
                                    <StatusPanel
                                        tone="warning" state="Needs a credit note" headline={`${money(row.shortfall_amount, row.currency)} more was sent back than was left`}
                                        meta={`Make a credit note on its bill that comes to ${money(row.shortfall_amount, row.currency)} with its tax.`}
                                    />
                                )}
                            </div>
                            <CustomerFact row={row} />
                            <Fact label="How it was paid">{METHOD_LABELS[row.method_kind]}</Fact>
                            <Fact label={goodwill ? 'Given on' : 'Received on'}>{fmt.date(row.received_on)}</Fact>
                            <Fact label="Wait with shipping until">{row.hold_until && fmt.datetime(row.hold_until)}</Fact>
                            <Fact label="Reference">{row.reference}</Fact>
                            <Fact label="At the provider">{row.provider_ref}</Fact>
                        </div>
                    ),
                },
                ...(row.refunds.length || row.disputes.length ? [{ key: 'back', label: 'Money back', icon: 'bi-arrow-counterclockwise', render: () => <MoneyBack row={row} /> }] : []),
                { key: 'invoices', label: 'What it paid', icon: 'bi-receipt', permissions: InvoiceModel.permissions.view, render: () => <Paid row={row} /> },
                { key: 'history', label: 'History', icon: 'bi-clock-history', permissions: BillingEventModel.permissions.view, render: () => <History own={{ payment: row.id }} /> },
            ]}
        />
    );
}

function MoneyBack({ row }: { row: Payment }) {
    const { context } = useBillingScope();
    return (
        <div className="detail-section">
            {row.refunds.map((refund) => (
                <FlatRow key={`refund ${refund.id}`} label={fmt.date(refund.created)} actionIcon="bi-chevron-right" actionTitle="Open refund" action={() => void openRefund(context, refund.id)}>
                    {money(refund.amount, row.currency)} <span className="dim">refund, {statusChip('refund', refund.status).text.toLowerCase()}</span>
                </FlatRow>
            ))}
            {row.disputes.map((dispute) => (
                <FlatRow key={`dispute ${dispute.id}`} label={fmt.date(dispute.opened_at)} actionIcon="bi-chevron-right" actionTitle="Open dispute" action={() => void openDispute(context, dispute.id)}>
                    {money(dispute.amount, row.currency)} <span className="dim">{dispute.kind === 'dispute' && 'dispute, '}{disputeChip(dispute, row.id).text.toLowerCase()}</span>
                </FlatRow>
            ))}
        </div>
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
