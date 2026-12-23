import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AWS_COSTS_MESSAGES, AwsCostsPage, type AwsCostsReason } from 'portal-mojo/admin/observability';
import { setMockAwsCostsScenario, type MockAwsCostsScenario } from 'portal-mojo/client';

const SCENARIOS: Record<MockAwsCostsScenario, string> = {
    normal: 'Normal month', 'first-of-month': 'First of the month', 'new-month': 'New month, not read yet',
    'last-month-estimated': 'Last month still estimated', 'last-month-incomplete': 'Last month incomplete',
    'no-projection': 'No projection', 'no-current-cost': 'AWS has no number for this month',
    'failed-saved': 'Failed read, numbers saved', 'failed-empty': 'Failed read, nothing saved',
    'off-saved': 'Off, numbers saved', 'off-empty': 'Off, nothing saved', 'never-read': 'On, never read',
    loading: 'Loading', 'request-failed': 'The request itself fails',
};
/** What a read, or only the projection, can fail with. */
const READ_REASONS: AwsCostsReason[] = ['denied', 'cost_explorer_off', 'credentials_unavailable', 'data_not_ready', 'network_unavailable', 'service_error'];
const REASONS: Partial<Record<MockAwsCostsScenario, AwsCostsReason[]>> = {
    'failed-saved': READ_REASONS, 'failed-empty': READ_REASONS, 'no-projection': ['insufficient_history', ...READ_REASONS],
};

export function AdminAwsCostsDemo() {
    const qc = useQueryClient();
    const [{ scenario, reason }, setShown] = useState<{ scenario: MockAwsCostsScenario; reason: AwsCostsReason | null }>({ scenario: 'normal', reason: null });
    const [narrow, setNarrow] = useState(false);
    const show = (next: MockAwsCostsScenario, why: AwsCostsReason | null = REASONS[next]?.[0] ?? null) => {
        setMockAwsCostsScenario(next, why);
        qc.removeQueries({ queryKey: ['admin-aws-costs'] });
        setShown({ scenario: next, reason: why });
    };
    useEffect(() => () => { setMockAwsCostsScenario('normal'); qc.removeQueries({ queryKey: ['admin-aws-costs'] }); }, [qc]);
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
