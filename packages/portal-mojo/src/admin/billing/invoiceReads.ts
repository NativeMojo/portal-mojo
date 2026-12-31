// Reading one bill. The server keeps every read of `invoice/<id>` as a view of it, unless the
// read says `refresh`. A page that only needs a bill's number asks the list for it.
import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { mojoCall } from '../../client/runtime';
import { requireRow } from '../../billing/request';
import { InvoiceModel } from './models';
import type { Invoice } from './types';

const read = async (id: number, refresh: boolean): Promise<Invoice> =>
    requireRow((await mojoCall(`${InvoiceModel.endpoint}/${id}`, { params: refresh ? { refresh: 1 } : {}, unscoped: true })).data as Invoice);

/** For the page of a bill: opening it always asks the server, and that is the view. What it reads later is not. */
export function useOpenedInvoice(id: number) {
    const opened = useRef(false);
    return useQuery({
        queryKey: InvoiceModel.keys.one(id),
        queryFn: async () => {
            const row = await read(id, opened.current);
            opened.current = true;
            return row;
        },
        refetchOnMount: 'always',
    });
}

/** For a form on top of that page. */
export function useInvoiceAgain(id: number | null) {
    return useQuery({ queryKey: InvoiceModel.keys.one(id ?? 0), queryFn: () => read(id!, true), enabled: id != null });
}
