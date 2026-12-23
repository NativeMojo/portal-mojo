// One bill. A paid one is its own receipt.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useHref, useNavigate } from 'react-router-dom';
import * as fmt from '../../ui/format';
import { useMyBillingAction, useMyPayment } from '../hooks';
import { money } from '../money';
import { billingErrorCode, invalidateBilling } from '../request';
import type { BillingAddress, MyInvoice, MyInvoiceLine, MyPayment, MyPaymentStatus, MyPrintLink, RefundStatus } from '../types';
import { openLink, openPay, openUseCredit } from './dialogs';
import { Fact, InvoiceStatus, PAID_WITH, Pending, TestChip, addressText, arrivedOf, canPayOnline, periodText, quantity, sayError, type PageProps } from './parts';
import type { ProviderForm } from './provider-form';

/** Which payment a person left this bill for. The address alone proves nothing. */
const STARTED = 'mojo-billing-payment:';

const RESULTS: Record<MyPaymentStatus, readonly [text: string, tone: fmt.Tone]> = {
    waiting: ['Checking your payment', 'info'],
    awaiting_transfer: ['You chose a bank transfer. This bill is paid when the money arrives.', 'info'],
    pending: ['Your payment is on its way. A bank payment can take days.', 'info'],
    cleared: ['Paid. Thank you.', 'success'],
    failed: ['The payment did not go through.', 'danger'],
    canceled: ['You did not pay.', 'muted'],
    returned: ['The bank took this payment back. This bill is owed again.', 'danger'],
};

/** What became of the payment that a person comes back from. `owed`: the bill can still be paid here. */
function useResult(started: string | null, owed: boolean) {
    const payment = useMyPayment(started), [slow, setSlow] = useState<string | null>(null);
    const status = started == null ? null : payment.data?.status ?? (payment.error ? null : 'waiting');
    useEffect(() => {
        if (status !== 'waiting') return undefined;
        const timer = setTimeout(() => setSlow(started), 30_000);
        return () => clearTimeout(timer);
    }, [status, started]);
    const late = status === 'waiting' && slow === started, checking = status === 'waiting' && !late;
    // They closed this one and paid in another tab.
    const [text, tone] = status && (owed || status !== 'canceled') ? RESULTS[status] : [];
    const unknown = !status && payment.error && billingErrorCode(payment.error) !== 'not_found';
    // They can have left the provider's page without paying, and only they know. Paying again closes this one first.
    const noResult = `There is no result yet. If you have paid, look again in a few minutes.${owed ? ' If you have not, you can pay now.' : ''}`;
    return {
        checking,
        banner: text ? <p className={`bill-banner bill-banner-${tone}`} role="status"><span>{checking && <i className="bi bi-arrow-repeat spin" aria-hidden="true" />} {late ? noResult : text}</span></p>
            : unknown ? <Pending query={payment} /> : null,
    };
}

/** A payment whose form is on the page. */
interface Paying { payment: MyPayment; form: ProviderForm }

export function Invoice({ account, base, bill, returned }: PageProps & { bill: MyInvoice; returned?: boolean }) {
    const [paying, setPaying] = useState<Paying | null>(null), [closed, setClosed] = useState<string | null>(null);
    const { checking, banner } = useResult(returned ? sessionStorage.getItem(STARTED + bill.uuid) : null, bill.can_pay_online);
    // The result takes the place of the form, at one moment.
    const open = returned ? null : paying;
    const top = useRef<HTMLDivElement>(null), place = useRef<HTMLDivElement>(null), panel = useRef<HTMLElement>(null), paper = useRef<HTMLElement>(null);
    const back = `${base}/invoices/${bill.uuid}/return`, navigate = useNavigate(), qc = useQueryClient();
    const finish = () => navigate(back);
    const close = () => {
        sessionStorage.removeItem(STARTED + bill.uuid);
        setClosed(open!.payment.uuid);
        setPaying(null);
        void invalidateBilling(qc);
    };
    // It can still go through after they closed the form. Then they must not pay again.
    const went = useMyPayment(closed).data?.status;
    useEffect(() => {
        if (went !== 'cleared' && went !== 'pending') return;
        sessionStorage.setItem(STARTED + bill.uuid, closed!);
        finish();
    }, [went]);
    // The form lives as long as it is open, and not longer than this page. It is here and
    // not in a component of its own, which StrictMode would mount twice.
    useEffect(() => {
        if (!open) return undefined;
        const { form } = open, look = () => {
            top.current?.scrollIntoView({ block: 'start' });
            // What had the focus is gone: the Pay button, or the form.
            (panel.current ?? paper.current)?.focus({ preventScroll: true });
        };
        form.mount(place.current!, finish);
        look();
        return () => {
            form.destroy();
            setPaying(null);
            look();
        };
    }, [open]);
    // Paid in another tab, or here and the server was faster than the form.
    useEffect(() => { if (open && !bill.can_pay_online) finish(); }, [open, bill.can_pay_online]);
    return (
        <div ref={top} className="bill-stack">
            {banner}
            {open && (
                <section ref={panel} tabIndex={-1} className="panel bill-pay" aria-label="Payment form">
                    <header className="bill-head">
                        <div>
                            <div className="eyebrow">Invoice {bill.number}</div>
                            <h2 className="panel-title">Pay {money(open.payment.amount, open.payment.currency)}</h2>
                        </div>
                        <TestChip mode={bill.mode} />
                        <button type="button" className="btn bill-end" onClick={close}>Close</button>
                    </header>
                    <div ref={place} className="bill-form" />
                </section>
            )}
            <article ref={paper} tabIndex={-1} className="panel panel-pad bill-stack" aria-label={`Invoice ${bill.number}`}>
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
                <AtTheBank bill={bill} />
                {!open && <Actions account={account} base={base} bill={bill} back={back} canPay={account.can.pay && !checking} onForm={setPaying} />}
                <Facts bill={bill} />
                <Lines bill={bill} />
                <Totals bill={bill} />
                <Records bill={bill} busy={checking || !!open} />
            </article>
        </div>
    );
}

/** A transfer that is still to come, and a payment that the customer's bank asks about. */
function AtTheBank({ bill }: { bill: MyInvoice }) {
    const { transfer, currency } = bill, arrived = arrivedOf(bill);
    return (
        <>
            {transfer && (
                <section className="bill-banner bill-banner-info" aria-label="Bank transfer">
                    <div>
                        <b>Waiting for your bank transfer</b>
                        <p>{arrived > 0 && `${money(arrived, currency)} has arrived. `}Still missing: {money(transfer.missing_amount, currency)}.{arrived > 0 && ' Send the rest in the same way.'}</p>
                        <p>We wait for it until {fmt.date(transfer.waits_until)}.</p>
                    </div>
                    <a className="btn btn-primary" href={transfer.url} target="_blank" rel="noopener noreferrer">See where to send it</a>
                </section>
            )}
            {bill.is_disputed && (
                <p className="bill-banner bill-banner-warning">
                    Your bank has an open dispute about a payment on this bill. {bill.balance_amount > 0 ? 'What it took back is owed again.' : 'You do not have to pay now.'} If you did not ask your bank for this, call them.
                </p>
            )}
        </>
    );
}

function Actions({ account, base, bill, back, canPay, onForm }: PageProps & { bill: MyInvoice; back: string; canPay: boolean; onForm: (paying: Paying) => void }) {
    const { uuid, revision, currency } = bill;
    const navigate = useNavigate(), returnUrl = new URL(useHref(back), window.location.href).href;
    const allow = useMyBillingAction('approve_charge'), print = useMyBillingAction('print');
    const credit = Math.min(bill.balance_amount, account.credit_amount);

    // A result above it is about the payment before this.
    const showBill = () => navigate(`${base}/invoices/${uuid}`, { replace: true });
    const pay = async () => {
        const done = await openPay({ uuid, account: account.uuid, returnUrl });
        if (!done) return;
        const { payment, form, redirect_url } = done;
        // The bill itself says what it waits for, now and when they come back another day.
        if (payment.status === 'awaiting_transfer') return showBill();
        sessionStorage.setItem(STARTED + uuid, payment.uuid);
        if (form) {
            showBill();
            onForm({ payment, form });
        } else if (redirect_url) window.location.assign(redirect_url);
        else navigate(back);
    };
    const useCredit = async () => {
        if (await openUseCredit({ uuid, account: account.uuid })) showBill();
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
            {allow.isSuccess && !bill.needs_approval && !bill.charge_on && bill.balance_amount > 0 && !bill.transfer && !bill.is_disputed && (
                <p className="bill-note">It is not charged by itself. Pay it here, or look at your <Link to={`${base}/methods`}>payment methods</Link>.</p>
            )}
            {bill.status !== 'void' && (
                <div className="bill-actions">
                    {canPay && canPayOnline(bill) && <button type="button" className={bill.transfer ? 'btn' : 'btn btn-primary'} onClick={() => void pay()}>{bill.transfer ? 'Pay another way' : 'Pay'}</button>}
                    {canPay && credit > 0 && bill.status !== 'processing' && <button type="button" className="btn" onClick={() => void useCredit()}>Use {money(credit, currency)} of credit</button>}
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
            <Fact label="From"><Party {...issuer} />{issuer.tax_ids?.map(({ name, value }) => `\n${name}: ${value}`)}</Fact>
            <Fact label="Bill to"><Party {...bill_to} />{bill_to.tax_number && `\nTax number: ${bill_to.tax_number}`}</Fact>
            <Fact label="Ship to">{addressText(ship_to)}</Fact>
            <Fact label="Date">{fmt.date(bill.issued_on)}</Fact>
            <Fact label="Due">{fmt.date(bill.due_on)}</Fact>
            <Fact label="Your order number">{bill.po_number}</Fact>
            <Fact label="Reference">{bill.reference}</Fact>
        </dl>
    );
}

const less = (amount: number, currency: string) => `−${money(amount, currency)}`;

/** The tax of one line. Its percent says nothing: it can be 0 on a line without tax. */
function LineTax({ line: { zero_tax_reason: reason, tax_amount, tax_percent }, bill: { taxes, tax_notes, currency } }: { line: MyInvoiceLine; bill: MyInvoice }) {
    if (reason === 'customer_exempt') return <small>No tax: you are exempt</small>;
    if (reason === 'reverse_charge') return <small>No tax: you account for it yourself</small>;
    if (tax_amount > 0 || reason === 'zero_rated' || reason === 'too_small') return <small>Tax {tax_percent}%: {money(tax_amount, currency)}</small>;
    return taxes.length || tax_notes.length ? <small>No tax</small> : null;
}

/** Goods at their full price. Discounts and shipping come after the subtotal, as on the printed bill. */
function Lines({ bill }: { bill: MyInvoice }) {
    const { lines, currency } = bill;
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
                                    <LineTax line={line} bill={bill} />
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
    const row = (label: ReactNode, amount: string, big = false) => <div className={big ? 'is-total' : undefined}><dt>{label}</dt><dd>{amount}</dd></div>;
    return (
        <dl className="bill-totals">
            {row('Subtotal', money(bill.subtotal_amount, currency))}
            {bill.discount_amount > 0 && row('Discount', less(bill.discount_amount, currency))}
            {bill.shipping_name && row(`Shipping: ${bill.shipping_name}${waived ? ` (normally ${money(bill.shipping_amount + waived, currency)})` : ''}`, money(bill.shipping_amount, currency))}
            {bill.taxes.map((tax, index) => (
                <Fragment key={index}>{row(<>{tax.name || 'Tax'} {tax.percent}%<small>on {money(tax.taxable_amount, currency)}</small></>, money(tax.amount, currency))}</Fragment>
            ))}
            {row('Total', money(bill.total_amount, currency), true)}
            {bill.credited_amount > 0 && row('Credit notes', less(bill.credited_amount, currency))}
            {goodwill > 0 && row(`Credit from ${bill.issuer.name}`, less(goodwill, currency))}
            {paid > 0 && row('Paid', less(paid, currency))}
            {closed > 0 && row('No longer due', less(closed, currency))}
            {row('Balance', money(bill.balance_amount, currency), true)}
        </dl>
    );
}

const REFUNDS: Record<RefundStatus, (business?: string) => string> = {
    created: () => 'On its way to you',
    submitted: () => 'On its way to you',
    action_required: (business) => `The payment company needs to know which bank account the money must go to. It asked by email, at the address where this account gets its bills. Not sure about that email? Ask ${business} first.`,
    succeeded: () => 'Sent. Your bank can take some days to show it.',
    failed: (business) => `This did not arrive. The money went back to your credit with ${business}.`,
};

function Records({ bill, busy }: { bill: MyInvoice; busy: boolean }) {
    const { currency, issuer } = bill;
    // Not while it is paid another way, or it would be paid twice.
    const mustPay = bill.balance_amount > 0 && bill.status !== 'processing' && !bill.charge_on && !bill.transfer && !busy;
    return (
        <>
            {bill.tax_notes.length > 0 && (
                <section aria-label="Tax">
                    <h3 className="panel-subtitle">Tax</h3>
                    {bill.tax_notes.map((note) => <p key={note}>{note}</p>)}
                </section>
            )}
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
                            <span className="bill-words">
                                {note.number}
                                {note.tax_amount > 0 && <small>Includes tax of {money(note.tax_amount, currency)}</small>}
                                {note.customer_note && <small className="bill-text">{note.customer_note}</small>}
                            </span>
                            <b>{money(note.total_amount, currency)}</b>
                        </div>
                    ))}
                </section>
            )}
            {bill.refunds.length > 0 && (
                <section aria-label="Money sent back">
                    <h3 className="panel-subtitle">Money sent back</h3>
                    {bill.refunds.map((refund, index) => (
                        <div key={index} className="bill-item">
                            <span>{fmt.date(refund.created)}</span>
                            <span className="bill-words">{REFUNDS[refund.status](issuer.name)}</span>
                            <b>{money(refund.amount, refund.currency)}</b>
                        </div>
                    ))}
                </section>
            )}
            {bill.customer_note && <section aria-label="Note"><h3 className="panel-subtitle">Note</h3><p className="bill-text">{bill.customer_note}</p></section>}
            {mustPay && (bill.payment_instructions || !bill.can_pay_online) && (
                <section aria-label="How to pay">
                    <h3 className="panel-subtitle">How to pay</h3>
                    {bill.payment_instructions ? <p className="bill-text">{bill.payment_instructions}</p> : (
                        <p>This bill cannot be paid online now. Ask {issuer.name} how to pay it, and whether a payment is already on its way. {issuer.email && <a href={`mailto:${issuer.email}`}>{issuer.email}</a>}</p>
                    )}
                </section>
            )}
            {issuer.footer && <footer className="bill-foot bill-text">{issuer.footer}</footer>}
        </>
    );
}
