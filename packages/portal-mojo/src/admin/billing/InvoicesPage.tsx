import { money } from '../../billing';
import { useCan } from '../../client/runtime';
import { ModelTable, fmt, type Column, type FilterDef } from '../../ui';
import { openInvoice } from './InvoiceDetail';
import { openInvoiceForm } from './InvoiceForm';
import { InvoiceModel } from './models';
import { StatusBadge, TestBadge, customerName, today } from './parts';
import { useBillingScope } from './scope';
import type { InvoiceRow } from './types';

const columns: Column<InvoiceRow>[] = [
    { key: 'number', label: 'Number', sortable: true, hideable: false, render: (row) => <span className={`billing-admin-inline ${row.number ? '' : 'dim-italic'}`}>{row.number ?? 'Draft'}</span> },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.mode} /></span> },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="invoice" status={row.status} /> },
    { key: 'total_amount', label: 'Total', sortable: true, align: 'end', render: (row) => money(row.total_amount, row.currency) },
    // A draft has a balance too, but nobody owes it yet.
    { key: 'balance_amount', label: 'Owed', sortable: true, align: 'end', render: (row) => row.state === 'issued' ? money(row.balance_amount, row.currency) : '—' },
    { key: 'due_on', label: 'Due', sortable: true, render: (row) => fmt.date(row.due_on) },
    { key: 'issued_on', label: 'Issued', sortable: true, render: (row) => fmt.date(row.issued_on) },
    { key: 'reference', label: 'Reference', render: (row) => row.reference || '—' },
    { key: 'created', label: 'Created', sortable: true, render: (row) => fmt.datetime(row.created) },
];
// `status` is worked out for each reply, so the list filters on what it is made of.
const filters: FilterDef[] = [
    { key: 'state', label: 'State', type: 'select', options: [{ value: 'draft', label: 'Draft' }, { value: 'issued', label: 'Issued' }, { value: 'void', label: 'Void' }] },
    { key: 'mode', label: 'Kind', type: 'select', options: [{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }] },
    { key: 'due_on', label: 'Due', type: 'daterange' },
    { key: 'issued_on', label: 'Issued', type: 'daterange' },
    { key: 'created', label: 'Created', type: 'daterange' },
];
const OWED = { state: 'issued', balance_amount__gt: '0' };

export function InvoicesPage() {
    const scope = useBillingScope(), canCreate = useCan(InvoiceModel.permissions.manage!).can && scope.ready;
    const create = async () => {
        const row = await openInvoiceForm(scope.context);
        if (row) void openInvoice(scope.context, row.id);
    };
    return (
        <ModelTable
            model={InvoiceModel} eyebrow="Billing" title="Invoices" columns={columns} filters={filters} fixedParams={scope.params()}
            presets={[
                { key: 'all', label: 'All', params: {} }, { key: 'drafts', label: 'Drafts', params: { state: 'draft' } }, { key: 'owed', label: 'Owed', params: OWED },
                { key: 'overdue', label: 'Overdue', params: { ...OWED, due_on__lt: today() } }, { key: 'void', label: 'Void', params: { state: 'void' } },
            ]}
            defaultSort="-created" searchPlaceholder="Search number, order number or reference" columnChooser
            onRowClick={(row) => void openInvoice(scope.context, row.id)} addLabel={canCreate ? 'New invoice' : undefined} onAdd={canCreate ? () => void create() : undefined}
        />
    );
}
