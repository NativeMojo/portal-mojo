// Which account is on screen, its tabs, and the route of every page.
import type { ComponentType, ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Select } from '../../ui/Select';
import { warnOnce } from '../../ui/warn-once';
import type { BillingPagesProps, BillingSectionDef, BillingSectionKey } from '../BillingPages';
import { useMyAccounts, useMyInvoice } from '../hooks';
import type { MyAccount } from '../types';
import { Invoice } from './Invoice';
import { Invoices } from './Invoices';
import { MethodAdded, Methods } from './Methods';
import { Overview } from './Overview';
import { Plans } from './Plans';
import { Empty, Pending, TestChip, type PageProps } from './parts';

interface Tab { key: string; label: string; icon: string; show: (props: PageProps) => ReactNode }

const BUILT_IN: Record<BillingSectionKey, { label: string; icon: string; Page: ComponentType<PageProps> }> = {
    overview: { label: 'Overview', icon: 'bi-wallet2', Page: Overview },
    invoices: { label: 'Invoices', icon: 'bi-receipt', Page: Invoices },
    methods: { label: 'Payment methods', icon: 'bi-credit-card', Page: Methods },
    plans: { label: 'Plans', icon: 'bi-box-seam', Page: Plans },
};
const ALL = Object.keys(BUILT_IN) as BillingSectionKey[];

function tabsOf(sections: BillingSectionKey[], extraSections: BillingSectionDef[]): Tab[] {
    const tabs: Tab[] = [];
    const add = (tab: Tab) => {
        if (tabs.some(({ key }) => key === tab.key)) warnOnce(`BillingPages: section "${tab.key}" is there already — dropped`);
        else tabs.push(tab);
    };
    for (const key of sections) {
        if (!(key in BUILT_IN)) { warnOnce(`BillingPages: unknown section "${String(key)}" — dropped`); continue; }
        const { Page, ...tab } = BUILT_IN[key];
        add({ key, ...tab, show: (props) => <Page {...props} /> });
    }
    for (const { render, ...tab } of extraSections) add({ ...tab, show: ({ account }) => render({ account }) });
    return tabs;
}

export default function BillingArea({ basePath, sections = ALL, extraSections = [], groupId }: BillingPagesProps) {
    const accounts = useMyAccounts(), root = basePath.replace(/\/$/, '');
    const mine = accounts.data?.rows.filter((row) => groupId == null || row.group === groupId);
    const first = mine?.find((row) => row.mode === 'live') ?? mine?.[0];
    return (
        <div className="bill-area bill-stack" data-mojo-layout="responsive">
            {!mine ? <Pending query={accounts} /> : !first ? <Empty>There are no bills here yet.</Empty> : (
                <Routes>
                    <Route path="invoice/:invoice" element={<FindInvoice root={root} />} />
                    <Route path=":account/*" element={<AccountPages root={root} mine={mine} tabs={tabsOf(sections, extraSections)} />} />
                    <Route path="*" element={<Navigate to={`${root}/${first.uuid}`} replace />} />
                </Routes>
            )}
        </div>
    );
}

/** For a link that knows only the bill. */
function FindInvoice({ root }: { root: string }) {
    const { invoice = null } = useParams(), found = useMyInvoice(invoice);
    if (!found.data) return <Pending query={found} />;
    return <Navigate to={`${root}/${found.data.account}/invoices/${invoice}`} replace />;
}

function AccountPages({ root, mine, tabs }: { root: string; mine: MyAccount[]; tabs: Tab[] }) {
    const { account: uuid, '*': rest = '' } = useParams(), navigate = useNavigate();
    const account = mine.find((row) => row.uuid === uuid), [tab] = rest.split('/');
    if (!account) return <Navigate to={root || '/'} replace />;
    const base = `${root}/${account.uuid}`, home = tabs[0] && <Navigate to={`${base}/${tabs[0].key}`} replace />;
    return (
        <>
            <header className="bill-head">
                {mine.length > 1 ? (
                    <Select
                        className="bill-accounts" aria-label="Account" value={account.uuid}
                        options={mine.map((row) => ({ value: row.uuid, label: row.name, description: row.mode === 'test' ? `Test, ${row.currency}` : row.currency }))}
                        onChange={(next) => navigate(`${root}/${next}/${tab}`)}
                    />
                ) : <h2 className="panel-title">{account.name}</h2>}
                <TestChip mode={account.mode} />
            </header>
            {tabs.length > 1 && (
                <nav className="bill-tabs" aria-label="Billing">
                    {tabs.map(({ key, label, icon }) => <NavLink key={key} to={`${base}/${key}`} className="mojo-tab"><i className={`bi ${icon}`} aria-hidden="true" /> {label}</NavLink>)}
                </nav>
            )}
            <Routes key={account.uuid}>
                <Route path="invoices/:invoice" element={<OneInvoice root={root} account={account} base={base} />} />
                <Route path="invoices/:invoice/return" element={<OneInvoice root={root} account={account} base={base} returned />} />
                <Route path="methods/added" element={<MethodAdded account={account} base={base} />} />
                {tabs.map(({ key, show }) => <Route key={key} path={key} element={show({ account, base })} />)}
                <Route path="*" element={home} />
            </Routes>
        </>
    );
}

function OneInvoice({ root, returned, ...page }: PageProps & { root: string; returned?: boolean }) {
    const { invoice = '' } = useParams(), found = useMyInvoice(invoice);
    if (!found.data) return <Pending query={found} />;
    if (found.data.account !== page.account.uuid) return <Navigate to={`${root}/${found.data.account}/invoices/${invoice}${returned ? '/return' : ''}`} replace />;
    // Another bill starts afresh.
    return <Invoice key={invoice} bill={found.data} returned={returned} {...page} />;
}
