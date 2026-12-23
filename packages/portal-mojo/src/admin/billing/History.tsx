import { ModelTable, fmt } from '../../ui';
import { BillingEventModel } from './models';
import { personName } from './names';
import { listColumns, sentence } from './parts';
import { useBillingScope } from './scope';
import type { BillingEventRow } from './types';

const columns = listColumns<BillingEventRow>([
    { key: 'created', label: 'When', sortable: true, hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}</span> },
    { key: 'kind', label: 'What', sortable: true, render: (row) => <>{sentence(row.kind)}{row.reason && <span className="cell-sub">{row.reason}</span>}</> },
    { key: 'actor_name', label: 'Who', render: (row) => personName(row.actor_name, row.user_id) },
]);

/** What happened to one record: `own` is `{ invoice }`, `{ payment }` or `{ account }`. */
export function History({ own }: { own: Record<string, number> }) {
    return <ModelTable model={BillingEventModel} title="History" embedded paramsMode="local" searchable={false} columns={columns} defaultSort="-created" fixedParams={useBillingScope().params(own)} />;
}
