// Where the bills, credits and payments of a company go to be booked.
import { useState } from 'react';
import { useBillingEdit } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DatePicker, DetailView, Eyebrow, FlatRow, ModelTable, Select, fmt, type Chip } from '../../ui';
import { openSwitch } from './editing';
import { IssuerPicker, useIssuerNames, type IssuerChoice } from './IssuerPicker';
import { AccountingConnectionModel } from './models';
import { Field, RecordPending, TEST_CHIP, listColumns, today } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { AccountingConnection, AccountingConnectionRow } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

/** The accounting systems the server knows. This one is for test accounts only. */
const KINDS = [{ value: 'fake', label: 'Trial accounting, for tests only' }];
const kindText = (kind: string) => KINDS.find(({ value }) => value === kind)?.label ?? kind;
const statusOf = ({ is_active }: { is_active: boolean }): Chip => is_active ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'muted' };

export function AccountingConnections() {
    const { context, params } = useBillingScope(), canChange = useCan(AccountingConnectionModel.permissions.manage!).can, issuer = useIssuerNames();
    const columns = listColumns<AccountingConnectionRow>([
        { key: 'kind', label: 'Accounting system', hideable: false, render: (row) => kindText(row.kind) },
        { key: 'issuer_id', label: 'Company', render: (row) => issuer(row.issuer_id) },
        { key: 'mode', label: 'Bills', render: (row) => row.mode === 'test' ? 'Test' : 'Real' },
        { key: 'starts_on', label: 'First day', sortable: true, render: (row) => fmt.date(row.starts_on) },
        { key: 'is_active', label: 'Status', render: (row) => { const { text, tone } = statusOf(row); return <Badge tone={tone}>{text}</Badge>; } },
    ]);
    return (
        <>
            <p className="billing-admin-note">A connection sends every bill, credit and payment of a company to its accounting system, each one once. Without one, use the spreadsheet.</p>
            <ModelTable
                model={AccountingConnectionModel} title="Connections" embedded searchable={false} columns={columns} fixedParams={params()} defaultSort="-created"
                onRowClick={(row) => void openConnection(context, row.id)} addLabel={canChange ? 'New connection' : undefined}
                onAdd={canChange ? () => void openBillingForm<AccountingConnection>(context, (dialog) => <ConnectionForm dialog={dialog} />) : undefined}
            />
        </>
    );
}

const openConnection = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <ConnectionDetail id={id} close={() => close(null)} />);

function ConnectionDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope();
    const { data: row, error } = AccountingConnectionModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    const { manage } = AccountingConnectionModel.permissions, { waiting, unknown, failed } = row.queue;
    return (
        <DetailView
            title={kindText(row.kind)} subtitle={row.issuer.legal_name} icon="bi-journal-check" onClose={close} chips={[statusOf(row), ...(row.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                { label: 'Change first day', icon: 'bi-calendar', permissions: manage, onSelect: () => void openFirstDay(context, row) },
                {
                    label: row.is_active ? 'Switch off' : 'Switch on', icon: 'bi-power', permissions: manage, danger: row.is_active,
                    onSelect: () => void openSwitch(context, AccountingConnectionModel, row, { name: 'this connection', off: 'It sends nothing more. What was sent stays there.', on: 'It sends what came in the meantime. Nothing is sent twice.' }),
                },
            ]}
            sections={[{
                key: 'connection', label: 'Connection', icon: 'bi-journal-check',
                render: () => (
                    <div className="detail-section">
                        <FlatRow label="Bills">{row.mode === 'test' ? 'Of test accounts' : 'Of real customers'}</FlatRow>
                        <FlatRow label="First day">{fmt.date(row.starts_on)}</FlatRow>
                        <FlatRow label="Added">{fmt.datetime(row.created)}</FlatRow>
                        <Eyebrow>Not there yet</Eyebrow>
                        <FlatRow label="Waiting">{waiting}</FlatRow>
                        <FlatRow label="No known result">{unknown}</FlatRow>
                        <FlatRow label="Failed">{failed}{failed > 0 && ', see Documents'}</FlatRow>
                    </div>
                ),
            }]}
        />
    );
}

function FirstDay({ value, onChange }: { value: string; onChange: (day: string) => void }) {
    return (
        <Field label="First day" required wide help="What was entered in billing on this day or later is sent.">
            {(id) => <DatePicker id={id} required value={value} onChange={(event) => onChange(event.value ?? '')} />}
        </Field>
    );
}

function ConnectionForm({ dialog }: { dialog: FormDialog<AccountingConnection> }) {
    const save = AccountingConnectionModel.useSave();
    const [issuer, setIssuer] = useState<IssuerChoice | null>(null);
    const [kind, setKind] = useState(KINDS[0]!.value);
    const [startsOn, setStartsOn] = useState(today());
    return (
        <WriteForm
            dialog={dialog} title="New connection" submitText="Add connection" done="Connection added" ready={!!issuer && !!startsOn} intro="It starts at once, with the bills of a company's test accounts."
            write={async () => made(await save.mutateAsync({ id: null, changes: { issuer: issuer!.slug, kind, mode: 'test', starts_on: startsOn } }))}
        >
            <IssuerPicker value={issuer} onChange={setIssuer} />
            <div className="form-grid">
                <Field label="Accounting system" wide>{(id) => <Select id={id} value={kind} options={KINDS} onChange={(value) => setKind(String(value))} />}</Field>
                <FirstDay value={startsOn} onChange={setStartsOn} />
            </div>
        </WriteForm>
    );
}

const openFirstDay = (context: GroupContextValue | null, opened: AccountingConnection) =>
    openBillingForm<AccountingConnection>(context, (dialog) => <FirstDayForm dialog={dialog} opened={opened} />);

function FirstDayForm({ dialog, opened }: { dialog: FormDialog<AccountingConnection>; opened: AccountingConnection }) {
    const row = AccountingConnectionModel.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingEdit(AccountingConnectionModel);
    const [startsOn, setStartsOn] = useState(opened.starts_on);
    return (
        <WriteForm
            dialog={dialog} title="Change the first day" submitText="Save" done="First day changed" ready={!!startsOn && startsOn !== row.starts_on}
            write={() => mutateAsync({ row, changes: { starts_on: startsOn } })} intro="An earlier day sends the older ones too."
        >
            <div className="form-grid"><FirstDay value={startsOn} onChange={setStartsOn} /></div>
        </WriteForm>
    );
}
