// Discounts that a customer keeps: everyone's, one customer's, or those of one
// subscription. New drafts copy them.
import { useState } from 'react';
import { useBillingAction, useBillingCreate } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DatePicker, DetailView, FlatRow, ModelTable, fmt, type Chip, type FilterDef } from '../../ui';
import { openAccount } from './AccountDetail';
import { AccountLine, AccountPicker } from './AccountPicker';
import { DiscountFields, discountBody, newDiscount } from './DiscountFields';
import { openInvoice } from './InvoiceDetail';
import { DiscountModel } from './models';
import { subscriptionName, useSubscriptionName } from './names';
import { Fact, Field, ReasonField, RecordPending, TEST_CHIP, TestBadge, coversText, customerName, discountText, listColumns, today } from './parts';
import { openBilling, useBillingScope } from './scope';
import { openSubscription } from './Subscriptions';
import type { BillingAccountRef, Discount, DiscountRow, SubscriptionRow } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

/** Whether new drafts still copy it. Nothing on the server says it in one word. */
function statusOf({ is_active, used_on_id, starts_on, ends_on }: Pick<DiscountRow, 'is_active' | 'used_on_id' | 'starts_on' | 'ends_on'>): Chip {
    if (used_on_id != null) return { text: 'Used', tone: 'muted' };
    if (!is_active || (ends_on && ends_on < today())) return { text: 'Ended', tone: 'muted' };
    return starts_on && starts_on > today() ? { text: 'Not started', tone: 'info' } : { text: 'Active', tone: 'success' };
}
const canEnd = (row: Discount) => ['Active', 'Not started'].includes(statusOf(row).text);
function whenText({ starts_on, ends_on, next_invoice_only }: Pick<DiscountRow, 'starts_on' | 'ends_on' | 'next_invoice_only'>): string {
    const from = starts_on && `from ${fmt.date(starts_on)}`, until = ends_on && `until ${fmt.date(ends_on)}`;
    const text = [next_invoice_only ? 'Next bill only' : !until && 'Until it is ended', from, until].filter(Boolean).join(', ');
    return text[0]!.toUpperCase() + text.slice(1);
}

const filters: FilterDef[] = [
    { key: 'is_active', label: 'Ended early', type: 'select', options: [{ value: 'true', label: 'No' }, { value: 'false', label: 'Yes' }] },
    { key: 'next_invoice_only', label: 'Next bill only', type: 'boolean', trueLabel: 'Yes', falseLabel: 'No' },
    { key: 'ends_on', label: 'Last day', type: 'daterange' },
];

/** `account`: only this customer's, inside its record. `subscription`: only those of this one. */
export function DiscountList({ account, subscription }: { account?: BillingAccountRef; subscription?: SubscriptionRow }) {
    const scope = useBillingScope(), canCreate = useCan(DiscountModel.permissions.manage!).can && scope.ready && subscription?.state !== 'ended';
    const columns = listColumns<DiscountRow>([
        { key: 'name', label: 'Name', sortable: true, hideable: false },
        ...(account ? [] : [{ key: 'account', label: 'Customer', render: (row: DiscountRow) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> }]),
        { key: 'size', label: 'Discount', render: (row) => discountText(row, row.account.currency) },
        ...(subscription ? [] : [{ key: 'covers', label: 'Applies to', render: (row: DiscountRow) => coversText(row.covers, row.subscription_id) }]),
        { key: 'ends_on', label: 'When', sortable: true, render: whenText },
        { key: 'status', label: 'Status', render: (row) => { const { text, tone } = statusOf(row); return <Badge tone={tone}>{text}</Badge>; } },
    ]);
    return (
        <ModelTable
            model={DiscountModel} title="Discounts" embedded paramsMode={account ? 'local' : 'url'} columns={columns} filters={filters}
            fixedParams={scope.params({ ...(account && { account: account.id }), ...(subscription && { subscription: subscription.id }) })} defaultSort="-created" searchPlaceholder={account ? 'Search by name' : 'Search customer or name'}
            onRowClick={(row) => void openDiscount(scope.context, row.id)} addLabel={canCreate ? 'New discount' : undefined}
            onAdd={canCreate ? () => void openDiscountForm(scope.context, account, subscription) : undefined}
        />
    );
}

const openDiscount = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <DiscountDetail id={id} close={() => close(null)} />);

function DiscountDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope();
    const { data: row, error } = DiscountModel.useOne(id);
    const one = useSubscriptionName(row?.subscription_id ?? null);
    if (!row) return <RecordPending error={error} close={close} />;
    return (
        <DetailView
            title={row.name} subtitle={customerName(row)} icon="bi-tags" onClose={close} chips={[statusOf(row), ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[{ label: 'End discount', icon: 'bi-stop-circle', danger: true, permissions: DiscountModel.permissions.manage, when: () => canEnd(row), onSelect: () => void openEnd(context, row) }]}
            sections={[{
                key: 'discount', label: 'Discount', icon: 'bi-tags',
                render: () => (
                    <div className="detail-section">
                        <FlatRow label="Customer"><button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account.id)}>{customerName(row)}</button></FlatRow>
                        <FlatRow label="Discount">{discountText(row, row.account.currency)}</FlatRow>
                        <FlatRow label="Applies to">{row.subscription_id == null ? coversText(row.covers) : <button type="button" className="billing-admin-link" onClick={() => void openSubscription(context, row.subscription_id!)}>{one}</button>}</FlatRow>
                        <FlatRow label="When">{whenText(row)}</FlatRow>
                        <Fact label="Used on">{row.used_on_id != null && <button type="button" className="billing-admin-link" onClick={() => void openInvoice(context, row.used_on_id!)}>Open the bill</button>}</Fact>
                        <Fact label="Reason">{row.reason}</Fact>
                        <FlatRow label="Made">{fmt.datetime(row.created)}</FlatRow>
                    </div>
                ),
            }]}
        />
    );
}

const openEnd = (context: GroupContextValue | null, opened: Discount) =>
    openBillingForm<Discount>(context, (dialog) => <EndForm dialog={dialog} opened={opened} />);

function EndForm({ dialog, opened }: { dialog: FormDialog<Discount>; opened: Discount }) {
    const row = DiscountModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(DiscountModel, 'end');
    const [endsOn, setEndsOn] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const first = row.starts_on && row.starts_on > today() ? row.starts_on : today();
    return (
        <WriteForm
            dialog={dialog} title={`End ${row.name}`} submitText="End discount" danger done={endsOn ? 'The last day is set' : 'Discount ended'} ready={!!reason.trim()}
            write={() => mutateAsync({ row, values: { reason: reason.trim(), ...(endsOn ? { ends_on: endsOn } : {}) } })}
            intro={<>{customerName(row)}, {discountText(row, row.account.currency)}. Bills and drafts that have it keep it.</>}
        >
            <div className="form-grid">
                <Field label="Last day" wide help="Empty ends it now. It can only come sooner: for a longer discount, make a new one.">
                    {(id) => <DatePicker id={id} value={endsOn} min={first} max={row.ends_on} onChange={({ value }) => setEndsOn(value)} />}
                </Field>
                <ReasonField value={reason} onChange={setReason} />
            </div>
        </WriteForm>
    );
}

/** Without a customer the form asks. */
export const openDiscountForm = (context: GroupContextValue | null, account?: BillingAccountRef, subscription?: SubscriptionRow) =>
    openBillingForm<Discount>(context, (dialog) => <DiscountForm dialog={dialog} start={account} subscription={subscription} />);

function DiscountForm({ dialog, start, subscription }: { dialog: FormDialog<Discount>; start?: BillingAccountRef; subscription?: SubscriptionRow }) {
    const scope = useBillingScope(), create = useBillingCreate(DiscountModel);
    const [account, setAccount] = useState(start ?? null);
    const [discount, setDiscount] = useState(newDiscount);
    const [startsOn, setStartsOn] = useState<string | null>(null);
    const [endsOn, setEndsOn] = useState<string | null>(null);
    const [once, setOnce] = useState(false);
    const body = discountBody(discount);
    // Another currency reads the same amount as other money.
    const choose = (next: BillingAccountRef | null) => {
        setAccount(next);
        if (next?.currency !== account?.currency) setDiscount({ ...discount, fixed_amount: null });
    };
    const write = () => create.mutateAsync({ values: {
        ...body, ...scope.values, account: account!.id, ...(subscription ? { subscription: subscription.id } : {}), ...(startsOn ? { starts_on: startsOn } : {}), ...(endsOn ? { ends_on: endsOn } : {}), ...(once ? { next_invoice_only: true } : {}),
    } });
    return (
        <WriteForm
            dialog={dialog} title="New discount" submitText="Add discount" done="Discount added" ready={!!account && !!body} write={write}
            intro={subscription ? <>Only for <b>{subscriptionName(subscription)}</b>. It counts for each period that starts between its two days.</> : 'New drafts of this customer take it off by themselves.'}
        >
            {start ? <div className="billing-admin-block"><b>{start.name}</b> <TestBadge mode={start.mode} /><AccountLine account={start} /></div> : <AccountPicker value={account} onChange={choose} />}
            {account && (
                <>
                    <DiscountFields percentOnly={!!subscription} value={discount} currency={account.currency} onChange={setDiscount} />
                    <div className="form-grid">
                        <Field label="First day" help="Empty starts it now.">{(id) => <DatePicker id={id} value={startsOn} max={endsOn} onChange={({ value }) => setStartsOn(value)} />}</Field>
                        <Field label="Last day" help="Empty goes on until someone ends it.">{(id) => <DatePicker id={id} value={endsOn} min={startsOn ?? today()} onChange={({ value }) => setEndsOn(value)} />}</Field>
                    </div>
                    {!subscription && <label className="check-row"><input type="checkbox" checked={once} onChange={(event) => setOnce(event.target.checked)} /> Only for the next bill that includes waiting charges</label>}
                </>
            )}
        </WriteForm>
    );
}
