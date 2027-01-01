// Money that arrived outside the portal, and credit that the business gives.
import { useState, type ReactNode } from 'react';
import { AmountInput, money, useBillingAction, useBillingCreate } from '../../billing';
import { useModelList, type GroupContextValue } from '../../client/runtime';
import { DatePicker, Select, fmt } from '../../ui';
import { AccountLine, AccountPicker } from './AccountPicker';
import { useInvoiceAgain } from './invoiceReads';
import { BillingAccountModel, InvoiceModel, PaymentModel } from './models';
import { Field, METHOD_LABELS, ReasonField, TestBadge, customerName, today } from './parts';
import { useBillingScope } from './scope';
import type { BillingAccountRef, Invoice, InvoiceRow, Payment } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

export interface NewPayment {
    /** From this customer. Without it the form asks. */
    account?: BillingAccountRef;
    /** For this bill only. Anything above what it owes becomes credit. */
    invoice?: Invoice;
    /** Credit that the business gives. Nobody paid it. */
    goodwill?: boolean;
}

/** Answers with the payment, or null. */
export const openPaymentForm = (context: GroupContextValue | null, start: NewPayment = {}): Promise<Payment | null> =>
    openBillingForm<Payment>(context, (dialog) => <PaymentForm dialog={dialog} start={start} />);

/** Takes the whole payment back, as when a check bounced. */
export const openReturnForm = (context: GroupContextValue | null, opened: Payment): Promise<Payment | null> =>
    openBillingForm<Payment>(context, (dialog) => <ReturnForm dialog={dialog} opened={opened} />);

function ReturnForm({ dialog, opened }: { dialog: FormDialog<Payment>; opened: Payment }) {
    const row = PaymentModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(PaymentModel, 'return_payment');
    const [reason, setReason] = useState('');
    const goodwill = row.method_kind === 'goodwill', amount = money(row.amount, row.currency), action = goodwill ? 'Take credit back' : 'Return payment';
    return (
        <WriteForm
            dialog={dialog} title={action} submitText={action} danger done={goodwill ? 'Credit taken back' : 'Payment returned'} ready={!!reason.trim()}
            write={() => mutateAsync({ row, values: { reason: reason.trim() } })}
            intro={goodwill ? <>{customerName(row)} loses the <b>{amount}</b> of credit it was given.</> : <><b>{amount}</b> from {customerName(row)} did not arrive after all, as when a check bounced, or you sent it back. This sends no money.</>}
            guard={{
                title: `Take back ${amount} from ${customerName(row)}?`, effect: `The whole ${amount} no longer counts as ${goodwill ? 'credit' : 'received'}.`,
                why: ['Every bill it paid is owed again, also a bill that was paid later with credit from it.'],
                undo: goodwill ? 'Give the credit again.' : 'Record the payment again when the money arrives.', confirmText: action,
            }}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}

function PaymentForm({ dialog, start }: { dialog: FormDialog<Payment>; start: NewPayment }) {
    const preset = start.account ?? start.invoice?.account ?? null;
    const [account, setAccount] = useState(preset);
    const customer = preset
        ? <div className="billing-admin-block"><b>{preset.name}</b> <TestBadge mode={preset.mode} /><AccountLine account={preset} /></div>
        : <AccountPicker value={account} onChange={setAccount} />;
    if (!account) {
        return (
            <div className="modal-pad billing-admin-form">
                <h2 className="modal-title">{start.goodwill ? 'Give credit' : 'Record a payment'}</h2>
                {customer}
                <div className="modal-actions"><button type="button" className="btn" onClick={() => dialog.close(null)}>Cancel</button></div>
            </div>
        );
    }
    return <AmountForm key={account.id} dialog={dialog} account={account} customer={customer} {...start} />;
}

const METHODS = (['bank', 'check', 'cash', 'other'] as const).map((value) => ({ value, label: METHOD_LABELS[value] }));

function AmountForm({ dialog, account: opened, customer, invoice: opening, goodwill }: NewPayment & { dialog: FormDialog<Payment>; account: BillingAccountRef; customer: ReactNode }) {
    const scope = useBillingScope(), create = useBillingCreate(PaymentModel);
    // The server compares the account's revision, so a list's old one would not do.
    const account = BillingAccountModel.useOne(opened.id).data;
    const invoice = useInvoiceAgain(opening?.id ?? null).data ?? opening;
    const { currency } = opened;
    const [amount, setAmount] = useState(invoice?.balance_amount ?? null);
    const [method, setMethod] = useState('bank');
    const [receivedOn, setReceivedOn] = useState<string | null>(() => today());
    const [reference, setReference] = useState('');
    const [holdUntil, setHoldUntil] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [paid, setPaid] = useState<number[]>(opening ? [opening.id] : []);

    const ready = !!account && !!amount && !!receivedOn && (!goodwill || !!reason.trim());
    const write = () => create.mutateAsync({
        account: account!,
        values: {
            ...scope.values, amount, received_on: receivedOn, method_kind: goodwill ? 'goodwill' : method,
            ...(reference.trim() ? { reference: reference.trim() } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}),
            // The end of that day, here.
            ...(holdUntil ? { hold_until: new Date(`${holdUntil}T23:59:59`).toISOString() } : {}),
            ...(paid.length ? { invoices: paid.map((id) => ({ invoice: id })) } : {}),
        },
    });
    return (
        <WriteForm
            dialog={dialog} title={goodwill ? 'Give credit' : 'Record a payment'} submitText={goodwill ? 'Give credit' : 'Record payment'} ready={ready} write={write}
            done={goodwill ? 'Credit given' : 'Payment recorded'} intro={goodwill ? 'Credit that nobody paid. It is not counted as money received.' : 'Money that has already arrived. This does not charge anyone.'}
        >
            {customer}
            <div className="form-grid">
                <Field label={`Amount (${currency})`} required>{(id) => <AmountInput id={id} currency={currency} value={amount} onChange={setAmount} />}</Field>
                {!goodwill && <Field label="How it was paid">{(id) => <Select id={id} value={method} options={METHODS} onChange={(value) => setMethod(String(value))} />}</Field>}
                <Field label={goodwill ? 'Given on' : 'Received on'} required>{(id) => <DatePicker id={id} required value={receivedOn} max={today()} onChange={({ value }) => setReceivedOn(value)} />}</Field>
                {!goodwill && <Field label="Reference" help="Such as a check number. Customers never see it.">{(id) => <input id={id} className="input" maxLength={128} value={reference} onChange={(event) => setReference(event.target.value)} />}</Field>}
                {!goodwill && <Field label="Wait with shipping until" help="When this money may still be taken back.">{(id) => <DatePicker id={id} value={holdUntil} min={today()} onChange={({ value }) => setHoldUntil(value)} />}</Field>}
                {goodwill && <ReasonField value={reason} onChange={setReason} />}
            </div>
            {invoice
                ? <p className="dim">Pays {invoice.number}, which owes {money(invoice.balance_amount, currency)}. Anything above that becomes credit.</p>
                : <OpenInvoices account={opened} chosen={paid} onChange={setPaid} />}
        </WriteForm>
    );
}

/** The bills to pay with it, in the order they are chosen. */
function OpenInvoices({ account, chosen, onChange }: { account: BillingAccountRef; chosen: number[]; onChange: (ids: number[]) => void }) {
    const params = useBillingScope().params({ account: account.id, state: 'issued', balance_amount__gt: 0, sort: 'due_on', size: 50 });
    const { data, isError } = useModelList<InvoiceRow>(InvoiceModel.endpoint, params ?? {}, { enabled: params != null });
    if (isError) return <p className="field-error" role="alert">The open bills could not be read. The money becomes credit.</p>;
    if (!data) return <p className="dim">Looking for open bills…</p>;
    if (!data.rows.length) return <p className="dim">This customer has no open bills, so the money becomes credit.</p>;
    return (
        <fieldset className="billing-admin-block">
            <legend className="field-label">Bills it pays, in the order you choose them</legend>
            {data.rows.map((row) => (
                <label className="check-row" key={row.id}>
                    <input type="checkbox" checked={chosen.includes(row.id)} onChange={(event) => onChange(event.target.checked ? [...chosen, row.id] : chosen.filter((id) => id !== row.id))} />
                    <span>{chosen.includes(row.id) && `${chosen.indexOf(row.id) + 1}. `}{row.number}, due {fmt.date(row.due_on)}</span> <b>{money(row.balance_amount, account.currency)}</b>
                </label>
            ))}
            <span className="field-help">What is left over becomes credit.</span>
        </fieldset>
    );
}
