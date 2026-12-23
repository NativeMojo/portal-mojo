// What needs a person: bills that nobody paid, automatic payments that did not
// go through, drafts without their tax, exemptions that end, and emails that may
// not have arrived.
import { money } from '../../billing';
import type { Params } from '../../client/runtime';
import { ModelTable, fmt, type Column, type FilterDef } from '../../ui';
import { BillingTabs } from './BillingTabs';
import { EmailsToCheck } from './Emails';
import { ExemptionList } from './Exemptions';
import { openInvoice } from './InvoiceDetail';
import { BillingNoticeModel, InvoiceModel, TaxExemptionModel } from './models';
import { BillingPage, ChipBadge, DISPUTED_CHIP, StatusBadge, TestBadge, customerName, listColumns, today } from './parts';
import { useBillingScope } from './scope';
import type { InvoiceRow } from './types';

/** Whole days since it was due. */
const daysLate = (due: string) => Math.round((Date.parse(today()) - Date.parse(due)) / 86_400_000);
const LATE: Column<InvoiceRow> = { key: 'late', label: 'Late', align: 'end', render: (row) => <span className="billing-admin-inline">{daysLate(row.due_on!)} {daysLate(row.due_on!) === 1 ? 'day' : 'days'}</span> };

const bills = (...more: Column<InvoiceRow>[]) => listColumns<InvoiceRow>([
    { key: 'due_on', label: 'Due', sortable: true, hideable: false, render: (row) => <span className="billing-admin-inline">{fmt.date(row.due_on)}</span> },
    ...more,
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.mode} /></span> },
    { key: 'balance_amount', label: 'Owed', sortable: true, align: 'end', render: (row) => money(row.balance_amount, row.currency) },
    { key: 'number', label: 'Number', sortable: true, render: (row) => <span className="billing-admin-inline">{row.number}</span> },
    { key: 'status', label: 'Status', render: (row) => <span className="billing-admin-inline"><StatusBadge of="invoice" status={row.status} />{row.is_disputed && <ChipBadge {...DISPUTED_CHIP} />}</span> },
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

const drafts = listColumns<InvoiceRow>([
    { key: 'created', label: 'Made', sortable: true, hideable: false, render: (row) => fmt.date(row.created) },
    { key: 'account', label: 'Customer', hideable: false, render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.mode} /></span> },
    { key: 'total_amount', label: 'Total so far', sortable: true, align: 'end', render: (row) => money(row.total_amount, row.currency) },
    { key: 'tax_status', label: 'Tax', sortable: true, render: (row) => <StatusBadge of="draft_tax" status={row.tax_status} /> },
    { key: 'reference', label: 'Reference', render: (row) => row.reference || '—' },
]);

/** Drafts that cannot be issued: the tax service gives no answer, or someone must correct something. */
function TaxDrafts() {
    const scope = useBillingScope();
    return (
        <ModelTable
            model={InvoiceModel} title="Waits for its tax" embedded columns={drafts} filters={filters} fixedParams={scope.params({ state: 'draft', tax_status__in: 'waiting,held' })} defaultParams={{ mode: 'live' }}
            defaultSort="created" searchPlaceholder="Search customer or reference" onRowClick={(row) => void openInvoice(scope.context, row.id)}
        />
    );
}

export function FollowUpPage() {
    return (
        <BillingPage title="Follow-up">
            <BillingTabs label="Follow-up" tabs={[
                { key: 'overdue', label: 'Overdue', render: () => <Bills title="Overdue" columns={OVERDUE} own={{ due_on__lt: today() }} /> },
                { key: 'failed', label: 'Charge failed', render: () => <Bills title="Charge failed" own={{ autopay_state: 'failed' }} /> },
                { key: 'asking', label: "Waiting for the customer's OK", render: () => <Bills title="Waiting for the customer's OK" own={{ autopay_state: 'held' }} /> },
                { key: 'tax', label: 'Waits for its tax', render: () => <TaxDrafts /> },
                { key: 'exemptions', label: 'Exemptions ending', permissions: TaxExemptionModel.permissions.view, render: () => <ExemptionList /> },
                { key: 'emails', label: 'Emails to check', permissions: BillingNoticeModel.permissions.view, render: () => <EmailsToCheck /> },
            ]} />
        </BillingPage>
    );
}
