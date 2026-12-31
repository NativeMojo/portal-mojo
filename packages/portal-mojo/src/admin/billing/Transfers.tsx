// Money that customers sent by bank transfer: what a bill waits for, and what pays no bill.
import { useState, type ReactNode } from 'react';
import { money, useBillingAction } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Select, StatusPanel, fmt } from '../../ui';
import { newInvoice } from './AccountDetail';
import { openDispute } from './Disputes';
import { BillingAccountModel, DisputeModel, InvoiceModel, PaymentAttemptModel } from './models';
import { Field } from './parts';
import { useBillingScope } from './scope';
import type { BillingAccountRef, Invoice, InvoiceRow } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

/** The bank transfer that this bill waits for, and money of its customer that could pay it. */
export function BillTransfers({ bill }: { bill: Invoice }) {
    const { context, params } = useBillingScope(), own = params({ invoice: bill.id, status: 'action_required' });
    const attempt = PaymentAttemptModel.useList(own ?? {}, { enabled: own != null }).data?.rows[0];
    const account = BillingAccountModel.useOne(bill.account.id).data;
    if (!attempt?.transfer && !account?.unplaced_amount) return null;
    const { missing_amount, waits_until } = attempt?.transfer ?? {}, amount = (value: number) => money(value, bill.currency), arrived = attempt && missing_amount != null ? attempt.amount - missing_amount : 0;
    return (
        <div className="billing-admin-panels">
            {missing_amount != null && (arrived
                ? <Arrived account={bill.account.id} headline={`${amount(arrived)} arrived, ${amount(missing_amount)} is missing`} meta={`The customer can send the rest until ${fmt.date(waits_until)}.`}>
                    <button type="button" className="btn btn-primary" onClick={() => void openUseTransfer(context, [bill])}>Use what arrived</button>
                </Arrived>
                : <StatusPanel tone="info" state="Bank transfer" headline={`A bank transfer is expected until ${fmt.date(waits_until)}`} meta={`Still missing: ${amount(missing_amount)}.`} />)}
            {!!account?.unplaced_amount && (
                <Unplaced account={bill.account} amount={account.unplaced_amount}>
                    <button type="button" className={`btn ${arrived ? '' : 'btn-primary'}`} onClick={() => void openUseTransfer(context, [bill])}>Use it for a bill</button>
                </Unplaced>
            )}
        </div>
    );
}

/** Money of a customer that no bill took. */
export function AccountTransfers({ account, amount }: { account: BillingAccountRef; amount: number }) {
    const { context, params, ready } = useBillingScope(), own = amount ? params({ account: account.id, state: 'issued', balance_amount__gt: 0, sort: 'due_on', size: 100 }) : null;
    const bills = InvoiceModel.useList(own ?? {}, { enabled: own != null }).data?.rows;
    if (!amount) return null;
    return (
        <Unplaced account={account} amount={amount}>
            {bills?.length ? <button type="button" className="btn btn-primary" onClick={() => void openUseTransfer(context, bills)}>Use it for a bill</button>
                : bills && ready && <button type="button" className="btn btn-primary" onClick={() => void newInvoice(context, account)}>New invoice</button>}
        </Unplaced>
    );
}

const Unplaced = ({ account, amount, children }: { account: BillingAccountRef; amount: number; children: ReactNode }) => (
    <Arrived
        account={account.id} headline={`${money(amount, account.currency)} arrived by bank transfer and pays no bill`}
        meta="Use it for a bill, or send it back on the provider's site within 75 days."
    >{children}</Arrived>
);

/** `children`: the button that uses it. Nothing can, while nobody said which payment a returned transfer had paid. */
function Arrived({ account, headline, meta, children }: { account: number; headline: string; meta: string; children: ReactNode }) {
    const { context, params } = useBillingScope(), { can } = useCan(InvoiceModel.actions.use_transfer!.permissions!);
    const own = params({ account, payment__isnull: true, size: 1 }), returned = DisputeModel.useList(own ?? {}, { enabled: own != null }).data?.rows;
    return (
        <StatusPanel
            tone="warning" state="Bank transfer" headline={headline} meta={returned?.[0] ? 'The bank took a transfer of this customer back. First choose which payment that was.' : meta}
            actions={returned?.[0] ? <button type="button" className="btn" onClick={() => void openDispute(context, returned[0]!.id)}>Which payment was this?</button> : returned && can && children}
        />
    );
}

type Bill = Pick<InvoiceRow, 'id' | 'number' | 'balance_amount' | 'currency' | 'due_on' | 'revision'>;
const openUseTransfer = (context: GroupContextValue | null, bills: Bill[]) =>
    openBillingForm<Invoice>(context, (dialog) => <UseTransferForm dialog={dialog} bills={bills} />);

function UseTransferForm({ dialog, bills }: { dialog: FormDialog<Invoice>; bills: Bill[] }) {
    const [id, setId] = useState(bills.length === 1 ? bills[0]!.id : null), { mutateAsync } = useBillingAction(InvoiceModel, 'use_transfer');
    // The list: reading the bill itself would count as opening it.
    const own = useBillingScope().params({ id }), row = InvoiceModel.useList(own ?? {}, { enabled: own != null && id != null }).data?.rows[0] ?? bills.find((bill) => bill.id === id);
    const text = (bill: Bill) => `${bill.number}, ${money(bill.balance_amount, bill.currency)} owed, due ${fmt.date(bill.due_on)}`;
    return (
        <WriteForm
            dialog={dialog} title="Use the bank transfer" intro="What it does not cover stays owed." submitText="Pay this bill" done="The bank transfer is used"
            ready={!!row} write={() => mutateAsync({ row: row!, values: {} })}
        >
            {bills.length === 1 ? <div className="billing-admin-block">{text(row ?? bills[0]!)}</div> : (
                <div className="form-grid">
                    <Field label="Bill" required wide>
                        {(field) => <Select id={field} value={id} onChange={(value) => setId(Number(value))} options={bills.map((bill) => ({ value: bill.id, label: text(bill) }))} />}
                    </Field>
                </div>
            )}
        </WriteForm>
    );
}
