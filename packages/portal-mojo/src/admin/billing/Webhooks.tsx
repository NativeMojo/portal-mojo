import { ModelTable, fmt, type FilterDef } from '../../ui';
import { ProviderEventModel } from './models';
import { StatusBadge, listColumns, sentence, statusOptions } from './parts';
import { useBillingScope } from './scope';
import type { ProviderEventRow } from './types';

/** Why a message needs a person. */
const WHY: Record<string, string> = {
    wrong_account: 'It is for another account at the provider, or test and real payments are mixed up.',
    not_found: 'Billing does not know this payment.',
    mismatch: 'The customer, the amount or the currency is not what billing asked for.',
    missing: 'The provider no longer has a payment that was on its way.',
    part_returned: 'The bank took back a part. Nothing changed in billing.',
    refunded: 'Money was sent back at the provider. Nothing changed in billing.',
    return_reversed: 'Money that was returned came back. Nothing changed in billing.',
    closed: 'A payment that was over is on its way again.',
    went_back: 'A paid payment no longer shows as paid.',
};

const columns = listColumns<ProviderEventRow>([
    { key: 'created', label: 'Received', sortable: true, hideable: false, render: (row) => <span className="billing-admin-inline">{fmt.datetime(row.created)}</span> },
    { key: 'status', label: 'Status', render: (row) => <span className="billing-admin-inline"><StatusBadge of="provider_event" status={row.status} /></span> },
    { key: 'error', label: 'Why', render: (row) => row.error ? <span className="billing-admin-sentence">{WHY[row.error] ?? sentence(row.error)}</span> : '—' },
    { key: 'kind', label: 'Message', render: (row) => <code>{row.kind}</code> },
    { key: 'object_ref', label: 'About', render: (row) => <>{sentence(row.object_kind)} <code>{row.object_ref}</code></> },
]);
const filters: FilterDef[] = [{ key: 'status', label: 'Status', type: 'select', options: statusOptions('provider_event') }];

/** What the providers said. Nothing can be done with a message here. */
export function Webhooks() {
    const { params } = useBillingScope();
    return (
        <>
            <p className="billing-admin-note">A message that needs a person is settled at the provider, usually with a refund there.</p>
            <ModelTable
                model={ProviderEventModel} title="Webhooks received" embedded columns={columns} filters={filters}
                fixedParams={params()} defaultSort="-created" searchPlaceholder="Search by reference"
            />
        </>
    );
}
