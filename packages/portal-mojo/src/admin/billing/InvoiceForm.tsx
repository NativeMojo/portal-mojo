// A new draft. The server prices it while it is typed, and the draft is made
// from the values of the last price shown, so both have the same total.
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBillingCreate, type BillingAddress } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DatePicker, Eyebrow } from '../../ui';
import { AccountLine, AccountPicker } from './AccountPicker';
import { AddressFields, addressBody } from './AddressFields';
import { DiscountFields, discountBody, newDiscount, type DiscountDraft } from './DiscountFields';
import { InvoiceLines, InvoiceTotals } from './InvoiceLines';
import { LineEditor, linesBody, newLine } from './LineEditor';
import { InvoiceModel, previewInvoice } from './models';
import { Field, TestBadge, today } from './parts';
import { useBillingScope } from './scope';
import { ShippingFields, newShipping, shippingBody, useShippingPicker } from './ShippingFields';
import type { BillingAccountRef, Invoice } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

export interface NewInvoice {
    /** For this customer. Without it the form asks. */
    account?: BillingAccountRef;
    /** Start with the charges that wait for this customer. */
    pending?: boolean;
}

/** Answers with the new draft, or null. Open it with `openInvoice`. */
export const openInvoiceForm = (context: GroupContextValue | null, start: NewInvoice = {}): Promise<Invoice | null> =>
    openBillingForm<Invoice>(context, (dialog) => <InvoiceForm dialog={dialog} start={start} />, 'lg');

function InvoiceForm({ dialog, start }: { dialog: FormDialog<Invoice>; start: NewInvoice }) {
    const [account, setAccount] = useState(start.account ?? null);
    const customer = start.account
        ? <div className="billing-admin-block"><b>{start.account.name}</b> <TestBadge mode={start.account.mode} /><AccountLine account={start.account} /></div>
        : <AccountPicker value={account} onChange={setAccount} />;
    if (!account) {
        return (
            <div className="modal-pad billing-admin-form">
                <h2 className="modal-title">New invoice</h2>
                {customer}
                <div className="modal-actions"><button type="button" className="btn" onClick={() => dialog.close(null)}>Cancel</button></div>
            </div>
        );
    }
    // Prices and shipping belong to one currency and company: start over with another.
    return <DraftForm key={`${account.issuer_id} ${account.currency}`} dialog={dialog} account={account} customer={customer} pending={start.pending} />;
}

const TEXTS = { reference: '', po_number: '', customer_note: '', payment_instructions: '', internal_notes: '' };
export type InvoiceTexts = typeof TEXTS;

function DraftForm({ dialog, account, customer, pending }: { dialog: FormDialog<Invoice>; account: BillingAccountRef; customer: ReactNode; pending?: boolean }) {
    const { currency } = account, scope = useBillingScope(), canShip = useShippingPicker();
    const create = useBillingCreate(InvoiceModel);
    const [lines, setLines] = useState(() => [newLine()]);
    const [discounts, setDiscounts] = useState<(DiscountDraft & { key: number })[]>([]);
    const [shipping, setShipping] = useState(() => newShipping());
    const [shipTo, setShipTo] = useState<BillingAddress | null>(null);
    const [includePending, setIncludePending] = useState(pending ?? false);
    const [texts, setTexts] = useState(TEXTS);
    const [dueOn, setDueOn] = useState<string | null>(null);

    const goods = linesBody(lines), off = discounts.map(discountBody), ship = shippingBody(shipping);
    const complete = goods != null && (goods.length > 0 || includePending) && !off.includes(null) && (shipping.option == null || ship != null);
    const wanted = !complete ? null : JSON.stringify({
        account: account.id, lines: goods, include_pending: includePending,
        ...(off.length ? { discounts: off } : {}), ...(ship ? { shipping: ship } : {}), ...(shipTo ? { ship_to: addressBody(shipTo) } : {}),
    });
    const [asked, setAsked] = useState(wanted);
    useEffect(() => {
        const timer = setTimeout(() => setAsked(wanted), 300);
        return () => clearTimeout(timer);
    }, [wanted]);
    const preview = useQuery({
        queryKey: ['/api/billing/preview', asked],
        queryFn: () => previewInvoice(JSON.parse(asked!)),
        enabled: asked != null,
        placeholderData: (last) => last,
        staleTime: 0, gcTime: 0,
    });
    // Only what the person sees priced can be made.
    const settled = wanted != null && asked === wanted && preview.isSuccess && !preview.isPlaceholderData && !preview.isFetching;

    const make = () => create.mutateAsync({
        values: {
            ...JSON.parse(wanted!), ...scope.values, ...(dueOn ? { due_on: dueOn } : {}),
            ...Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, text.trim()]).filter(([, text]) => text)),
        },
    });

    return (
        <WriteForm dialog={dialog} title="New invoice" submitText="Create draft" ready={settled} write={make} done="Draft created">
            {customer}

            <Eyebrow>Lines</Eyebrow>
            <LineEditor lines={lines} currency={currency} onChange={setLines} />
            <label className="check-row">
                <input type="checkbox" checked={includePending} onChange={(event) => setIncludePending(event.target.checked)} />
                Also bill the charges that wait for this customer
            </label>

            <Eyebrow>Discounts</Eyebrow>
            {discounts.map((discount, index) => (
                <div className="billing-admin-block" key={discount.key} role="group" aria-label={`Discount ${index + 1}`}>
                    <DiscountFields value={discount} currency={currency} onChange={(value) => setDiscounts(discounts.map((found) => found === discount ? { ...value, key: found.key } : found))} />
                    <button type="button" className="btn btn-compact" onClick={() => setDiscounts(discounts.filter((found) => found !== discount))}>Remove discount</button>
                </div>
            ))}
            <button type="button" className="btn btn-compact" onClick={() => setDiscounts([...discounts, { ...newDiscount(), key: (discounts.at(-1)?.key ?? 0) + 1 }])}><i className="bi bi-plus-lg" aria-hidden="true" /> Add discount</button>

            <Eyebrow>Shipping</Eyebrow>
            {canShip && <ShippingFields issuer={account.issuer_id} currency={currency} value={shipping} onChange={setShipping} />}
            <label className="check-row">
                <input type="checkbox" checked={shipTo != null} onChange={(event) => setShipTo(event.target.checked ? {} : null)} />
                Ship to another address than the customer&apos;s own
            </label>
            {shipTo && <AddressFields value={shipTo} onChange={setShipTo} />}

            <Eyebrow>Details</Eyebrow>
            <div className="form-grid">
                <Field label="Due on" help="Without a day, the customer's usual terms apply.">{(id) => <DatePicker id={id} value={dueOn} min={today()} onChange={({ value }) => setDueOn(value)} />}</Field>
                <InvoiceTextFields value={texts} onChange={setTexts} />
            </div>

            <Eyebrow>Preview</Eyebrow>
            <div className="billing-admin-preview" aria-busy={wanted != null && !settled && !preview.isError}>
                {wanted == null ? <p className="dim">Fill in the lines to see what this bill will cost.</p>
                    : preview.isError && asked === wanted ? <p className="field-error" role="alert">{preview.error.message}</p>
                        : preview.data ? <div className={settled ? undefined : 'billing-admin-old'}><InvoiceLines bill={preview.data} /><InvoiceTotals bill={preview.data} /></div>
                            : <p className="dim">Working it out…</p>}
            </div>
        </WriteForm>
    );
}

/** The words on a bill. The only fields of a draft that a plain edit can change. */
export function InvoiceTextFields({ value, onChange }: { value: InvoiceTexts; onChange: (value: InvoiceTexts) => void }) {
    const set = (name: keyof InvoiceTexts) => (event: { target: { value: string } }) => onChange({ ...value, [name]: event.target.value });
    const note = (name: keyof InvoiceTexts, label: string, help?: string) => (
        <Field label={label} wide help={help}>{(id) => <textarea id={id} className="input" rows={2} value={value[name]} onChange={set(name)} />}</Field>
    );
    return (
        <>
            <Field label="Customer's order number">{(id) => <input id={id} className="input" maxLength={64} value={value.po_number} onChange={set('po_number')} />}</Field>
            <Field label="Reference" help="Your own name for what was sold. The customer sees it.">{(id) => <input id={id} className="input" maxLength={128} value={value.reference} onChange={set('reference')} />}</Field>
            {note('customer_note', 'Note to the customer')}
            {note('payment_instructions', 'How to pay', "Empty uses the company's own.")}
            {note('internal_notes', 'Internal notes', 'Customers never see these.')}
        </>
    );
}
