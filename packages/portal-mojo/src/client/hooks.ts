// TanStack Query wraps the client: caching, dedup, background refetch,
// loading/error states — everything Collection.fetch + fetch:start/end
// events + stale guards did by hand in web-mojo.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { mojoGet, mojoList, mojoSave } from './client';
import { useCreateScope } from './create-scope';
import type { MojoList, Params } from './types';

export function useModelList<T>(
    endpoint: string,
    params: Params = {},
    opts: { enabled?: boolean; sanitizeRow?: (row: T) => T } = {},
) {
    return useQuery({
        queryKey: [endpoint, params],
        queryFn: async (): Promise<MojoList<T>> => {
            const list = await mojoList<T>(endpoint, params);
            return opts.sanitizeRow
                ? { ...list, rows: list.rows.map(opts.sanitizeRow) }
                : list;
        },
        // Old page stays visible while the next loads — no skeleton flash on
        // page/sort changes (web-mojo needed careful fetch-event juggling for
        // this; here it's one option).
        placeholderData: keepPreviousData,
        // Lets ModelTable hold the first request until persisted view state
        // has been rehydrated into the URL (persistState).
        enabled: opts.enabled !== false,
    });
}

export function useModel<T>(endpoint: string, id: number | string | null, sanitizeRow?: (row: T) => T) {
    return useQuery({
        queryKey: [endpoint, 'one', id],
        queryFn: async () => {
            // A REST record route: the server binds the row's own group (#5923).
            const row = await mojoGet<T>(endpoint, id!, { unscoped: true });
            return sanitizeRow ? sanitizeRow(row) : row;
        },
        enabled: id != null,
    });
}

/** Save mutation; invalidates every query for the endpoint on success. */
export function useSaveModel<T>(endpoint: string) {
    const qc = useQueryClient();
    const scope = useCreateScope(endpoint);
    return useMutation({
        // With an id this is a REST record route: the server binds the row's
        // own group (#5923). A create sends the active group on a registered family.
        mutationFn: ({ id, changes }: { id: number | string | null; changes: Record<string, unknown> }) => id == null
            ? mojoSave<T>(endpoint, id, scope(changes))
            : mojoSave<T>(endpoint, id, changes, { unscoped: true }),
        onSuccess: () => qc.invalidateQueries({ queryKey: [endpoint] }),
    });
}
