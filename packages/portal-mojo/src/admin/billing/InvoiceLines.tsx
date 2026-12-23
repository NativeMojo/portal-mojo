// The lines and totals of a bill, saved or only previewed. Every amount is the server's.
import { money } from '../../billing';
import { fmt } from '../../ui';
import { lastDay } from './parts';
import { NO_TAX, TAX_PROBLEMS, taxName } from './tax';
import type { Invoice, InvoiceLine, InvoicePreview } from './types';

type Priced = InvoicePreview | Invoice;

/** What the project stored with a line, such as a serial number. */
const detailText = (detail: Record<string, unknown>) =>
    Object.entries(detail).filter(([, value]) => value != null && typeof value !== 'object').map(([key, value]) => `${key.replace(/_/g, ' ')}: ${value}`).join(' · ');

const Less = ({ amount, currency }: { amount: number; currency: string }) => <span className="billing-admin-inline">−{money(amount, currency)}</span>;

export function InvoiceLines({ bill, onRemove }: { bill: Priced; onRemove?: (line: InvoiceLine) => void }) {
    const { currency, lines } = bill;
    if (!lines.length) return <p className="dim">No lines yet.</p>;
    return (
        <div className="tbl-scroll">
            <table className="tbl billing-admin-table">
                <thead><tr><th>Description</th><th className="num">Quantity</th><th className="num">Price</th><th className="num">Amount</th>{onRemove && <th aria-label="Remove" />}</tr></thead>
                <tbody>
                    {lines.map((line) => (
                        <tr key={line.position}>
                            <td>
                                {line.description || '—'}
                                {'period_start' in line && line.period_start && <small>{fmt.date(line.period_start)} to {fmt.date(lastDay(line.period_end))}</small>}
                                {detailText(line.detail) && <small>{detailText(line.detail)}</small>}
                                {line.accounting_code && <small>Accounting code: {line.accounting_code}</small>}
                                {line.tax_category && <small>Tax category: {line.tax_category}</small>}
                                {line.discounts?.map((discount) => <small key={discount.key}>{discount.name}: <Less amount={discount.amount} currency={currency} /></small>)}
                                {!!line.waived_amount && <small>Free shipping: <Less amount={line.waived_amount} currency={currency} /></small>}
                                {line.zero_tax_reason && NO_TAX[line.zero_tax_reason] && <small>No tax: {NO_TAX[line.zero_tax_reason]}</small>}
                            </td>
                            <td className="num">{fmt.number(line.quantity, Number.isInteger(line.quantity) ? 0 : String(line.quantity).split('.')[1]!.length)}</td>
                            <td className="num">{money(line.unit_amount, currency)}</td>
                            <td className="num">{money(line.net_amount, currency)}</td>
                            {onRemove && (
                                <td className="num">
                                    {line.kind !== 'shipping' && 'id' in line && (
                                        <button type="button" className="btn-icon" aria-label={`Remove ${line.description || 'line'}`} title="Remove" onClick={() => onRemove(line as InvoiceLine)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
                                    )}
                                </td>
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export function InvoiceTotals({ bill }: { bill: Priced }) {
    const row = (label: string, amount: number | undefined, less = false, strong = false) =>
        amount == null ? null : <div key={label} className={strong ? 'is-total' : undefined}><dt>{label}</dt><dd>{less && amount > 0 ? '−' : ''}{money(amount, bill.currency)}</dd></div>;
    const issued = 'state' in bill && bill.state !== 'draft' ? bill : null, beforeTax = bill.tax_amount == null;
    return (
        <>
            <dl className="billing-admin-totals">
                {row('Subtotal', bill.subtotal_amount)}
                {row('Discount', bill.discount_amount || undefined, true)}
                {row('Shipping', bill.shipping_amount || undefined)}
                {bill.taxes.map((tax) => row(taxName(tax), tax.amount))}
                {row(beforeTax ? 'Total before tax' : 'Total', bill.total_amount, false, true)}
                {issued && row('Credited', issued.credited_amount || undefined, true)}
                {issued && row('Paid', issued.paid_amount || undefined, true)}
                {issued && row('Written off', issued.written_off_amount || undefined, true)}
                {issued && row('Still owed', issued.balance_amount, false, true)}
            </dl>
            {beforeTax && <p className="billing-admin-tax-note">Plus tax. {bill.tax_problem && TAX_PROBLEMS[bill.tax_problem]} You can still create the draft.</p>}
            {'state' in bill && bill.state === 'draft' && !bill.tax_status && <p className="billing-admin-tax-note">No tax was added.</p>}
        </>
    );
}
