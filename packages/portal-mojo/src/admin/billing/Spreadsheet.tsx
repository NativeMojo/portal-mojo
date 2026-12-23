// The books of some days as a file, and what the file adds up to.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { money } from '../../billing';
import { DatePicker, toast } from '../../ui';
import { downloadSpreadsheet, useAccountingTotals, type Books } from './accounting';
import { BooksPicker, NO_COMPANY, useBooks } from './BooksPicker';
import { Field, addDays, today } from './parts';
import type { AccountingTotal } from './types';

const KINDS: Record<AccountingTotal['kind'], string> = {
    invoice: 'Invoices', void: 'Voided invoices', credit_note: 'Credit notes', payment: 'Payments', payment_return: 'Returned payments',
    payment_return_reversed: 'Disputes won', refund: 'Refunds', refund_failed: 'Failed refunds', goodwill: 'Goodwill credit', goodwill_return: 'Goodwill taken back',
    payout: 'Payouts',
};

function lastMonth() {
    const ends_on = addDays(`${today().slice(0, 8)}01`, -1);
    return { starts_on: `${ends_on.slice(0, 8)}01`, ends_on };
}

export function Spreadsheet() {
    const choice = useBooks(), [days, setDays] = useState(lastMonth);
    const books: Books = { issuer: choice.issuer?.slug ?? '', mode: choice.mode, ...days };
    const totals = useAccountingTotals(books, !!books.issuer && !!books.starts_on && !!books.ends_on);
    const download = useMutation({ mutationFn: downloadSpreadsheet, onError: (error) => toast.error(error.message) });
    if (choice.none) return NO_COMPANY;
    const error = choice.error ?? totals.error;
    return (
        <div className="billing-admin-books">
            <div className="billing-admin-choices">
                <BooksPicker {...choice} />
                <Field label="First day">
                    {(id) => <DatePicker id={id} required value={days.starts_on} onChange={({ value }) => setDays({ ...days, starts_on: value ?? '' })} />}
                </Field>
                <Field label="Last day">
                    {(id) => <DatePicker id={id} required value={days.ends_on} min={days.starts_on} max={addDays(days.starts_on, 365)} onChange={({ value }) => setDays({ ...days, ends_on: value ?? '' })} />}
                </Field>
            </div>
            <p className="billing-admin-note">What was entered in billing on these days, both included, at most 366 days. It needs no connection.</p>
            {error ? <div className="form-alert" role="alert">{error.message}</div>
                : !totals.data ? <p role="status">Adding up…</p>
                    : !totals.data.length ? <p>Nothing was entered on these days.</p>
                        : (
                            <section className="panel panel-pad" aria-label="What the file adds up to">
                                <div className="tbl-scroll">
                                    <table className="tbl billing-admin-table">
                                        <thead><tr><th>What</th><th className="num">How many</th><th className="num">Total</th></tr></thead>
                                        <tbody>
                                            {totals.data.map((row) => (
                                                <tr key={`${row.kind} ${row.currency}`}>
                                                    <td>{KINDS[row.kind]}</td><td className="num">{row.count}</td><td className="num">{money(row.total_amount, row.currency)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <p className="field-help">Above zero, customers owe more. Below zero, they owe less. A payout is money to your bank and changes nothing that customers owe.</p>
                                <div className="billing-admin-buttons">
                                    <button type="button" className="btn btn-primary" disabled={download.isPending} onClick={() => download.mutate(books)}><i className="bi bi-download" aria-hidden="true" /> Download</button>
                                </div>
                            </section>
                        )}
        </div>
    );
}
