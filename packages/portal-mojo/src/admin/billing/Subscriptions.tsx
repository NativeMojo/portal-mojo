// The plans that customers have, everyone's or one customer's.
import { money } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, FlatRow, ModelTable, StatusPanel, fmt, type FilterDef, type Preset } from '../../ui';
import { openAccount } from './AccountDetail';
import { DiscountList } from './Discounts';
import { openInvoice } from './InvoiceDetail';
import { DiscountModel, InvoiceModel, SubscriptionModel } from './models';
import { invoiceName, subscriptionName } from './names';
import { billedText, planPrice } from './options';
import { Fact, RecordPending, StatusBadge, TEST_CHIP, TestBadge, customerName, lastDay, listColumns, statusChip } from './parts';
import { openBilling, useBillingScope } from './scope';
import { isUnpaidSignUp, openSubscriptionEdit, openSubscriptionEnd, openSubscriptionForm, openSubscriptionUndo } from './SubscriptionForms';
import type { BillingAccountRef, Subscription, SubscriptionRow } from './types';

const STATES = { pending: 'Waiting', active: 'Active', ended: 'Ended' };
// `status` is worked out for each reply, so the list filters on the state.
const filters: FilterDef[] = [
    { key: 'state', label: 'State', type: 'select', options: Object.entries(STATES).map(([value, label]) => ({ value, label })) },
    { key: 'starts_on', label: 'First day', type: 'daterange' },
    { key: 'bills_on', label: 'Next bill', type: 'daterange' },
];
const presets: Preset[] = [{ key: 'all', label: 'All', params: {} }, ...Object.entries(STATES).map(([state, label]) => ({ key: state, label, params: { state } }))];

const priceText = ({ unit_amount, currency, plan }: SubscriptionRow): string => unit_amount == null ? 'None yet' : planPrice(unit_amount, currency, plan.interval);

/** `account`: only this customer's, inside its record. */
export function SubscriptionList({ account }: { account?: BillingAccountRef }) {
    const scope = useBillingScope(), canCreate = useCan(SubscriptionModel.permissions.manage!).can && scope.ready;
    const columns = listColumns<SubscriptionRow>([
        { key: 'plan', label: 'Plan', hideable: false, render: (row) => <span className="billing-admin-plan">{row.plan.name}{row.quantity > 1 && ` × ${row.quantity}`}{row.reference && <span className="cell-sub">{row.reference}</span>}</span> },
        ...(account ? [] : [{ key: 'account', label: 'Customer', hideable: false, render: (row: SubscriptionRow) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> }]),
        { key: 'status', label: 'Status', render: (row) => <StatusBadge of="subscription" status={row.status} /> },
        { key: 'unit_amount', label: 'Price of one', align: 'end', render: (row) => <span className="billing-admin-inline">{priceText(row)}</span> },
        ...(account ? [] : [{ key: 'starts_on', label: 'First day', sortable: true, render: (row: SubscriptionRow) => fmt.date(row.starts_on) }]),
        { key: 'bills_on', label: 'Next bill', sortable: !account, render: (row) => fmt.date(row.bills_on) },
        { key: 'ends_on', label: 'Last day', sortable: !account, render: (row) => fmt.date(lastDay(row.ends_on, row.starts_on)) },
    ]);
    const create = async () => {
        const row = await openSubscriptionForm(scope.context, account);
        if (row) void openSubscription(scope.context, row.id);
    };
    return (
        <ModelTable
            model={SubscriptionModel} eyebrow="Billing" title="Subscriptions" embedded={!!account} paramsMode={account ? 'local' : 'url'} columns={columns} filters={filters}
            presets={account ? undefined : presets} fixedParams={scope.params(account && { account: account.id })} defaultSort="-created"
            searchPlaceholder={account ? 'Search reference' : 'Search customer or reference'} columnChooser={!account} onRowClick={(row) => void openSubscription(scope.context, row.id)}
            addLabel={canCreate ? 'New subscription' : undefined} onAdd={canCreate ? () => void create() : undefined}
        />
    );
}

export const openSubscription = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <SubscriptionDetail id={id} close={() => close(null)} />);

function headline(row: Subscription): string {
    const { status, starts_on, ends_on, bills_on } = row, last = lastDay(ends_on, starts_on);
    if (status === 'ended') return last ? `Its last day was ${fmt.date(last)}` : 'It ended before it ran';
    if (isUnpaidSignUp(row)) return row.pay_invoice ? 'It starts when its first bill is paid' : 'It has not started: its first bill was voided';
    if (last) return `Its last day is ${fmt.date(last)}`;
    if (status === 'pending') return `It starts on ${fmt.date(starts_on)}`;
    return bills_on ? `The next bill is on ${fmt.date(bills_on)}` : 'It runs';
}

function SubscriptionDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), { manage } = SubscriptionModel.permissions;
    const { data: row, error } = SubscriptionModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { text, tone } = statusChip('subscription', row.status), runs = () => row.state !== 'ended';
    return (
        <DetailView
            title={subscriptionName(row)} subtitle={customerName(row)} icon="bi-arrow-repeat" onClose={close} chips={[{ text, tone }, ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                { label: 'Edit', icon: 'bi-pencil', permissions: manage, when: runs, onSelect: () => void openSubscriptionEdit(context, row) },
                { label: 'Let it go on', icon: 'bi-arrow-counterclockwise', permissions: manage, when: () => runs() && row.ends_on != null, onSelect: () => void openSubscriptionUndo(context, row) },
                { label: 'End subscription', icon: 'bi-stop-circle', danger: true, permissions: manage, when: runs, onSelect: () => void openSubscriptionEnd(context, row) },
            ]}
            sections={[
                {
                    key: 'subscription', label: 'Subscription', icon: 'bi-arrow-repeat',
                    render: () => (
                        <div className="detail-section">
                            <StatusPanel tone={tone} state={text} headline={headline(row)} meta={row.pay_invoice && 'That bill is closed when it is not paid within 3 days.'} />
                            <FlatRow label="Customer"><button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account.id)}>{customerName(row)}</button></FlatRow>
                            <FlatRow label="Plan">{row.plan.name}</FlatRow>
                            {row.pay_invoice && <FirstBill uuid={row.pay_invoice} />}
                            <FlatRow label="Quantity">{row.quantity}</FlatRow>
                            <FlatRow label="Price of one">{priceText(row)}{row.custom_unit_amount != null && <span className="dim"> agreed</span>}</FlatRow>
                            <FlatRow label="Billed">{billedText(row.plan)}, ahead</FlatRow>
                            <FlatRow label="First day">{fmt.date(row.starts_on)}</FlatRow>
                            <Fact label="Billed until">{row.period_end && fmt.date(lastDay(row.period_end))}</Fact>
                            <Fact label="Next bill">{row.bills_on && fmt.date(row.bills_on)}</Fact>
                            <Fact label="Last day">{row.ends_on && (lastDay(row.ends_on, row.starts_on) ? fmt.date(lastDay(row.ends_on)) : 'None, it never ran')}</Fact>
                            <Fact label="Reference">{row.reference}</Fact>
                        </div>
                    ),
                },
                { key: 'discounts', label: 'Discounts', icon: 'bi-tags', permissions: DiscountModel.permissions.view, render: () => <DiscountList account={row.account} subscription={row} /> },
            ]}
        />
    );
}

/** The bill to pay before it starts. The record holds only its `uuid`. */
function FirstBill({ uuid }: { uuid: string }) {
    const { context, params } = useBillingScope();
    const bill = InvoiceModel.useList(params({ uuid }) ?? {}, { enabled: params() != null }).data?.rows[0];
    return bill ? (
        <FlatRow label="First bill">
            <button type="button" className="billing-admin-link" onClick={() => void openInvoice(context, bill.id)}>{invoiceName({ invoice_id: bill.id, invoice_number: bill.number })}</button> <span className="dim">{money(bill.balance_amount, bill.currency)} owed</span>
        </FlatRow>
    ) : null;
}
