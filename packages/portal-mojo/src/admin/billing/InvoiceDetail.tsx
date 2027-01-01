import { money } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { DetailView, Eyebrow, FlatRow, ModelTable, StatusPanel, fmt, type Column } from '../../ui';
import { openAccount } from './AccountDetail';
import { SOURCE_LABELS, attemptChip } from './AttemptDetail';
import { DraftTax, isTaxOpen, isTaxStuck } from './DraftTax';
import { InvoiceEmails } from './Emails';
import { History } from './History';
import {
    openAddDiscount, openAddLine, openCreditNote, openInvoiceTexts, openIssue, openPayLink, openRebill, openRemoveDiscount, openRemoveLine, openRevokeLinks, openSend,
    openSetShipping, openUseCredit, openVoid, openWriteOff,
} from './InvoiceActions';
import { InvoiceLines, InvoiceTotals } from './InvoiceLines';
import { useOpenedInvoice } from './invoiceReads';
import { BillingEventModel, BillingNoticeModel, InvoiceModel, InvoiceViewModel, PaymentAttemptModel, PaymentModel } from './models';
import { openPayment } from './PaymentDetail';
import { openPaymentForm } from './PaymentForms';
import { ChipBadge, DISPUTED_CHIP, Fact, RecordPending, TEST_CHIP, addressText, coversText, customerName, discountText, statusChip } from './parts';
import { openBilling, useBillingScope } from './scope';
import { BillTransfers } from './Transfers';
import { InvoiceViews } from './Views';
import type { Invoice, PaymentAttemptRow } from './types';

export const openInvoice = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <InvoiceDetail id={id} close={() => close(null)} />);

function headline(row: Invoice): string {
    const amount = (value: number) => money(value, row.currency);
    if (row.state === 'draft') return `${amount(row.total_amount)}, ${isTaxOpen(row) ? 'not final' : 'not issued yet'}`;
    if (row.state === 'void') return `${amount(row.total_amount)}, nobody owes it`;
    if (row.balance_amount > 0) return `${amount(row.balance_amount)} owed, due ${fmt.date(row.due_on)}`;
    return `${amount(row.total_amount)}, nothing more to pay`;
}

/** What the customer's automatic payment does about a bill that is owed. */
const AUTOPAY: Record<Invoice['autopay_state'], string> = {
    '': '', held: "Too large to charge without the customer's OK, so it waits for them", approved: 'The customer said OK, so it is charged by itself', failed: 'It did not work and is not tried again',
};

function InvoiceDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope();
    const canManage = useCan(InvoiceModel.permissions.manage!).can, canRecord = useCan(PaymentModel.permissions.manage!).can;
    const { data: row, error } = useOpenedInvoice(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const draft = row.state === 'draft', issued = row.state === 'issued', owed = issued && row.balance_amount > 0;
    const { text, tone } = statusChip('invoice', row.status);
    const rebill = async () => {
        const again = await openRebill(context, row);
        if (again) void openInvoice(context, again.id);
    };
    return (
        <DetailView
            title={row.number ?? 'Draft invoice'} subtitle={customerName(row)} icon="bi-receipt" onClose={close}
            chips={[{ text, tone }, ...(row.is_disputed ? [DISPUTED_CHIP] : []), ...(row.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                { label: 'Edit details', icon: 'bi-pencil', when: () => canManage && draft, onSelect: () => void openInvoiceTexts(context, row) },
                { label: 'Send again', icon: 'bi-send', when: () => canManage && issued, onSelect: () => void openSend(context, row) },
                { label: 'Make a pay link', icon: 'bi-link-45deg', when: () => canManage && issued, onSelect: () => void openPayLink(context, row) },
                { divider: true },
                { label: 'Use credit', icon: 'bi-piggy-bank', when: () => canManage && owed && row.account.credit_amount > 0, onSelect: () => void openUseCredit(context, row) },
                { label: 'Credit note', icon: 'bi-file-earmark-minus', when: () => canManage && issued && row.total_amount > (row.credited_amount ?? 0), onSelect: () => void openCreditNote(context, row) },
                { label: 'Bill it again', icon: 'bi-arrow-repeat', when: () => canManage && row.state === 'void' && row.recurring_on != null, onSelect: () => void rebill() },
                { divider: true },
                { label: 'Stop its links', icon: 'bi-link', danger: true, when: () => canManage && issued, onSelect: () => void openRevokeLinks(context, row) },
                { label: 'Write off', icon: 'bi-eraser', danger: true, when: () => canManage && owed, onSelect: () => void openWriteOff(context, row) },
                { label: 'Void', icon: 'bi-slash-circle', danger: true, when: () => canManage && row.state !== 'void', onSelect: () => void openVoid(context, row) },
            ]}
            sections={[
                {
                    key: 'invoice', label: 'Invoice', icon: 'bi-receipt',
                    render: () => (
                        <div className="detail-section">
                            <div className="billing-admin-panels">
                                <StatusPanel
                                    tone={tone} state={text} headline={headline(row)}
                                    meta={row.pending_amount ? `${money(row.pending_amount, row.currency)} is on its way` : draft && row.recurring_on ? 'After a change, someone has to issue this bill.' : undefined}
                                    actions={draft && canManage && !isTaxStuck(row) ? <button type="button" className="btn btn-primary" onClick={() => void openIssue(context, row)}>Issue invoice</button>
                                        : owed && canRecord ? <button type="button" className="btn btn-primary" onClick={() => void openPaymentForm(context, { invoice: row })}>Record payment</button> : undefined}
                                />
                                {draft && <DraftTax row={row} />}
                            </div>
                            <InvoiceLines bill={row} onRemove={draft && canManage ? (line) => void openRemoveLine(context, row, line) : undefined} />
                            {draft && canManage && (
                                <div className="billing-admin-buttons">
                                    <button type="button" className="btn btn-compact" onClick={() => void openAddLine(context, row)}>Add line</button>
                                    <button type="button" className="btn btn-compact" onClick={() => void openAddDiscount(context, row)}>Add discount</button>
                                    <button type="button" className="btn btn-compact" onClick={() => void openSetShipping(context, row)}>{row.shipping && 'option' in row.shipping ? 'Change shipping' : 'Add shipping'}</button>
                                </div>
                            )}
                            <InvoiceTotals bill={row} />
                            {!!row.discounts?.length && <Eyebrow>Discounts</Eyebrow>}
                            {row.discounts?.map((discount) => (
                                <FlatRow
                                    key={discount.key} label={discount.name} actionIcon="bi-x-lg" actionTitle={`Remove ${discount.name}`}
                                    action={draft && canManage ? () => void openRemoveDiscount(context, row, discount) : undefined}
                                >
                                    {discountText(discount, row.currency)} <span className="dim">{coversText(discount.covers, discount.subscription)}{discount.reason && ` · ${discount.reason}`}</span>
                                </FlatRow>
                            ))}
                            <Eyebrow>Details</Eyebrow>
                            <FlatRow label="Customer"><button type="button" className="billing-admin-link" onClick={() => void openAccount(context, row.account.id)}>{customerName(row)}</button></FlatRow>
                            <Fact label="Billed to">{addressText(row.bill_to.address)}</Fact>
                            <Fact label="Ships to">{addressText(row.ship_to)}</Fact>
                            <Fact label="From">{row.issuer.legal_name}</Fact>
                            <Fact label="Issued">{row.issued_on && fmt.date(row.issued_on)}</Fact>
                            <Fact label="Due">{row.due_on && fmt.date(row.due_on)}</Fact>
                            <Fact label="Billing date">{row.recurring_on && fmt.date(row.recurring_on)}</Fact>
                            <Fact label="Automatic payment">{owed && AUTOPAY[row.autopay_state]}</Fact>
                            <Fact label="Order number">{row.po_number}</Fact>
                            <Fact label="Reference">{row.reference}</Fact>
                            <Fact label="Note to the customer">{row.customer_note}</Fact>
                            <Fact label="How to pay">{row.payment_instructions}</Fact>
                            <Fact label="Internal notes">{row.internal_notes}</Fact>
                        </div>
                    ),
                },
                ...(draft ? [] : [
                    { key: 'payments', label: 'Payments', icon: 'bi-cash-coin', render: () => <InvoicePayments row={row} /> },
                    { key: 'credit_notes', label: 'Credit notes', icon: 'bi-file-earmark-minus', render: () => <CreditNotes row={row} /> },
                    { key: 'emails', label: 'Emails', icon: 'bi-envelope', permissions: BillingNoticeModel.permissions.view, render: () => <InvoiceEmails invoice={row.id} /> },
                    { key: 'views', label: 'Views', icon: 'bi-eye', permissions: InvoiceViewModel.permissions.view, render: () => <InvoiceViews invoice={row.id} /> },
                ]),
                { key: 'history', label: 'History', icon: 'bi-clock-history', permissions: BillingEventModel.permissions.view, render: () => <History own={{ invoice: row.id }} /> },
            ]}
        />
    );
}

const tries: Column<PaymentAttemptRow>[] = [
    { key: 'created', label: 'Started', hideable: false, render: (row) => <span className="billing-admin-when">{fmt.datetime(row.created)}{row.source && <span className="cell-sub">{SOURCE_LABELS[row.source]}</span>}</span> },
    { key: 'status', label: 'Status', render: (row) => <ChipBadge {...attemptChip(row)} /> },
    { key: 'amount', label: 'Amount', align: 'end', render: (row) => money(row.amount, row.currency) },
];

function InvoicePayments({ row }: { row: Invoice }) {
    const { context, params } = useBillingScope();
    return (
        <div className="detail-section">
            {row.state === 'issued' && row.balance_amount > 0 && <BillTransfers bill={row} />}
            {row.allocations.length === 0 && <p className="dim">Nothing was paid yet.</p>}
            {row.allocations.map((part) => (
                <FlatRow key={part.id} label={fmt.date(part.created)} actionIcon="bi-chevron-right" actionTitle="Open payment" action={() => void openPayment(context, part.payment_id)}>
                    {money(part.amount, row.currency)} <span className="dim">{part.amount < 0 ? 'taken back' : part.kind === 'credit' ? 'from credit' : 'payment'}</span>
                </FlatRow>
            ))}
            <Eyebrow>Online tries</Eyebrow>
            <ModelTable model={PaymentAttemptModel} title="Online tries" embedded paramsMode="local" searchable={false} columns={tries} defaultSort="-created" fixedParams={params({ invoice: row.id })} />
        </div>
    );
}

function CreditNotes({ row }: { row: Invoice }) {
    if (!row.credit_notes?.length) return <div className="detail-section"><p className="dim">This bill has no credit notes.</p></div>;
    return (
        <div className="detail-section">
            {row.credit_notes.map((note) => <FlatRow key={note.id} label={note.number}>{money(note.total_amount, note.currency)}{note.tax_amount > 0 && `, with ${money(note.tax_amount, note.currency)} tax`} <span className="dim">{fmt.date(note.issued_on)}</span></FlatRow>)}
        </div>
    );
}
