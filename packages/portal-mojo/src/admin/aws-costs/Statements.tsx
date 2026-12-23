import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams, type To } from 'react-router-dom';
import { registerNonFilterParams } from '../../client/runtime';
import { dateFns } from '../../ui';
import {
    awsMonthName, awsPeriod, awsStatementTotals, awsStatementYears, formatAwsCost, isAwsMonth, useAwsStatement,
    type AwsCostAmount, type AwsStatement, type AwsStatementMonth,
} from './data';
import { Message, NUM } from './parts';

// The screen of the page is in the address. These are not filters of a table.
const KEYS = ['costs_month', 'costs_view', 'costs_from'] as const;
registerNonFilterParams(...KEYS);

export interface AwsCostsAddress {
    /** The month of one statement, exactly as it is in the address. null on the other screens. */
    month: string | null;
    /** The list of every statement. */
    all: boolean;
    toCosts: To;
    toAll: To;
    /** Back from a statement: to the list that it was opened from. */
    fromAll: boolean;
    toMonth: (month: string, fromAll: boolean) => To;
}

export function useAwsCostsAddress(): AwsCostsAddress {
    const [search] = useSearchParams();
    /** Changes the keys of this page and keeps the others. */
    const to = (own: Partial<Record<typeof KEYS[number], string>>): To => {
        const next = new URLSearchParams(search);
        for (const key of KEYS) {
            if (own[key]) next.set(key, own[key]);
            else next.delete(key);
        }
        return { search: next.toString() };
    };
    const month = search.get('costs_month');
    return {
        month,
        all: month === null && search.get('costs_view') === 'statements',
        toCosts: to({}),
        toAll: to({ costs_view: 'statements' }),
        fromAll: search.get('costs_from') === 'statements',
        toMonth: (next, fromAll) => to({ costs_month: next, costs_from: fromAll ? 'statements' : undefined }),
    };
}

const NONE = 'No statements yet. The first one appears here once a full month has been read.';
/** The words in the place of an amount that is not known. Never a zero. */
const money = (cost: AwsCostAmount, currency: string | null) => formatAwsCost(cost, currency) ?? 'Not known';
const icon = (name: string) => <i className={`bi bi-${name}`} aria-hidden="true" />;

function Months({ months, currency, to }: { months: AwsStatementMonth[]; currency: string | null; to: (month: string) => To }) {
    return <ul className="aws-statement-list">{months.map(({ month, cost }) => <li key={month}>
        <Link className="aws-statement-row" to={to(month)}><span>{awsMonthName(month)}</span><b>{money(cost, currency)}</b>{icon('chevron-right')}</Link>
    </li>)}</ul>;
}

/** On the costs page: the latest three. */
export function LatestStatements({ statements, currency, address }: { statements: AwsStatementMonth[]; currency: string | null; address: AwsCostsAddress }) {
    return <section className="panel panel-pad">
        <h2 className="panel-subtitle">Monthly statements</h2>
        {statements.length ? <>
            <Months months={statements.slice(0, 3)} currency={currency} to={(month) => address.toMonth(month, false)} />
            <Link className="btn btn-compact aws-statement-more" to={address.toAll}>All statements</Link>
        </> : <p className="dim aws-statement-none">{NONE}</p>}
    </section>;
}

/** The printed sheet is white in both themes, so it does not take the theme's colours. */
const PAPER = {
    '--ink': '#1f2733', '--ink-strong': '#0f1520', '--mute': '#5d6675', '--line': '#d5dae2', '--line-soft': '#e6e9ee', '--surface': '#fff',
    '--ok': '#14733c', '--ok-soft': '#e2f5ea', '--warn': '#8a5f14', '--warn-soft': 'rgba(176, 122, 31, 0.14)',
} as CSSProperties;

const Back = ({ to, children }: { to: To; children: ReactNode }) => <Link className="btn btn-compact aws-statement-back" to={to}>{icon('arrow-left')} {children}</Link>;

/** Which years the reader opened or closed. The newest one starts open. */
export type OpenYears = Readonly<Record<string, boolean>>;

/** Every statement, by year. `statements` is undefined until the server answered. */
export function AllStatements({ statements, currency, failed, address, years, onYears }: {
    statements: AwsStatementMonth[] | undefined; currency: string | null; failed: ReactNode; address: AwsCostsAddress;
    years: OpenYears; onYears: (years: OpenYears) => void;
}) {
    const byYear = awsStatementYears(statements ?? []), first = statements?.at(-1);
    return <>
        <header className="admin-dashboard-header">
            <Back to={address.toCosts}>AWS costs</Back>
            <div className="eyebrow">Infrastructure · AWS</div>
            <h1 className="panel-title aws-costs-title" tabIndex={-1}>Monthly statements</h1>
            {first && <p className="dim">Every finished month since {awsMonthName(first.month)}.</p>}
        </header>
        {failed}
        {statements ? <section className="panel panel-pad">
            {byYear.map(({ year, months, cost }, index) => {
                const open = years[year] ?? index === 0;
                return <div className="aws-statement-year" key={year}>
                    <button className="aws-statement-row" type="button" aria-expanded={open} onClick={() => onYears({ ...years, [year]: !open })}>
                        <strong>{year}</strong><small>{months.length === 1 ? '1 month' : `${months.length} months`}</small><b>{money(cost, currency)}</b>{icon(open ? 'chevron-up' : 'chevron-down')}
                    </button>
                    {open && <Months months={months} currency={currency} to={(month) => address.toMonth(month, true)} />}
                </div>;
            })}
            {!first && <p className="dim aws-statement-none">{NONE}</p>}
        </section> : !failed && <Loading what="statements" />}
    </>;
}

/** One statement. `statements` is for Previous and Next, and undefined while it is not known. */
export function Statement({ month, statements = [], address }: { month: string; statements?: AwsStatementMonth[]; address: AwsCostsAddress }) {
    const known = isAwsMonth(month), { data, error, refetch } = useAwsStatement(known ? month : null);
    const statement = data?.statement, name = known ? awsMonthName(month) : 'Unknown month';
    // By name, so that a month without a statement has neighbours too.
    const older = known ? statements.find((row) => row.month < month) : undefined;
    const newer = known ? statements.filter((row) => row.month > month).at(-1) : undefined;
    const step = (word: string, to: AwsStatementMonth | undefined, label: ReactNode) => to
        ? <Link className="btn" to={address.toMonth(to.month, address.fromAll)} aria-label={`${word}: ${awsMonthName(to.month)}`}>{label}</Link>
        : <button className="btn" type="button" disabled>{label}</button>;
    return <>
        <header className="admin-dashboard-header">
            {address.fromAll ? <Back to={address.toAll}>All statements</Back> : <Back to={address.toCosts}>AWS costs</Back>}
            <div className="aws-statement-head">
                <div><div className="eyebrow">Monthly statement</div><h1 className="panel-title aws-costs-title" tabIndex={-1}>{name}</h1></div>
                <div className="bill-actions">
                    {step('Previous', older, <>{icon('chevron-left')} Previous</>)}
                    {step('Next', newer, <>Next {icon('chevron-right')}</>)}
                    <button className="btn" type="button" disabled={!statement} onClick={() => window.print()}>{icon('printer')} Print or save as PDF</button>
                </div>
            </div>
        </header>
        {error && <Message alert icon="bi-exclamation-triangle" title="Could not load this statement" detail={error.message}>
            <button className="btn" type="button" onClick={() => void refetch()}>Retry</button>
        </Message>}
        {statement ? <>
            {statement.estimated && <div className="signin-note is-warning" role="status">
                {icon('exclamation-triangle')}
                <div><strong>These amounts can still change.</strong> AWS has not closed {name.split(' ')[0]} yet. The statement becomes final when it does.</div>
            </div>}
            <section className="panel panel-pad bill-stack"><Figures account={data.account_id} statement={statement} /></section>
            {createPortal(<div className="aws-statement-sheet" style={PAPER} aria-hidden="true">
                <header><div><div className="eyebrow">AWS cost statement</div><h1>{name}</h1></div><p>Made {dateFns.formatForDisplay(dateFns.today(), 'MMM D, YYYY')}</p></header>
                <div className="bill-stack"><Figures account={data.account_id} statement={statement} /></div>
            </div>, document.body)}
        </> : data || !known
            ? <Message icon="bi-calendar-x" title={known ? `No statement for ${name}` : 'No statement for this month'} detail="No costs are saved for this account in that month." />
            : !error && <Loading what="this statement" />}
    </>;
}

/** The same on screen and on paper. */
function Figures({ account, statement }: { account: string | null; statement: AwsStatement }) {
    const { rows, services, tax, total, credits, afterCredits } = awsStatementTotals(statement);
    const show = (amount: AwsCostAmount) => money(amount, statement.currency);
    return <>
        <dl className="bill-facts">
            <div><dt>AWS account</dt><dd>{account ? `${account}, with any accounts it pays for` : 'Not known'}</dd></div>
            <div><dt>Period</dt><dd>{awsPeriod(statement)}</dd></div>
            <div><dt>Status</dt><dd>{statement.estimated ? <span className="chip chip-warning">Not final yet</span> : <span className="chip chip-success">Final</span>}</dd></div>
        </dl>
        <table className="tbl billing-admin-table" aria-label={`Costs of ${awsMonthName(statement.month)} by service`}>
            <thead><tr><th scope="col">Service</th><th scope="col" className={NUM}>Cost</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.service}><td>{row.service}</td><td className={NUM}>{show(row.cost)}</td></tr>)}</tbody>
        </table>
        <dl className="bill-totals">
            <div><dt>Services</dt><dd>{show(services)}</dd></div>
            <div><dt>Tax</dt><dd>{show(tax)}</dd></div>
            <div className="is-total"><dt>Total</dt><dd>{show(total)}</dd></div>
            {credits !== null && <>
                <div><dt>Credits and refunds</dt><dd>{show(credits)}</dd></div>
                <div className="is-total"><dt>After credits and refunds</dt><dd>{show(afterCredits)}</dd></div>
            </>}
        </dl>
        <p className="bill-foot">Made from AWS’s cost data. The invoice AWS sends you is the official bill, and can differ slightly.</p>
    </>;
}

function Loading({ what }: { what: string }) {
    return <section className="panel panel-pad bill-stack aws-statement-loading" aria-busy="true">
        <span className="sr-only" role="status">Loading {what}…</span>
        {Array.from({ length: 8 }, (_, line) => <span className="skel" key={line} />)}
    </section>;
}
