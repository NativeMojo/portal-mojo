import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { money } from '../../billing';
import { ModelTable, fmt, type FilterDef } from '../../ui';
import { APPROVAL_LABELS, openApproval } from './ApprovalDetail';
import { ApprovalModel } from './models';
import { personName } from './names';
import { StatusBadge, TestBadge, customerName, listColumns } from './parts';
import { useBillingScope } from './scope';
import type { ApprovalRow } from './types';

const columns = listColumns<ApprovalRow>([
    { key: 'kind', label: 'What', sortable: true, hideable: false, render: (row) => <span className="billing-admin-inline">{APPROVAL_LABELS[row.kind]}</span> },
    { key: 'account', label: 'Customer', render: (row) => <span className="billing-admin-inline">{customerName(row)} {row.account && <TestBadge mode={row.account.mode} />}</span> },
    { key: 'amount', label: 'Amount', sortable: true, align: 'end', render: (row) => row.amount == null ? '—' : money(row.amount, row.currency) },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="approval" status={row.status} /> },
    { key: 'reason', label: 'Reason', render: (row) => row.reason || '—' },
    { key: 'requested_by_name', label: 'Asked by', render: (row) => personName(row.requested_by_name, row.requested_by_id) },
    { key: 'created', label: 'Asked', sortable: true, render: (row) => fmt.date(row.created) },
    { key: 'expires_at', label: 'Open until', sortable: true, render: (row) => fmt.date(row.expires_at) },
]);
const filters: FilterDef[] = [
    { key: 'kind', label: 'What', type: 'select', options: Object.entries(APPROVAL_LABELS).map(([value, label]) => ({ value, label })) },
    { key: 'created', label: 'Asked', type: 'daterange' },
];

export function ApprovalsPage() {
    const scope = useBillingScope(), [search] = useSearchParams();
    // `status` is worked out for each reply. A request that nobody decided in time
    // keeps its state, so the list also looks at the time: the link's, or now.
    const [now] = useState(() => search.get('expires_at__gt') ?? String(Math.floor(Date.now() / 1000)));
    const [waiting] = useState({ state: 'waiting', expires_at__gt: now });
    return (
        <div className="billing-admin">
            <ModelTable
                model={ApprovalModel} eyebrow="Billing" title="Approvals" columns={columns} filters={filters} fixedParams={scope.params()} defaultParams={waiting}
                presets={[
                    { key: 'waiting', label: 'Waiting', params: waiting }, { key: 'approved', label: 'Approved', params: { state: 'approved' } },
                    { key: 'rejected', label: 'Rejected', params: { state: 'rejected' } }, { key: 'failed', label: 'Failed', params: { state: 'failed' } },
                    { key: 'expired', label: 'Expired', params: { state: 'waiting', expires_at__lte: now } }, { key: 'all', label: 'All', params: {} },
                ]}
                defaultSort="-created" searchPlaceholder="Search customer or reason" columnChooser onRowClick={(row) => void openApproval(scope.context, row.id, row.account)}
            />
        </div>
    );
}
