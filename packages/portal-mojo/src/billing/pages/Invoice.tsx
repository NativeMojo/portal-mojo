// One bill. A paid one is its own receipt.
import * as fmt from '../../ui/format';
import { money } from '../money';
import type { MyInvoice } from '../types';
import { ChargeNote, Fact, InvoiceStatus, PAID_WITH, TestChip, addressText, periodText, type PageProps } from './parts';

export function Invoice({ bill }: PageProps & { bill: MyInvoice }) {
    return (
        <article className="panel panel-pad bill-stack" aria-label={`Invoice ${bill.number}`}>
            <header className="bill-head">
                <div>
                    <div className="eyebrow">Invoice</div>
                    <h2 className="panel-title">{bill.number}</h2>
                </div>
                <InvoiceStatus status={bill.status} /><TestChip mode={bill.mode} />
                {bill.balance_amount > 0 && (
                    <div className="bill-due">
                        <b>{money(bill.balance_amount, bill.currency)}</b>
                        <small>Due {fmt.date(bill.due_on)}</small>
                        {!bill.needs_approval && <ChargeNote bill={bill} />}
                    </div>
                )}
            </header>
            <Facts bill={bill} />
            <Lines bill={bill} />
            <Totals bill={bill} />
            <Records bill={bill} />
        </article>
    );
}

function Facts({ bill: { bill_to, ship_to, issuer, ...bill } }: { bill: MyInvoice }) {
    return (
        <dl className="bill-facts">
            <Fact label="From">{[issuer.name, addressText(issuer.address), issuer.email].filter(Boolean).join('\n')}</Fact>
            <Fact label="Bill to">{[bill_to.name, addressText(bill_to.address), bill_to.email].filter(Boolean).join('\n')}</Fact>
            <Fact label="Ship to">{addressText(ship_to)}</Fact>
            <Fact label="Date">{fmt.date(bill.issued_on)}</Fact>
            <Fact label="Due">{fmt.date(bill.due_on)}</Fact>
            <Fact label="Your order">{bill.po_number}</Fact>
            <Fact label="Reference">{bill.reference}</Fact>
        </dl>
    );
}

const less = (amount: number, currency: string) => `−${money(amount, currency)}`;
const quantity = (value: number) => fmt.number(value, String(value).split('.')[1]?.length ?? 0);

/** Goods at their full price. Discounts and shipping come after the subtotal, as on the printed bill. */
function Lines({ bill: { lines, currency } }: { bill: MyInvoice }) {
    return (
        <div className="tbl-scroll mojo-stack-records">
            <table className="tbl bill-table">
                <thead><tr><th>Description</th><th className="num">Quantity</th><th className="num">Price</th><th className="num">Amount</th></tr></thead>
                <tbody>
                    {lines.filter((line) => line.kind !== 'shipping').map((line, index) => (
                        <tr key={index}>
                            <td data-label="Description">
                                {line.description}
                                {line.period_start && line.period_end && <small>{periodText(line.period_start, line.period_end)}</small>}
                                {line.discount_amount > 0 && <small>Discount {less(line.discount_amount, currency)}</small>}
                            </td>
                            <td data-label="Quantity" className="num">{quantity(line.quantity)}</td>
                            <td data-label="Price" className="num">{money(line.unit_amount, currency)}</td>
                            <td data-label="Amount" className="num">{money(line.list_amount, currency)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** What was given by the business, and is no money that the customer paid. */
export const goodwillOf = ({ payments }: MyInvoice) =>
    payments.reduce((sum, payment) => sum + (payment.method_kind === 'goodwill' ? payment.amount : 0), 0);

function Totals({ bill }: { bill: MyInvoice }) {
    const { currency } = bill, goodwill = goodwillOf(bill), paid = bill.paid_amount - goodwill;
    const closed = bill.status === 'void' ? 0 : bill.total_amount - bill.credited_amount - bill.paid_amount - bill.balance_amount;
    const waived = bill.lines.reduce((sum, line) => sum + line.waived_amount, 0);
    const row = (label: string, amount: string, big = false) => <div className={big ? 'is-total' : undefined}><dt>{label}</dt><dd>{amount}</dd></div>;
    return (
        <dl className="bill-totals">
            {row('Subtotal', money(bill.subtotal_amount, currency))}
            {bill.discount_amount > 0 && row('Discount', less(bill.discount_amount, currency))}
            {bill.shipping_name && row(`Shipping: ${bill.shipping_name}${waived ? ` (normally ${money(bill.shipping_amount + waived, currency)})` : ''}`, money(bill.shipping_amount, currency))}
            {row('Total', money(bill.total_amount, currency), true)}
            {bill.credited_amount > 0 && row('Credit notes', less(bill.credited_amount, currency))}
            {goodwill > 0 && row(`Credit from ${bill.issuer.name}`, less(goodwill, currency))}
            {paid > 0 && row('Paid', less(paid, currency))}
            {closed > 0 && row('No longer due', less(closed, currency))}
            {row('Balance', money(bill.balance_amount, currency), true)}
        </dl>
    );
}

function Records({ bill }: { bill: MyInvoice }) {
    const { currency, issuer } = bill;
    return (
        <>
            {bill.payments.length > 0 && (
                <section aria-label="Payments">
                    <h3 className="panel-subtitle">Payments</h3>
                    {bill.payments.map((payment) => (
                        <div key={payment.uuid} className="bill-item">
                            <span>{fmt.date(payment.received_on)}</span>
                            <span>{payment.method_kind === 'goodwill' ? `Credit from ${issuer.name}` : PAID_WITH[payment.method_kind]}</span>
                            <b>{money(payment.amount, currency)}</b>
                        </div>
                    ))}
                </section>
            )}
            {bill.credit_notes.length > 0 && (
                <section aria-label="Credit notes">
                    <h3 className="panel-subtitle">Credit notes</h3>
                    {bill.credit_notes.map((note) => (
                        <div key={note.number} className="bill-item">
                            <span>{fmt.date(note.issued_on)}</span>
                            <span>{note.number}{note.customer_note && <small className="bill-text">{note.customer_note}</small>}</span>
                            <b>{money(note.total_amount, currency)}</b>
                        </div>
                    ))}
                </section>
            )}
            {bill.customer_note && <section aria-label="Note"><h3 className="panel-subtitle">Note</h3><p className="bill-text">{bill.customer_note}</p></section>}
            {bill.payment_instructions && bill.balance_amount > 0 && bill.status !== 'processing' && (
                <section aria-label="How to pay"><h3 className="panel-subtitle">How to pay</h3><p className="bill-text">{bill.payment_instructions}</p></section>
            )}
            {issuer.footer && <footer className="bill-foot bill-text">{issuer.footer}</footer>}
        </>
    );
}
