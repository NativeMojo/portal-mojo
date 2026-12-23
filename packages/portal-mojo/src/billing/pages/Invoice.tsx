// One bill. A paid one is its own receipt.
import { useEffect, useState } from 'react';
import { Link, useHref, useNavigate } from 'react-router-dom';
import * as fmt from '../../ui/format';
import { useMyBillingAction, useMyPayment } from '../hooks';
import { money } from '../money';
import { billingErrorCode } from '../request';
import type { BillingAddress, MyInvoice, MyPaymentStatus, MyPrintLink } from '../types';
import { openLink, openPay, openUseCredit } from './dialogs';
import { Fact, InvoiceStatus, PAID_WITH, Pending, TestChip, addressText, periodText, quantity, sayError, type PageProps } from './parts';

/** Which payment a person left this bill for. The address alone proves nothing. */
const STARTED = 'mojo-billing-payment:';

const RESULTS: Record<MyPaymentStatus, readonly [text: string, tone: fmt.Tone]> = {
    waiting: ['Checking your payment', 'info'],
    awaiting_transfer: ['You chose a bank transfer. This bill is paid when the money arrives.', 'info'],
    pending: ['Your payment is on its way. A bank payment can take days.', 'info'],
    cleared: ['Paid. Thank you.', 'success'],
    failed: ['The payment did not go through.', 'danger'],
    canceled: ['You did not pay.', 'muted'],
    returned: ['The bank took this payment back.', 'danger'],
};

/** What became of the payment that a person comes back from. */
function useResult(started: string | null) {
    const payment = useMyPayment(started), [slow, setSlow] = useState<string | null>(null);
    const status = started == null ? null : payment.data?.status ?? (payment.error ? null : 'waiting');
    useEffect(() => {
        if (status !== 'waiting') return undefined;
        const timer = setTimeout(() => setSlow(started), 120_000);
        return () => clearTimeout(timer);
    }, [status, started]);
    const late = status === 'waiting' && slow === started, checking = status === 'waiting' && !late;
    const [text, tone] = status ? RESULTS[status] : [];
    const unknown = !status && payment.error && billingErrorCode(payment.error) !== 'not_found';
    return {
        checking,
        banner: text ? <p className={`bill-banner bill-banner-${tone}`} role="status"><span>{checking && <i className="bi bi-arrow-repeat spin" aria-hidden="true" />} {late ? 'This is taking longer than usual. You can close this page.' : text}</span></p>
            : unknown ? <Pending query={payment} /> : null,
    };
}

export function Invoice({ account, base, bill, returned }: PageProps & { bill: MyInvoice; returned?: boolean }) {
    const { checking, banner } = useResult(returned ? sessionStorage.getItem(STARTED + bill.uuid) : null);
    return (
        <>
            {banner}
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
                        </div>
                    )}
                </header>
                <Actions account={account} base={base} bill={bill} canPay={account.can.pay && !checking} />
                <Facts bill={bill} />
                <Lines bill={bill} />
                <Totals bill={bill} />
                <Records bill={bill} checking={checking} />
            </article>
        </>
    );
}

function Actions({ account, base, bill, canPay }: PageProps & { bill: MyInvoice; canPay: boolean }) {
    const { uuid, revision, currency } = bill, back = `${base}/invoices/${uuid}/return`;
    const navigate = useNavigate(), returnUrl = new URL(useHref(back), window.location.href).href;
    const allow = useMyBillingAction('approve_charge'), print = useMyBillingAction('print');
    const credit = Math.min(bill.balance_amount, account.credit_amount);

    const pay = async () => {
        const done = await openPay({ uuid, account: account.uuid, returnUrl });
        if (!done) return;
        sessionStorage.setItem(STARTED + uuid, done.payment.uuid);
        if (done.redirect_url) window.location.assign(done.redirect_url);
        else navigate(back);
    };
    const printIt = async () => {
        // Browsers block a tab that is opened after the reply.
        const tab = window.open('', '_blank');
        if (tab) tab.opener = null;
        try {
            const { url } = (await print.mutateAsync({ uuid })).result as unknown as MyPrintLink;
            if (tab) tab.location.href = url;
            else await openLink(url);
        } catch (error) {
            tab?.close();
            sayError(error);
        }
    };
    return (
        <>
            {bill.needs_approval && (
                <div className="bill-banner bill-banner-warning">
                    <p>This bill is above your limit or much larger than usual, so we did not charge it.</p>
                    {canPay && <button type="button" className="btn" disabled={allow.isPending || allow.isSuccess} onClick={() => allow.mutate({ uuid, revision }, { onError: sayError })}>Allow this charge</button>}
                </div>
            )}
            {bill.charge_on && <p className="bill-note">Will be charged on {fmt.date(bill.charge_on)}</p>}
            {allow.isSuccess && !bill.needs_approval && !bill.charge_on && bill.balance_amount > 0 && (
                <p className="bill-note">There is nothing to charge. <Link to={`${base}/methods`}>Add a payment method</Link></p>
            )}
            {bill.status !== 'void' && (
                <div className="bill-actions">
                    {canPay && bill.can_pay_online && <button type="button" className="btn btn-primary" onClick={() => void pay()}>Pay</button>}
                    {canPay && credit > 0 && bill.status !== 'processing' && <button type="button" className="btn" onClick={() => void openUseCredit({ uuid, account: account.uuid })}>Use {money(credit, currency)} of credit</button>}
                    <button type="button" className="btn" disabled={print.isPending} onClick={() => void printIt()}><i className="bi bi-printer" aria-hidden="true" /> {bill.paid_amount > goodwillOf(bill) ? 'Print invoice or receipt' : 'Print'}</button>
                </div>
            )}
        </>
    );
}

/** A long email breaks after its `@`, not in the middle of a word. */
function Party({ name, address, email = '' }: { name?: string; address?: BillingAddress; email?: string }) {
    const [who, where] = email.split('@');
    return <>{[name, addressText(address), who].filter(Boolean).join('\n')}{where && <>@<wbr />{where}</>}</>;
}

function Facts({ bill: { bill_to, ship_to, issuer, ...bill } }: { bill: MyInvoice }) {
    return (
        <dl className="bill-facts">
            <Fact label="From"><Party {...issuer} /></Fact>
            <Fact label="Bill to"><Party {...bill_to} /></Fact>
            <Fact label="Ship to">{addressText(ship_to)}</Fact>
            <Fact label="Date">{fmt.date(bill.issued_on)}</Fact>
            <Fact label="Due">{fmt.date(bill.due_on)}</Fact>
            <Fact label="Your order number">{bill.po_number}</Fact>
            <Fact label="Reference">{bill.reference}</Fact>
        </dl>
    );
}

const less = (amount: number, currency: string) => `−${money(amount, currency)}`;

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
                                <div>
                                    {line.description}
                                    {line.period_start && line.period_end && <small>{periodText(line.period_start, line.period_end)}</small>}
                                    {line.discount_amount > 0 && <small>Discount {less(line.discount_amount, currency)}</small>}
                                </div>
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
const goodwillOf = ({ payments }: MyInvoice) =>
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

function Records({ bill, checking }: { bill: MyInvoice; checking: boolean }) {
    const { currency, issuer } = bill;
    // Not while it is paid another way, or it would be paid twice.
    const mustPay = bill.balance_amount > 0 && bill.status !== 'processing' && !bill.charge_on && !checking;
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
            {bill.payment_instructions && mustPay && (
                <section aria-label="How to pay"><h3 className="panel-subtitle">How to pay</h3><p className="bill-text">{bill.payment_instructions}</p></section>
            )}
            {issuer.footer && <footer className="bill-foot bill-text">{issuer.footer}</footer>}
        </>
    );
}
