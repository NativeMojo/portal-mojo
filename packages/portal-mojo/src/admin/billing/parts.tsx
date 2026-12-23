// The words, tones and small pieces that every billing page shares.
import { useId, type ReactNode } from 'react';
import { money, type BillingAddress, type BillingDate, type LineKind, type PaymentMethodKind } from '../../billing';
import { Badge, FlatRow, type Chip, type Column, type FilterDef, type Tone } from '../../ui';

type Status = readonly [text: string, tone: Tone];

const STATUSES = {
    invoice: {
        draft: ['Draft', 'muted'], open: ['Open', 'info'], part_paid: ['Part paid', 'info'], processing: ['Money on its way', 'info'],
        overdue: ['Overdue', 'danger'], paid: ['Paid', 'success'], credited: ['Credited', 'muted'], written_off: ['Written off', 'muted'], void: ['Void', 'muted'],
    },
    payment: { cleared: ['Received', 'success'], returned: ['Returned', 'danger'] },
    attempt: {
        created: ['Starting', 'muted'], action_required: ['Waits for the customer', 'warning'], submitted: ['On its way', 'info'],
        unknown: ['No answer yet', 'warning'], held: ['Needs a person', 'danger'], succeeded: ['Paid', 'success'], failed: ['Failed', 'danger'],
        canceled: ['Canceled', 'muted'],
    },
    refund: {
        created: ['Not confirmed yet', 'muted'], submitted: ['On its way', 'info'], action_required: ['Waits for the customer', 'warning'],
        succeeded: ['Sent', 'success'], failed: ['Failed', 'danger'],
    },
    dispute: { open: ['To answer', 'warning'], won: ['Won', 'success'], lost: ['Lost', 'danger'] },
    payout: { pending: ['On its way', 'info'], paid: ['Paid', 'success'], failed: ['Failed', 'danger'] },
    payout_contents: {
        waiting: ['Not known yet', 'muted'], complete: ['Adds up', 'success'], mismatch: ['Does not add up', 'danger'], not_listed: ['Not listed', 'warning'],
    },
    approval: {
        waiting: ['Waiting', 'warning'], approved: ['Approved', 'success'], rejected: ['Rejected', 'muted'], failed: ['Could not be done', 'danger'],
        expired: ['Expired', 'muted'],
    },
    subscription: { pending: ['Not started', 'info'], active: ['Active', 'success'], past_due: ['Bill overdue', 'danger'], ended: ['Ended', 'muted'] },
    notice: { sent: ['Sent', 'success'], unknown: ['No known result', 'warning'] },
    provider_event: { received: ['Received', 'info'], done: ['Done', 'success'], ignored: ['Not needed', 'muted'], held: ['Needs a person', 'danger'] },
    accounting_link: { unknown: ['No known result', 'warning'], sent: ['Sent', 'success'], failed: ['Failed', 'danger'] },
    draft_tax: { waiting: ['Waits for its tax', 'info'], held: ['Needs a correction', 'warning'] },
    tax_record: { waiting: ['Waiting', 'info'], recorded: ['Recorded', 'success'], failed: ['Failed', 'danger'] },
} satisfies Record<string, Record<string, Status>>;

export type StatusOf = keyof typeof STATUSES;

/** The words for a status, also as a chip of `DetailView`. */
export function statusChip(of: StatusOf, status: string): { text: string; tone: Tone } {
    const [text, tone]: Status = (STATUSES[of] as Record<string, Status>)[status] ?? [sentence(status), 'muted'];
    return { text, tone };
}
export const ChipBadge = ({ text, tone }: Chip) => <span className="billing-admin-inline"><Badge tone={tone}>{text}</Badge></span>;
export const StatusBadge = ({ of, status }: { of: StatusOf; status: string }) => <ChipBadge {...statusChip(of, status)} />;
/** Filter options, in the order above. */
export const statusOptions = (of: StatusOf, ...only: string[]) =>
    Object.keys(STATUSES[of]).filter((value) => !only.length || only.includes(value)).map((value) => ({ value, label: statusChip(of, value).text }));

export const TEST_CHIP = { text: 'Test', tone: 'warning' as Tone, icon: 'bi-cone-striped' };
/** The customer's bank has not decided about a payment on this bill. */
export const DISPUTED_CHIP = { text: 'Disputed', tone: 'warning' as Tone };
/** Beside a customer or a status: a test record is not real money. */
export const TestBadge = ({ mode }: { mode?: string }) => mode === 'test' ? <Badge tone="warning">Test</Badge> : null;

/** For a list of money, where only the customer says whether it is real. */
export const KIND_FILTER: FilterDef = { key: 'account__mode', label: 'Kind', type: 'select', options: [{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }] };

export const METHOD_LABELS: Record<PaymentMethodKind, string> = {
    bank: 'Bank', check: 'Check', cash: 'Cash', other: 'Other', goodwill: 'Goodwill', card: 'Card',
};
export const LINE_KIND_LABELS: Record<LineKind, string> = { item: 'Items', subscription: 'Plans', charge: 'Charges', shipping: 'Shipping' };

/** `invoice.line_added` as "Invoice line added". */
export function sentence(code: string): string {
    const words = code.replace(/[._]/g, ' ').trim();
    return words && words[0]!.toUpperCase() + words.slice(1);
}

/** Who a record is for. An online try or an approval that was read alone holds only the account's id. */
export const customerName = (row: { account?: { name: string } | null; account_id?: number | null }): string =>
    row.account?.name || (row.account_id == null ? '—' : `Account ${row.account_id}`);

export const percent = (bps: number): string => `${bps / 100}%`;
export const discountText = (discount: { percent_bps: number | null; fixed_amount: number | null }, currency: string): string =>
    discount.percent_bps == null ? money(discount.fixed_amount, currency) : percent(discount.percent_bps);
/** Empty covers items and plans. With a `subscription` it covers only that one. */
export const coversText = (covers: LineKind[], subscription?: number | null): string => subscription != null ? 'One subscription'
    : (covers.length ? covers : ['item', 'subscription'] as const).map((kind) => LINE_KIND_LABELS[kind]).join(', ');

/** A calendar day some days away. */
export function addDays(day: BillingDate, days: number): BillingDate {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}
/** Today where this person is, `days` from now. */
export function today(days = 0): BillingDate {
    const now = new Date();
    return addDays(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, days);
}
/** Billing asks each provider once a day. What was asked before this got no answer for too long. */
export const silentSince = (): number => Math.floor(Date.now() / 1000) - 2 * 86_400;
/**
 * The last day of a period. The server's `period_end`, and `ends_on` of a plan,
 * are the first day after it. null when there is none, as for a plan that ended
 * before it ran.
 */
export const lastDay = (end: BillingDate | null | undefined, start?: BillingDate | null): BillingDate | null =>
    !end || (start && end <= start) ? null : addDays(end, -1);

/** An address on lines, or nothing. */
export function addressText(address: BillingAddress | undefined): string {
    const { line1, line2, city, region, postal_code, country } = address ?? {};
    return [line1, line2, [city, [region, postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', '), country].filter(Boolean).join('\n');
}

/** The columns of a list. It sorts only by those that say so: the server ignores a sort by anything else. */
export const listColumns = <Row,>(columns: Column<Row>[]): Column<Row>[] => columns.map((column) => ({ sortable: false, ...column }));

/** A row of a record. Left out when it is empty. */
export const Fact = ({ label, children }: { label: string; children: ReactNode }) =>
    children ? <FlatRow label={label}><span className="billing-admin-text">{children}</span></FlatRow> : null;

/** The heading of a page that is more than one list, and what is under it. */
export function BillingPage({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
    return (
        <div className="billing-admin">
            <header className="billing-admin-head"><div><div className="eyebrow">Billing</div><h1>{title}</h1></div>{action}</header>
            {children}
        </div>
    );
}

/** A label with its input. `children` puts `id` on the input. */
export function Field({ label, required, help, wide, children }: { label: string; required?: boolean; help?: ReactNode; wide?: boolean; children: (id: string) => ReactNode }) {
    const id = useId();
    return (
        <div className={`field ${wide ? 'col-12' : 'col-6 billing-admin-half'}`}>
            <label className="field-label" htmlFor={id}>{label}{required && <em> *</em>}</label>
            {children(id)}
            {help && <span className="field-help">{help}</span>}
        </div>
    );
}

/** What everybody can read later in the history. */
export function ReasonField({ value, onChange, help = 'Kept in the history. Customers never see it.' }: { value: string; onChange: (value: string) => void; help?: string }) {
    return (
        <Field label="Reason" required wide help={help}>
            {(id) => <textarea id={id} className="input" rows={2} maxLength={500} value={value} onChange={(event) => onChange(event.target.value)} />}
        </Field>
    );
}

/** A record that is still loading, or could not be read. */
export function RecordPending({ error, close }: { error: Error | null; close: () => void }) {
    if (!error) return <div className="detail-loading" role="status" aria-label="Loading"><span className="spinner" /></div>;
    return (
        <div className="modal-pad">
            <div className="form-alert" role="alert">{error.message}</div>
            <div className="modal-actions"><button type="button" className="btn" onClick={close}>Close</button></div>
        </div>
    );
}
