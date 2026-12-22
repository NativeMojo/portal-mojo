import { money } from '../../billing';
import { ModelTable, fmt, type FilterDef } from '../../ui';
import { openInvoice } from './InvoiceDetail';
import { InvoiceModel } from './models';
import { StatusBadge, TestBadge, customerName, listColumns, today } from './parts';
import { useBillingScope } from './scope';
import type { InvoiceRow } from './types';

/** Whole days since it was due. */
const daysLate = (due: string) => Math.round((Date.parse(today()) - Date.parse(due)) / 86_400_000);

const columns = listColumns<InvoiceRow>([
    { key: 'due_on', label: 'Due', sortable: true, hideable: false, render: (row) => <span className="billing-admin-inline">{fmt.date(row.due_on)}</span> },
    { key: 'late', label: 'Late', align: 'end', render: (row) => <span className="billing-admin-inline">{daysLate(row.due_on!)} {daysLate(row.due_on!) === 1 ? 'day' : 'days'}</span> },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.mode} /></span> },
    { key: 'email', label: 'Email', render: (row) => row.account.email || '—' },
    { key: 'number', label: 'Number', sortable: true, render: (row) => <span className="billing-admin-inline">{row.number}</span> },
    { key: 'balance_amount', label: 'Owed', sortable: true, align: 'end', render: (row) => money(row.balance_amount, row.currency) },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="invoice" status={row.status} /> },
]);
const filters: FilterDef[] = [{ key: 'mode', label: 'Kind', type: 'select', options: [{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }] }];

/** Overdue bills, the oldest first. */
export function FollowUpPage() {
    const scope = useBillingScope();
    return (
        <ModelTable
            model={InvoiceModel} eyebrow="Billing" title="Follow-up" columns={columns} filters={filters} columnChooser
            fixedParams={scope.params({ state: 'issued', balance_amount__gt: 0, due_on__lt: today() })} defaultParams={{ mode: 'live' }} defaultSort="due_on"
            searchPlaceholder="Search number, order number or reference" onRowClick={(row) => void openInvoice(scope.context, row.id)}
        />
    );
}
