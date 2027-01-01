// The forms of one invoice. Each reads the invoice again, so what it shows and
// the revision it sends are current, also after `record_changed`.
import { useState } from 'react';
import { AmountInput, money, useBillingAction, useBillingEdit, type BillingAddress } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DatePicker, fmt, showSecretDialog } from '../../ui';
import { AddressFields, addressBody } from './AddressFields';
import { DiscountFields, discountBody, newDiscount } from './DiscountFields';
import { changedOnly } from './editing';
import { InvoiceTextFields, type InvoiceTexts } from './InvoiceForm';
import { LineEditor, linesBody, newLine } from './LineEditor';
import { useInvoiceAgain } from './invoiceReads';
import { InvoiceModel } from './models';
import { Field, ReasonField, addressText, customerName, today } from './parts';
import { ShippingFields, newShipping, shippingBody } from './ShippingFields';
import type { DraftDiscount, Invoice, InvoiceLine, PayLink } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

interface ActionProps { dialog: FormDialog<Invoice>; opened: Invoice }

/** The invoice as it is now, and one of its actions. */
function useInvoiceAction(opened: Invoice, action: string) {
    const row = useInvoiceAgain(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(InvoiceModel, action);
    return { row, run: (values?: Record<string, unknown>) => mutateAsync({ row, values }) };
}
const named = (row: Invoice) => row.number ?? 'this draft';

export const openIssue = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <IssueForm dialog={dialog} opened={opened} />);
export const openVoid = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <VoidForm dialog={dialog} opened={opened} />);
export const openWriteOff = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <WriteOffForm dialog={dialog} opened={opened} />);
export const openUseCredit = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <UseCreditForm dialog={dialog} opened={opened} />);
export const openCreditNote = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <CreditNoteForm dialog={dialog} opened={opened} />, 'lg');
export const openAddLine = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <AddLineForm dialog={dialog} opened={opened} />, 'lg');
export const openRemoveLine = (context: GroupContextValue | null, opened: Invoice, line: InvoiceLine) =>
    openBillingForm<Invoice>(context, (dialog) => <RemoveForm dialog={dialog} opened={opened} action="remove_line" values={{ line: line.id }} name={line.description || 'this line'} />, 'sm');
export const openAddDiscount = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <AddDiscountForm dialog={dialog} opened={opened} />);
export const openRemoveDiscount = (context: GroupContextValue | null, opened: Invoice, discount: DraftDiscount) =>
    openBillingForm<Invoice>(context, (dialog) => <RemoveForm dialog={dialog} opened={opened} action="remove_discount" values={{ discount: discount.key }} name={discount.name} />, 'sm');
export const openSetShipping = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <SetShippingForm dialog={dialog} opened={opened} />);
/** Answers with the new draft. */
export const openRebill = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <RebillForm dialog={dialog} opened={opened} />);
export const openSend = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <SendForm dialog={dialog} opened={opened} />);
export const openRevokeLinks = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <RevokeLinksForm dialog={dialog} opened={opened} />);
/** Makes a pay link and shows its address, which nobody can read again. */
export async function openPayLink(context: GroupContextValue | null, opened: Invoice): Promise<void> {
    const link = await openBillingForm<PayLink>(context, (dialog) => <PayLinkForm dialog={dialog} opened={opened} />);
    if (link) {
        await showSecretDialog({
            title: `Pay link for ${named(opened)}`, secret: link.url, ariaLabel: 'Pay link', intro: `It works until ${fmt.date(link.expires_at)}.`,
            warning: 'Copy it now. It cannot be shown again, but you can always make another one.',
        });
    }
}
export const openInvoiceTexts = (context: GroupContextValue | null, opened: Invoice) =>
    openBillingForm<Invoice>(context, (dialog) => <TextsForm dialog={dialog} opened={opened} />);

function IssueForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'issue');
    const [dueOn, setDueOn] = useState(row.due_on);
    const total = money(row.total_amount, row.currency);
    return (
        <WriteForm
            dialog={dialog} title="Issue this invoice" submitText="Issue invoice" done="Invoice issued" write={() => run(dueOn ? { due_on: dueOn } : {})}
            intro={<>{customerName(row)} will owe <b>{total}</b>.</>}
            guard={{
                title: `Issue ${total} to ${customerName(row)}?`, effect: 'It gets its number and today\'s date, and the customer can see and pay it.',
                why: ['Its lines and amounts can never be changed after this.'], undo: 'You can void it or credit it later.', confirmText: 'Issue invoice', danger: false,
            }}
        >
            <div className="form-grid">
                <Field label="Due on" wide help="Without a day, the customer's usual terms apply.">{(id) => <DatePicker id={id} value={dueOn} min={today()} required={!!row.due_on} onChange={({ value }) => setDueOn(value)} />}</Field>
            </div>
        </WriteForm>
    );
}

function VoidForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'void');
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title={`Void ${named(row)}`} submitText="Void invoice" danger done="Invoice voided" ready={!!reason.trim()} write={() => run({ reason: reason.trim() })}
            intro={<>{customerName(row)}, <b>{money(row.total_amount, row.currency)}</b>. Nobody owes a void bill.</>}
            guard={{
                title: `Void ${named(row)} for ${customerName(row)}?`, effect: row.state === 'draft' ? 'This draft can no longer be issued.' : `${money(row.balance_amount, row.currency)} is no longer owed.`,
                why: ['A void bill stays void.', 'Credit that paid it goes back to the customer, and its waiting charges wait again.'], undo: 'Make a new invoice instead.', confirmText: 'Void invoice',
            }}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}

/** `run` answers with the new draft, not with this bill. */
function RebillForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'rebill');
    return (
        <WriteForm
            dialog={dialog} title={`Bill ${named(row)} again`} submitText="Make new draft" done="Draft created" write={() => run()}
            intro={<>{customerName(row)} gets a new draft for the same periods, at the prices of those days. Waiting charges come along, and lines that someone typed do not.</>}
        />
    );
}

function SendForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'send');
    return (
        <WriteForm
            dialog={dialog} title={`Send ${named(row)} again`} submitText="Send again" done="The email is on its way" write={() => run()}
            intro={<>{customerName(row)} gets this bill by email once more, at every address of their account.</>}
        />
    );
}

function PayLinkForm({ dialog, opened }: { dialog: FormDialog<PayLink>; opened: Invoice }) {
    const row = useInvoiceAgain(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(InvoiceModel, 'create_link');
    return (
        <WriteForm
            dialog={dialog} title={`Pay link for ${named(row)}`} submitText="Make link" done="Link made" write={async () => made((await mutateAsync({ row })).result as unknown as PayLink)}
            intro={<>For {customerName(row)}. Whoever has the link sees this bill{row.balance_amount > 0 && ' and can pay it'}, without signing in.</>}
        />
    );
}

function RevokeLinksForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'revoke_links');
    return (
        <WriteForm
            dialog={dialog} title={`Stop the links to ${named(row)}`} submitText="Stop links" danger done="The links no longer work" write={() => run()}
            intro={<>Every link to this bill of {customerName(row)}, also those in emails.</>}
            guard={{
                title: `Stop every link to ${named(row)}?`, effect: 'Whoever opens one no longer sees the bill.', why: ['The links in emails that were sent stop too, also for the customer.'],
                undo: 'You can make a new link, or send the bill again.', confirmText: 'Stop links',
            }}
        />
    );
}

function WriteOffForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'write_off');
    const [reason, setReason] = useState('');
    const owed = money(row.balance_amount, row.currency);
    return (
        <WriteForm
            dialog={dialog} title={`Write off ${named(row)}`} submitText="Write off" danger done="The rest was written off" ready={!!reason.trim()} write={() => run({ reason: reason.trim() })}
            intro={<>{customerName(row)} still owes <b>{owed}</b>. After this nobody expects it.</>}
            guard={{
                title: `Write off ${owed} for ${customerName(row)}?`, effect: `The ${owed} still owed is no longer expected.`, why: ['It counts as money lost, not as money received.'],
                undo: 'This cannot be taken back.', confirmText: 'Write off',
            }}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}

function UseCreditForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'use_credit');
    const [amount, setAmount] = useState<number | null>(null);
    const [wrong, setWrong] = useState<string | null>(null);
    return (
        <WriteForm
            dialog={dialog} title={`Use credit on ${named(row)}`} submitText="Use credit" done="Credit used" ready={!wrong && amount !== 0} write={() => run(amount == null ? {} : { amount })}
            intro={<>{customerName(row)} has <b>{money(row.account.credit_amount, row.currency)}</b> credit and owes <b>{money(row.balance_amount, row.currency)}</b> on this bill.</>}
        >
            <div className="form-grid">
                <Field label={`Amount (${row.currency})`} wide help="Empty uses as much as possible.">
                    {(id) => <AmountInput id={id} currency={row.currency} value={amount} onChange={(value, error) => { setAmount(value); setWrong(error); }} />}
                </Field>
            </div>
        </WriteForm>
    );
}

/** The whole bill, or some lines of it. */
function CreditNoteForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'credit');
    const [reason, setReason] = useState('');
    const [note, setNote] = useState('');
    const [all, setAll] = useState(true);
    /** By line: what to credit. null is all that is left of the line. */
    const [chosen, setChosen] = useState<Record<number, { amount: number | null; error: string | null }>>({});
    const lines = Object.entries(chosen).map(([line, { amount }]) => ({ line: Number(line), ...(amount == null ? {} : { amount }) }));
    const ready = !!reason.trim() && (all || (lines.length > 0 && Object.values(chosen).every(({ amount, error }) => !error && amount !== 0)));
    const pick = (line: number, on: boolean) => setChosen(({ [line]: _, ...others }) => on ? { ...others, [line]: { amount: null, error: null } } : others);
    return (
        <WriteForm
            dialog={dialog} title={`Credit ${named(row)}`} submitText="Make credit note" done="Credit note made" ready={ready}
            write={() => run({ reason: reason.trim(), ...(note.trim() ? { customer_note: note.trim() } : {}), ...(all ? {} : { lines }) })}
            intro={<>What {customerName(row)} still owes goes down first. Anything already paid becomes credit on their account.{row.paid_amount > 0 && ' To send it back, open the payment.'}</>}
        >
            <label className="check-row"><input type="radio" name="credit" checked={all} onChange={() => setAll(true)} /> Everything that is left of this bill</label>
            <label className="check-row"><input type="radio" name="credit" checked={!all} onChange={() => setAll(false)} /> Some lines</label>
            {row.tax_amount > 0 && <p className="field-help">Amounts are before tax. The tax is given back on top.</p>}
            {!all && row.lines.filter((line) => line.net_amount > 0).map((line) => (
                <div className="billing-admin-credit" key={line.id}>
                    <label className="check-row"><input type="checkbox" checked={line.id in chosen} onChange={(event) => pick(line.id, event.target.checked)} /> {line.description || 'Line'} <span className="dim">{money(line.net_amount, row.currency)}</span></label>
                    {chosen[line.id] && (
                        <div><AmountInput aria-label={`Amount for ${line.description || 'this line'}`} currency={row.currency} placeholder="All that is left" value={chosen[line.id]!.amount} onChange={(amount, error) => setChosen({ ...chosen, [line.id]: { amount, error } })} /></div>
                    )}
                </div>
            ))}
            <div className="form-grid">
                <ReasonField value={reason} onChange={setReason} />
                <Field label="Note to the customer" wide>{(id) => <textarea id={id} className="input" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />}</Field>
            </div>
        </WriteForm>
    );
}

function AddLineForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'add_line');
    const [lines, setLines] = useState(() => [newLine()]);
    const [reason, setReason] = useState('');
    const line = linesBody(lines)?.[0];
    return (
        <WriteForm dialog={dialog} title="Add a line" submitText="Add line" done="Line added" ready={!!line && !!reason.trim()} write={() => run({ ...line, reason: reason.trim() })} intro="Discounts leave a line that is added here at its full price.">
            <LineEditor fixed lines={lines} currency={row.currency} onChange={setLines} />
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}

function AddDiscountForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'add_discount');
    const [discount, setDiscount] = useState(newDiscount);
    const body = discountBody(discount);
    return (
        <WriteForm dialog={dialog} title="Discount this draft" submitText="Add discount" done="Discount added" ready={!!body} write={() => run(body!)} intro="Only for this bill.">
            <DiscountFields value={discount} currency={row.currency} onChange={setDiscount} />
        </WriteForm>
    );
}

function RemoveForm({ dialog, opened, action, values, name }: ActionProps & { action: 'remove_line' | 'remove_discount'; values: Record<string, number>; name: string }) {
    const { run } = useInvoiceAction(opened, action);
    return <WriteForm dialog={dialog} title={`Take off ${name}?`} submitText="Take off" done="Taken off" write={() => run(values)} intro={action === 'remove_line' ? 'A charge that was waiting goes back to waiting.' : 'Only on this draft. A discount of the customer stays for later bills.'} />;
}

function SetShippingForm({ dialog, opened }: ActionProps) {
    const { row, run } = useInvoiceAction(opened, 'set_shipping');
    const [shipping, setShipping] = useState(() => newShipping(row.shipping));
    const [shipTo, setShipTo] = useState<BillingAddress | null>(null);
    const body = shippingBody(shipping);
    // Without an option the server takes the shipping off, and the address with it unless one is sent.
    const ready = shipping.option ? !!body : !!shipTo || !!newShipping(row.shipping).option;
    return (
        <WriteForm
            dialog={dialog} title="Shipping of this draft" submitText={shipping.option ? 'Set shipping' : shipTo ? 'Set address' : 'Take shipping off'} done="Shipping changed" ready={ready}
            write={() => run({ ...(body ?? { option: null }), ...(shipTo ? { ship_to: addressBody(shipTo) } : {}) })}
            intro={addressText(row.ship_to) ? <>It goes to {addressText(row.ship_to).replace(/\n/g, ', ')}.</> : undefined}
        >
            <ShippingFields account={row.account} value={shipping} onChange={setShipping} />
            <label className="check-row"><input type="checkbox" checked={shipTo != null} onChange={(event) => setShipTo(event.target.checked ? row.ship_to ?? {} : null)} /> Change where it goes</label>
            {shipTo && <AddressFields value={shipTo} onChange={setShipTo} />}
        </WriteForm>
    );
}

function TextsForm({ dialog, opened }: ActionProps) {
    const row = useInvoiceAgain(opened.id).data ?? opened;
    const edit = useBillingEdit(InvoiceModel);
    // Only what was typed here, so a field that someone else changed shows their value.
    const [typed, setTyped] = useState<Partial<InvoiceTexts>>({});
    const { reference, po_number, customer_note, payment_instructions, internal_notes } = row;
    const before = { reference, po_number, customer_note, payment_instructions, internal_notes }, texts = { ...before, ...typed }, changes = changedOnly(before, texts);
    return (
        <WriteForm dialog={dialog} title="Edit details" submitText="Save" done="Saved" ready={Object.keys(changes).length > 0} write={() => edit.mutateAsync({ row, changes })}>
            <div className="form-grid"><InvoiceTextFields value={texts} onChange={(next) => setTyped((now) => ({ ...now, ...changedOnly(texts, next) }))} /></div>
        </WriteForm>
    );
}
