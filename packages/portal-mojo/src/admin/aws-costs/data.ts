import { useQuery } from '@tanstack/react-query';
import { mojoCall, useAuthSnapshot } from '../../client/runtime';
import { dateFns, fmt } from '../../ui';

export { AWS_COSTS_PERMISSIONS } from '../aws-permissions';

/** Why there is no newer read, or no projection. */
export type AwsCostsReason =
    | 'disabled' | 'not_read_yet' | 'credentials_unavailable' | 'denied' | 'cost_explorer_off'
    | 'data_not_ready' | 'network_unavailable' | 'service_error' | 'insufficient_history';

/** An amount in whole currency units, as the server sent it. null is "not known", never zero. */
export type AwsCostAmount = string | null;

export interface AwsCostsMonth {
    /** 'YYYY-MM', a UTC month. */
    month: string;
    /** Before credits and refunds. */
    cost: AwsCostAmount;
    /** Credits and refunds, normally negative. */
    credits: AwsCostAmount;
    /** 'YYYY-MM-DD', the last UTC day that is counted. */
    through: string | null;
    estimated: boolean;
    services: { service: string; cost: AwsCostAmount }[];
}

/** `data` of `GET /api/aws/costs`. The server answers from what it saved and asks AWS nothing. */
export interface AwsCosts {
    enabled: boolean;
    available: boolean;
    reason: AwsCostsReason | null;
    account_id: string | null;
    currency: string | null;
    /** Epoch seconds of the latest good read, and of the latest try. */
    read_at: number | null;
    attempted_at: number | null;
    requests_this_month: number;
    current: AwsCostsMonth | null;
    previous: AwsCostsMonth | null;
    projection: { cost: AwsCostAmount; reason: AwsCostsReason | null };
}

/** What each reason says, for a read and for the projection alike. */
export const AWS_COSTS_MESSAGES: Readonly<Record<AwsCostsReason, { title: string; detail: string }>> = {
    disabled: {
        title: 'Daily cost reading is off',
        detail: 'AWS charges about 60¢ a month for it. To turn it on, set AWS_COSTS_ENABLED to True in the server’s settings.',
    },
    not_read_yet: { title: 'No costs yet', detail: 'The first read happens within a day.' },
    credentials_unavailable: { title: 'The server could not sign in to AWS', detail: 'Check the AWS access key in the server’s settings.' },
    denied: {
        title: 'AWS refused the request',
        detail: 'Allow ce:GetCostAndUsage and ce:GetCostForecast for the server’s AWS key. If they are allowed, open Cost Explorer once in the AWS console.',
    },
    cost_explorer_off: { title: 'Cost Explorer is off in this AWS account', detail: 'Open it once in the AWS console. The first numbers are ready about a day later.' },
    data_not_ready: { title: 'AWS does not have the numbers ready yet', detail: 'This can take a day after Cost Explorer is first opened. Each daily read tries again.' },
    network_unavailable: { title: 'The server could not reach AWS', detail: 'Each daily read tries again.' },
    service_error: { title: 'AWS could not answer', detail: 'Each daily read tries again.' },
    insufficient_history: { title: 'AWS needs more history', detail: 'It usually takes one full month of costs.' },
};

/** A reason this page does not know, from a newer server, reads as a failed answer. */
export function awsCostsMessage(reason: string | null | undefined): { title: string; detail: string } {
    return reason && Object.hasOwn(AWS_COSTS_MESSAGES, reason) ? AWS_COSTS_MESSAGES[reason as AwsCostsReason] : AWS_COSTS_MESSAGES.service_error;
}

/** An amount in words, or null when it is not known: the caller says so, never "$0.00". */
export function formatAwsCost(amount: AwsCostAmount | undefined, code: string | null): string | null {
    const value = amount == null || amount.trim() === '' ? NaN : Number(amount);
    if (!Number.isFinite(value)) return null;
    const show = (units: number | string) => fmt.currency(units, code ?? 'USD', { unit: 'major' });
    if (value === 0) return show(0);
    return Math.abs(value) < 0.01 ? `less than ${show('0.01')}` : show(amount!);
}

/** `month` and `through` are UTC calendar dates. No `Date`, so no time zone can move them. */
export const awsMonthName = (month: string): string => dateFns.formatForDisplay(dateFns.parseYm(month), 'MMMM YYYY');
export const awsDayName = (day: string): string => dateFns.formatForDisplay(dateFns.parseYmd(day), 'MMM D');

/** Whether the numbers of a past month stop before its last day. */
export function awsMonthIncomplete({ month, through }: Pick<AwsCostsMonth, 'month' | 'through'>): boolean {
    const parsed = dateFns.parseYm(month);
    return parsed != null && through != null && through < `${month}-${dateFns.daysInMonth(parsed.y, parsed.m)}`;
}

export interface AwsServiceCosts { service: string; current: AwsCostAmount; previous: AwsCostAmount }

/** Both months by service, the most expensive of this month first. */
export function awsCostsByService({ current, previous }: Pick<AwsCosts, 'current' | 'previous'>): AwsServiceCosts[] {
    const rows = new Map<string, AwsServiceCosts>();
    for (const [key, month] of [['current', current], ['previous', previous]] as const) {
        for (const { service, cost } of month?.services ?? []) {
            const row = rows.get(service) ?? { service, current: null, previous: null };
            row[key] = cost;
            rows.set(service, row);
        }
    }
    const value = (amount: AwsCostAmount) => amount == null ? -Infinity : Number(amount);
    const higher = (a: AwsCostAmount, b: AwsCostAmount) => value(a) === value(b) ? 0 : value(b) - value(a);
    return [...rows.values()].sort((a, b) => higher(a.current, b.current) || higher(a.previous, b.previous) || a.service.localeCompare(b.service));
}

export async function fetchAwsCosts(): Promise<AwsCosts> {
    const { data } = await mojoCall('/api/aws/costs');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The server sent an answer that this page cannot read.');
    return data as AwsCosts;
}

export function useAwsCosts() {
    const auth = useAuthSnapshot();
    return useQuery({
        queryKey: ['admin-aws-costs', auth.uid],
        queryFn: fetchAwsCosts,
        enabled: auth.authenticated && Boolean(auth.uid),
        staleTime: 5 * 60_000,
    });
}
