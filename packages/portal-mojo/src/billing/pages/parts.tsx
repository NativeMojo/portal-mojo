// The words, tones and small pieces that the customer's billing pages share.
import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isReauthRequired } from '../../client/runtime';
import * as fmt from '../../ui/format';
import { toast } from '../../ui/toast';
import { Badge } from '../../ui/ui';
import type { MyPage } from '../hooks';
import { money } from '../money';
import { billingErrorCode } from '../request';
import type { BillingAddress, BillingDate, MyAccount, MyInvoice, MyInvoiceRow, MyInvoiceStatus, MyPaymentMethod, PaymentMethodKind } from '../types';

/** `base` is the path of this account. */
export interface PageProps { account: MyAccount; base: string }

const INVOICE_WORDS: Record<MyInvoiceStatus, readonly [text: string, tone: fmt.Tone]> = {
    open: ['To pay', 'info'], part_paid: ['Partly paid', 'info'], processing: ['Processing', 'info'], overdue: ['Overdue', 'danger'],
    paid: ['Paid', 'success'], credited: ['Credited', 'muted'], closed: ['Closed', 'muted'], void: ['Cancelled', 'muted'],
};
export function InvoiceStatus({ status }: { status: MyInvoiceStatus }) {
    const [text, tone] = INVOICE_WORDS[status] ?? [status, 'muted'];
    return <Badge tone={tone}>{text}</Badge>;
}

/** A test bill is not a real one. */
export const TestChip = ({ mode }: { mode: string }) => mode === 'test' ? <Badge tone="warning">Test</Badge> : null;

/** `goodwill` is credit from the business, so the page names it by itself. */
export const PAID_WITH: Record<Exclude<PaymentMethodKind, 'goodwill'>, string> = {
    bank: 'Bank', check: 'Check', cash: 'Cash', other: 'Other', card: 'Card',
};

export function methodName({ kind, brand, last4 }: MyPaymentMethod): string {
    const name = brand ? brand[0]!.toUpperCase() + brand.slice(1) : { card: 'Card', bank: 'Bank account', other: 'Payment method' }[kind];
    return last4 ? `${name} ending ${last4}` : name;
}
/** Those that can be charged, the default first. */
export const usable = (methods: MyPaymentMethod[]) =>
    methods.filter((method) => !method.needs_action).sort((a, b) => Number(b.is_default) - Number(a.is_default));

/** The last day of a period: `period_end` and `ends_on` are the first day after it. */
export function dayBefore(day: BillingDate): BillingDate {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 1);
    return date.toISOString().slice(0, 10);
}
export const periodText = (start: BillingDate, end: BillingDate) => `${fmt.date(start)} to ${fmt.date(dayBefore(end))}`;

/** Without decimals that are not there. */
export const quantity = (value: number) => fmt.number(value, String(value).split('.')[1]?.length ?? 0);

/** What is there already of the bank transfer that a bill waits for: it is always for the whole balance. */
export const arrivedOf = ({ balance_amount, transfer }: MyInvoice) => transfer ? balance_amount - transfer.missing_amount : 0;

/** While it waits for a bank transfer, another one is no way to pay it. */
export const canPayOnline = ({ pay_with, transfer }: MyInvoice) => pay_with.some((way) => way !== 'bank_transfer' || !transfer);

export function addressText({ line1, line2, city, region, postal_code, country }: BillingAddress = {}): string {
    return [line1, line2, [city, [region, postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', '), country].filter(Boolean).join('\n');
}

export function errorText(error: unknown): string {
    if (isReauthRequired(error)) return 'For your security, sign in again to make this change.';
    if (billingErrorCode(error) === 'record_changed') return 'This changed since you opened it. What you see now is up to date. Look at it, then try again.';
    return error instanceof Error ? error.message : 'This did not work. Try again.';
}
/** For a write without a dialog. */
export const sayError = (error: unknown) => { toast.error(errorText(error)); };

/** What is on screen before there is an answer. */
export function Pending({ query }: { query: { error: Error | null; refetch: () => unknown } }) {
    if (!query.error) return <div className="panel panel-pad bill-lines" role="status" aria-label="Loading">{[1, 2, 3].map((line) => <span key={line} className="skel skel-block" />)}</div>;
    if (billingErrorCode(query.error) === 'not_found') return <Empty>This bill was not found.</Empty>;
    return (
        <div className="panel panel-pad">
            <div className="form-alert" role="alert">{query.error.message}</div>
            <button type="button" className="btn" onClick={() => void query.refetch()}>Try again</button>
        </div>
    );
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="panel empty-state">{children}</div>;

/** Left out when it is empty. */
export const Fact = ({ label, children }: { label: string; children: ReactNode }) => children ? (
    <div className="bill-fact"><dt>{label}</dt><dd className="bill-text">{children}</dd></div>
) : null;

/** What automatic payment does with a bill. */
const ChargeNote = ({ bill }: { bill: MyInvoiceRow }) =>
    bill.needs_approval ? <Badge tone="warning">Needs your OK</Badge> : bill.charge_on ? <small>Will be charged on {fmt.date(bill.charge_on)}</small> : null;

export function BillTable({ rows, base }: { rows: MyInvoiceRow[]; base: string }) {
    const navigate = useNavigate();
    return (
        <div className="tbl-scroll mojo-stack-records">
            <table className="tbl bill-table">
                <thead><tr><th>Number</th><th>Date</th><th>Due</th><th>Status</th><th className="num">Total</th><th className="num">Balance</th></tr></thead>
                <tbody>
                    {rows.map((bill) => (
                        <tr key={bill.uuid} className="row-click" onClick={(event) => { if (!(event.target as Element).closest('a')) navigate(`${base}/invoices/${bill.uuid}`); }}>
                            <td data-label="Number"><span className="bill-row"><Link to={`${base}/invoices/${bill.uuid}`}>{bill.number}</Link><TestChip mode={bill.mode} /></span></td>
                            <td data-label="Date">{fmt.date(bill.issued_on)}</td>
                            <td data-label="Due">{fmt.date(bill.due_on)}</td>
                            <td data-label="Status"><div><InvoiceStatus status={bill.status} /> <ChargeNote bill={bill} /></div></td>
                            <td data-label="Total" className="num">{money(bill.total_amount, bill.currency)}</td>
                            <td data-label="Balance" className="num">{money(bill.balance_amount, bill.currency)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** Which page is in the address, as `?start=`. */
export const useStart = () => Math.max(0, Number(useSearchParams()[0].get('start')) || 0);
export function Pager({ page: { rows, count, start, size } }: { page: MyPage<unknown> }) {
    const [, setParams] = useSearchParams();
    if (!start && count <= size) return null;
    const go = (next: number) => setParams((params) => {
        if (next > 0) params.set('start', String(next)); else params.delete('start');
        return params;
    });
    return (
        <div className="pager">
            <span className="result-count">{rows.length ? `${start + 1}–${start + rows.length} of ${count}` : 'Nothing here'}</span>
            <div className="pager-controls">
                <button type="button" className="btn-icon" aria-label="Previous page" disabled={!start} onClick={() => go(start - size)}><i className="bi bi-chevron-left" aria-hidden="true" /></button>
                <button type="button" className="btn-icon" aria-label="Next page" disabled={start + size >= count} onClick={() => go(start + size)}><i className="bi bi-chevron-right" aria-hidden="true" /></button>
            </div>
        </div>
    );
}
