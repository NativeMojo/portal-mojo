/** Fixture-only `GET /api/aws/costs` and its statements. The central mock checks who asks. No real account or amount. */
import type { AwsCosts, AwsCostsMonth, AwsCostsReason } from '../admin/aws-costs/data';

export const mockAwsCostsScenarios = [
    'normal', 'first-of-month', 'new-month', 'last-month-estimated', 'last-month-incomplete', 'no-projection', 'no-current-cost',
    'failed-saved', 'failed-empty', 'off-saved', 'off-empty', 'never-read', 'loading', 'request-failed',
    'no-statements', 'statement-not-final', 'statement-missing', 'statement-loading', 'statement-failed', 'older-server',
] as const;
export type MockAwsCostsScenario = typeof mockAwsCostsScenarios[number];
let scenario: MockAwsCostsScenario = 'normal', why: AwsCostsReason | null = null;

/** `reason` is what the two failed scenarios and `no-projection` give. Without one they use a common reason. */
export function setMockAwsCostsScenario(value: MockAwsCostsScenario, reason: AwsCostsReason | null = null): void {
    if (!mockAwsCostsScenarios.includes(value)) throw new Error('Unknown AWS costs fixture');
    scenario = value; why = reason;
}

const at = (iso: string) => Date.parse(iso) / 1000;
function month(name: string, through: string | null, estimated: boolean, credits: string | null, costs: Record<string, string>): AwsCostsMonth {
    const services = Object.entries(costs).map(([service, cost]) => ({ service, cost })).sort((a, b) => Number(b.cost) - Number(a.cost));
    const cost = services.length ? (services.reduce((sum, row) => sum + Math.round(Number(row.cost) * 1e6), 0) / 1e6).toFixed(6) : null;
    return { month: name, cost, credits, through, estimated, services };
}
const NOVEMBER = {
    'Amazon Relational Database Service': '842.310400', 'Amazon Elastic Compute Cloud - Compute': '701.552816', 'EC2 - Other': '188.420551', Tax: '164.900000',
    'Amazon Elastic Load Balancing': '84.708000', 'Amazon ElastiCache': '81.600000', 'Amazon Simple Storage Service': '53.901127', AmazonCloudWatch: '30.114900',
    'Amazon Registrar': '14.000000', 'AWS Key Management Service': '4.000000', 'Amazon Simple Notification Service': '0.006300',
};
const DECEMBER = {
    'Amazon Relational Database Service': '617.694293', 'Amazon Elastic Compute Cloud - Compute': '514.472065', 'EC2 - Other': '138.175070', Tax: '120.926700',
    'Amazon Elastic Load Balancing': '62.119200', 'Amazon ElastiCache': '59.840000', 'Amazon Simple Storage Service': '41.275518', AmazonCloudWatch: '22.310075',
    'AWS WAF': '5.000000', 'AWS Key Management Service': '3.000000', 'Amazon Simple Notification Service': '0.004100',
};
/** What the first two days of a month come to. */
const EARLY = { 'Amazon Relational Database Service': '56.154027', 'Amazon Elastic Compute Cloud - Compute': '46.770188', 'EC2 - Other': '12.561370' };

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** What each earlier month came to beside November 2026, the newest first. Only so that the months differ. */
const PARTS = [0.962, 0.941, 0.985, 0.918, 0.874, 0.861, 0.842, 0.829, 0.764, 0.781, 0.752, ...Array.from({ length: 33 }, (_, i) => 0.745 - i * 0.0125 + (i * 7 % 5) * 0.006)];
const CREDITS: Record<string, string> = { '2026-10': '-120.000000', '2026-06': '-64.200000' };
/** Every finished month before November 2026, back to March 2023. */
const EARLIER = PARTS.map((part, back) => {
    const months = 2026 * 12 + 9 - back, year = Math.floor(months / 12), name = `${year}-${String(months % 12 + 1).padStart(2, '0')}`;
    const costs = Object.fromEntries(Object.entries(NOVEMBER).map(([service, cost]) => [service, (Number(cost) * part).toFixed(6)]));
    return month(name, `${name}-${year % 4 === 0 && months % 12 === 1 ? 29 : DAYS[months % 12]}`, false, CREDITS[name] ?? '0.000000', costs);
});

const november = () => month('2026-11', '2026-11-30', false, '-120.000000', NOVEMBER);
const normal = (): AwsCosts => ({
    enabled: true, available: true, reason: null, account_id: '123456789012', currency: 'USD',
    read_at: at('2026-12-23T14:40:00Z'), attempted_at: at('2026-12-23T14:40:00Z'), requests_this_month: 46,
    current: month('2026-12', '2026-12-22', true, '-45.500000', DECEMBER), previous: november(),
    projection: { cost: '2232.184500', reason: null },
});
const empty = (reason: AwsCostsReason): AwsCosts => ({
    enabled: reason !== 'disabled', available: false, reason, account_id: null, currency: null, read_at: null,
    attempted_at: reason === 'disabled' || reason === 'not_read_yet' ? null : at('2026-12-23T14:40:00Z'),
    requests_this_month: 0, current: null, previous: null, projection: { cost: null, reason: 'not_read_yet' },
});

/** The costs without the list of statements. */
function answer(): AwsCosts {
    const costs = normal();
    switch (scenario) {
        case 'first-of-month': return {
            ...costs, read_at: at('2026-12-01T14:40:00Z'), attempted_at: at('2026-12-01T14:40:00Z'), requests_this_month: 2,
            current: month('2026-12', null, true, null, {}), previous: { ...november(), estimated: true }, projection: { cost: '2190.450000', reason: null },
        };
        // The last read was on the last day of November, so that day is not in it.
        case 'new-month': return {
            ...costs, read_at: at('2026-11-30T14:40:00Z'), attempted_at: at('2026-11-30T14:40:00Z'), requests_this_month: 0,
            current: null, previous: { ...november(), through: '2026-11-29', estimated: true }, projection: { cost: null, reason: 'not_read_yet' },
        };
        case 'last-month-estimated': return {
            ...costs, read_at: at('2026-12-03T14:40:00Z'), attempted_at: at('2026-12-03T14:40:00Z'), requests_this_month: 6,
            current: month('2026-12', '2026-12-02', true, '0', EARLY), previous: { ...november(), estimated: true, credits: '0' }, projection: { cost: '2201.730000', reason: null },
        };
        case 'last-month-incomplete': return {
            ...costs, reason: 'credentials_unavailable', read_at: at('2026-11-24T14:40:00Z'), requests_this_month: 0,
            current: null, previous: { ...november(), through: '2026-11-23', estimated: true }, projection: { cost: null, reason: 'not_read_yet' },
        };
        case 'no-projection': return { ...costs, projection: { cost: null, reason: why ?? 'insufficient_history' } };
        case 'no-current-cost': return { ...costs, current: month('2026-12', '2026-12-22', true, null, {}), projection: { cost: null, reason: 'data_not_ready' } };
        case 'failed-saved': return { ...costs, reason: why ?? 'service_error', attempted_at: at('2026-12-25T14:40:00Z') };
        case 'failed-empty': return empty(why ?? 'denied');
        case 'off-saved': return { ...costs, enabled: false, reason: 'disabled' };
        case 'off-empty': return empty('disabled');
        case 'never-read': return empty('not_read_yet');
        case 'no-statements': return { ...costs, previous: month('2026-11', null, true, null, {}) };
        case 'statement-not-final': return { ...costs, previous: { ...november(), estimated: true } };
        default: return costs;
    }
}

/** The finished months that are saved, the newest first. */
function saved({ previous }: AwsCosts): AwsCostsMonth[] {
    if (!previous?.cost) return [];
    return [previous, ...EARLIER].slice(0, scenario === 'statement-missing' ? -1 : undefined);
}

const FAILED = { status: false, error: 'The server could not be reached.', error_code: 503 };

export function awsCostsMock(): unknown {
    if (scenario === 'loading') return new Promise(() => {});
    if (scenario === 'request-failed') return FAILED;
    const costs = answer();
    if (scenario === 'older-server') return { status: true, data: costs };
    return { status: true, data: { ...costs, statements: saved(costs).map(({ month, cost, estimated }) => ({ month, cost, estimated })) } };
}

/** `name` is what the path ends with. A text that is not a month has no statement either. */
export function awsStatementMock(name: string): unknown {
    if (scenario === 'loading' || scenario === 'statement-loading') return new Promise(() => {});
    if (scenario === 'request-failed' || scenario === 'statement-failed') return FAILED;
    if (scenario === 'older-server') return { status: false, error: 'Not found', error_code: 404 };
    const costs = answer(), found = saved(costs).find((row) => row.month === name);
    return { status: true, data: { account_id: costs.account_id, statement: found ? { ...found, currency: costs.currency } : null } };
}
