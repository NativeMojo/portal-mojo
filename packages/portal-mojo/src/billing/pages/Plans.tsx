// The plans of an account. Changing one waits for #14835.
import { Link } from 'react-router-dom';
import * as fmt from '../../ui/format';
import { modal } from '../../ui/modal';
import { toast } from '../../ui/toast';
import { Badge } from '../../ui/ui';
import { useMyBillingAction, useMyOverview, useMySubscriptions } from '../hooks';
import { money } from '../money';
import type { MyAccount, MySubscription, SubscriptionStatus } from '../types';
import { Empty, Fact, Pending, dayBefore, periodText, quantity, sayError, type PageProps } from './parts';

const STATUS: Record<SubscriptionStatus, readonly [text: string, tone: fmt.Tone]> = {
    pending: ['Not started', 'info'], active: ['Active', 'success'], past_due: ['Payment overdue', 'danger'], ended: ['Ended', 'muted'],
};

export function Plans({ account, base }: PageProps) {
    const plans = useMySubscriptions(account.uuid), plusTax = useMyOverview(account.uuid).data?.next_invoice?.plus_tax ?? false;
    if (!plans.data) return <Pending query={plans} />;
    if (!plans.data.count) return <Empty>There are no plans here.</Empty>;
    // What is over comes last.
    const rows = [...plans.data.rows].sort((a, b) => Number(a.status === 'ended') - Number(b.status === 'ended'));
    return <div className="bill-stack">{rows.map((plan) => <Plan key={plan.uuid} row={plan} base={base} can={account.can} plusTax={plusTax} />)}</div>;
}

/** What cancelling does, as the server decides it. */
function whatHappens({ status, pay_invoice, period_end }: MySubscription): string {
    if (pay_invoice) return 'The sign-up stops and its bill is cancelled.';
    if (status === 'pending') return 'It will not start.';
    const today = new Date().toLocaleDateString('en-CA');
    if (period_end && period_end > today) return `It works until ${fmt.date(dayBefore(period_end))}, then it ends. Days already billed are not given back.`;
    return 'It ends today. The days used so far are still billed.';
}

function Plan({ row, base, can, plusTax }: { row: MySubscription; base: string; can: MyAccount['can']; plusTax: boolean }) {
    const cancel = useMyBillingAction('cancel'), { plan, status, ends_on } = row;
    const [text, tone] = row.pay_invoice ? ['Waiting for payment', 'warning'] as const : STATUS[status];
    // An account can have several of one plan.
    const name = [plan.name, row.reference].filter(Boolean).join(': ');
    const price = row.unit_amount == null ? null : `${row.quantity === 1 ? '' : `${quantity(row.quantity)} × `}${money(row.unit_amount, row.currency)} per ${plan.interval}${plusTax && status !== 'ended' ? ' plus tax' : ''}`;
    // A sign-up has its first period before it is paid.
    const isSignUp = status === 'pending' && row.period_start != null, isDropped = isSignUp && !row.pay_invoice;

    const end = async () => {
        const sure = await modal.confirm({
            title: `Cancel ${name}?`, confirmText: 'Cancel plan', cancelText: 'Keep plan', danger: true,
            message: <div className="bill-lines"><p>{whatHappens(row)}</p><p><b>Only the business can undo this.</b></p></div>,
        });
        if (sure) cancel.mutate({ uuid: row.uuid, revision: row.revision }, { onSuccess: () => { toast.success(`${name} was cancelled.`); }, onError: sayError });
    };
    return (
        <section className="panel panel-pad bill-stack" aria-label={plan.name}>
            <header className="bill-head">
                <h3 className="panel-title">{plan.name}</h3><Badge tone={tone}>{text}</Badge>
                {can.cancel && !ends_on && status !== 'ended' && <button type="button" className="btn btn-compact bill-end" disabled={cancel.isPending} onClick={() => void end()}>Cancel plan</button>}
            </header>
            {plan.description && <p className="dim">{plan.description}</p>}
            <dl className="bill-facts">
                <Fact label="For">{row.reference}</Fact>
                <Fact label="Price">{price}</Fact>
                {status === 'pending' && !isSignUp && <Fact label="Starts on">{fmt.date(row.starts_on)}</Fact>}
                <Fact label="Period">{!isDropped && row.period_start && row.period_end && periodText(row.period_start, row.period_end)}</Fact>
                <Fact label="Next invoice">{row.bills_on && fmt.date(row.bills_on)}</Fact>
                {/* One that ends before it starts never ran. */}
                <Fact label="Last day">{ends_on && ends_on > row.starts_on && fmt.date(dayBefore(ends_on))}</Fact>
            </dl>
            {isDropped && <p>Its first bill was cancelled, so it does not start. Ask the business.</p>}
            {row.pay_invoice && <div><Link className="btn btn-primary" to={`${base}/invoices/${row.pay_invoice}`}>{can.pay ? 'See and pay the bill' : 'See the bill'}</Link></div>}
        </section>
    );
}
