// What needs a person: bills that nobody paid, automatic payments that did not
// go through, and emails that may not have arrived.
import { money } from '../../billing';
import type { Params } from '../../client/runtime';
import { ModelTable, fmt, type Column, type FilterDef } from '../../ui';
import { openAccount } from './AccountDetail';
import { BillingTabs } from './BillingTabs';
import { openInvoice } from './InvoiceDetail';
import { BillingNoticeModel, InvoiceModel } from './models';
import { invoiceName } from './names';
import { BillingPage, StatusBadge, TestBadge, customerName, listColumns, today } from './parts';
import { useBillingScope } from './scope';
import type { BillingNotice, InvoiceRow } from './types';

/** Whole days since it was due. */
const daysLate = (due: string) => Math.round((Date.parse(today()) - Date.parse(due)) / 86_400_000);
const LATE: Column<InvoiceRow> = { key: 'late', label: 'Late', align: 'end', render: (row) => <span className="billing-admin-inline">{daysLate(row.due_on!)} {daysLate(row.due_on!) === 1 ? 'day' : 'days'}</span> };

const bills = (...more: Column<InvoiceRow>[]) => listColumns<InvoiceRow>([
    { key: 'due_on', label: 'Due', sortable: true, hideable: false, render: (row) => <span className="billing-admin-inline">{fmt.date(row.due_on)}</span> },
    ...more,
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.mode} /></span> },
    { key: 'balance_amount', label: 'Owed', sortable: true, align: 'end', render: (row) => money(row.balance_amount, row.currency) },
    { key: 'number', label: 'Number', sortable: true, render: (row) => <span className="billing-admin-inline">{row.number}</span> },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="invoice" status={row.status} /> },
    { key: 'email', label: 'Email', render: (row) => row.account.email || '—' },
]);
const OVERDUE = bills(LATE), OTHERS = bills();
const filters: FilterDef[] = [{ key: 'mode', label: 'Kind', type: 'select', options: [{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }] }];

/** Bills that are still owed, the oldest first. */
function Bills({ title, own, columns = OTHERS }: { title: string; own: Params; columns?: Column<InvoiceRow>[] }) {
    const scope = useBillingScope();
    return (
        <ModelTable
            model={InvoiceModel} title={title} embedded columns={columns} filters={filters} columnChooser
            fixedParams={scope.params({ state: 'issued', balance_amount__gt: 0, ...own })} defaultParams={{ mode: 'live' }} defaultSort="due_on"
            searchPlaceholder="Search customer, number or reference" onRowClick={(row) => void openInvoice(scope.context, row.id)}
        />
    );
}

const ABOUT: Record<BillingNotice['kind'], string> = { invoice: 'An invoice', receipt: 'A payment', payment_failed: 'A charge that failed' };
const emails = listColumns<BillingNotice>([
    { key: 'created', label: 'When', sortable: true, hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}</span> },
    { key: 'recipient', label: 'To', sortable: true, hideable: false },
    { key: 'account', label: 'Customer', render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
    { key: 'kind', label: 'About', render: (row) => ABOUT[row.kind] },
    { key: 'invoice_number', label: 'Invoice', render: (row) => <span className="billing-admin-inline">{invoiceName(row)}</span> },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="notice" status={row.status} /> },
]);

function Emails() {
    const { context, params } = useBillingScope();
    return (
        <>
            <p className="billing-admin-note">The mail service gave no clear answer about these, so they may have arrived. They are not sent again by themselves.</p>
            <ModelTable
                model={BillingNoticeModel} title="Emails to check" embedded columns={emails} fixedParams={params({ sent_at__isnull: true })} defaultSort="-created"
                searchPlaceholder="Search customer or address" onRowClick={(row) => void (row.invoice_id == null ? openAccount(context, row.account_id) : openInvoice(context, row.invoice_id))}
            />
        </>
    );
}

export function FollowUpPage() {
    return (
        <BillingPage title="Follow-up">
            <BillingTabs label="Follow-up" tabs={[
                { key: 'overdue', label: 'Overdue', render: () => <Bills title="Overdue" columns={OVERDUE} own={{ due_on__lt: today() }} /> },
                { key: 'failed', label: 'Charge failed', render: () => <Bills title="Charge failed" own={{ autopay_state: 'failed' }} /> },
                { key: 'asking', label: "Waiting for the customer's OK", render: () => <Bills title="Waiting for the customer's OK" own={{ autopay_state: 'held' }} /> },
                { key: 'emails', label: 'Emails to check', permissions: BillingNoticeModel.permissions.view, render: () => <Emails /> },
            ]} />
        </BillingPage>
    );
}
