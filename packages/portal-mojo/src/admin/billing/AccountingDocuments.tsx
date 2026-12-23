// What the connections sent to an accounting system, and what did not arrive.
import { useQueryClient } from '@tanstack/react-query';
import { invalidateBilling } from '../../billing';
import { useCan } from '../../client/runtime';
import { ModelTable, fmt, toast, type Preset } from '../../ui';
import { openInvoice } from './InvoiceDetail';
import { AccountingLinkModel } from './models';
import { openPayment } from './PaymentDetail';
import { StatusBadge, TestBadge, listColumns, sentence } from './parts';
import { useBillingScope } from './scope';
import type { AccountingEvent, AccountingLinkRow } from './types';

const KINDS: Record<string, string> = {
    'invoice.issued': 'Invoice', 'invoice.voided': 'Voided invoice', 'credit_note.issued': 'Credit note', 'payment.cleared': 'Payment',
    'payment.returned': 'Returned payment', 'payment.return_reversed': 'Dispute won', 'refund.started': 'Refund', 'refund.failed': 'Failed refund', 'payout.paid': 'Payout',
    'credit.granted': 'Goodwill credit', 'credit.taken_back': 'Goodwill taken back',
};
const numberOf = ({ invoice, payment }: AccountingEvent) => invoice?.number || payment?.reference || '—';

const presets: Preset[] = [
    { key: 'all', label: 'All', params: {} }, { key: 'failed', label: 'Failed', params: { status: 'failed' } },
    { key: 'unknown', label: 'No known result', params: { status: 'unknown' } },
];

export function AccountingDocuments() {
    const { context, params } = useBillingScope(), canRetry = useCan(AccountingLinkModel.permissions.manage!).can;
    const columns = listColumns<AccountingLinkRow>([
        { key: 'event', label: 'Document', hideable: false, render: (row) => <span className="billing-admin-inline">{KINDS[row.event.kind] ?? sentence(row.event.kind)}</span> },
        { key: 'account', label: 'Customer', render: ({ event }) => event.account ? <span className="billing-admin-inline">{event.account.name} <TestBadge mode={event.account.mode} /></span> : '—' },
        { key: 'number', label: 'Number', render: (row) => <span className="billing-admin-inline">{numberOf(row.event)}</span> },
        { key: 'status', label: 'Status', sortable: true, render: (row) => <StatusBadge of="accounting_link" status={row.status} /> },
        { key: 'error', label: 'What went wrong', render: (row) => <div className="billing-admin-sentence">{row.error || '—'}{canRetry && row.status === 'failed' && <RetryButton row={row} />}</div> },
        { key: 'tried_at', label: 'Last try', sortable: true, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.tried_at)}</span> },
    ]);
    return (
        <>
            <p className="billing-admin-note">While one has failed, the customer's later documents wait behind it. Without a known result, billing looks it up and tries again by itself.</p>
            <ModelTable
                model={AccountingLinkModel} title="Documents" embedded columns={columns} presets={presets} fixedParams={params()} defaultSort="-created" searchPlaceholder="Search the number in accounting"
                onRowClick={({ event }) => void (event.invoice ? openInvoice(context, event.invoice.id) : event.payment && openPayment(context, event.payment.id))}
            />
        </>
    );
}

function RetryButton({ row }: { row: AccountingLinkRow }) {
    const qc = useQueryClient(), { mutateAsync, isPending } = AccountingLinkModel.useAction('retry');
    const retry = async () => {
        try {
            await mutateAsync({ id: row.id, payload: true });
            toast.success('It goes out again');
        } catch (error) {
            toast.error((error as Error).message);
        }
        void invalidateBilling(qc);
    };
    return (
        <div className="billing-admin-buttons">
            <button type="button" className="btn btn-compact" disabled={isPending} onClick={(event) => { event.stopPropagation(); void retry(); }}>Try again</button>
        </div>
    );
}
