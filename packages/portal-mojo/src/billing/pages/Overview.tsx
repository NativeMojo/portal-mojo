import * as fmt from '../../ui/format';
import { MetricCard } from '../../ui/ui';
import { useMyInvoices, useMyOverview } from '../hooks';
import { money } from '../money';
import { BillTable, Empty, Pending, type PageProps } from './parts';

export function Overview({ account, base }: PageProps) {
    const overview = useMyOverview(account.uuid), bills = useMyInvoices({ account: account.uuid, open: true, size: 100 });
    if (!overview.data || !bills.data) return <Pending query={overview.error ? overview : bills} />;
    const { balance_amount, overdue_amount, credit_amount, currency, next_invoice } = overview.data;
    const rows = [...bills.data.rows].sort((a, b) => a.due_on.localeCompare(b.due_on));
    const [nextCharge] = rows.flatMap((bill) => bill.charge_on ?? []).sort();
    return (
        <div className="bill-stack">
            <div className="bill-figures">
                <MetricCard label="Balance" value={money(balance_amount, currency)} />
                <MetricCard label="Overdue" value={money(overdue_amount, currency)} />
                <MetricCard label="Credit" value={money(credit_amount, currency)} />
                <MetricCard label="Next invoice" value={next_invoice ? fmt.date(next_invoice.date) : 'None'} hint={next_invoice ? `about ${money(next_invoice.estimated_amount, currency)}` : undefined} />
            </div>
            {nextCharge && <p className="bill-note"><i className="bi bi-arrow-repeat" aria-hidden="true" /> Next automatic charge: <b>{fmt.date(nextCharge)}</b></p>}
            {rows.length ? (
                <section aria-label="Bills to pay">
                    <h3 className="panel-subtitle">Bills to pay</h3>
                    <div className="panel"><BillTable rows={rows} base={base} /></div>
                </section>
            ) : <Empty>There is nothing to pay.</Empty>}
        </div>
    );
}
