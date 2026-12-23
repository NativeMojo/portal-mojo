// The companies that send bills, how customers can pay them online, and from which amount a second person must approve.
import { useState } from 'react';
import { AmountInput, money, useBillingEdit, type BillingAddress } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DetailView, Eyebrow, FlatRow, ModelTable, Select, TimezoneSelect, fmt, type FilterDef } from '../../ui';
import { AddressFields, addressBody } from './AddressFields';
import { CompanyTax, openCompanyTax } from './CompanyTax';
import { TextField, WholeField, changedOnly, openSwitch, readWhole, shortName } from './editing';
import { CurrencyField, isCurrency } from './IssuerPicker';
import { IssuerModel } from './models';
import { Fact, Field, RecordPending, addressText, listColumns } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { Issuer, IssuerRow } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

const columns = listColumns<IssuerRow>([
    { key: 'legal_name', label: 'Name', sortable: true, hideable: false },
    { key: 'slug', label: 'Short name', sortable: true, render: (row) => <code>{row.slug}</code> },
    { key: 'is_active', label: 'Status', render: (row) => <Badge tone={row.is_active ? 'success' : 'muted'}>{row.is_active ? 'On' : 'Off'}</Badge> },
    { key: 'created', label: 'Added', sortable: true, render: (row) => fmt.date(row.created) },
]);
const daysText = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;
/** Up to which bill a way to pay is offered. */
const upTo = (amount: number | null, currency: string): string => amount == null ? 'For every bill' : amount === 0 ? 'Never' : `Up to ${money(amount, currency)}`;
/** From which bill a bank transfer is. */
const from = (amount: number | null, currency: string): string => amount == null ? 'Not offered' : amount === 0 ? 'For every bill' : `From ${money(amount, currency)}`;
/** When the drafts that subscriptions make are issued. */
const issueText = (days: number | null): string => days == null ? 'By a person' : days === 0 ? 'By itself, at once' : `By itself, after ${daysText(days)}`;
const filters: FilterDef[] = [{ key: 'is_active', label: 'Status', type: 'boolean', trueLabel: 'On', falseLabel: 'Off' }];

export function Companies() {
    const { context, params } = useBillingScope(), canCreate = useCan(IssuerModel.permissions.manage!).can;
    return (
        <ModelTable
            model={IssuerModel} title="Companies" embedded columns={columns} filters={filters} fixedParams={params()} defaultSort="legal_name" searchPlaceholder="Search by name"
            onRowClick={(row) => void openCompany(context, row.id)} addLabel={canCreate ? 'New company' : undefined} onAdd={canCreate ? () => void openCompanyForm(context) : undefined}
        />
    );
}

const openCompany = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <CompanyDetail id={id} close={() => close(null)} />);

function CompanyDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope();
    const { data: row, error } = IssuerModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { manage } = IssuerModel.permissions;
    return (
        <DetailView
            title={row.legal_name} subtitle={row.email} icon="bi-building" onClose={close} chips={[row.is_active ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'muted' }]}
            contextMenu={[
                { label: 'Edit', icon: 'bi-pencil', permissions: manage, onSelect: () => void openCompanyForm(context, row) },
                { label: 'Online payments', icon: 'bi-credit-card', permissions: manage, onSelect: () => void openOnlinePayments(context, row) },
                { label: 'Tax', icon: 'bi-percent', permissions: manage, onSelect: () => void openCompanyTax(context, row) },
                { label: 'Approval limit', icon: 'bi-person-check', permissions: manage, onSelect: () => void openLimit(context, row) },
                {
                    label: row.is_active ? 'Switch off' : 'Switch on', icon: 'bi-power', permissions: manage, danger: row.is_active,
                    onSelect: () => void openSwitch(context, IssuerModel, row, { name: row.legal_name, off: 'It can no longer be chosen for a new customer. Its subscriptions are not billed, and nothing is charged by itself. A person can still bill its customers.', on: 'It can be chosen for new customers again. Its subscriptions are billed again, also for the time in between.' }),
                },
            ]}
            sections={[{
                key: 'company', label: 'Company', icon: 'bi-building',
                render: () => (
                    <div className="detail-section">
                        <Fact label="Address">{addressText(row.address)}</Fact>
                        <FlatRow label="Time zone">{row.timezone}</FlatRow>
                        <FlatRow label="Short name"><code>{row.slug}</code></FlatRow>
                        <FlatRow label="Approval limit">{row.second_approval_amount == null ? 'None' : money(row.second_approval_amount, row.currency)}</FlatRow>
                        <Eyebrow>Bills</Eyebrow>
                        <FlatRow label="Currency">{row.currency}</FlatRow>
                        <FlatRow label="Due after">{daysText(row.terms_days)}</FlatRow>
                        <FlatRow label="Numbers">{`${row.invoice_prefix}00001 for bills, ${row.credit_prefix}00001 for credit notes`}</FlatRow>
                        <Fact label="How to pay">{row.payment_instructions}</Fact>
                        <Fact label="Footer">{row.footer}</Fact>
                        <Fact label="Logo">{row.logo_url}</Fact>
                        <Fact label="Color">{row.brand_color && <ColorText code={row.brand_color} />}</Fact>
                        <Eyebrow>Online payments</Eyebrow>
                        <FlatRow label="Cards">{upTo(row.card_max_amount, row.currency)}</FlatRow>
                        <FlatRow label="Bank debits">{upTo(row.bank_debit_max_amount, row.currency)}</FlatRow>
                        <FlatRow label="Bank transfers">{from(row.bank_transfer_min_amount, row.currency)}</FlatRow>
                        <FlatRow label="Shipping waits">{daysText(row.bank_hold_days)} after a bank payment</FlatRow>
                        <Fact label="A bill waits">{row.bank_transfer_min_amount != null && `${daysText(row.transfer_wait_days)} after its due date for a bank transfer`}</Fact>
                        <FlatRow label="After paying, back to"><span className="billing-admin-text">{row.return_origins?.join('\n') || 'Nowhere yet, so nobody can pay online'}</span></FlatRow>
                        <CompanyTax row={row} />
                        <Eyebrow>Subscriptions</Eyebrow>
                        <FlatRow label="Bills are issued">{issueText(row.auto_issue_days)}</FlatRow>
                        <FlatRow label="Customers can end them">{row.customer_can_cancel ? 'Yes' : 'No'}</FlatRow>
                    </div>
                ),
            }]}
        />
    );
}

const openLimit = (context: GroupContextValue | null, opened: Issuer) =>
    openBillingForm<Issuer>(context, (dialog) => <LimitForm dialog={dialog} opened={opened} />);

/** On its own, because the server takes a higher limit only as the one change of an edit. */
function LimitForm({ dialog, opened }: { dialog: FormDialog<Issuer>; opened: Issuer }) {
    const row = IssuerModel.useOne(opened.id).data ?? opened, was = row.second_approval_amount ?? null;
    const edit = useBillingEdit(IssuerModel);
    const [amount, setAmount] = useState(was);
    const [wrong, setWrong] = useState<string | null>(null);
    return (
        <WriteForm
            dialog={dialog} title="Approval limit" submitText="Save limit" done="Limit changed" ready={!wrong && amount !== was} write={() => edit.mutateAsync({ row, changes: { second_approval_amount: amount } })}
            intro="From this amount someone else must approve payments, credit, discounts and charges that a person types in, and refunds."
        >
            <div className="form-grid">
                <Field label={`From (${row.currency})`} wide help={was == null ? 'Empty is no limit.' : `Now ${money(was, row.currency)}. A higher limit, or none, waits until someone else approves it.`}>
                    {(id) => <AmountInput id={id} currency={row.currency} value={amount} onChange={(value, error) => { setAmount(value); setWrong(error); }} />}
                </Field>
            </div>
        </WriteForm>
    );
}

const openOnlinePayments = (context: GroupContextValue | null, opened: Issuer) =>
    openBillingForm<Issuer>(context, (dialog) => <OnlinePaymentsForm dialog={dialog} opened={opened} />);

const TRANSFERS = [{ value: 'none', label: 'Not offered' }, { value: 'all', label: 'For every bill' }, { value: 'from', label: 'From an amount' }];
const readOnline = (row: Issuer) => ({
    card_max_amount: row.card_max_amount, bank_debit_max_amount: row.bank_debit_max_amount, bank_hold_days: String(row.bank_hold_days), transfer_wait_days: String(row.transfer_wait_days),
    transfers: row.bank_transfer_min_amount == null ? 'none' : row.bank_transfer_min_amount === 0 ? 'all' : 'from', bank_transfer_min_amount: row.bank_transfer_min_amount || null,
});
type OnlineDraft = ReturnType<typeof readOnline>;
/** As the server takes it: no smallest bill is "not offered", and 0 is every bill. */
const onlineBody = ({ transfers, bank_transfer_min_amount: from, ...draft }: OnlineDraft) => ({
    ...draft, bank_hold_days: readWhole(draft.bank_hold_days), transfer_wait_days: readWhole(draft.transfer_wait_days), bank_transfer_min_amount: transfers === 'none' ? null : transfers === 'all' ? 0 : from,
});

function OnlinePaymentsForm({ dialog, opened }: { dialog: FormDialog<Issuer>; opened: Issuer }) {
    const row = IssuerModel.useOne(opened.id).data ?? opened, edit = useBillingEdit(IssuerModel), { currency } = row;
    const [typed, setTyped] = useState<Partial<OnlineDraft>>({});
    /** Which amounts cannot be read. */
    const [wrong, setWrong] = useState<Record<string, boolean>>({});
    const set = (patch: Partial<OnlineDraft>) => setTyped((now) => ({ ...now, ...patch }));
    const before = readOnline(row), draft = { ...before, ...typed }, values = onlineBody(draft), changes = changedOnly(onlineBody(before), values);
    const ready = Object.keys(changes).length > 0 && values.bank_hold_days != null && values.transfer_wait_days != null && !wrong.card_max_amount && !wrong.bank_debit_max_amount
        && (draft.transfers !== 'from' || !!draft.bank_transfer_min_amount);
    const amount = (name: 'card_max_amount' | 'bank_debit_max_amount' | 'bank_transfer_min_amount', label: string, help?: string) => (
        <Field label={`${label} (${currency})`} required={!help} help={help}>
            {(id) => <AmountInput id={id} currency={currency} value={draft[name]} onChange={(value, error) => { set({ [name]: value }); setWrong((now) => ({ ...now, [name]: !!error })); }} />}
        </Field>
    );
    return (
        <WriteForm
            dialog={dialog} title="Online payments" submitText="Save" done="Saved" ready={ready} write={() => edit.mutateAsync({ row, changes })}
            intro="Which bills customers can pay in which way. The way must also be switched on at the payment provider."
        >
            <div className="form-grid">
                {amount('card_max_amount', 'Cards, up to', 'Empty has no limit. 0 is never.')}
                {amount('bank_debit_max_amount', 'Bank debits, up to', 'Empty has no limit. 0 is never.')}
                <Field label="Bank transfers">{(id) => <Select id={id} value={draft.transfers} options={TRANSFERS} onChange={(value) => set({ transfers: String(value) })} />}</Field>
                {draft.transfers === 'from' && amount('bank_transfer_min_amount', 'From')}
                <WholeField label="Days to wait with shipping after a bank payment" required value={draft.bank_hold_days} onChange={(bank_hold_days) => set({ bank_hold_days })} help="The bank can take the money back in the first days." />
                <WholeField label="Days a bill waits for a transfer after its due date" required value={draft.transfer_wait_days} onChange={(transfer_wait_days) => set({ transfer_wait_days })} />
            </div>
        </WriteForm>
    );
}

const isColor = (code: string) => /^#[0-9a-f]{6}$/i.test(code);
/** The code of a color, beside the color itself. */
const ColorText = ({ code }: { code: string }) => <span className="billing-admin-inline"><span className="billing-admin-color" style={{ background: code }} aria-hidden="true" /><code>{code}</code></span>;

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const read = (row?: Issuer) => ({
    legal_name: row?.legal_name ?? '', slug: row?.slug ?? '', email: row?.email ?? '', timezone: row?.timezone ?? localZone(), currency: row?.currency ?? 'USD', terms_days: String(row?.terms_days ?? 30),
    invoice_prefix: row?.invoice_prefix ?? 'INV-', credit_prefix: row?.credit_prefix ?? 'CN-', payment_instructions: row?.payment_instructions ?? '',
    address: (row?.address ?? {}) as BillingAddress, return_origins: row?.return_origins?.join('\n') ?? '',
    auto_issue_days: String(row?.auto_issue_days ?? ''), customer_can_cancel: row?.customer_can_cancel ?? false,
    logo_url: row?.logo_url ?? '', brand_color: row?.brand_color ?? '', footer: row?.footer ?? '',
});
type Draft = ReturnType<typeof read>;
/** As the server takes it. */
const body = (draft: Draft): Record<string, unknown> => ({
    ...draft, legal_name: draft.legal_name.trim(), slug: draft.slug.trim(), email: draft.email.trim(), terms_days: readWhole(draft.terms_days),
    address: addressBody(draft.address), return_origins: draft.return_origins.split(/\s+/).filter(Boolean),
    auto_issue_days: readWhole(draft.auto_issue_days), logo_url: draft.logo_url.trim(), brand_color: draft.brand_color.trim(), footer: draft.footer.trim(),
});

const openCompanyForm = (context: GroupContextValue | null, opened?: Issuer) =>
    openBillingForm<Issuer>(context, (dialog) => <CompanyForm dialog={dialog} opened={opened} />, 'lg');

function CompanyForm({ dialog, opened }: { dialog: FormDialog<Issuer>; opened?: Issuer }) {
    const row = IssuerModel.useOne(opened?.id ?? null).data ?? opened;
    const save = IssuerModel.useSave(), edit = useBillingEdit(IssuerModel);
    const [typed, setTyped] = useState<Partial<Draft>>({});
    const set = (patch: Partial<Draft>) => setTyped({ ...typed, ...patch });
    const now = read(row), draft: Draft = { ...now, ...typed };
    draft.slug = typed.slug ?? row?.slug ?? shortName(draft.legal_name);
    const values = body(draft), changes = changedOnly(body(now), values);
    const badLogo = !!values.logo_url && !/^https:\/\/./i.test(String(values.logo_url)), badColor = !!values.brand_color && !isColor(String(values.brand_color));
    const ready = !badLogo && !badColor && !!values.legal_name && !!values.slug && isCurrency(draft.currency) && values.terms_days != null && values.auto_issue_days !== undefined && (!row || Object.keys(changes).length > 0);
    return (
        <WriteForm
            dialog={dialog} title={row ? `Edit ${row.legal_name}` : 'New company'} submitText={row ? 'Save' : 'Add company'} done={row ? 'Saved' : 'Company added'} ready={ready}
            write={async () => row ? edit.mutateAsync({ row, changes }) : made(await save.mutateAsync({ id: null, changes: values }))}
            intro={row ? 'For bills that are issued from now on. Issued bills keep what they say.' : 'A company that sends bills.'}
        >
            <div className="form-grid">
                <TextField label="Name" required maxLength={255} value={draft.legal_name} onChange={(legal_name) => set({ legal_name })} help="As it stands on the bill." />
                <TextField label="Short name" required maxLength={64} value={draft.slug} onChange={(slug) => set({ slug })} help="What your own code calls it." />
                <TextField label="Email" maxLength={254} value={draft.email} onChange={(email) => set({ email })} />
                <Field label="Time zone" help="Its days decide when a bill is due.">{(id) => <TimezoneSelect id={id} value={draft.timezone} onChange={({ value }) => set({ timezone: value })} />}</Field>
            </div>
            <AddressFields value={draft.address} onChange={(address) => set({ address })} />
            <Eyebrow>Bills</Eyebrow>
            <div className="form-grid">
                <CurrencyField value={draft.currency} onChange={(currency) => set({ currency })} help="For new customers. The others keep theirs." />
                <WholeField label="Due after, in days" required value={draft.terms_days} onChange={(terms_days) => set({ terms_days })} />
                <TextField label="Bill numbers start with" maxLength={16} value={draft.invoice_prefix} onChange={(invoice_prefix) => set({ invoice_prefix })} />
                <TextField label="Credit note numbers start with" maxLength={16} value={draft.credit_prefix} onChange={(credit_prefix) => set({ credit_prefix })} />
                <TextField label="How to pay" rows={2} value={draft.payment_instructions} onChange={(payment_instructions) => set({ payment_instructions })} help="On every bill that says nothing else." />
                <TextField
                    label="After paying online, customers go back to" rows={2} value={draft.return_origins} onChange={(return_origins) => set({ return_origins })} placeholder="https://app.example.com"
                    help="The addresses of your own pages, one on each line. Nobody can pay online while this is empty."
                />
            </div>
            <Eyebrow>Look</Eyebrow>
            <p className="field-help">On the printed bill, on the page behind a pay link and in emails. An issued bill keeps what it had.</p>
            <div className="form-grid">
                <TextField label="Logo" maxLength={500} value={draft.logo_url} onChange={(logo_url) => set({ logo_url })} placeholder="https://www.example.com/logo.png" help="The address of a picture on your own site." wrong={badLogo && 'It starts with https://'} />
                <TextField label="Color" maxLength={7} value={draft.brand_color} onChange={(brand_color) => set({ brand_color })} placeholder="#0f766e" help="Of the heading and the button." wrong={badColor && 'A # and six digits, such as #0f766e'} />
                <TextField label="Footer" maxLength={1000} rows={3} value={draft.footer} onChange={(footer) => set({ footer })} help="Printed at the bottom of new bills, for example where the company is registered." />
            </div>
            <Eyebrow>Subscriptions</Eyebrow>
            <div className="form-grid">
                <WholeField label="Issue their bills after, in days" value={draft.auto_issue_days} onChange={(auto_issue_days) => set({ auto_issue_days })} help="0 is at once. Empty leaves each one for a person to issue." />
            </div>
            <label className="check-row"><input type="checkbox" checked={draft.customer_can_cancel} onChange={(event) => set({ customer_can_cancel: event.target.checked })} /> Customers can end their own subscriptions</label>
        </WriteForm>
    );
}
