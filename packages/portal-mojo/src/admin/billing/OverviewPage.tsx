import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { money } from '../../billing';
import { useCan, type Params, type PermSpec } from '../../client/runtime';
import { MetricCard } from '../../ui';
import { useCount, useCounts, useSums, type CurrencySum } from './figures';
import {
    ApprovalModel, BillingAccountModel, BillingNoticeModel, BillingProviderModel, DisputeModel, InvoiceModel, PaymentAttemptModel, PaymentModel, ProviderEventModel, TaxRecordModel,
} from './models';
import { BillingPage, today } from './parts';
import { silentSince } from './Providers';
import { useBillingScope } from './scope';

// Real money only: test accounts are left out where the server can tell.
const OPEN = { state: 'issued', balance_amount__gt: 0 }, ISSUED = { mode: 'live', ...OPEN };
const ANSWER = { status: 'open', account__mode: 'live' }, WHICH = { payment__isnull: true, account__mode: 'live' }, UNPLACED = { unplaced: 1, mode: 'live' };

export function OverviewPage() {
    const scope = useBillingScope();
    // Taken once, so a figure is asked for once.
    const [{ day, from, now, silence }] = useState(() => ({ day: today(), from: today(-30), now: Math.floor(Date.now() / 1000), silence: silentSince() }));
    const invoices = useParams(InvoiceModel.permissions.view!), payments = useParams(PaymentModel.permissions.view!), approvals = useParams(ApprovalModel.permissions.view!);
    const attempts = useParams(PaymentAttemptModel.permissions.view!), webhooks = useParams(ProviderEventModel.permissions.view!);
    const emails = useParams(BillingNoticeModel.permissions.view!);
    const disputes = useParams(DisputeModel.permissions.view!), accounts = useParams(BillingAccountModel.permissions.view!);
    const records = useParams(TaxRecordModel.permissions.view!), providers = useParams(BillingProviderModel.permissions.view!);
    const OVERDUE = { ...ISSUED, due_on__lt: day }, WAITING = { state: 'waiting', expires_at__gt: now };
    const RECEIVED = { state: 'cleared', method_kind__not: 'goodwill', received_on__gte: from, account__mode: 'live' };

    const owed = useSums(InvoiceModel.endpoint, 'balance_amount', invoices(ISSUED));
    const overdue = useSums(InvoiceModel.endpoint, 'balance_amount', invoices(OVERDUE));
    const bills = useCounts(InvoiceModel.endpoint, invoices({ mode: 'live' }), {
        drafts: { state: 'draft' }, overdue: { ...OPEN, due_on__lt: day }, failed: { ...OPEN, autopay_state: 'failed' }, asking: { ...OPEN, autopay_state: 'held' }, tax: { state: 'draft', tax_status__in: 'waiting,held' },
    });
    const received = useSums(PaymentModel.endpoint, 'amount', payments(RECEIVED));
    const waiting = useCount(ApprovalModel.endpoint, approvals(WAITING));
    const held = useCount(PaymentAttemptModel.endpoint, attempts({ status: 'held' }));
    const unknown = useCount(BillingNoticeModel.endpoint, emails({ sent_at__isnull: true }));
    const heldWebhooks = useCount(ProviderEventModel.endpoint, scope.group == null ? webhooks({ status: 'held' }) : null);

    const answer = useCount(DisputeModel.endpoint, disputes(ANSWER)), which = useCount(DisputeModel.endpoint, disputes(WHICH)), unplaced = useCount(BillingAccountModel.endpoint, accounts(UNPLACED));
    const SILENT = { is_active: true, checked_through__lt: silence };
    const untold = useCount(TaxRecordModel.endpoint, scope.group == null ? records({ status: 'failed' }) : null), silent = useCount(BillingProviderModel.endpoint, scope.group == null ? providers(SILENT) : null);

    const sums = (label: string, icon: string, figure: Figure<CurrencySum[]>, page: string, filters: Params, hint?: string) => (
        <Card label={label} icon={icon} figure={figure} hint={hint}>
            {(data) => data.length === 0 ? <Link to={scope.link(page, filters)}>Nothing</Link>
                : data.map(({ key, value }) => <Link key={key} to={scope.link(page, { ...filters, currency: key })}>{money(value, key)}</Link>)}
        </Card>
    );
    const count = (label: string, icon: string, figure: Figure<number | null | undefined>, page: string, filters: Params, hint?: string) => (
        <Card label={label} icon={icon} figure={figure} hint={hint}>{(value) => <Link to={scope.link(page, filters)}>{value ?? '—'}</Link>}</Card>
    );
    /** Something rare: left out while there is none. */
    const rare = (...card: Parameters<typeof count>) => card[2].data || card[2].error ? count(...card) : null;
    const part = (name: 'drafts' | 'overdue' | 'failed' | 'asking' | 'tax') => ({ ...bills, data: bills.data?.[name] });
    return (
        <BillingPage title="Overview">
            <section aria-label="Money" className="billing-admin-cards">
                {sums('Owed', 'bi-receipt', owed, 'invoices', ISSUED)}
                {sums('Overdue', 'bi-exclamation-circle', overdue, 'invoices', OVERDUE)}
                {sums('Received in 30 days', 'bi-cash-coin', received, 'payments', RECEIVED, 'Before refunds, and without credit that was given')}
            </section>
            <section aria-label="To do" className="billing-admin-cards">
                {count('Overdue bills', 'bi-calendar-x', part('overdue'), 'invoices', OVERDUE)}
                {count('Charge failed', 'bi-credit-card-2-back', part('failed'), 'follow-up', { billing_tab: 'failed', mode: 'live' })}
                {count("Waiting for the customer's OK", 'bi-hourglass-split', part('asking'), 'follow-up', { billing_tab: 'asking', mode: 'live' })}
                {count('Drafts', 'bi-pencil-square', part('drafts'), 'invoices', { mode: 'live', state: 'draft' })}
                {count('Approvals waiting', 'bi-person-check', waiting, 'approvals', WAITING, 'Also of test accounts')}
                {count('Payments that need a person', 'bi-person-exclamation', held, 'payments', { billing_tab: 'online', status: 'held' }, 'Also of test accounts')}
                {rare('Disputes to answer', 'bi-bank', answer, 'payments', { billing_tab: 'disputes', ...ANSWER })}
                {rare('Returns without a payment', 'bi-question-circle', which, 'payments', { billing_tab: 'disputes', ...WHICH })}
                {rare('Customers with money that pays no bill', 'bi-piggy-bank', unplaced, 'accounts', UNPLACED)}
                {rare('Bills that wait for tax', 'bi-percent', part('tax'), 'follow-up', { billing_tab: 'tax', mode: 'live' })}
                {rare('Tax records that failed', 'bi-file-earmark-x', untold, 'accounting', { billing_tab: 'tax', status: 'failed' }, 'Also of test accounts')}
                {rare('Payment providers without an answer', 'bi-plug', silent, 'setup', { billing_tab: 'providers', ...SILENT }, 'Also for test accounts')}
                {count('Emails to check', 'bi-envelope-exclamation', unknown, 'follow-up', { billing_tab: 'emails' }, 'Also of test accounts')}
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
