import { money } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DetailView, Eyebrow, ModelTable, StatusPanel, fmt } from '../../ui';
import { openAccountEdit, openConfirmTaxNumber, openStopAutopay } from './AccountForms';
import { methodText } from './AttemptDetail';
import { DiscountList } from './Discounts';
import { ExemptionList } from './Exemptions';
import { useCount, useSum } from './figures';
import { History } from './History';
import { openInvoice } from './InvoiceDetail';
import { openInvoiceForm } from './InvoiceForm';
import { BillingAccountModel, BillingEventModel, DiscountModel, InvoiceModel, PaymentModel, PendingItemModel, SubscriptionModel, TaxExemptionModel } from './models';
import { openPaymentForm } from './PaymentForms';
import { AttemptList, PaymentList } from './PaymentLists';
import { Fact, RecordPending, StatusBadge, TEST_CHIP, addressText, customerName, listColumns } from './parts';
import { openBilling, useBillingScope } from './scope';
import { SubscriptionList } from './Subscriptions';
import { AccountTransfers } from './Transfers';
import type { BillingAccount, BillingAccountRef, InvoiceRow } from './types';
import { WaitingCharges, billWaiting } from './WaitingCharges';

export const openAccount = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <AccountDetail id={id} close={() => close(null)} />);

/** Whose record it is. It opens the customer, for whoever may read customers. */
export function CustomerFact({ row }: { row: { account: BillingAccountRef } }) {
    const { context } = useBillingScope(), { can } = useCan(BillingAccountModel.permissions.view!);
    return <Fact label="Customer">{can ? <button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account.id)}>{customerName(row)}</button> : customerName(row)}</Fact>;
}

export async function newInvoice(context: GroupContextValue | null, account: BillingAccountRef) {
    const draft = await openInvoiceForm(context, { account });
    if (draft) void openInvoice(context, draft.id);
}

function AccountDetail({ id, close }: { id: number; close: () => void }) {
    const { context, ready } = useBillingScope();
    const { data: row, error } = BillingAccountModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    // The full record holds whose it is without the `_id` that the forms read.
    const account: BillingAccountRef = { ...row, issuer_id: row.issuer.id, group_id: row.group, user_id: row.user };
    const { manage } = BillingAccountModel.permissions, record = PaymentModel.permissions.manage;
    return (
        <DetailView
            title={row.name} subtitle={row.email} icon="bi-person-vcard" onClose={close} chips={row.mode === 'test' ? [TEST_CHIP] : []}
            contextMenu={[
                { label: 'New invoice', icon: 'bi-receipt', permissions: manage, when: () => ready, onSelect: () => void newInvoice(context, account) },
                { label: 'Record a payment', icon: 'bi-cash-coin', permissions: record, when: () => ready, onSelect: () => void openPaymentForm(context, { account }) },
                { label: 'Give credit', icon: 'bi-gift', permissions: record, when: () => ready, onSelect: () => void openPaymentForm(context, { account, goodwill: true }) },
                { label: 'Edit', icon: 'bi-pencil', permissions: manage, onSelect: () => void openAccountEdit(context, row) },
                { label: 'Confirm tax number', icon: 'bi-patch-check', permissions: manage, when: () => !!row.tax_number && !row.tax_number_confirmed, onSelect: () => void openConfirmTaxNumber(context, row) },
                { label: 'Stop automatic payment', icon: 'bi-stop-circle', danger: true, permissions: manage, when: () => row.autopay != null, onSelect: () => void openStopAutopay(context, row) },
            ]}
            sections={[
                { key: 'account', label: 'Account', icon: 'bi-person-vcard', render: () => <Facts row={row} account={account} /> },
                { key: 'subscriptions', label: 'Subscriptions', icon: 'bi-arrow-repeat', permissions: SubscriptionModel.permissions.view, render: () => <SubscriptionList account={account} /> },
                { key: 'invoices', label: 'Invoices', icon: 'bi-receipt', permissions: InvoiceModel.permissions.view, render: () => <Invoices account={id} /> },
                { key: 'payments', label: 'Payments', icon: 'bi-cash-coin', render: () => <div className="detail-section"><Eyebrow>Received</Eyebrow><PaymentList account={id} /><Eyebrow>Online tries</Eyebrow><AttemptList account={id} /></div> },
                { key: 'discounts', label: 'Discounts', icon: 'bi-tags', permissions: DiscountModel.permissions.view, render: () => <DiscountList account={account} /> },
                { key: 'exemptions', label: 'Tax exemptions', icon: 'bi-shield-check', permissions: TaxExemptionModel.permissions.view, render: () => <ExemptionList account={account} /> },
                { key: 'charges', label: 'Waiting charges', icon: 'bi-hourglass-split', permissions: PendingItemModel.permissions.view, render: () => <div className="billing-admin"><BillNow account={account} /><WaitingCharges account={account} /></div> },
                { key: 'history', label: 'History', icon: 'bi-clock-history', permissions: BillingEventModel.permissions.view, render: () => <History own={{ account: id }} /> },
            ]}
        />
    );
}

function Facts({ row, account }: { row: BillingAccount; account: BillingAccountRef }) {
    const scope = useBillingScope();
    const owed = useSum('/api/billing/invoice', 'balance_amount', scope.params({ account: row.id, state: 'issued' }));
    const amount = owed.isPending ? '…' : owed.isError ? 'Could not be read' : money(owed.data ?? 0, row.currency);
    return (
        <div className="detail-section">
            <div className="billing-admin-panels">
                <AccountTransfers account={account} amount={row.unplaced_amount} />
                <BillNow account={account} />
            </div>
            <Fact label="Owes">{amount}</Fact>
            <Fact label="Credit">{money(row.credit_amount, row.currency)}</Fact>
            <Fact label="Billed by">{row.issuer.legal_name}</Fact>
            <Fact label="Currency">{row.currency}</Fact>
            <Fact label="Days to pay">{row.terms_days == null ? 'What the company normally gives' : String(row.terms_days)}</Fact>
            <Fact label="Order number">{row.po_number}</Fact>
            {row.default_payment_method !== undefined && <Fact label="Pays with">{row.default_payment_method ? methodText(row.default_payment_method) : 'No saved card or bank account'}</Fact>}
            <Fact label="Automatic payment">{row.autopay ? `On for bills of subscriptions that are due from ${fmt.date(row.autopay.starts_on)}, ${row.autopay.max_amount == null ? 'without a limit' : `up to ${money(row.autopay.max_amount, row.currency)} each`}` : 'Off. Only the customer can turn it on.'}</Fact>
            <Fact label="More emails">{row.extra_emails.join('\n')}</Fact>
            <Fact label="Billing address">{addressText(row.billing_address)}</Fact>
            <Fact label="Shipping address">{addressText(row.shipping_address)}</Fact>
            <Fact label="Tax number">{row.tax_number && <>{row.tax_number} <Badge tone={row.tax_number_confirmed ? 'success' : 'warning'}>{row.tax_number_confirmed ? 'Confirmed' : 'Not confirmed'}</Badge></>}</Fact>
            <Fact label="Notes">{row.internal_notes}</Fact>
            <Fact label="Created">{fmt.datetime(row.created)}</Fact>
        </div>
    );
}

/** Without a plan, nothing else bills these charges. */
function BillNow({ account }: { account: BillingAccountRef }) {
    const scope = useBillingScope(), sees = useCan(PendingItemModel.permissions.view!).can, canBill = useCan(InvoiceModel.permissions.manage!).can && scope.ready;
    const count = useCount('/api/billing/pending_item', sees ? scope.params({ account: account.id, is_active: true, line__isnull: true }) : null).data;
    if (!count) return null;
    return (
        <StatusPanel
            tone="info" state="Waiting" headline={count === 1 ? '1 charge is on no bill yet' : `${count} charges are on no bill yet`} meta="Waiting charges go on the next bill that includes them."
            actions={canBill && <button type="button" className="btn btn-primary" onClick={() => void billWaiting(scope.context, account)}>Bill now</button>}
        />
    );
}

const invoices = listColumns<InvoiceRow>([
    { key: 'number', label: 'Number', sortable: true, hideable: false, render: (row) => <span className={`billing-admin-inline ${row.number ? '' : 'dim-italic'}`}>{row.number ?? 'Draft'}</span> },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="invoice" status={row.status} /> },
    { key: 'total_amount', label: 'Total', sortable: true, align: 'end', render: (row) => money(row.total_amount, row.currency) },
    // A draft has a balance too, but nobody owes it yet.
    { key: 'balance_amount', label: 'Owed', sortable: true, align: 'end', render: (row) => row.state === 'issued' ? money(row.balance_amount, row.currency) : '—' },
    { key: 'due_on', label: 'Due', sortable: true, render: (row) => fmt.date(row.due_on) },
]);

function Invoices({ account }: { account: number }) {
    const scope = useBillingScope();
    return (
        <ModelTable
            model={InvoiceModel} title="Invoices" embedded paramsMode="local" columns={invoices} fixedParams={scope.params({ account })} defaultSort="-created"
            searchPlaceholder="Search number, order number or reference" onRowClick={(row) => void openInvoice(scope.context, row.id)}
        />
    );
}
