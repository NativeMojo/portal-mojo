import * as fmt from '../../ui/format';
import { MetricCard } from '../../ui/ui';
import { useMyInvoices, useMyOverview } from '../hooks';
import { money } from '../money';
import type { MyAccount } from '../types';
import { BillTable, Empty, Fact, Pending, addressText, type PageProps } from './parts';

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
                <MetricCard label="Next invoice" value={next_invoice ? fmt.date(next_invoice.date) : 'None'} hint={next_invoice ? `about ${money(next_invoice.estimated_amount, currency)}${next_invoice.plus_tax ? ' plus tax' : ''}` : undefined} />
            </div>
            {nextCharge && <p className="bill-note"><i className="bi bi-arrow-repeat" aria-hidden="true" /> Next automatic charge: <b>{fmt.date(nextCharge)}</b></p>}
            {rows.length ? (
                <section aria-label="Bills to pay">
                    <h3 className="panel-subtitle">Bills to pay</h3>
                    <div className="panel"><BillTable rows={rows} base={base} /></div>
                </section>
            ) : <Empty>There is nothing to pay.</Empty>}
            <Details account={account} />
        </div>
    );
}

/** What goes on new bills. Only the business can change it. */
function Details({ account: { name, billing_address, shipping_address, tax_number, tax_number_confirmed, tax_exemptions } }: { account: MyAccount }) {
    return (
        <section aria-label="Your billing details">
            <h3 className="panel-subtitle">Your billing details</h3>
            <div className="panel panel-pad bill-stack">
                <dl className="bill-facts">
                    <Fact label="Name">{name}</Fact>
                    <Fact label="Billing address">{addressText(billing_address)}</Fact>
                    <Fact label="Shipping address">{addressText(shipping_address)}</Fact>
                    <Fact label="Tax number">{tax_number && <>{tax_number}<small>{tax_number_confirmed ? 'Checked' : 'Not checked yet. It does not change your tax until then.'}</small></>}</Fact>
                    <Fact label="No tax in">{tax_exemptions.map(({ region, expires_on }) => expires_on ? `${region}, until ${fmt.date(expires_on)}` : region).join('\n')}</Fact>
                </dl>
                <p className="dim">New bills use these. To change something, ask the business. Its email is on each bill.</p>
            </div>
        </section>
    );
}
