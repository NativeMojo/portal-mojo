// The dialogs of the customer's billing pages. The host may draw them outside its
// router, so none of them navigates: each closes with its result.
import { useState, type FormEvent, type ReactNode } from 'react';
import { modal } from '../../ui/modal';
import { AmountInput } from '../AmountInput';
import { useMyAccounts, useMyAutopay, useMyBillingAction, useMyInvoice, useMyMethods } from '../hooks';
import { money } from '../money';
import { billingErrorCode } from '../request';
import type { MyAccount, MyInvoice, MyPayResult } from '../types';
import { Pending, TestChip, arrivedOf, errorText, methodName, usable } from './parts';

interface DialogProps<T> { close: (done: T | null) => void; lock: { busy: boolean } }

/** Answers null when it was left without a result. Escape waits for a write. */
function open<T>(render: (dialog: DialogProps<T>) => ReactNode): Promise<T | null> {
    const lock = { busy: false };
    return modal.open<T | null>((close) => render({ close, lock }), { size: 'sm', canDismiss: () => !lock.busy });
}

/** `over`: why nothing is left to do here. It takes the place of the form, and of what went wrong before. */
function WriteForm<T>({ close, lock, title, submitText, ready, write, over, children }: DialogProps<T> & {
    title: ReactNode; submitText: string; ready: boolean; write: () => Promise<T>; over?: string | null; children: ReactNode;
}) {
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const submit = async (event: FormEvent) => {
        event.preventDefault();
        // A second click can come before the button is off.
        if (lock.busy || !ready) return;
        lock.busy = true;
        setBusy(true);
        setError('');
        try {
            close(await write());
        } catch (reason) {
            setError(errorText(reason));
        } finally {
            lock.busy = false;
            setBusy(false);
        }
    };
    return (
        <form className="modal-pad bill-area" data-mojo-layout="responsive" noValidate onSubmit={(event) => void submit(event)}>
            <h2 className="modal-title">{title}</h2>
            {error && !over && <div className="form-alert" role="alert">{error}</div>}
            <div className="bill-lines">{over ? <p>{over}</p> : children}</div>
            <div className="modal-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => close(null)}>{over ? 'Close' : 'Cancel'}</button>
                {!over && <button type="submit" className="btn btn-primary" disabled={busy || !ready}>{busy && <i className="bi bi-arrow-repeat spin" aria-hidden="true" />} {submitText}</button>}
            </div>
        </form>
    );
}

/** For when the browser did not let a new tab open. */
export const openLink = (url: string) => open((dialog) => (
    <div className="modal-pad" data-mojo-layout="responsive">
        <h2 className="modal-title">Your page is ready</h2>
        <p className="modal-message">Your browser did not open it by itself.</p>
        <div className="modal-actions">
            <button type="button" className="btn" onClick={() => dialog.close(null)}>Close</button>
            <a className="btn btn-primary" href={url} target="_blank" rel="noopener noreferrer">Open the page to print</a>
        </div>
    </div>
));

/** Both ways to pay a bill end a bank transfer that is still to come. */
function TransferWarning({ bill, ends }: { bill: MyInvoice; ends: string }) {
    const arrived = arrivedOf(bill);
    return bill.transfer && (
        <p className="bill-banner bill-banner-warning">
            A bank transfer is expected for this bill. If you have sent it, do not pay again. {ends} now ends the transfer.
            {arrived > 0 && ` The ${money(arrived, bill.currency)} that arrived is not taken off. Ask ${bill.issuer.name} about it first.`}
        </p>
    );
}

interface BillDialog { uuid: string; account: string }

/** Why it cannot be paid here any more. A payment can go well when its answer never came. */
const notNow = ({ status }: MyInvoice) => status === 'paid' ? 'This bill is paid.'
    : status === 'processing' ? 'Your payment is on its way. You do not need to pay again.' : 'This bill cannot be paid online now.';

export const openPay = (bill: BillDialog & { returnUrl: string }) => open<MyPayResult>((dialog) => <Pay {...bill} {...dialog} />);

function Pay({ uuid, account, returnUrl, ...dialog }: BillDialog & { returnUrl: string } & DialogProps<MyPayResult>) {
    // Read here too: after `record_changed` it shows the new amount and waits for a new click.
    const found = useMyInvoice(uuid), methods = useMyMethods(account), pay = useMyBillingAction('pay');
    const [picked, setPicked] = useState<string | null>(null);
    // The saved methods that the business does not take for this much. It says so only after a try.
    const [tooMuch, setTooMuch] = useState<string[]>([]);
    const bill = found.data, saved = usable(methods.data?.rows ?? []);
    const ways = [
        ...saved.map((method) => {
            const off = tooMuch.includes(method.uuid);
            return { way: method.uuid, label: methodName(method), hint: off ? 'Not for a bill of this size' : method.is_default ? 'Default' : '', off };
        }),
        { way: '', label: 'Another way', hint: 'On a secure payment page', off: false },
    ];
    const left = ways.filter(({ off }) => !off), chosen = left.find(({ way }) => way === picked)?.way ?? left[0]!.way;
    return (
        <WriteForm
            {...dialog}
            title={bill ? <>Pay {bill.number} <TestChip mode={bill.mode} /></> : 'Pay'} submitText={bill ? `Pay ${money(bill.balance_amount, bill.currency)}` : 'Pay'}
            ready={!!bill && !!methods.data} over={bill && !bill.can_pay_online ? notNow(bill) : null}
            write={async () => {
                try {
                    const { result } = await pay.mutateAsync({ uuid, revision: bill!.revision, values: { return_url: returnUrl, ...(chosen ? { method: chosen } : {}) } });
                    return result as unknown as MyPayResult;
                } catch (error) {
                    if (chosen && billingErrorCode(error) === 'over_limit') {
                        setTooMuch([...tooMuch, chosen]);
                        pay.reset();
                    }
                    throw error;
                }
            }}
        >
            {!bill || !methods.data ? <Pending query={found.error ? found : methods} /> : (
                <>
                    <TransferWarning bill={bill} ends="Paying" />
                    {bill.is_disputed && <p className="bill-banner bill-banner-warning">Your bank has not decided yet. If your earlier payment goes back to {bill.issuer.name}, what you paid twice becomes credit on your account.</p>}
                    <fieldset className="bill-ways">
                        <legend className="field-label">Pay with</legend>
                        {/* Another way is another payment: the server closes the one before it, or refuses. */}
                        {ways.map(({ way, label, hint, off }) => (
                            <label key={way} className="check-row">
                                <input type="radio" name="way" checked={chosen === way} disabled={off} onChange={() => { setPicked(way); pay.reset(); }} />
                                <span>{label}{hint && <small>{hint}</small>}</span>
                            </label>
                        ))}
                    </fieldset>
                </>
            )}
        </WriteForm>
    );
}

export const openUseCredit = (bill: BillDialog) => open<boolean>((dialog) => <UseCredit {...bill} {...dialog} />);

function UseCredit({ uuid, account, ...dialog }: BillDialog & DialogProps<boolean>) {
    const bill = useMyInvoice(uuid).data, credit = useMyAccounts().data?.rows.find((row) => row.uuid === account)?.credit_amount ?? 0;
    const use = useMyBillingAction('use_credit');
    if (!bill) return null;
    const amount = Math.min(bill.balance_amount, credit), left = bill.balance_amount - amount;
    return (
        <WriteForm
            {...dialog}
            title={`Use your credit for ${bill.number}?`} submitText={`Use ${money(amount, bill.currency)}`} ready={amount > 0} over={bill.balance_amount ? null : notNow(bill)}
            write={async () => { await use.mutateAsync({ uuid, revision: bill.revision, values: { amount } }); return true; }}
        >
            <TransferWarning bill={bill} ends="Using credit" />
            <p>You have {money(credit, bill.currency)} of credit. {left ? `${money(left, bill.currency)} of this bill is then still to pay.` : 'The bill is then paid.'}</p>
        </WriteForm>
    );
}

export const openAutopay = (account: MyAccount) => open<boolean>((dialog) => <Autopay account={account} {...dialog} />);

/** Turns automatic payment on, and changes its limit: both are a new yes to the words of today. */
function Autopay({ account: { uuid, currency, mode }, ...dialog }: { account: MyAccount } & DialogProps<boolean>) {
    const autopay = useMyAutopay(uuid), start = useMyBillingAction('autopay'), consent = autopay.data;
    // The version that was agreed to. New words need a new tick.
    const [agreed, setAgreed] = useState<string | null>(null);
    const [typed, setTyped] = useState<number | null>();
    const [limited, setLimited] = useState<boolean>();
    const limit = typed === undefined ? consent?.max_amount ?? null : typed, isLimited = limited ?? consent?.max_amount != null;
    return (
        <WriteForm
            {...dialog}
            title={<>{consent?.enabled ? 'Change the limit' : 'Turn on automatic payment'} <TestChip mode={mode} /></>} submitText={consent?.enabled ? 'Save' : 'Turn on'}
            ready={!!consent?.method && agreed === consent.version}
            write={async () => {
                if (isLimited && limit == null) throw new Error('Type a limit, or untick “Set a limit”.');
                try {
                    await start.mutateAsync({ values: { account: uuid, enabled: true, version: agreed, ...(isLimited ? { max_amount: limit } : {}) } });
                } catch (error) {
                    if (billingErrorCode(error) !== 'record_changed') throw error;
                    setAgreed(null);
                    throw new Error('The wording changed. Please read it again.');
                }
                return true;
            }}
        >
            {!consent ? <Pending query={autopay} /> : (
                <>
                    <p>{consent.method ? <>Charges <b>{methodName(consent.method)}</b>, your default payment method.</> : 'There is nothing to charge.'}</p>
                    <label className="check-row"><input type="checkbox" checked={isLimited} onChange={(event) => setLimited(event.target.checked)} /> Set a limit</label>
                    {isLimited && (
                        <label className="field">
                            <span className="field-label">Limit for one bill, in {currency}</span>
                            <AmountInput value={limit} currency={currency} onChange={(value) => setTyped(value)} />
                            <span className="field-help">The whole bill counts, with tax.</span>
                        </label>
                    )}
                    <p className="bill-consent bill-text">{consent.text}</p>
                    <label className="check-row"><input type="checkbox" checked={agreed === consent.version} onChange={(event) => setAgreed(event.target.checked ? consent.version : null)} /> I agree</label>
                </>
            )}
        </WriteForm>
    );
}
