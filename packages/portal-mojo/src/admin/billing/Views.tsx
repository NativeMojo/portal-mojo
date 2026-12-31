// Who opened an invoice, how and from where. Every view is a row of its own, newest first.
import { ModelTable, fmt, type FilterDef } from '../../ui';
import { InvoiceViewModel } from './models';
import { personName } from './names';
import { listColumns } from './parts';
import { useBillingScope } from './scope';
import type { InvoiceViewRow } from './types';

const WAYS: Record<InvoiceViewRow['way'], string> = { customer: 'Signed in', link: 'Link', print: 'Printed', staff: 'Staff' };

/** A link can be passed on, so it only says which address it was sent to. */
function viewer({ user_id, actor_name, actor, recipient }: InvoiceViewRow): string {
    const person = user_id ?? actor.user_id ?? null;
    if (person != null) return personName(actor_name, person);
    return recipient ? `Link sent to ${recipient}` : actor_name ?? 'Passed-on link';
}

// The first one that fits: Edge also calls itself Chrome, and Chrome calls itself Safari.
const BROWSERS: [RegExp, string][] = [
    [/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\/|OPiOS\//, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/(Firefox|FxiOS)\//, 'Firefox'], [/(Chrome|CriOS)\//, 'Chrome'], [/Safari\//, 'Safari'],
];
const DEVICES: [RegExp, string][] = [
    [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'Chromebook'], [/Macintosh/, 'Mac'], [/Linux/, 'Linux'],
];
/** "Safari on iPhone". Empty when the browser does not say. */
function browserText(agent: string): string {
    const first = (names: [RegExp, string][]) => names.find(([found]) => found.test(agent))?.[1];
    return [first(BROWSERS), first(DEVICES)].filter(Boolean).join(' on ');
}

// No column sorts, so that a phone can show each row as a list of labels and values.
const columns = listColumns<InvoiceViewRow>([
    { key: 'created', label: 'When', hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}</span> },
    { key: 'actor_name', label: 'Who', render: (row) => <span className="billing-admin-viewer">{viewer(row)}</span> },
    { key: 'way', label: 'How', render: (row) => WAYS[row.way] },
    { key: 'ip', label: 'From', render: (row) => { const browser = browserText(row.user_agent); return <>{row.ip || '—'}{browser && <span className="cell-sub">{browser}</span>}</>; } },
]);
const filters: FilterDef[] = [
    { key: 'way', label: 'How', type: 'select', options: Object.entries(WAYS).map(([value, label]) => ({ value, label })) },
];

export function InvoiceViews({ invoice }: { invoice: number }) {
    return (
        <div className="mojo-stack-records billing-admin-views">
            <ModelTable
                model={InvoiceViewModel} title="Views" embedded paramsMode="local" searchable={false} columns={columns} filters={filters} defaultSort="-created"
                fixedParams={useBillingScope().params({ invoice })} emptyTitle="Nobody has opened this invoice yet."
            />
        </div>
    );
}
