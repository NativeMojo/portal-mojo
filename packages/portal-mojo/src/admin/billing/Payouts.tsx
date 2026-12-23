// The transfers from the payment provider to the business's bank, and what is in each.
import { money } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DetailView, ModelTable, StatusPanel, fmt, type FilterDef, type ModelTableQueryAdapterProps, type Preset } from '../../ui';
import { useIssuerNames } from './IssuerPicker';
import { BillingProviderModel, PaymentModel, PayoutItemModel, PayoutModel } from './models';
import { openPayment } from './PaymentDetail';
import { Fact, RecordPending, StatusBadge, TEST_CHIP, TestBadge, customerName, listColumns, statusChip, statusOptions } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { BillingAccountRef, Payout, PayoutItem, PayoutRow } from './types';

const filters: FilterDef[] = [
    { key: 'status', label: 'Status', type: 'select', options: statusOptions('payout') },
    { key: 'contents', label: 'Contents', type: 'select', options: statusOptions('payout_contents') },
    { key: 'arrives_on', label: 'Arrives', type: 'daterange' },
];
const presets: Preset[] = [{ key: 'all', label: 'All', params: {} }, { key: 'check', label: 'To check', params: { contents__in: 'mismatch,not_listed' } }];

export function PayoutList() {
    const { context, params } = useBillingScope(), company = useIssuerNames(), providers = BillingProviderModel.useList({ size: 100 }).data?.rows;
    const columns = listColumns<PayoutRow>([
        { key: 'arrives_on', label: 'Arrives', sortable: true, hideable: false, render: (row) => fmt.date(row.arrives_on) },
        { key: 'amount', label: 'Amount', sortable: true, align: 'end', render: (row) => money(row.amount, row.currency) },
        { key: 'company', label: 'Company', render: (row) => { const provider = providers?.find((found) => found.id === row.provider_id); return provider ? <span className="billing-admin-inline">{company(provider.issuer_id)} <TestBadge mode={provider.mode} /></span> : '…'; } },
        { key: 'status', label: 'Status', sortable: true, render: (row) => <StatusBadge of="payout" status={row.status} /> },
        { key: 'contents', label: 'Contents', sortable: true, render: (row) => <StatusBadge of="payout_contents" status={row.contents} /> },
        { key: 'provider_ref', label: 'Reference', render: (row) => <span className="billing-admin-inline">{row.provider_ref}</span> },
    ]);
    return (
        <ModelTable
            model={PayoutModel} title="Payouts" embedded columns={columns} filters={filters} presets={presets} fixedParams={params()} defaultSort="-arrives_on"
            searchPlaceholder="Search reference" columnChooser onRowClick={(row) => void openPayout(context, row.id)}
        />
    );
}

const openPayout = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <PayoutDetail id={id} close={() => close(null)} />);

const BY_HAND = "Book it by hand from the provider's report.";
const MEANS: Record<Payout['contents'], string | undefined> = {
    complete: undefined, waiting: 'The provider lists what is in it about a day later.', mismatch: BY_HAND, not_listed: BY_HAND,
};
/** What the provider kept, as accounting books it. A fee of its own is below zero. */
const feesOf = ({ items }: Payout): number => items.reduce((total, item) => total + item.fee_amount - (item.kind === 'fee' ? item.gross_amount : 0), 0);

function PayoutDetail({ id, close }: { id: number; close: () => void }) {
    const company = useIssuerNames(), { data: row, error } = PayoutModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const status = statusChip('payout', row.status), contents = statusChip('payout_contents', row.contents), name = company(row.provider.issuer_id);
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={name} icon="bi-bank" onClose={close} chips={[status, ...(row.provider.mode === 'test' ? [TEST_CHIP] : [])]}
            sections={[
                {
                    key: 'payout', label: 'Payout', icon: 'bi-bank',
                    render: () => (
                        <div className="detail-section">
                            <StatusPanel tone={contents.tone} state={contents.text} headline={`${money(Math.abs(row.amount), row.currency)} ${row.amount < 0 ? 'taken from' : 'to'} the bank account of ${name}`} meta={MEANS[row.contents]} />
                            <Fact label="Amount">{money(row.amount, row.currency)}</Fact>
                            <Fact label="Fees">{(row.contents === 'complete' || row.contents === 'mismatch') && money(feesOf(row), row.currency)}</Fact>
                            <Fact label="Arrives">{fmt.date(row.arrives_on)}</Fact>
                            <Fact label="Number at the provider">{row.provider_ref}</Fact>
                        </div>
                    ),
                },
                ...(row.items.length ? [{ key: 'items', label: 'What is in it', icon: 'bi-list-ul', render: () => <Items row={row} /> }] : []),
            ]}
        />
    );
}

const KINDS: Record<PayoutItem['kind'], string> = { payment: 'Payment', refund: 'Refund', return: 'Dispute or return', fee: 'Fee', other: 'Other' };

type Item = PayoutItem & { account?: BillingAccountRef };
/** An item only holds the number of its payment, so this reads the payments of the page at once. */
function ItemsQuery({ params, enabled, children }: ModelTableQueryAdapterProps<Item>) {
    const query = PayoutItemModel.useList(params, { enabled });
    const ids = [...new Set(query.data?.rows.flatMap((row) => row.payment_id ?? []))];
    const payments = PaymentModel.useList({ id__in: ids.join(','), size: ids.length }, { enabled: ids.length > 0 }).data?.rows;
    const named = (row: PayoutItem): Item => ({ ...row, account: payments?.find((payment) => payment.id === row.payment_id)?.account });
    return children({ ...query, data: query.data && { ...query.data, rows: query.data.rows.map(named) } });
}

function Items({ row: { id, currency } }: { row: Payout }) {
    const { context } = useBillingScope();
    const columns = listColumns<Item>([
        { key: 'kind', label: 'What', sortable: true, hideable: false, render: (row) => <span className="billing-admin-inline">{KINDS[row.kind]}</span> },
        { key: 'account', label: 'Customer', render: (row) => row.payment_id == null ? '—' : row.account ? customerName(row) : '…' },
        { key: 'gross_amount', label: 'Gross', sortable: true, align: 'end', render: (row) => money(row.gross_amount, currency) },
        { key: 'fee_amount', label: 'Fee', sortable: true, align: 'end', render: (row) => row.fee_amount ? money(row.fee_amount, currency) : '—' },
        { key: 'net_amount', label: 'Net', sortable: true, align: 'end', render: (row) => money(row.net_amount, currency) },
    ]);
    return (
        <ModelTable<Item>
            endpoint={PayoutItemModel.endpoint} queryAdapter={ItemsQuery} title="What is in it" embedded paramsMode="local" searchable={false} columns={columns}
            fixedParams={{ payout: id }} defaultSort="-gross_amount" onRowClick={(row) => void (row.payment_id != null && openPayment(context, row.payment_id))}
        />
    );
}
