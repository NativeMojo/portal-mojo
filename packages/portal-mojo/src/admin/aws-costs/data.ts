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

/** A finished month in the list of statements. */
export type AwsStatementMonth = Pick<AwsCostsMonth, 'month' | 'cost' | 'estimated'>;

export interface AwsStatement extends AwsCostsMonth { currency: string | null }

/** `data` of `GET /api/aws/costs/statements/<month>`. `statement` is null for a month that is not saved. */
export interface AwsStatementAnswer { account_id: string | null; statement: AwsStatement | null }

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
    /** Every saved finished month, newest first. A server older than the statements does not send it. */
    statements?: AwsStatementMonth[];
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

/** An amount in whole millionths, the smallest part the server sends. */
function millionths(amount: AwsCostAmount): bigint | null {
    const parts = /^(-?)(\d+)(?:\.(\d{1,6})\d*)?$/.exec(amount?.trim() ?? '');
    return parts && BigInt(`${parts[1]}${parts[2]}${(parts[3] ?? '').padEnd(6, '0')}`);
}

/** `plus` less `minus`, exact to the millionth. null when one of them is not known. */
export function addAwsCosts(plus: AwsCostAmount[], minus: AwsCostAmount[] = []): AwsCostAmount {
    let sum = 0n;
    for (const [amounts, sign] of [[plus, 1n], [minus, -1n]] as const) {
        for (const amount of amounts) {
            const value = millionths(amount);
            if (value === null) return null;
            sum += sign * value;
        }
    }
    const digits = String(sum < 0n ? -sum : sum).padStart(7, '0');
    return `${sum < 0n ? '-' : ''}${digits.slice(0, -6)}.${digits.slice(-6)}`;
}

/** `month` and `through` are UTC calendar dates. No `Date`, so no time zone can move them. */
export const awsMonthName = (month: string): string => dateFns.formatForDisplay(dateFns.parseYm(month), 'MMMM YYYY');
export const awsDayName = (day: string): string => dateFns.formatForDisplay(dateFns.parseYmd(day), 'MMM D');

/** Whether a text from the address is a month, and so worth asking the server for. */
export const isAwsMonth = (text: string): boolean => /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(text);

/** The days that a month's numbers cover: 'Nov 1 to Nov 30, 2026'. */
export function awsPeriod({ month, through }: Pick<AwsCostsMonth, 'month' | 'through'>): string {
    const parsed = dateFns.parseYm(month);
    if (!parsed) return '';
    return `${awsDayName(`${month}-01`)} to ${awsDayName(through ?? `${month}-${dateFns.daysInMonth(parsed.y, parsed.m)}`)}, ${parsed.y}`;
}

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

export interface AwsStatementYear { year: string; months: AwsStatementMonth[]; cost: AwsCostAmount }

/** The months by year with the total of each, in the order that they came in. */
export function awsStatementYears(statements: AwsStatementMonth[]): AwsStatementYear[] {
    const years = new Map<string, AwsStatementMonth[]>();
    for (const row of statements) {
        const year = row.month.slice(0, 4), months = years.get(year);
        if (months) months.push(row);
        else years.set(year, [row]);
    }
    return [...years].map(([year, months]) => ({ year, months, cost: addAwsCosts(months.map((row) => row.cost)) }));
}

/** AWS lists the tax as one more service. A statement has it in its totals instead. */
export function awsStatementTotals({ cost, credits, services }: Pick<AwsStatement, 'cost' | 'credits' | 'services'>) {
    const isTax = (row: { service: string }) => row.service === 'Tax';
    const tax = addAwsCosts(services.filter(isTax).map((row) => row.cost));
    return {
        rows: services.filter((row) => !isTax(row)),
        services: addAwsCosts([cost], [tax]), tax, total: cost,
        /** null when there are none, or when they are not known. */
        credits: Number(credits) === 0 ? null : credits,
        afterCredits: addAwsCosts([cost, credits]),
    };
}

async function fetchObject<T>(path: string): Promise<T> {
    const { data } = await mojoCall(path);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The server sent an answer that this page cannot read.');
    return data as T;
}

export const fetchAwsCosts = (): Promise<AwsCosts> => fetchObject('/api/aws/costs');
export const fetchAwsStatement = (month: string): Promise<AwsStatementAnswer> => fetchObject(`/api/aws/costs/statements/${month}`);

export function useAwsCosts() {
    const auth = useAuthSnapshot();
    return useQuery({
        queryKey: ['admin-aws-costs', auth.uid],
        queryFn: fetchAwsCosts,
        enabled: auth.authenticated && Boolean(auth.uid),
        staleTime: 5 * 60_000,
    });
}

/** One statement. Without a month it asks for nothing. */
export function useAwsStatement(month: string | null) {
    const auth = useAuthSnapshot();
    return useQuery({
        queryKey: ['admin-aws-costs', auth.uid, 'statement', month],
        queryFn: () => fetchAwsStatement(month!),
        enabled: auth.authenticated && Boolean(auth.uid) && month !== null,
        staleTime: 5 * 60_000,
    });
}
