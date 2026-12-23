import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AWS_COSTS_MESSAGES, AwsCostsPage, type AwsCostsReason } from 'portal-mojo/admin/observability';
import { setMockAwsCostsScenario, type MockAwsCostsScenario } from 'portal-mojo/client';

const SCENARIOS: Record<MockAwsCostsScenario, string> = {
    normal: 'Normal month', 'first-of-month': 'First of the month', 'new-month': 'New month, not read yet',
    'last-month-estimated': 'Last month still estimated', 'last-month-incomplete': 'Last month incomplete',
    'no-projection': 'No projection', 'no-current-cost': 'AWS has no number for this month',
    'failed-saved': 'Failed read, numbers saved', 'failed-empty': 'Failed read, nothing saved',
    'off-saved': 'Off, numbers saved', 'off-empty': 'Off, nothing saved', 'never-read': 'On, never read',
    loading: 'Loading', 'request-failed': 'The request itself fails',
    'no-statements': 'No statements yet', 'statement-not-final': 'Statement not final yet', 'statement-missing': 'Month without a statement',
    'statement-loading': 'Statement loading', 'statement-failed': 'Statement could not load', 'older-server': 'Older server, no statements',
};
/** The states of one statement open on it. */
const MONTHS: Partial<Record<MockAwsCostsScenario, string>> = {
    'statement-not-final': '2026-11', 'statement-missing': '2023-03', 'statement-loading': '2026-11', 'statement-failed': '2026-11',
};
/** What a read, or only the projection, can fail with. */
const READ_REASONS: AwsCostsReason[] = ['denied', 'cost_explorer_off', 'credentials_unavailable', 'data_not_ready', 'network_unavailable', 'service_error'];
const REASONS: Partial<Record<MockAwsCostsScenario, AwsCostsReason[]>> = {
    'failed-saved': READ_REASONS, 'failed-empty': READ_REASONS, 'no-projection': ['insufficient_history', ...READ_REASONS],
};

/** The search of this demo with only these keys of the page. */
function pageSearch(search: URLSearchParams, month?: string): URLSearchParams {
    const next = new URLSearchParams(search);
    for (const key of ['costs_month', 'costs_view', 'costs_from']) next.delete(key);
    if (month) next.set('costs_month', month);
    return next;
}

export function AdminAwsCostsDemo() {
    const qc = useQueryClient(), navigate = useNavigate();
    const [search, setSearch] = useSearchParams();
    const [{ scenario, reason }, setShown] = useState<{ scenario: MockAwsCostsScenario; reason: AwsCostsReason | null }>({ scenario: 'normal', reason: null });
    const [narrow, setNarrow] = useState(false);
    const show = (next: MockAwsCostsScenario, why: AwsCostsReason | null = REASONS[next]?.[0] ?? null) => {
        setMockAwsCostsScenario(next, why);
        qc.removeQueries({ queryKey: ['admin-aws-costs'] });
        setShown({ scenario: next, reason: why });
        setSearch(pageSearch(search, MONTHS[next]), { replace: true });
    };
    useEffect(() => () => { setMockAwsCostsScenario('normal'); qc.removeQueries({ queryKey: ['admin-aws-costs'] }); }, [qc]);
    // The next demo starts without the keys of this page. The address has moved on by then, so it is read here.
    useEffect(() => () => {
        const [path, query] = window.location.hash.slice(1).split('?'), left = new URLSearchParams(query);
        if (left.get('demo') !== 'admin-aws-costs') navigate(`${path || '/'}?${pageSearch(left)}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the demo closes
    }, []);
    return <div className="flex flex-col gap-4">
        <div className="panel panel-pad demo-controls flex flex-wrap items-end gap-4">
            <label className="field"><span className="field-label">Costs to show</span><select className="input" value={scenario} onChange={(event) => show(event.target.value as MockAwsCostsScenario)}>
                {Object.entries(SCENARIOS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            {REASONS[scenario] && <label className="field"><span className="field-label">Reason</span><select className="input" value={reason ?? ''} onChange={(event) => show(scenario, event.target.value as AwsCostsReason)}>
                {REASONS[scenario].map((value) => <option key={value} value={value}>{AWS_COSTS_MESSAGES[value].title}</option>)}
            </select></label>}
            <label><input type="checkbox" checked={narrow} onChange={(event) => setNarrow(event.target.checked)} /> 390px wide</label>
        </div>
        <div style={{ width: narrow ? 'min(100%, 390px)' : undefined, minWidth: 0 }}><AwsCostsPage key={`${scenario}:${reason}`} /></div>
    </div>;
}
