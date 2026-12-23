import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { money } from '../../billing';
import { useCan, type Params, type PermSpec } from '../../client/runtime';
import { MetricCard } from '../../ui';
import { useCount, useCounts, useSums, type CurrencySum } from './figures';
import { ApprovalModel, InvoiceModel, PaymentAttemptModel, PaymentModel, ProviderEventModel } from './models';
import { BillingPage, today } from './parts';
import { useBillingScope } from './scope';

// Real money only: test accounts are left out where the server can tell.
const ISSUED = { mode: 'live', state: 'issued', balance_amount__gt: 0 };

export function OverviewPage() {
    const scope = useBillingScope();
    // Taken once, so a figure is asked for once.
    const [{ day, from, now }] = useState(() => ({ day: today(), from: today(-30), now: Math.floor(Date.now() / 1000) }));
    const invoices = useParams(InvoiceModel.permissions.view!), payments = useParams(PaymentModel.permissions.view!), approvals = useParams(ApprovalModel.permissions.view!);
    const attempts = useParams(PaymentAttemptModel.permissions.view!), webhooks = useParams(ProviderEventModel.permissions.view!);
    const OVERDUE = { ...ISSUED, due_on__lt: day }, WAITING = { state: 'waiting', expires_at__gt: now };
    const RECEIVED = { state: 'cleared', method_kind__not: 'goodwill', received_on__gte: from, account__mode: 'live' };

    const owed = useSums(InvoiceModel.endpoint, 'balance_amount', invoices(ISSUED));
    const overdue = useSums(InvoiceModel.endpoint, 'balance_amount', invoices(OVERDUE));
    const bills = useCounts(InvoiceModel.endpoint, invoices({ mode: 'live' }), { drafts: { state: 'draft' }, overdue: { state: 'issued', balance_amount__gt: 0, due_on__lt: day } });
    // The server takes `account__mode` from a member of one business with #14834.
    const received = useSums(PaymentModel.endpoint, 'amount', scope.group == null ? payments(RECEIVED) : null);
    const waiting = useCount(ApprovalModel.endpoint, approvals(WAITING));
    const held = useCount(PaymentAttemptModel.endpoint, attempts({ status: 'held' }));
    const heldWebhooks = useCount(ProviderEventModel.endpoint, scope.group == null ? webhooks({ status: 'held' }) : null);

    const sums = (label: string, icon: string, figure: Figure<CurrencySum[]>, page: string, filters: Params, hint?: string) => (
        <Card label={label} icon={icon} figure={figure} hint={hint}>
            {(data) => data.length === 0 ? <Link to={scope.link(page, filters)}>Nothing</Link>
                : data.map(({ key, value }) => <Link key={key} to={scope.link(page, { ...filters, currency: key })}>{money(value, key)}</Link>)}
        </Card>
    );
    const count = (label: string, icon: string, figure: Figure<number | null | undefined>, page: string, filters: Params, hint?: string) => (
        <Card label={label} icon={icon} figure={figure} hint={hint}>{(value) => <Link to={scope.link(page, filters)}>{value ?? '—'}</Link>}</Card>
    );
    const part = (name: 'drafts' | 'overdue') => ({ ...bills, data: bills.data?.[name] });
    return (
        <BillingPage title="Overview">
            <section aria-label="Money" className="billing-admin-cards">
                {sums('Owed', 'bi-receipt', owed, 'invoices', ISSUED)}
                {sums('Overdue', 'bi-exclamation-circle', overdue, 'invoices', OVERDUE)}
                {sums('Received in 30 days', 'bi-cash-coin', received, 'payments', RECEIVED, 'Without credit that was given')}
            </section>
            <section aria-label="To do" className="billing-admin-cards">
                {count('Overdue bills', 'bi-calendar-x', part('overdue'), 'invoices', OVERDUE)}
                {count('Drafts', 'bi-pencil-square', part('drafts'), 'invoices', { mode: 'live', state: 'draft' })}
                {count('Approvals waiting', 'bi-person-check', waiting, 'approvals', WAITING, 'Also of test accounts')}
                {count('Payments that need a person', 'bi-person-exclamation', held, 'payments', { billing_tab: 'online', status: 'held' }, 'Also of test accounts')}
                {count('Webhooks that need a person', 'bi-broadcast', heldWebhooks, 'setup', { billing_tab: 'webhooks', status: 'held' }, 'Also of test accounts')}
            </section>
        </BillingPage>
    );
}

/** What a list sends, or null when this person may not read it. */
function useParams(view: PermSpec): (own: Params) => Params | null {
    const { params } = useBillingScope(), { can } = useCan(view);
    return (own) => can ? params(own) : null;
}

interface Figure<T> { data?: T; error: Error | null; fetchStatus: string }

/** Left out when nobody asked for the figure. */
function Card<T>({ label, icon, figure: { data, error, fetchStatus }, hint, children }: { label: string; icon: string; figure: Figure<T>; hint?: string; children: (data: T) => ReactNode }) {
    if (data === undefined && !error && fetchStatus === 'idle') return null;
    const value = error ? <span className="field-error" role="alert">{error.message}</span> : data === undefined ? <span className="skel" /> : <span className="billing-admin-sums">{children(data)}</span>;
    return <MetricCard label={label} icon={icon} value={value} hint={hint} />;
}
