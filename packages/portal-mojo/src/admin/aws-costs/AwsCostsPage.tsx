import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { fmt, MetricCard } from '../../ui';
import {
    awsCostsByService, awsCostsMessage, awsDayName, awsMonthIncomplete, awsMonthName, formatAwsCost, useAwsCosts,
    type AwsCostAmount, type AwsCosts,
} from './data';
import { Message, NUM } from './parts';
import { AllStatements, LatestStatements, Statement, useAwsCostsAddress, type AwsCostsAddress, type OpenYears } from './Statements';

/** The costs, every statement by year, or one statement: the address says which. */
export function AwsCostsPage() {
    const { data: costs, error, refetch } = useAwsCosts();
    const address = useAwsCostsAddress(), { month, all } = address;
    // Here, so that going back to the list finds the same years open.
    const [years, setYears] = useState<OpenYears>({});
    const page = useRef<HTMLDivElement>(null);
    useNewScreen(page, month ?? (all ? 'statements' : 'costs'));
    const failed = error && <Message alert icon="bi-exclamation-triangle" title="Could not load AWS costs" detail={error.message}>
        <button className="btn" type="button" onClick={() => void refetch()}>Retry</button>
    </Message>;
    return <div className="admin-dashboard" ref={page}>
        {month !== null ? <Statement month={month} statements={costs?.statements} address={address} />
            : all ? <AllStatements statements={costs && (costs.statements ?? [])} currency={costs?.currency ?? null} failed={failed} address={address} years={years} onYears={setYears} />
            : <CostsNow costs={costs} failed={failed} address={address} />}
    </div>;
}

/** A new screen starts at its top, with the focus on its heading. The first one leaves both as they are. */
function useNewScreen(page: RefObject<HTMLDivElement | null>, screen: string) {
    const shown = useRef(screen);
    useLayoutEffect(() => {
        if (shown.current === screen) return;
        shown.current = screen;
        // Which of them scrolls depends on where the page is embedded.
        for (let box: HTMLElement | null = page.current; box; box = box.parentElement) box.scrollTop = 0;
        page.current?.querySelector('h1')?.focus({ preventScroll: true });
    }, [page, screen]);
}

function CostsNow({ costs, failed, address }: { costs: AwsCosts | undefined; failed: ReactNode; address: AwsCostsAddress }) {
    return <>
        <header className="admin-dashboard-header">
            <div className="eyebrow">Infrastructure · AWS</div>
            <h1 className="panel-title aws-costs-title" tabIndex={-1}>AWS costs</h1>
            <p className="dim">{costs?.available
                ? <>{costs.account_id && `AWS account ${costs.account_id}, with any accounts it pays for. `}Read {fmt.datetime(costs.read_at)}.</>
                : 'What AWS charges, read once a day.'}</p>
        </header>
        {failed}
        {costs ? costs.available ? <Costs costs={costs} address={address} /> : <NothingSaved reason={costs.reason ?? 'not_read_yet'} /> : !failed && <Loading />}
    </>;
}

function Costs({ costs, address }: { costs: AwsCosts; address: AwsCostsAddress }) {
    const { currency, current, previous, projection, reason } = costs;
    return <>
        {reason && <Notice reason={reason} />}
        <section className="admin-dashboard-kpis" aria-label="Costs by month">
            <MetricCard label="This month so far" icon="bi-calendar3" {...thisMonth(costs)} />
            <MetricCard label="Expected month end" icon="bi-graph-up-arrow" {...monthEnd(projection, currency)} />
            <MetricCard label="Last month" icon="bi-calendar-check" {...lastMonth(costs)} />
        </section>
        <div className="dim">
            <p>AWS can run a day or two behind, so this month and the expected month end may be slightly low.</p>
            <p>{creditsText(costs)}</p>
        </div>
        {costs.statements && <LatestStatements statements={costs.statements} currency={currency} address={address} />}
        <Services costs={{ current, previous, currency }} />
    </>;
}

type Card = { value: ReactNode; hint?: string };
/** In the place of an amount that is not known. Never a zero. */
const words = (text: string, hint?: string): Card => ({ value: <span className="dim text-lg font-semibold">{text}</span>, hint });

function thisMonth({ current, currency }: AwsCosts): Card {
    if (!current) return words('Not read yet');
    const cost = formatAwsCost(current.cost, currency), month = awsMonthName(current.month);
    if (cost) return { value: cost, hint: current.through ? `Through ${awsDayName(current.through)}` : month };
    return current.through ? words('Not known', `AWS has no number for ${month} yet`) : words('No complete day yet', month);
}

function monthEnd({ cost, reason }: AwsCosts['projection'], currency: string | null): Card {
    const projected = formatAwsCost(cost, currency);
    if (projected) return { value: projected, hint: 'Based on AWS’s forecast' };
    if (reason === 'not_read_yet') return words('Not read yet');
    const { title, detail } = awsCostsMessage(reason);
    return words('No projection yet', `${title}. ${detail}`);
}

function lastMonth({ previous, currency }: AwsCosts): Card {
    if (!previous) return words('Not read yet');
    const cost = formatAwsCost(previous.cost, currency), month = awsMonthName(previous.month);
    if (!cost) return words('Not known', `AWS has no number for ${month}`);
    return {
        value: cost,
        hint: [
            month,
            awsMonthIncomplete(previous) && `Through ${awsDayName(previous.through!)}`,
            previous.estimated && 'AWS may still adjust this',
        ].filter(Boolean).join(' · '),
    };
}

function creditsText({ current, previous, currency }: AwsCosts): string {
    const amount = (credits: AwsCostAmount | undefined, when: string) => {
        const text = formatAwsCost(credits, currency);
        return text && Number(credits) !== 0 ? `${text} ${when}` : null;
    };
    const amounts = [amount(current?.credits, 'this month'), amount(previous?.credits, 'last month')].filter(Boolean);
    return `Credits and refunds are left out${amounts.length ? `: ${amounts.join(' and ')}` : ''}.`;
}

function Services({ costs }: { costs: Pick<AwsCosts, 'current' | 'previous' | 'currency'> }) {
    const rows = awsCostsByService(costs);
    if (!rows.length) return null;
    const cell = (amount: AwsCostAmount) => formatAwsCost(amount, costs.currency) ?? <><span aria-hidden="true">—</span><span className="sr-only">None listed</span></>;
    return <section className="panel panel-pad">
        <h2 className="panel-subtitle" id="aws-costs-services">By service</h2>
        <div className="tbl-scroll relative">
            <table className="tbl billing-admin-table" aria-labelledby="aws-costs-services">
                <thead><tr><th scope="col">Service</th><th scope="col" className={NUM}>This month</th><th scope="col" className={NUM}>Last month</th></tr></thead>
                <tbody>{rows.map((row) => <tr key={row.service}><td>{row.service}</td><td className={NUM}>{cell(row.current)}</td><td className={NUM}>{cell(row.previous)}</td></tr>)}</tbody>
            </table>
        </div>
    </section>;
}

/** Above saved numbers: why they are not newer. */
function Notice({ reason }: { reason: string }) {
    const { title, detail } = awsCostsMessage(reason), off = reason === 'disabled';
    return <div className={off ? 'signin-note' : 'signin-note is-warning'} role="status">
        <i className={`bi ${off ? 'bi-info-circle' : 'bi-exclamation-triangle'}`} aria-hidden="true" />
        <div><strong>{title}.</strong> {detail} The numbers below are the last ones saved.</div>
    </div>;
}

function NothingSaved({ reason }: { reason: string }) {
    const icon = reason === 'disabled' ? 'bi-pause-circle' : reason === 'not_read_yet' ? 'bi-hourglass-split' : 'bi-exclamation-triangle';
    return <Message icon={icon} {...awsCostsMessage(reason)} />;
}

function Loading() {
    return <section className="admin-dashboard-kpis" aria-busy="true">
        <span className="sr-only" role="status">Loading AWS costs…</span>
        {['This month so far', 'Expected month end', 'Last month'].map((label) => <MetricCard key={label} label={label} value={<span className="skel" />} />)}
    </section>;
}
