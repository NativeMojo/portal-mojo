// Emails about billing: those of one bill, and those that may not have arrived.
import { ModelTable, fmt, type Column } from '../../ui';
import { openAccount } from './AccountDetail';
import { openInvoice } from './InvoiceDetail';
import { BillingNoticeModel } from './models';
import { invoiceName } from './names';
import { StatusBadge, TestBadge, customerName, listColumns } from './parts';
import { useBillingScope } from './scope';
import type { BillingNotice } from './types';

const ABOUT: Record<BillingNotice['kind'], string> = { invoice: 'An invoice', receipt: 'A payment', payment_failed: 'A charge that failed', refund: 'A refund' };
const columns = listColumns<BillingNotice>([
    { key: 'created', label: 'When', sortable: true, hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}</span> },
    { key: 'recipient', label: 'To', sortable: true, hideable: false },
    { key: 'account', label: 'Customer', render: (row) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
    { key: 'kind', label: 'About', render: (row) => ABOUT[row.kind] },
    { key: 'invoice_number', label: 'Invoice', render: (row) => <span className="billing-admin-inline">{invoiceName(row)}</span> },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge of="notice" status={row.status} /> },
]);
const without = (...keys: string[]): Column<BillingNotice>[] => columns.filter((column) => !keys.includes(column.key));
const OF_ONE_BILL = without('account', 'invoice_number');

export function EmailsToCheck() {
    const { context, params } = useBillingScope();
    return (
        <>
            <p className="billing-admin-note">The mail service gave no clear answer about these, so they may have arrived. They are not sent again by themselves. The bill has "Send again".</p>
            <ModelTable
                model={BillingNoticeModel} title="Emails to check" embedded columns={columns} fixedParams={params({ sent_at__isnull: true })} defaultSort="-created"
                searchPlaceholder="Search customer or address" onRowClick={(row) => void (row.invoice_id == null ? openAccount(context, row.account_id) : openInvoice(context, row.invoice_id))}
            />
        </>
    );
}

export function InvoiceEmails({ invoice }: { invoice: number }) {
    const { params } = useBillingScope();
    return <ModelTable model={BillingNoticeModel} title="Emails" embedded paramsMode="local" searchable={false} columns={OF_ONE_BILL} defaultSort="-created" fixedParams={params({ invoice })} />;
}
