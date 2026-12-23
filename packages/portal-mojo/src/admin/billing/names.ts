// Names for records that a reply only holds the id of.
import { useCan } from '../../client/runtime';
import { InvoiceModel } from './models';
import { useBillingScope } from './scope';

/** The number of a bill. null is a draft, and some lists do not hold it before #14834. */
export const invoiceName = (row: { invoice_id: number | null; invoice_number?: string | null }): string =>
    row.invoice_id == null ? '—' : row.invoice_number === null ? 'Draft' : row.invoice_number ?? `Invoice ${row.invoice_id}`;

/** Who did something. Someone who was erased has no name. */
export const personName = (name: string | null, id: number | null): string => name || (id == null ? 'An API key' : `Person ${id}`);

/** Reads the numbers of some bills at once. Someone who may not open bills gets their ids. */
export function useInvoiceNumbers(ids: number[]): (id: number) => string {
    const { can } = useCan(InvoiceModel.permissions.view!), found = [...new Set(ids)].sort((a, b) => a - b);
    const params = useBillingScope().params({ id__in: found.join(','), size: found.length });
    const { data, isLoading } = InvoiceModel.useList(params ?? {}, { enabled: can && params != null && found.length > 0 });
    return (id) => isLoading ? '…' : invoiceName({ invoice_id: id, invoice_number: data?.rows.find((row) => row.id === id)?.number ?? undefined });
}
