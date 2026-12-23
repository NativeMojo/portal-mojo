// Starting, changing and ending what a customer is subscribed to.
import { useState } from 'react';
import { AmountInput, useBillingAction, useBillingCreate, useBillingEdit, type BillingDate } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DatePicker, Select, fmt } from '../../ui';
import { AccountLine, AccountPicker } from './AccountPicker';
import { TextField, changedOnly, readWhole } from './editing';
import { SubscriptionModel } from './models';
import { subscriptionName } from './names';
import { billedText, planPrice, useBillingOptions } from './options';
import { Field, ReasonField, TestBadge, addDays, customerName, lastDay, today } from './parts';
import { useBillingScope } from './scope';
import type { BillingAccountRef, Subscription } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

/** Without a customer the form asks. */
export const openSubscriptionForm = (context: GroupContextValue | null, account?: BillingAccountRef) =>
    openBillingForm<Subscription>(context, (dialog) => <StartForm dialog={dialog} start={account} />);

function StartForm({ dialog, start }: { dialog: FormDialog<Subscription>; start?: BillingAccountRef }) {
    const [account, setAccount] = useState(start ?? null);
    const scope = useBillingScope(), create = useBillingCreate(SubscriptionModel), { data, error } = useBillingOptions(account?.id ?? null);
    const [slug, setSlug] = useState<string | null>(null);
    const [quantity, setQuantity] = useState('1');
    const [startsOn, setStartsOn] = useState<BillingDate | null>(null);
    const [payFirst, setPayFirst] = useState(false);
    const [price, setPrice] = useState<{ amount: number | null; error: string | null }>({ amount: null, error: null });
    const [reference, setReference] = useState('');
    const plan = data?.plans.find((found) => found.slug === slug), count = readWhole(quantity);
    // Another customer can choose from other plans, in another currency.
    const choose = (next: BillingAccountRef | null) => { setAccount(next); setSlug(null); setPrice({ amount: null, error: null }); };
    const write = () => create.mutateAsync({ values: {
        ...scope.values, account: account!.id, plan: slug, quantity: count, ...(payFirst ? { pay_first: true } : startsOn ? { starts_on: startsOn } : {}),
        ...(price.amount == null ? {} : { custom_unit_amount: price.amount }), ...(reference.trim() ? { reference: reference.trim() } : {}),
    } });
    return (
        <WriteForm dialog={dialog} title="New subscription" submitText="Add subscription" done="Subscription added" ready={!!account && !!plan && !!count && !price.error} write={write} intro="Its bills make themselves, each for the time ahead.">
            {start ? <div className="billing-admin-block"><b>{start.name}</b> <TestBadge mode={start.mode} /><AccountLine account={start} /></div> : <AccountPicker value={account} onChange={choose} />}
            {account && (
                <>
                    <div className="form-grid">
                        <Field label="Plan" required help={data && !data.plans.length ? `No plan has a price in ${account.currency} today.` : undefined}>
                            {(id) => (
                                <>
                                    <Select
                                        id={id} value={slug} placeholder="Choose a plan" disabled={!data} onChange={(value) => setSlug(String(value))}
                                        options={(data?.plans ?? []).map((row) => ({ value: row.slug, label: row.name, description: `${planPrice(row.unit_amount, account.currency, row.interval)} · ${billedText(row)}` }))}
                                    />
                                    {error && <span className="field-error" role="alert">{error.message}</span>}
                                </>
                            )}
                        </Field>
                        <Field label="Quantity" required>
                            {(id) => <input id={id} className={`input ${count ? '' : 'input-invalid'}`} inputMode="numeric" autoComplete="off" aria-invalid={!count || undefined} title="A whole number above zero" value={quantity} onChange={(event) => setQuantity(event.target.value)} />}
                        </Field>
                    </div>
                    <label className="check-row"><input type="checkbox" checked={payFirst} onChange={(event) => setPayFirst(event.target.checked)} /> Starts when paid</label>
                    {payFirst && <span className="field-help">Its first bill goes out at once and is due today. When it is not paid within 3 days, nothing starts.</span>}
                    <div className="form-grid">
                        {!payFirst && <Field label="First day" help="Empty starts it today. With a day in the past, the time since then is billed too.">{(id) => <DatePicker id={id} value={startsOn} onChange={({ value }) => setStartsOn(value)} />}</Field>}
                        <AgreedPrice key={account.currency} currency={account.currency} amount={price.amount} onChange={(amount, wrong) => setPrice({ amount, error: wrong })} />
                        <TextField label="Reference" maxLength={128} value={reference} onChange={setReference} help="Such as which device it is for. On every bill." />
                    </div>
                </>
            )}
        </WriteForm>
    );
}

const AgreedPrice = ({ currency, amount, onChange }: { currency: string; amount: number | null; onChange: (amount: number | null, error: string | null) => void }) => (
    <Field label={`Agreed price of one (${currency})`} help="In place of the plan's price. Empty uses the plan's.">{(id) => <AmountInput id={id} currency={currency} value={amount} onChange={onChange} />}</Field>
);

interface ActionProps { dialog: FormDialog<Subscription>; opened: Subscription }

export const openSubscriptionEdit = (context: GroupContextValue | null, opened: Subscription) =>
    openBillingForm<Subscription>(context, (dialog) => <EditForm dialog={dialog} opened={opened} />);

function EditForm({ dialog, opened }: ActionProps) {
    const row = SubscriptionModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingEdit(SubscriptionModel);
    const [typed, setTyped] = useState<{ custom_unit_amount?: number | null; reference?: string }>({});
    const [wrong, setWrong] = useState<string | null>(null);
    const before = { custom_unit_amount: row.custom_unit_amount, reference: row.reference }, now = { ...before, ...typed };
    const changes = changedOnly(before, { ...now, reference: now.reference.trim() });
    return (
        <WriteForm
            dialog={dialog} title={`Edit ${subscriptionName(row)}`} submitText="Save" done="Saved" ready={!wrong && Object.keys(changes).length > 0} write={() => mutateAsync({ row, changes })}
            intro="For what is billed after this. Bills and drafts that exist stay as they are."
        >
            <div className="form-grid">
                <AgreedPrice currency={row.currency} amount={now.custom_unit_amount} onChange={(custom_unit_amount, error) => { setTyped({ ...typed, custom_unit_amount }); setWrong(error); }} />
                <TextField label="Reference" maxLength={128} value={now.reference} onChange={(reference) => setTyped({ ...typed, reference })} help="On every bill." />
            </div>
        </WriteForm>
    );
}

/** A sign-up whose first bill is not paid. The server tells it by this, also once that bill is void. */
export const isUnpaidSignUp = ({ state, period_start }: Subscription): boolean => state === 'pending' && period_start != null;

export const openSubscriptionEnd = (context: GroupContextValue | null, opened: Subscription) =>
    openBillingForm<Subscription>(context, (dialog) => <EndForm dialog={dialog} opened={opened} />);

function EndForm({ dialog, opened }: ActionProps) {
    const row = SubscriptionModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(SubscriptionModel, 'cancel');
    const [last, setLast] = useState<BillingDate | null>(null);
    const [reason, setReason] = useState('');
    const unpaid = isUnpaidSignUp(row), paidUntil = row.period_end && row.period_end > today() ? row.period_end : today();
    // Where the server ends it without a day: an earlier end that is set stays.
    const usual = row.ends_on && row.ends_on < paidUntil ? row.ends_on : paidUntil;
    const end = last ? addDays(last, 1) : usual, atOnce = unpaid || end <= today(), name = subscriptionName(row);
    return (
        <WriteForm
            dialog={dialog} title={`End ${name}`} submitText="End subscription" danger done={atOnce ? 'Subscription ended' : 'The last day is set'} ready={!!reason.trim()}
            write={() => mutateAsync({ row, values: { reason: reason.trim(), ...(last ? { ends_on: addDays(last, 1) } : {}) } })}
            intro={unpaid ? <>{customerName(row)} never paid its first bill. It ends at once{row.pay_invoice && ', and that bill is voided'}.</> : <>{customerName(row)}. No money goes back: credit days that were billed with a credit note, if that was agreed.</>}
            guard={{
                title: `End ${name} for ${customerName(row)}?`, effect: atOnce ? 'It ends at once.' : `Its last day is ${fmt.date(lastDay(end))}.`,
                why: [row.pay_invoice ? 'Its first bill is voided.' : 'After that it is not billed any more.'], undo: atOnce ? 'It cannot go on after this. Add a new one instead.' : 'Until then you can let it go on.', confirmText: 'End subscription',
            }}
        >
            <div className="form-grid">
                {!unpaid && (
                    <Field label="Last day" wide help={usual <= today() ? 'Empty ends it at once.' : `Empty is ${fmt.date(lastDay(usual))}.`}>
                        {(id) => <DatePicker id={id} value={last} min={row.starts_on} onChange={({ value }) => setLast(value)} />}
                    </Field>
                )}
                <ReasonField value={reason} onChange={setReason} />
            </div>
        </WriteForm>
    );
}

export const openSubscriptionUndo = (context: GroupContextValue | null, opened: Subscription) =>
    openBillingForm<Subscription>(context, (dialog) => <UndoForm dialog={dialog} opened={opened} />);

function UndoForm({ dialog, opened }: ActionProps) {
    const row = SubscriptionModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(SubscriptionModel, 'undo_cancel');
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title={`Let ${subscriptionName(row)} go on`} submitText="Let it go on" done="It goes on" ready={!!reason.trim()} write={() => mutateAsync({ row, values: { reason: reason.trim() } })}
            intro={<>{customerName(row)} keeps it and is billed for it, until someone ends it.</>}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}
