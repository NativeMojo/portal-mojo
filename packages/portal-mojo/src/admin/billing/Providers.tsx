// Who takes card and bank payments for a company. Keys go in and never come back.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useBillingAction } from '../../billing';
import { apiOrigin, useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DetailView, Eyebrow, FlatRow, ModelTable, SecretBox, Select, StatusPanel, fmt, type Chip, type FilterDef } from '../../ui';
import { toDateSmart } from '../../ui/date/fns';
import { openSwitch } from './editing';
import { IssuerPicker, useIssuerNames, type IssuerChoice } from './IssuerPicker';
import { BillingProviderModel } from './models';
import { Fact, Field, RecordPending, TEST_CHIP, listColumns, silentSince } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { BillingProvider, BillingProviderRow } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

/** The trial one is for test accounts only. */
const KINDS = [{ value: 'stripe', label: 'Stripe' }, { value: 'fake', label: 'Trial provider, moves no money' }];
const kindText = (kind: string) => KINDS.find(({ value }) => value === kind)?.label ?? kind;

const isSilent = ({ is_active, checked_through }: BillingProvider) => is_active && checked_through != null && +toDateSmart(checked_through)! < silentSince() * 1000;

function statusOf({ is_active, has_keys }: Pick<BillingProviderRow, 'is_active' | 'has_keys'>): Chip {
    if (!is_active) return { text: 'Off', tone: 'muted' };
    return has_keys ? { text: 'On', tone: 'success' } : { text: 'Needs its keys', tone: 'warning' };
}

const filters: FilterDef[] = [
    { key: 'is_active', label: 'Status', type: 'boolean', trueLabel: 'On', falseLabel: 'Off' },
    { key: 'mode', label: 'Payments', type: 'select', options: [{ value: 'live', label: 'Real' }, { value: 'test', label: 'Test' }] },
];

export function Providers() {
    const [search] = useSearchParams();
    // The time of the link that opened it, or now.
    const [since] = useState(() => search.get('checked_through__lt') ?? String(silentSince()));
    const { context, params } = useBillingScope(), canCreate = useCan(BillingProviderModel.permissions.manage!).can, issuer = useIssuerNames();
    const columns = listColumns<BillingProviderRow>([
        { key: 'kind', label: 'Provider', hideable: false, render: (row) => kindText(row.kind) },
        { key: 'issuer_id', label: 'Company', render: (row) => issuer(row.issuer_id) },
        { key: 'mode', label: 'Payments', render: (row) => row.mode === 'test' ? 'Test' : 'Real' },
        { key: 'is_active', label: 'Status', render: (row) => { const { text, tone } = statusOf(row); return <Badge tone={tone}>{text}</Badge>; } },
        { key: 'created', label: 'Added', sortable: true, render: (row) => fmt.date(row.created) },
    ]);
    return (
        <ModelTable
            model={BillingProviderModel} title="Payment providers" embedded columns={columns} filters={filters} fixedParams={params()} defaultSort="-created"
            presets={[{ key: 'all', label: 'All', params: {} }, { key: 'silent', label: 'No answer', params: { is_active: 'true', checked_through__lt: since } }]}
            onRowClick={(row) => void openProvider(context, row.id)} addLabel={canCreate ? 'New provider' : undefined} onAdd={canCreate ? () => void addProvider(context) : undefined}
        />
    );
}

const openProvider = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <ProviderDetail id={id} close={() => close(null)} />);

function ProviderDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope();
    const { data: row, error } = BillingProviderModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { manage } = BillingProviderModel.permissions;
    return (
        <DetailView
            title={kindText(row.kind)} subtitle={row.issuer.legal_name} icon="bi-credit-card" onClose={close} chips={[statusOf(row), ...(row.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                { label: row.has_keys ? 'Change keys' : 'Set keys', icon: 'bi-key', permissions: manage, onSelect: () => void openKeys(context, row) },
                {
                    label: row.is_active ? 'Switch off' : 'Switch on', icon: 'bi-power', permissions: manage, danger: row.is_active,
                    onSelect: () => void openSwitch(context, BillingProviderModel, row, { name: 'this provider', off: 'It takes no new payments. Payments on their way are still followed.', on: 'It takes new payments again.' }),
                },
            ]}
            sections={[{
                key: 'provider', label: 'Provider', icon: 'bi-credit-card',
                render: () => (
                    <div className="detail-section">
                        {isSilent(row) && <StatusPanel tone="warning" state="No answer" headline={`No answer since ${fmt.date(row.checked_through)}`} meta="Check its keys." />}
                        <FlatRow label="Payments">{row.mode === 'test' ? 'Of test accounts' : 'Of real customers'}</FlatRow>
                        <FlatRow label="Keys">{row.has_keys ? 'Set' : 'Not set'}</FlatRow>
                        <Fact label="Account there">{row.account_ref}</Fact>
                        <FlatRow label="Last daily check">{row.checked_through ? fmt.datetime(row.checked_through) : 'Not yet'}</FlatRow>
                        <FlatRow label="Added">{fmt.datetime(row.created)}</FlatRow>
                        <Eyebrow>Webhook address</Eyebrow>
                        <p className="billing-admin-note">Enter it at the provider, so that it can say when a payment arrives.</p>
                        <SecretBox secret={(apiOrigin() || window.location.origin) + row.webhook_path} ariaLabel="Webhook address" />
                    </div>
                ),
            }]}
        />
    );
}

/** A new provider does nothing without its keys, so its record opens next. */
async function addProvider(context: GroupContextValue | null) {
    const row = await openBillingForm<BillingProvider>(context, (dialog) => <ProviderForm dialog={dialog} />);
    if (row) void openProvider(context, row.id);
}

function ProviderForm({ dialog }: { dialog: FormDialog<BillingProvider> }) {
    const save = BillingProviderModel.useSave();
    const [issuer, setIssuer] = useState<IssuerChoice | null>(null);
    const [kind, setKind] = useState(KINDS[0]!.value);
    const [mode, setMode] = useState('test');
    return (
        <WriteForm
            dialog={dialog} title="New provider" submitText="Add provider" done="Provider added" ready={!!issuer} intro="It takes the online payments of a company's customers. Set its keys next."
            write={async () => made(await save.mutateAsync({ id: null, changes: { issuer: issuer!.slug, kind, mode: kind === 'fake' ? 'test' : mode, is_active: true } }))}
        >
            <IssuerPicker value={issuer} onChange={setIssuer} />
            <div className="form-grid">
                <Field label="Provider" wide={kind === 'fake'}>{(id) => <Select id={id} value={kind} options={KINDS} onChange={(value) => setKind(String(value))} />}</Field>
                {kind !== 'fake' && (
                    <Field label="Payments" help="Each has keys of its own.">
                        {(id) => <Select id={id} value={mode} options={[{ value: 'test', label: 'Test', description: 'Of test accounts' }, { value: 'live', label: 'Real', description: 'Of real customers' }]} onChange={(value) => setMode(String(value))} />}
                    </Field>
                )}
            </div>
        </WriteForm>
    );
}

const openKeys = (context: GroupContextValue | null, opened: BillingProvider) =>
    openBillingForm<BillingProvider>(context, (dialog) => <KeysForm dialog={dialog} opened={opened} />);

function KeysForm({ dialog, opened }: { dialog: FormDialog<BillingProvider>; opened: BillingProvider }) {
    const row = BillingProviderModel.useOne(opened.id).data ?? opened, stripe = row.kind === 'stripe';
    const { mutateAsync } = useBillingAction(BillingProviderModel, 'set_keys');
    const [apiKey, setApiKey] = useState('');
    const [secret, setSecret] = useState('');
    // It is no secret, so it is shown and can be taken away.
    const [publicKey, setPublicKey] = useState<string>();
    const values = {
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}), ...(secret.trim() ? { webhook_secret: secret.trim() } : {}),
        ...(publicKey !== undefined && publicKey.trim() !== row.public_key ? { public_key: publicKey.trim() } : {}),
    };
    const write = async () => {
        try { return await mutateAsync({ row, values }); } finally { setApiKey(''); setSecret(''); }
    };
    return (
        <WriteForm
            dialog={dialog} title={row.has_keys ? 'Change keys' : 'Set keys'} submitText="Save keys" done="Keys saved" ready={row.has_keys ? Object.keys(values).length > 0 : !!apiKey.trim()} write={write}
            intro={`Nobody can read the ${stripe ? 'secret key or the signing secret' : 'API key or the webhook secret'} here again. An empty field keeps the one that is there.`}
        >
            <div className="form-grid">
                <Field label={stripe ? 'Secret key' : 'API key'} wide required={!row.has_keys}>
                    {(id) => <input id={id} className="input" type="password" autoComplete="new-password" spellCheck={false} value={apiKey} onChange={(event) => setApiKey(event.target.value)} />}
                </Field>
                <Field label={stripe ? 'Signing secret' : 'Webhook secret'} wide help="The provider shows it after you enter the webhook address there.">
                    {(id) => <input id={id} className="input" type="password" autoComplete="new-password" spellCheck={false} value={secret} onChange={(event) => setSecret(event.target.value)} />}
                </Field>
                <Field
                    label={stripe ? 'Publishable key' : 'Public key'} wide
                    help={`Leave it empty unless the person who builds your pages asks for it. With it, customers pay inside your own page${stripe ? ', and that page must allow Stripe first' : ''}.`}
                >
                    {(id) => <input id={id} className="input" autoComplete="off" spellCheck={false} value={publicKey ?? row.public_key} onChange={(event) => setPublicKey(event.target.value)} />}
                </Field>
            </div>
        </WriteForm>
    );
}
