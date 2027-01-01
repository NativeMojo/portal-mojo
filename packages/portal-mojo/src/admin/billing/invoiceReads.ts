// Reading one bill. The server keeps every read of `invoice/<id>` as a view of it, unless the
// read says `refresh`. A page that only needs a bill's number asks the list for it.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { mojoCall } from '../../client/runtime';
import { requireRow } from '../../billing/request';
import { InvoiceModel } from './models';
import { useBillingScope } from './scope';
import type { Invoice, InvoiceRow } from './types';

const read = async (id: number, refresh: boolean): Promise<Invoice> =>
    requireRow((await mojoCall(`${InvoiceModel.endpoint}/${id}`, { params: refresh ? { refresh: 1 } : {}, unscoped: true })).data as Invoice);

/** For the page of a bill: opening it always asks the server, and that is the view. What it reads later is not. */
export function useOpenedInvoice(id: number) {
    // Another bill is another opening.
    const opening = useMemo(() => ({ read: false }), [id]);
    return useQuery({
        queryKey: InvoiceModel.keys.one(id),
        queryFn: async () => {
            const row = await read(id, opening.read);
            opening.read = true;
            return row;
        },
        refetchOnMount: 'always',
    });
}

/** For a form on top of that page. */
export function useInvoiceAgain(id: number | null) {
    return useQuery({ queryKey: InvoiceModel.keys.one(id ?? 0), queryFn: () => read(id!, true), enabled: id != null });
}

/** What the list knows of a bill, for a page that does not open it. While another bill loads, a list still holds the one before. */
export function useListedInvoice(id: number | null): InvoiceRow | undefined {
    const own = useBillingScope().params({ id });
    return InvoiceModel.useList(own ?? {}, { enabled: own != null && id != null }).data?.rows.find((row) => row.id === id);
}
