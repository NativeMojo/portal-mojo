// The calls of the Accounting page that are not a list of records.
import { useQuery } from '@tanstack/react-query';
import { downloadBlob, mojoCall, mojoReadBlob, usingMockTransport, buildQuery } from '../../client/runtime';
import type { AccountingTotal } from './types';

const ROOT = '/api/billing/accounting';

/** One company's books of some days, both days included. */
export interface Books { issuer: string; mode: 'live' | 'test'; starts_on: string; ends_on: string }

/** What the spreadsheet of these days adds up to. */
export function useAccountingTotals(books: Books, enabled: boolean) {
    return useQuery({
        queryKey: [`${ROOT}/summary`, books],
        queryFn: async () => (await mojoCall(`${ROOT}/summary`, { params: { ...books }, unscoped: true })).data as AccountingTotal[],
        enabled,
    });
}

export async function downloadSpreadsheet(books: Books): Promise<void> {
    const path = `${ROOT}/export`, name = `accounting-${books.issuer}-${books.mode}-${books.starts_on}-${books.ends_on}.csv`;
    // The mock answers with the text.
    const blob = usingMockTransport()
        ? new Blob([((await mojoCall(path, { params: { ...books }, unscoped: true })).data as { content: string }).content], { type: 'text/csv' })
        : await mojoReadBlob(path + buildQuery({ ...books }));
    downloadBlob(blob, name);
}
