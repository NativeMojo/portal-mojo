import { ModelTable, fmt, type Column } from '../../ui';
import { BillingEventModel } from './models';
import { sentence } from './parts';
import { useBillingScope } from './scope';
import type { BillingEventRow } from './types';

const columns: Column<BillingEventRow>[] = [
    { key: 'created', label: 'When', hideable: false, render: (row) => fmt.datetime(row.created) },
    { key: 'kind', label: 'What', render: (row) => sentence(row.kind) },
    { key: 'reason', label: 'Reason', render: (row) => row.reason || '—' },
    { key: 'actor_name', label: 'Who', render: (row) => row.actor_name || (row.user_id == null ? '—' : `Person ${row.user_id}`) },
];

/** What happened to one record: `own` is `{ invoice }`, `{ payment }` or `{ account }`. */
export function History({ own }: { own: Record<string, number> }) {
    return <ModelTable model={BillingEventModel} title="History" embedded paramsMode="local" searchable={false} columns={columns} defaultSort="-created" fixedParams={useBillingScope().params(own)} />;
}
