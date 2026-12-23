// What customers can subscribe to, for every business. A price is never changed:
// another one is added, from a day on.
import { useState } from 'react';
import { AmountInput, useBillingAction, useBillingEdit } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DatePicker, DetailView, Eyebrow, FlatRow, ModelTable, Select, StatusPanel, fmt, type FilterDef } from '../../ui';
import { CodeField, TextField, changedOnly, openSwitch, shortName } from './editing';
import { CurrencyField, IssuerPicker, isCurrency, useIssuerNames, type IssuerChoice } from './IssuerPicker';
import { BillingPlanModel, IssuerModel } from './models';
import { billedText, planPrice } from './options';
import { Fact, Field, RecordPending, listColumns, today } from './parts';
import { openBilling, useBillingScope } from './scope';
import { CategoryField } from './tax';
import type { BillingPlan, BillingPlanRow, PlanPrice } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

export const pricesText = ({ current_prices, interval }: BillingPlanRow): string => current_prices.map((price) => planPrice(price.unit_amount, price.currency, interval)).join(', ');

const filters: FilterDef[] = [{ key: 'is_active', label: 'Status', type: 'boolean', trueLabel: 'On', falseLabel: 'Off' }];

export function PlanList() {
    const { context, params } = useBillingScope(), canCreate = useCan(BillingPlanModel.permissions.manage!).can, issuer = useIssuerNames();
    const columns = listColumns<BillingPlanRow>([
        { key: 'name', label: 'Name', sortable: true, hideable: false },
        { key: 'current_prices', label: 'Price today', render: (row) => pricesText(row) || 'None' },
        { key: 'interval', label: 'Billed', render: billedText },
        { key: 'issuer_id', label: 'Company', render: (row) => issuer(row.issuer_id) },
        { key: 'is_active', label: 'Status', render: (row) => <Badge tone={row.is_active ? 'success' : 'muted'}>{row.is_active ? 'On' : 'Off'}</Badge> },
    ]);
    const create = async () => {
        const plan = await openPlanForm(context);
        if (plan) void openPlan(context, plan.id);
    };
    return (
        <ModelTable
            model={BillingPlanModel} title="Plans" embedded columns={columns} filters={filters} fixedParams={params()} defaultSort="name" searchPlaceholder="Search by name"
            onRowClick={(row) => void openPlan(context, row.id)} addLabel={canCreate ? 'New plan' : undefined} onAdd={canCreate ? () => void create() : undefined}
        />
    );
}

export const openPlan = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <PlanDetail id={id} close={() => close(null)} />);

function PlanDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), { manage } = BillingPlanModel.permissions, canManage = useCan(manage!).can;
    const { data: row, error } = BillingPlanModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const price = pricesText(row);
    return (
        <DetailView
            title={row.name} subtitle={row.issuer.legal_name} icon="bi-arrow-repeat" onClose={close} chips={[row.is_active ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'muted' }]}
            contextMenu={[
                { label: 'Add price', icon: 'bi-cash-coin', permissions: manage, onSelect: () => void openPriceForm(context, row) },
                { label: 'Edit', icon: 'bi-pencil', permissions: manage, onSelect: () => void openPlanForm(context, row) },
                {
                    label: row.is_active ? 'Switch off' : 'Switch on', icon: 'bi-power', permissions: manage, danger: row.is_active,
                    onSelect: () => void openSwitch(context, BillingPlanModel, row, { name: row.name, off: 'Nobody can start it any more. Customers who have it keep it.', on: 'Customers can start it again.' }),
                },
            ]}
            sections={[{
                key: 'plan', label: 'Plan', icon: 'bi-arrow-repeat',
                render: () => (
                    <div className="detail-section">
                        {!price && (
                            <StatusPanel
                                tone="warning" state="No price" headline="Nobody can start this plan today" meta="It needs a price first."
                                actions={canManage && <button type="button" className="btn btn-primary" onClick={() => void openPriceForm(context, row)}>Add price</button>}
                            />
                        )}
                        <Fact label="Price today">{price}</Fact>
                        <FlatRow label="Billed">{billedText(row)}, ahead</FlatRow>
                        <FlatRow label="Short name"><code>{row.slug}</code></FlatRow>
                        <Fact label="Description">{row.description}</Fact>
                        <Fact label="Accounting code">{row.accounting_code}</Fact>
                        <Fact label="Tax category">{row.tax_category}</Fact>
                        {row.prices.length > 0 && <Eyebrow>Prices</Eyebrow>}
                        {row.prices.map((found) => <FlatRow key={found.id} label={`From ${fmt.date(found.starts_on)}`}>{planPrice(found.unit_amount, found.currency, row.interval)} <PriceBadge price={found} prices={row.prices} /></FlatRow>)}
                    </div>
                ),
            }]}
        />
    );
}

/** The latest day comes first, so the first that has started counts. */
function PriceBadge({ price, prices }: { price: PlanPrice; prices: PlanPrice[] }) {
    if (price.starts_on > today()) return <Badge tone="info">Later</Badge>;
    return prices.find((found) => found.currency === price.currency && found.starts_on <= today()) === price ? <Badge tone="success">Now</Badge> : null;
}

const openPriceForm = (context: GroupContextValue | null, opened: BillingPlan) =>
    openBillingForm<BillingPlan>(context, (dialog) => <PriceForm dialog={dialog} opened={opened} />);

function PriceForm({ dialog, opened }: { dialog: FormDialog<BillingPlan>; opened: BillingPlan }) {
    const row = BillingPlanModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingAction(BillingPlanModel, 'add_price');
    const [code, setCode] = useState<string | null>(null);
    const [amount, setAmount] = useState<number | null>(null);
    // The first price can start at once. For a new one the day is a choice.
    const [startsOn, setStartsOn] = useState(opened.prices.length ? null : today());
    const suggested = IssuerModel.useOne(opened.issuer.id).data?.currency, currency = code ?? suggested ?? '';
    return (
        <WriteForm
            dialog={dialog} title={`New price for ${row.name}`} submitText="Add price" done="Price added" ready={isCurrency(currency) && amount != null && !!startsOn}
            write={() => mutateAsync({ row, values: { currency, unit_amount: amount, starts_on: startsOn } })}
            intro={<>Everyone on this plan pays it for each {row.interval} that starts on the first day or later, except where a price was agreed. Bills that were made stay as they are.</>}
        >
            <div className="form-grid">
                <CurrencyField value={currency} onChange={(next) => { setCode(next); setAmount(null); }} />
                {isCurrency(currency) && <Field key={currency} label={`Price for each ${row.interval} (${currency})`} required>{(id) => <AmountInput id={id} currency={currency} value={amount} onChange={setAmount} />}</Field>}
                <Field label="First day" help="It cannot be taken back. Another price for the same day replaces it." required wide>{(id) => <DatePicker id={id} value={startsOn} onChange={({ value }) => setStartsOn(value)} />}</Field>
            </div>
        </WriteForm>
    );
}

const BILLED = [
    { value: 'month', label: 'Every month', description: 'On the day it started', interval: 'month', calendar_month: false },
    { value: 'first', label: 'On the 1st of each month', description: 'With a part of a month when it starts on another day', interval: 'month', calendar_month: true },
    { value: 'year', label: 'Every year', description: 'On the day it started', interval: 'year', calendar_month: false },
] as const;

const read = (row?: BillingPlan) => ({ name: row?.name ?? '', slug: row?.slug ?? '', description: row?.description ?? '', accounting_code: row?.accounting_code ?? '', tax_category: row?.tax_category ?? '' });
type Draft = ReturnType<typeof read>;
const body = (draft: Draft): Record<string, unknown> => Object.fromEntries(Object.entries(draft).map(([name, text]) => [name, text.trim()]));

const openPlanForm = (context: GroupContextValue | null, opened?: BillingPlan) =>
    openBillingForm<BillingPlan>(context, (dialog) => <PlanForm dialog={dialog} opened={opened} />);

function PlanForm({ dialog, opened }: { dialog: FormDialog<BillingPlan>; opened?: BillingPlan }) {
    const row = BillingPlanModel.useOne(opened?.id ?? null).data ?? opened;
    const save = BillingPlanModel.useSave(), edit = useBillingEdit(BillingPlanModel);
    const [issuer, setIssuer] = useState<IssuerChoice | null>(null);
    const [billed, setBilled] = useState<string>('month');
    const [typed, setTyped] = useState<Partial<Draft>>({});
    const now = read(row), draft: Draft = { ...now, ...typed };
    draft.slug = typed.slug ?? row?.slug ?? shortName(draft.name);
    const set = (patch: Partial<Draft>) => setTyped({ ...typed, ...patch });
    const values = body(draft), changes = changedOnly(now, values);
    const ready = !!values.name && !!values.slug && (row ? Object.keys(changes).length > 0 : !!issuer);
    const create = () => {
        const { interval, calendar_month } = BILLED.find(({ value }) => value === billed)!;
        return save.mutateAsync({ id: null, changes: { ...values, issuer: issuer!.slug, interval, calendar_month } });
    };
    return (
        <WriteForm
            dialog={dialog} title={row ? `Edit ${row.name}` : 'New plan'} submitText={row ? 'Save' : 'Add plan'} done={row ? 'Saved' : 'Plan added'} ready={ready}
            write={async () => row ? edit.mutateAsync({ row, changes }) : made(await create())}
            intro={row ? 'How often it is billed cannot be changed.' : 'Its price comes next.'}
        >
            {!row && <IssuerPicker value={issuer} onChange={setIssuer} />}
            <div className="form-grid">
                <TextField label="Name" required maxLength={128} value={draft.name} onChange={(name) => set({ name })} help="Customers see it on the bill." />
                <TextField label="Short name" required maxLength={64} value={draft.slug} onChange={(slug) => set({ slug })} help="What your own code calls it." />
                {!row && <Field label="Billed" wide help="Always ahead. It cannot be changed later.">{(id) => <Select id={id} value={billed} options={BILLED} onChange={(value) => setBilled(String(value))} />}</Field>}
                <TextField label="Description" maxLength={500} rows={2} value={draft.description} onChange={(description) => set({ description })} help="Customers see it." />
                <CodeField value={draft.accounting_code} onChange={(accounting_code) => set({ accounting_code })} help="Where your books put it, on bills made from now on. Customers never see it." />
                <CategoryField value={draft.tax_category} onChange={(tax_category) => set({ tax_category })} />
            </div>
        </WriteForm>
    );
}
