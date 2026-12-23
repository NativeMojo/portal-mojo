// A customer's account: a new one, and changing one.
import { useState, type ReactNode } from 'react';
import { useBillingAction, useBillingEdit, type BillingAddress } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { CollectionSelect, Eyebrow, Select } from '../../ui';
import { GROUP_VIEW_PERMS } from '../identity/groups/group-permissions';
import { USER_VIEW_PERMISSIONS } from '../identity/users/models';
import { AddressFields, addressBody } from './AddressFields';
import { TextField, WholeField, changedOnly, readWhole } from './editing';
import { CurrencyField, IssuerPicker, isCurrency, type IssuerChoice } from './IssuerPicker';
import { BillingAccountModel, IssuerModel } from './models';
import { Field, ReasonField } from './parts';
import { useBillingScope } from './scope';
import type { BillingAccount } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

const EMPTY = {
    name: '', email: '', extra_emails: '', po_number: '', tax_number: '', terms_days: '', internal_notes: '',
    billing_address: {} as BillingAddress, shipping_address: {} as BillingAddress,
};
type Draft = typeof EMPTY;

const draftOf = (row: BillingAccount): Draft => ({
    name: row.name, email: row.email, extra_emails: row.extra_emails.join('\n'), po_number: row.po_number, tax_number: row.tax_number, terms_days: String(row.terms_days ?? ''),
    internal_notes: row.internal_notes, billing_address: row.billing_address, shipping_address: row.shipping_address ?? {},
});
const bodyOf = (draft: Draft) => ({
    ...draft, name: draft.name.trim(), email: draft.email.trim(), tax_number: draft.tax_number.trim(), extra_emails: draft.extra_emails.split(/[\s,;]+/).filter(Boolean), terms_days: readWhole(draft.terms_days),
    billing_address: addressBody(draft.billing_address), shipping_address: addressBody(draft.shipping_address),
});
const canSend = (draft: Draft) => !!draft.name.trim() && readWhole(draft.terms_days) !== undefined;

function AccountFields({ draft, onChange }: { draft: Draft; onChange: (changed: Partial<Draft>) => void }) {
    const text = (name: 'name' | 'email' | 'extra_emails' | 'po_number' | 'tax_number' | 'internal_notes') => ({ value: draft[name], onChange: (value: string) => onChange({ [name]: value }) });
    return (
        <>
            <div className="form-grid">
                <TextField label="Name on the bill" required maxLength={255} {...text('name')} />
                <TextField label="Email" maxLength={254} help="Bills and reminders go here" {...text('email')} />
                <TextField label="More emails" rows={2} help="One on each line. Everyone here gets the bills too." {...text('extra_emails')} />
                <WholeField label="Days to pay" value={draft.terms_days} onChange={(terms_days) => onChange({ terms_days })} help="Empty: what the company normally gives" />
                <TextField label="Order number" maxLength={64} help="The customer's own number, printed on new bills" {...text('po_number')} />
                <TextField label="Tax number" maxLength={32} help="Starts with the letters of the country. Printed on bills. Confirm it again after a change." {...text('tax_number')} />
            </div>
            <Eyebrow>Billing address</Eyebrow>
            <AddressFields value={draft.billing_address} onChange={(billing_address) => onChange({ billing_address })} />
            <Eyebrow>Shipping address</Eyebrow>
            <p className="field-help">Leave it empty when it is the billing address.</p>
            <AddressFields value={draft.shipping_address} onChange={(shipping_address) => onChange({ shipping_address })} />
            <div className="form-grid"><TextField label="Notes" rows={2} help="Only staff see this" {...text('internal_notes')} /></div>
        </>
    );
}

// ── A new account ─────────────────────────────────────────────────────

/** Who can pay: the business of this portal, or anybody that this person can look up. */
export function useAccountPayers() {
    const { group, ready } = useBillingScope(), canManage = useCan(BillingAccountModel.permissions.manage!).can;
    const groups = useCan(GROUP_VIEW_PERMS).can, people = useCan(USER_VIEW_PERMISSIONS).can;
    return { groups, people, canCreate: canManage && ready && (group != null || groups || people) };
}

/** Answers with the new account, or null. */
export const openNewAccount = (context: GroupContextValue | null): Promise<BillingAccount | null> =>
    openBillingForm<BillingAccount>(context, (dialog) => <NewAccount dialog={dialog} />, 'lg');

interface Payer { id: number; name?: string | null; display_name?: string | null; email?: string | null; label?: string }
// Two people can have the same name.
const named = (row: Payer): Payer => ({ ...row, label: [row.display_name, row.email].filter(Boolean).join(' · ') });

function NewAccount({ dialog }: { dialog: FormDialog<BillingAccount> }) {
    const scope = useBillingScope(), payers = useAccountPayers(), seesIssuers = useCan(IssuerModel.permissions.view!).can;
    const save = BillingAccountModel.useSave();
    const [kind, setKind] = useState<'group' | 'user'>(payers.groups ? 'group' : 'user');
    const [payer, setPayer] = useState<number | null>(scope.group);
    const [issuer, setIssuer] = useState<IssuerChoice | null>(null);
    const [currency, setCurrency] = useState('');
    const [mode, setMode] = useState('live');
    const [draft, setDraft] = useState<Draft>({ ...EMPTY, name: scope.context?.group?.name ?? '' });
    const change = (changed: Partial<Draft>) => setDraft((now) => ({ ...now, ...changed }));
    const choose = (id: string | number | null, row?: Payer) => {
        setPayer(id == null ? null : Number(id));
        if (row) change({ name: row.name || row.display_name || '', email: row.email ?? '' });
    };
    const picker: ReactNode = scope.group != null ? null : (
        <>
            {payers.groups && payers.people && (
                <div className="form-grid">
                    <Field label="Who pays" required>
                        {(id) => <Select id={id} value={kind} options={[{ value: 'group', label: 'A group' }, { value: 'user', label: 'A person' }]} onChange={(value) => { setKind(value as 'group' | 'user'); setPayer(null); }} />}
                    </Field>
                </div>
            )}
            <div className="billing-admin-block">
                {kind === 'group'
                    ? <CollectionSelect<Payer> key="group" endpoint="/api/group" label="Group" required placeholder="Search by name" value={payer} onChange={choose} />
                    : <CollectionSelect<Payer> key="user" endpoint="/api/user" sanitizeRow={named} labelField="label" label="Person" required placeholder="Search by name or email" value={payer} onChange={choose} />}
            </div>
        </>
    );
    const write = async () => made(await save.mutateAsync({
        id: null,
        changes: {
            ...changedOnly(bodyOf(EMPTY), bodyOf(draft)), mode, [scope.group != null ? 'group' : kind]: payer,
            ...(issuer && { issuer: issuer.slug }), ...(currency && { currency }),
        },
    }) as unknown as BillingAccount);
    return (
        <WriteForm
            dialog={dialog} title="New account" submitText="Create account" done="Account created" write={write}
            ready={payer != null && canSend(draft) && (!currency || isCurrency(currency)) && (!seesIssuers || !!issuer)}
            intro={<>An account is who pays: one customer, in one currency. Who pays, the currency and the company cannot be changed later.{!seesIssuers && ' If there is more than one company, someone who may see them all has to add it.'}</>}
        >
            {picker}
            {seesIssuers && <IssuerPicker value={issuer} onChange={setIssuer} help="It sends the bills" />}
            <div className="form-grid">
                <CurrencyField required={false} value={currency} onChange={setCurrency} help="Three letters, such as USD. Empty: the company's own." />
                <Field label="Kind" help="A test account never takes real money">
                    {(id) => <Select id={id} value={mode} options={[{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }]} onChange={(value) => setMode(String(value))} />}
                </Field>
            </div>
            <AccountFields draft={draft} onChange={change} />
        </WriteForm>
    );
}

// ── Changing one ──────────────────────────────────────────────────────

export const openAccountEdit = (context: GroupContextValue | null, opened: BillingAccount): Promise<BillingAccount | null> =>
    openBillingForm<BillingAccount>(context, (dialog) => <EditAccount dialog={dialog} opened={opened} />, 'lg');

function EditAccount({ dialog, opened }: { dialog: FormDialog<BillingAccount>; opened: BillingAccount }) {
    const row = BillingAccountModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingEdit(BillingAccountModel);
    // Only what was typed here, so a field that someone else changed shows their value.
    const [typed, setTyped] = useState<Partial<Draft>>({});
    const before = draftOf(row), draft = { ...before, ...typed }, changes = changedOnly(bodyOf(before), bodyOf(draft));
    return (
        <WriteForm
            dialog={dialog} title={`Edit ${row.name}`} submitText="Save" done="Saved" ready={canSend(draft) && Object.keys(changes).length > 0}
            write={() => mutateAsync({ row, changes })} intro="Bills that were issued keep what they say."
        >
            <AccountFields draft={draft} onChange={(changed) => setTyped((now) => ({ ...now, ...changed }))} />
        </WriteForm>
    );
}

// ── Tax number ────────────────────────────────────────────────────────

export const openConfirmTaxNumber = (context: GroupContextValue | null, opened: BillingAccount) =>
    openBillingForm<BillingAccount>(context, (dialog) => <ConfirmTaxNumber dialog={dialog} opened={opened} />);

function ConfirmTaxNumber({ dialog, opened }: { dialog: FormDialog<BillingAccount>; opened: BillingAccount }) {
    const row = BillingAccountModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(BillingAccountModel, 'confirm_tax_number');
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title="Confirm tax number" submitText="Confirm" done="Tax number confirmed" ready={!!reason.trim()} write={() => mutateAsync({ row, values: { reason: reason.trim() } })}
            intro={<><b>{row.tax_number}</b> of {row.name}. Look it up in the public register first: billing does not. It can take the tax off later bills.</>}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}

// ── Automatic payment ─────────────────────────────────────────────────

export const openStopAutopay = (context: GroupContextValue | null, opened: BillingAccount) =>
    openBillingForm<BillingAccount>(context, (dialog) => <StopAutopay dialog={dialog} opened={opened} />);

function StopAutopay({ dialog, opened }: { dialog: FormDialog<BillingAccount>; opened: BillingAccount }) {
    const row = BillingAccountModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(BillingAccountModel, 'stop_autopay');
    const [reason, setReason] = useState('');
    return (
        <WriteForm
            dialog={dialog} title="Stop automatic payment" submitText="Stop it" danger done="Automatic payment stopped" ready={!!reason.trim()} write={() => mutateAsync({ row, values: { reason: reason.trim() } })}
            intro={<>Nothing is charged by itself to {row.name} any more, so they pay each bill another way. Only they can turn it on again.</>}
        >
            <div className="form-grid"><ReasonField value={reason} onChange={setReason} /></div>
        </WriteForm>
    );
}
