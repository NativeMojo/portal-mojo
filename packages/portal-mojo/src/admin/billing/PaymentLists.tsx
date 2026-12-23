// The payments, and the tries at paying online, of everybody or of one customer.
import { money } from '../../billing';
import { Badge, ModelTable, fmt, type Column, type FilterDef, type Preset } from '../../ui';
import { FAILURE_LABELS, SOURCE_LABELS, openAttempt } from './AttemptDetail';
import { PaymentAttemptModel, PaymentModel } from './models';
import { invoiceName } from './names';
import { goneBack, openPayment, paymentChip } from './PaymentDetail';
import { KIND_FILTER, METHOD_LABELS, StatusBadge, TestBadge, customerName, listColumns, statusOptions } from './parts';
import { useBillingScope } from './scope';
import type { PaymentAttemptRow, PaymentRow } from './types';

const PAYMENTS = listColumns<PaymentRow>([
    { key: 'received_on', label: 'Received on', sortable: true, hideable: false, render: (row) => fmt.date(row.received_on) },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
    { key: 'state', label: 'Status', render: (row) => { const { text, tone } = paymentChip(row); return <Badge tone={tone}>{text}</Badge>; } },
    { key: 'method_kind', label: 'How it was paid', render: (row) => <>{METHOD_LABELS[row.method_kind]}{row.reference && <span className="cell-sub">{row.reference}</span>}</> },
    {
        key: 'amount', label: 'Amount', sortable: true, align: 'end',
        // One that went back whole says so as its status.
        render: (row) => <>{money(row.amount, row.currency)}{row.state === 'cleared' && goneBack(row) > 0 && <span className="cell-sub">{money(goneBack(row), row.currency)} sent back</span>}</>,
    },
    { key: 'unused_amount', label: 'Unused', sortable: true, align: 'end', render: (row) => row.unused_amount ? money(row.unused_amount, row.currency) : '—' },
]);
const PAYMENT_FILTERS: FilterDef[] = [
    { key: 'state', label: 'Status', type: 'select', options: statusOptions('payment') },
    { key: 'method_kind', label: 'How it was paid', type: 'select', options: Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label })) },
    { key: 'received_on', label: 'Received on', type: 'daterange' },
    { key: 'created', label: 'Recorded', type: 'daterange' },
    KIND_FILTER,
];
const PAYMENT_PRESETS: Preset[] = [
    { key: 'all', label: 'All', params: {} },
    { key: 'money', label: 'Money received', params: { state: 'cleared', method_kind__not: 'goodwill' } },
    { key: 'goodwill', label: 'Credit given', params: { method_kind: 'goodwill' } },
    { key: 'returned', label: 'Returned', params: { state: 'returned' } },
];

export function PaymentList({ account }: { account?: number }) {
    const scope = useBillingScope();
    return (
        <ModelTable
            model={PaymentModel} title="Payments" embedded paramsMode={account ? 'local' : 'url'} columns={of(PAYMENTS, account)} defaultSort="-created"
            filters={PAYMENT_FILTERS} presets={account ? undefined : PAYMENT_PRESETS}
            fixedParams={scope.params(account ? { account } : {})} searchPlaceholder={account ? 'Search check number or reference' : 'Search customer, check number or reference'} columnChooser={!account}
            onRowClick={(row) => void openPayment(scope.context, row.id)}
        />
    );
}

const TRIES = listColumns<PaymentAttemptRow>([
    { key: 'created', label: 'Started', sortable: true, hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}</span> },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
    { key: 'invoice_id', label: 'Invoice', render: (row) => <span className="billing-admin-inline">{invoiceName(row)}</span> },
    { key: 'status', label: 'Status', sortable: true, render: (row) => <StatusBadge of="attempt" status={row.status} /> },
    { key: 'amount', label: 'Amount', sortable: true, align: 'end', render: (row) => money(row.amount, row.currency) },
    { key: 'source', label: 'Started by', render: (row) => SOURCE_LABELS[row.source] },
    { key: 'failure_code', label: 'Why it failed', render: (row) => row.failure_code ? FAILURE_LABELS[row.failure_code] : '—' },
]);
const TRY_FILTERS: FilterDef[] = [
    { key: 'status', label: 'Status', type: 'select', options: statusOptions('attempt') },
    { key: 'created', label: 'Started', type: 'daterange' },
];
const TRY_PRESETS: Preset[] = [
    { key: 'all', label: 'All', params: {} }, { key: 'held', label: 'Needs a person', params: { status: 'held' } },
    { key: 'submitted', label: 'On its way', params: { status: 'submitted' } }, { key: 'failed', label: 'Failed', params: { status: 'failed' } },
];

export function AttemptList({ account }: { account?: number }) {
    const scope = useBillingScope();
    return (
        <ModelTable
            model={PaymentAttemptModel} title="Online tries" embedded paramsMode={account ? 'local' : 'url'} columns={of(TRIES, account)} defaultSort="-created"
            filters={TRY_FILTERS} presets={account ? undefined : TRY_PRESETS} fixedParams={scope.params(account ? { account } : {})}
            searchPlaceholder={account ? "Search the provider's reference" : "Search customer or the provider's reference"} columnChooser={!account} onRowClick={(row) => void openAttempt(scope.context, row.id)}
        />
    );
}

/** One customer's own list does not name the customer. */
const of = <Row,>(columns: Column<Row>[], account?: number) => account ? columns.filter((column) => column.key !== 'account') : columns;
