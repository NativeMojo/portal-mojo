import { useMyInvoices } from '../hooks';
import { BillTable, Empty, Pager, Pending, useStart, type PageProps } from './parts';

export function Invoices({ account, base }: PageProps) {
    const bills = useMyInvoices({ account: account.uuid, start: useStart(), size: 20 });
    if (!bills.data) return <Pending query={bills} />;
    if (!bills.data.count) return <Empty>There are no bills yet.</Empty>;
    return (
        <section className="panel" aria-label="Invoices">
            <BillTable rows={bills.data.rows} base={base} />
            <Pager page={bills.data} />
        </section>
    );
}
