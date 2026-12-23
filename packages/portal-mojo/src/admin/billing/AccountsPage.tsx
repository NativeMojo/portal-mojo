import { money } from '../../billing';
import { ModelTable, fmt, type FilterDef, type Preset } from '../../ui';
import { openAccount } from './AccountDetail';
import { openNewAccount, useAccountPayers } from './AccountForms';
import { BillingAccountModel } from './models';
import { TestBadge, listColumns } from './parts';
import { useBillingScope } from './scope';
import type { BillingAccountRow } from './types';

const columns = listColumns<BillingAccountRow>([
    { key: 'name', label: 'Name', sortable: true, hideable: false, render: (row) => <><span className="billing-admin-inline">{row.name} <TestBadge mode={row.mode} /></span>{row.unplaced_amount > 0 && <span className="cell-sub">{money(row.unplaced_amount, row.currency)} pays no bill</span>}</> },
    { key: 'email', label: 'Email', render: (row) => row.email || '—' },
    { key: 'currency', label: 'Currency', sortable: true },
    { key: 'credit_amount', label: 'Credit', sortable: true, align: 'end', render: (row) => row.credit_amount ? money(row.credit_amount, row.currency) : '—' },
    { key: 'po_number', label: 'Order number', render: (row) => row.po_number || '—' },
    { key: 'created', label: 'Created', sortable: true, render: (row) => fmt.date(row.created) },
]);
const filters: FilterDef[] = [
    { key: 'mode', label: 'Kind', type: 'select', options: [{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }] },
    { key: 'created', label: 'Created', type: 'daterange' },
];
const presets: Preset[] = [
    { key: 'all', label: 'All', params: {} },
    { key: 'credit', label: 'With credit', params: { credit_amount__gt: '0' } },
    { key: 'unplaced', label: 'Money without a bill', params: { unplaced: '1' } },
    // The client leaves out an empty value, so it asks for one above `0`.
    { key: 'tax_number', label: 'Tax number to confirm', params: { tax_number_confirmed: 'false', tax_number__gt: '0' } },
    { key: 'test', label: 'Test', params: { mode: 'test' } },
];

export function AccountsPage() {
    const scope = useBillingScope(), { canCreate } = useAccountPayers();
    const add = async () => {
        const account = await openNewAccount(scope.context);
        if (account) void openAccount(scope.context, account.id);
    };
    return (
        <div className="billing-admin">
            <ModelTable
                model={BillingAccountModel} eyebrow="Billing" title="Accounts" columns={columns} filters={filters} presets={presets} fixedParams={scope.params()}
                defaultSort="name" searchPlaceholder="Search name, email or order number" columnChooser onRowClick={(row) => void openAccount(scope.context, row.id)}
                addLabel={canCreate ? 'New account' : undefined} onAdd={canCreate ? () => void add() : undefined}
            />
        </div>
    );
}
