// The server counts and adds up, with this person's permissions applied. The
// keys start with the record's address, so a billing write makes them old too.
import { useQuery } from '@tanstack/react-query';
import { mojoCall, type Params } from '../../client/runtime';

/** One sum for each currency. Never add them together. */
export interface CurrencySum { key: string; value: number }

function useFigure<T>(endpoint: string, params: Params | null, read: (reply: Record<string, unknown>) => T) {
    return useQuery({
        queryKey: [endpoint, 'figure', params],
        queryFn: async () => read(await mojoCall(endpoint, { params: params! }) as unknown as Record<string, unknown>),
        enabled: params != null,
    });
}

/** The sum of `field` for each currency. `params` null: wait. */
export const useSums = (endpoint: string, field: string, params: Params | null) =>
    useFigure(endpoint, params && { ...params, _mode: 'top', _field: 'currency', _agg: 'sum', _agg_field: field }, (reply) => (reply.data ?? []) as CurrencySum[]);

/** One sum of rows in one currency. null when there are no rows. */
export const useSum = (endpoint: string, field: string, params: Params | null) =>
    useFigure(endpoint, params && { ...params, _mode: 'summary', _field: field, _agg: 'sum' }, (reply) => (reply.value ?? null) as number | null);

/** How many there are. */
export const useCount = (endpoint: string, params: Params | null) =>
    useFigure(endpoint, params && { ...params, _mode: 'count' }, (reply) => Number(reply.count ?? 0));

/** Several counts in one request: each name with its own filters. */
export const useCounts = <Name extends string>(endpoint: string, params: Params | null, counts: Record<Name, Params>) =>
    useFigure(endpoint, params && { ...params, _mode: 'count', _stats: JSON.stringify(counts) }, (reply) => (reply.stats ?? {}) as Record<Name, number | null>);
