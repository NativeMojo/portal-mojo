import { Fragment, useState } from 'react';
import { AmountInput, money, useBillingEdit } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DetailView, FlatRow, ModelTable, Select, type FilterDef } from '../../ui';
import { CodeField, TextField, WholeField, changedOnly, openSwitch, readWhole, shortName } from './editing';
import { CurrencyField, IssuerPicker, isCurrency, useIssuerNames, type IssuerChoice } from './IssuerPicker';
import { IssuerModel, ShippingOptionModel } from './models';
import { perUnit, shippingPrice } from './options';
import { Fact, Field, RecordPending, listColumns } from './parts';
import { openBilling, useBillingScope } from './scope';
import { CategoryField } from './tax';
import type { ShippingOption, ShippingOptionRow, ShippingRule } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

const RULES: { value: ShippingRule; label: string }[] = [
    { value: 'flat', label: 'One price' }, { value: 'quantity', label: 'By number of items' }, { value: 'weight', label: 'By weight' }, { value: 'quoted', label: 'Set on each bill' },
];
const SPEEDS = [{ value: 'standard', label: 'Standard' }, { value: 'expedited', label: 'Expedited' }];
function daysText({ min_days: min, max_days: max }: Pick<ShippingOptionRow, 'min_days' | 'max_days'>): string {
    if (min == null && max == null) return '';
    const days = min == null ? `Up to ${max}` : max == null ? `${min} or more` : min === max ? min : `${min} to ${max}`;
    return `${days} ${days === 1 ? 'day' : 'days'}`;
}
const placesText = (regions: string[]) => regions.join(', ') || 'Everywhere';

const filters: FilterDef[] = [{ key: 'is_active', label: 'Status', type: 'boolean', trueLabel: 'On', falseLabel: 'Off' }];

export function ShippingPage() {
    const { context, params } = useBillingScope(), canCreate = useCan(ShippingOptionModel.permissions.manage!).can, issuer = useIssuerNames();
    const columns = listColumns<ShippingOptionRow>([
        { key: 'name', label: 'Name', sortable: true, hideable: false },
        { key: 'rule', label: 'Price', render: (row) => shippingPrice(row, row.currency) },
        { key: 'free_over_amount', label: 'Free from', align: 'end', render: (row) => row.free_over_amount == null ? '—' : money(row.free_over_amount, row.currency) },
        { key: 'min_days', label: 'Takes', render: (row) => daysText(row) || '—' },
        { key: 'regions', label: 'Ships to', render: (row) => placesText(row.regions) },
        { key: 'issuer_id', label: 'Company', render: (row) => issuer(row.issuer_id) },
        { key: 'is_active', label: 'Status', render: (row) => <Badge tone={row.is_active ? 'success' : 'muted'}>{row.is_active ? 'On' : 'Off'}</Badge> },
    ]);
    return (
        <ModelTable
            model={ShippingOptionModel} eyebrow="Billing" title="Shipping" columns={columns} filters={filters} fixedParams={params()} defaultSort="name" searchPlaceholder="Search by name"
            onRowClick={(row) => void openShipping(context, row.id)} addLabel={canCreate ? 'New shipping option' : undefined} onAdd={canCreate ? () => void openShippingForm(context) : undefined}
        />
    );
}

export const openShipping = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <ShippingDetail id={id} close={() => close(null)} />);

function ShippingDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope();
    const { data: row, error } = ShippingOptionModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { manage } = ShippingOptionModel.permissions;
    return (
        <DetailView
            title={row.name} subtitle={row.issuer.legal_name} icon="bi-truck" onClose={close} chips={[row.is_active ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'muted' }]}
            contextMenu={[
                { label: 'Edit', icon: 'bi-pencil', permissions: manage, onSelect: () => void openShippingForm(context, row) },
                {
                    label: row.is_active ? 'Switch off' : 'Switch on', icon: 'bi-power', permissions: manage, danger: row.is_active,
                    onSelect: () => void openSwitch(context, ShippingOptionModel, row, { name: row.name, off: 'New bills can no longer choose it. Bills that have it keep it.', on: 'New bills can choose it again.' }),
                },
            ]}
            sections={[{
                key: 'shipping', label: 'Shipping', icon: 'bi-truck',
                render: () => (
                    <div className="detail-section">
                        <FlatRow label="Price">{shippingPrice(row, row.currency)}</FlatRow>
                        <Fact label="Free from">{row.free_over_amount != null && money(row.free_over_amount, row.currency)}</Fact>
                        <FlatRow label="Speed">{SPEEDS.find(({ value }) => value === row.speed)?.label ?? row.speed}</FlatRow>
                        <Fact label="Takes">{daysText(row)}</Fact>
                        <FlatRow label="Ships to">{placesText(row.regions)}</FlatRow>
                        <FlatRow label="Currency">{row.currency}</FlatRow>
                        <FlatRow label="Short name"><code>{row.slug}</code></FlatRow>
                        <Fact label="Description">{row.description}</Fact>
                        <Fact label="Accounting code">{row.accounting_code}</Fact>
                        <Fact label="Tax category">{row.tax_category}</Fact>
                    </div>
                ),
            }]}
        />
    );
}

const read = (row?: ShippingOption) => ({
    name: row?.name ?? '', slug: row?.slug ?? '', description: row?.description ?? '', speed: row?.speed ?? 'standard', rule: row?.rule ?? 'flat',
    amount: row ? row.amount : null, unit_amount: row ? row.unit_amount : null, free_over_amount: row?.free_over_amount ?? null,
    min_days: String(row?.min_days ?? ''), max_days: String(row?.max_days ?? ''), regions: row?.regions.join(', ') ?? '',
    accounting_code: row?.accounting_code ?? '', tax_category: row?.tax_category ?? '',
});
type Draft = ReturnType<typeof read>;

/** As the server takes it. A price that the rule does not use is zero. */
const body = (draft: Draft): Record<string, unknown> => ({
    name: draft.name.trim(), slug: draft.slug.trim(), description: draft.description.trim(), speed: draft.speed, rule: draft.rule,
    amount: draft.rule === 'quoted' ? 0 : draft.amount, unit_amount: perUnit(draft.rule) ? draft.unit_amount : 0, free_over_amount: draft.free_over_amount,
    min_days: readWhole(draft.min_days), max_days: readWhole(draft.max_days), regions: draft.regions.toUpperCase().split(/[\s,]+/).filter(Boolean),
    accounting_code: draft.accounting_code.trim(), tax_category: draft.tax_category.trim(),
});

const openShippingForm = (context: GroupContextValue | null, opened?: ShippingOption) =>
    openBillingForm<ShippingOption>(context, (dialog) => <OptionForm dialog={dialog} opened={opened} />, 'lg');

function OptionForm({ dialog, opened }: { dialog: FormDialog<ShippingOption>; opened?: ShippingOption }) {
    const row = ShippingOptionModel.useOne(opened?.id ?? null).data ?? opened;
    const save = ShippingOptionModel.useSave(), edit = useBillingEdit(ShippingOptionModel);
    const [issuer, setIssuer] = useState<IssuerChoice | null>(null);
    const [code, setCode] = useState<string | null>(null);
    const [typed, setTyped] = useState<Partial<Draft>>({});
    const [wrong, setWrong] = useState<string | null>(null);
    // The company and the currency are chosen once. The company's own is suggested.
    const suggested = IssuerModel.useOne(issuer?.id ?? null).data?.currency;
    const currency = row?.currency ?? code ?? suggested ?? '';
    const now = read(row), draft: Draft = { ...now, ...typed };
    draft.slug = typed.slug ?? row?.slug ?? shortName(draft.name);

    const set = (patch: Partial<Draft>) => setTyped({ ...typed, ...patch });
    // Another currency reads the same amounts as other money.
    const forget = () => { set({ amount: null, unit_amount: null, free_over_amount: null }); setWrong(null); };
    const values = body(draft), changes = changedOnly(body(now), values);
    const ready = !!values.name && !!values.slug && values.amount != null && values.unit_amount != null && values.min_days !== undefined && values.max_days !== undefined && !wrong
        && (row ? Object.keys(changes).length > 0 : !!issuer && isCurrency(currency));
    const price = (name: 'amount' | 'unit_amount', label: string) => (
        <Field label={`${label} (${currency})`} required>{(id) => <AmountInput id={id} currency={currency} value={draft[name]} onChange={(value) => set({ [name]: value })} />}</Field>
    );
    return (
        <WriteForm
            dialog={dialog} title={row ? `Edit ${row.name}` : 'New shipping option'} submitText={row ? 'Save' : 'Add shipping option'} done={row ? 'Saved' : 'Shipping option added'} ready={ready}
            write={async () => row ? edit.mutateAsync({ row, changes }) : made(await save.mutateAsync({ id: null, changes: { ...values, issuer: issuer!.slug, currency } }))}
            intro={row && 'Bills that already have it keep the price they were given.'}
        >
            {!row && <IssuerPicker value={issuer} onChange={(next) => { setIssuer(next); setCode(null); forget(); }} />}
            {(row || issuer) && (
                <div className="form-grid">
                    <TextField label="Name" required maxLength={128} value={draft.name} onChange={(name) => set({ name })} help="Customers see it on the bill." />
                    <TextField label="Short name" required maxLength={64} value={draft.slug} onChange={(slug) => set({ slug })} help="What your own code calls it." />
                    {!row && <CurrencyField value={currency} onChange={(next) => { setCode(next); forget(); }} help="Only customers with this currency can choose it." />}
                    <Field label="Price">{(id) => <Select id={id} value={draft.rule} options={RULES} onChange={(rule) => set({ rule: rule as ShippingRule })} />}</Field>
                    {isCurrency(currency) && (
                        <Fragment key={`${issuer?.id} ${currency}`}>
                            {draft.rule !== 'quoted' && price('amount', perUnit(draft.rule) ? 'Always' : 'Amount')}
                            {perUnit(draft.rule) && price('unit_amount', draft.rule === 'weight' ? 'For each unit of weight' : 'For each item')}
                            <Field label={`Free from (${currency})`} help="When the items, after discounts, reach this. Empty is never.">
                                {(id) => <AmountInput id={id} currency={currency} value={draft.free_over_amount} onChange={(free_over_amount, error) => { set({ free_over_amount }); setWrong(error); }} />}
                            </Field>
                        </Fragment>
                    )}
                    <Field label="Speed">{(id) => <Select id={id} value={draft.speed} options={SPEEDS} onChange={(speed) => set({ speed: speed as Draft['speed'] })} />}</Field>
                    <WholeField label="Days at least" value={draft.min_days} onChange={(min_days) => set({ min_days })} />
                    <WholeField label="Days at most" value={draft.max_days} onChange={(max_days) => set({ max_days })} />
                    <TextField label="Ships to" value={draft.regions} onChange={(regions) => set({ regions })} placeholder="Everywhere" help="Countries, or parts of one, such as US, CA-ON" wide />
                    <TextField label="Description" maxLength={500} rows={2} value={draft.description} onChange={(description) => set({ description })} />
                    <CodeField value={draft.accounting_code} onChange={(accounting_code) => set({ accounting_code })} help="Where your books put it, on bills made from now on. Customers never see it." />
                    <CategoryField value={draft.tax_category} onChange={(tax_category) => set({ tax_category })} help="Leave empty for ordinary shipping." />
                </div>
            )}
        </WriteForm>
    );
}
