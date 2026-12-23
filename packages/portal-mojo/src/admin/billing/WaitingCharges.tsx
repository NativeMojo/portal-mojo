// Charges that wait for a customer's next bill, everyone's or one customer's.
import { useState } from 'react';
import { money, useBillingAction, useBillingCreate } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, FlatRow, ModelTable, fmt } from '../../ui';
import { openAccount } from './AccountDetail';
import { AccountLine, AccountPicker } from './AccountPicker';
import { openInvoice } from './InvoiceDetail';
import { openInvoiceForm } from './InvoiceForm';
import { LineEditor, linesBody, newLine } from './LineEditor';
import { PendingItemModel } from './models';
import { Fact, ReasonField, RecordPending, TEST_CHIP, TestBadge, customerName, listColumns } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { BillingAccountRef, PendingItem, PendingItemRow } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

/** On no bill yet, and not removed. */
const WAITING = { is_active: true, line__isnull: true };
const isWaiting = (row: PendingItem) => row.is_active && row.line_id == null;
const priceText = ({ quantity, unit_amount, account }: PendingItemRow | PendingItem) => `${quantity} × ${money(unit_amount, account.currency)}`;

/** `account`: only this customer's, inside its record. */
export function WaitingCharges({ account }: { account?: BillingAccountRef }) {
    const scope = useBillingScope(), canCreate = useCan(PendingItemModel.permissions.manage!).can && scope.ready;
    const columns = listColumns<PendingItemRow>([
        { key: 'description', label: 'Charge', sortable: true, hideable: false },
        ...(account ? [] : [{ key: 'account', label: 'Customer', render: (row: PendingItemRow) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> }]),
        { key: 'unit_amount', label: 'Price', align: 'end', render: (row) => <span className="billing-admin-inline">{priceText(row)}</span> },
        { key: 'reason', label: 'Reason', render: (row) => row.reason || '—' },
        { key: 'created', label: 'Added', sortable: true, render: (row) => fmt.date(row.created) },
    ]);
    return (
        <ModelTable
            model={PendingItemModel} title="Waiting charges" embedded paramsMode={account ? 'local' : 'url'} columns={columns}
            fixedParams={scope.params({ ...WAITING, ...(account ? { account: account.id } : {}) })} defaultSort="-created" searchPlaceholder={account ? 'Search charges' : 'Search customer or charge'}
            onRowClick={(row) => void openCharge(scope.context, row.id)} addLabel={canCreate ? 'Add charge' : undefined}
            onAdd={canCreate ? () => void openChargeForm(scope.context, account) : undefined}
        />
    );
}

const openCharge = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <ChargeDetail id={id} close={() => close(null)} />);

/** Every charge that waits for this customer, on a new draft. */
export async function billWaiting(context: GroupContextValue | null, account: BillingAccountRef): Promise<void> {
    const draft = await openInvoiceForm(context, { account, pending: true });
    if (draft) void openInvoice(context, draft.id);
}

function ChargeDetail({ id, close }: { id: number; close: () => void }) {
    const { context, ready } = useBillingScope();
    const { data: row, error } = PendingItemModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { manage } = PendingItemModel.permissions, waiting = () => isWaiting(row);
    return (
        <DetailView
            title={row.description} subtitle={customerName(row)} icon="bi-hourglass-split" onClose={close}
            chips={[waiting() ? { text: 'Waiting', tone: 'info' } : { text: row.line_id == null ? 'Removed' : 'Billed', tone: 'muted' }, ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                { label: 'Bill what waits', icon: 'bi-receipt', permissions: manage, when: () => ready && waiting(), onSelect: () => void billWaiting(context, row.account) },
                { label: 'Remove charge', icon: 'bi-x-circle', danger: true, permissions: manage, when: waiting, onSelect: () => void openRemove(context, row) },
            ]}
            sections={[{
                key: 'charge', label: 'Charge', icon: 'bi-hourglass-split',
                render: () => (
                    <div className="detail-section">
                        <FlatRow label="Customer"><button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account.id)}>{customerName(row)}</button></FlatRow>
                        <FlatRow label="Price">{priceText(row)}</FlatRow>
                        <Fact label="Reason">{row.reason}</Fact>
                        <Fact label="Accounting code">{row.accounting_code}</Fact>
                        <Fact label="Tax category">{row.tax_category}</Fact>
                        <FlatRow label="Added">{fmt.datetime(row.created)}</FlatRow>
                    </div>
                ),
            }]}
        />
    );
}

const openRemove = (context: GroupContextValue | null, opened: PendingItem) =>
    openBillingForm<PendingItem>(context, (dialog) => <RemoveForm dialog={dialog} opened={opened} />);

function RemoveForm({ dialog, opened }: { dialog: FormDialog<PendingItem>; opened: PendingItem }) {
    const row = PendingItemModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(PendingItemModel, 'remove');
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title={`Remove ${row.description}`} submitText="Remove charge" danger done="Charge removed" ready={!!reason.trim()}
            write={() => mutateAsync({ row, values: { reason: reason.trim() } })} intro={<>{customerName(row)} will not be billed for {priceText(row)}.</>}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}

/** Without a customer the form asks. */
export const openChargeForm = (context: GroupContextValue | null, account?: BillingAccountRef) =>
    openBillingForm<PendingItem>(context, (dialog) => <ChargeForm dialog={dialog} start={account} />, 'lg');

function ChargeForm({ dialog, start }: { dialog: FormDialog<PendingItem>; start?: BillingAccountRef }) {
    const scope = useBillingScope(), create = useBillingCreate(PendingItemModel);
    const [account, setAccount] = useState(start ?? null);
    const [lines, setLines] = useState(() => [newLine()]);
    const [reason, setReason] = useState('');
    const line = linesBody(lines)?.[0];
    // Another currency reads the same amount as other money.
    const choose = (next: BillingAccountRef | null) => {
        setAccount(next);
        if (next?.currency !== account?.currency) setLines(lines.map((found) => ({ ...found, unit_amount: null, error: null })));
    };
    return (
        <WriteForm
            dialog={dialog} title="Add a charge" submitText="Add charge" done="Charge added" ready={!!account && !!line && !!reason.trim()}
            write={() => create.mutateAsync({ values: { ...line, ...scope.values, account: account!.id, reason: reason.trim() } })}
            intro="It waits for the next bill that includes waiting charges."
        >
            {start ? <div className="billing-admin-block"><b>{start.name}</b> <TestBadge mode={start.mode} /><AccountLine account={start} /></div> : <AccountPicker value={account} onChange={choose} />}
            {account && (
                <>
                    <LineEditor fixed lines={lines} currency={account.currency} onChange={setLines} />
                    <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
                </>
            )}
        </WriteForm>
    );
}
