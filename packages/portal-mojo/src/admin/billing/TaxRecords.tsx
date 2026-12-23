// What the tax service was told: each sale, and each correction of one.
import { useCan } from '../../client/runtime';
import { ModelTable, fmt, type Preset } from '../../ui';
import { openInvoice } from './InvoiceDetail';
import { TaxRecordModel } from './models';
import { StatusBadge, TestBadge, listColumns } from './parts';
import { useBillingScope } from './scope';
import { TryAgain } from './TryAgain';
import type { TaxRecordRow } from './types';

const presets: Preset[] = [
    { key: 'all', label: 'All', params: {} }, { key: 'failed', label: 'Failed', params: { status: 'failed' } }, { key: 'waiting', label: 'Waiting', params: { status: 'waiting' } },
];

export function TaxRecords() {
    const { context, params } = useBillingScope(), canRetry = useCan(TaxRecordModel.actions.retry!.permissions!).can;
    const columns = listColumns<TaxRecordRow>([
        { key: 'invoice', label: 'Bill', hideable: false, render: ({ invoice }) => <span className="billing-admin-inline">{invoice.number} <TestBadge mode={invoice.mode} /></span> },
        { key: 'kind', label: 'What', sortable: true, render: (row) => row.kind === 'sale' ? 'Sale' : 'Correction' },
        { key: 'status', label: 'Status', sortable: true, render: (row) => <StatusBadge of="tax_record" status={row.status} /> },
        { key: 'error', label: 'What went wrong', render: (row) => <div className="billing-admin-sentence">{row.error || '—'}{canRetry && row.status === 'failed' && <div className="billing-admin-buttons"><TryAgain model={TaxRecordModel} id={row.id} said={() => 'It goes out again'} /></div>}</div> },
        { key: 'tried_at', label: 'Last try', sortable: true, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.tried_at)}</span> },
    ]);
    return (
        <>
            <p className="billing-admin-note">The tax service puts each sale in its tax reports. A credit note or a void bill is a correction. What waits goes out by itself. Your own rates report nothing.</p>
            <ModelTable
                model={TaxRecordModel} title="Tax records" embedded columns={columns} presets={presets} fixedParams={params()} defaultSort="-created" searchPlaceholder="Search the bill or the number there"
                onRowClick={({ invoice }) => void openInvoice(context, invoice.id)}
            />
        </>
    );
}
