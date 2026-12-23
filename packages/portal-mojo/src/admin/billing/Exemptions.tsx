// Customers who pay no tax in one place.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateBilling, useBillingEdit, type BillingDate } from '../../billing';
import { useCan, type GroupContextValue } from '../../client/runtime';
import { Badge, DatePicker, DetailView, FlatRow, ModelTable, fmt, type Chip } from '../../ui';
import { CustomerFact } from './AccountDetail';
import { TextField, changedOnly, openSwitch } from './editing';
import { TaxExemptionModel } from './models';
import { Fact, Field, ReasonField, RecordPending, TEST_CHIP, TestBadge, customerName, listColumns, today } from './parts';
import { openBilling, useBillingScope } from './scope';
import type { BillingAccountRef, TaxExemption, TaxExemptionRow } from './types';
import { WriteForm, made, openBillingForm, type FormDialog } from './WriteForm';

/** `US` or `US-TX`. */
export const isRegion = (code: string): boolean => /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(code);

function statusOf({ is_active, starts_on, expires_on }: Pick<TaxExemptionRow, 'is_active' | 'starts_on' | 'expires_on'>): Chip {
    if (!is_active) return { text: 'Off', tone: 'muted' };
    if (expires_on && expires_on < today()) return { text: 'Over', tone: 'muted' };
    return starts_on > today() ? { text: 'Not started', tone: 'info' } : { text: 'On', tone: 'success' };
}

/** `account`: only this customer's, inside its record. Without one: those that end soon, or just did. */
export function ExemptionList({ account }: { account?: BillingAccountRef }) {
    const scope = useBillingScope(), canCreate = useCan(TaxExemptionModel.permissions.manage!).can && scope.ready && !!account;
    const columns = listColumns<TaxExemptionRow>([
        ...(account ? [] : [
            { key: 'expires_on', label: 'Until', sortable: true, hideable: false, render: (row: TaxExemptionRow) => fmt.date(row.expires_on) },
            { key: 'account', label: 'Customer', hideable: false, render: (row: TaxExemptionRow) => <span className="billing-admin-inline">{customerName(row)} <TestBadge mode={row.account.mode} /></span> },
        ]),
        { key: 'region', label: 'Where', sortable: true, hideable: false },
        { key: 'starts_on', label: 'From', sortable: true, render: (row) => fmt.date(row.starts_on) },
        ...(account ? [{ key: 'expires_on', label: 'Until', sortable: true, render: (row: TaxExemptionRow) => row.expires_on ? fmt.date(row.expires_on) : 'No end' }] : []),
        { key: 'reason', label: 'Reason' },
        { key: 'status', label: 'Status', render: (row) => { const { text, tone } = statusOf(row); return <Badge tone={tone}>{text}</Badge>; } },
    ]);
    return (
        <ModelTable
            model={TaxExemptionModel} title={account ? 'Tax exemptions' : 'Exemptions ending'} embedded paramsMode={account ? 'local' : 'url'} columns={columns}
            fixedParams={scope.params(account ? { account: account.id } : { is_active: true, expires_on__gte: today(-30), expires_on__lte: today(30) })}
            defaultSort={account ? '-created' : 'expires_on'} searchPlaceholder={account ? 'Search a place' : 'Search customer or place'}
            onRowClick={(row) => void openExemption(scope.context, row.id)} addLabel={canCreate ? 'Add exemption' : undefined} onAdd={canCreate ? () => void openExemptionForm(scope.context, account!) : undefined}
        />
    );
}

const openExemption = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <ExemptionDetail id={id} close={() => close(null)} />);

function ExemptionDetail({ id, close }: { id: number; close: () => void }) {
    const { context } = useBillingScope(), { manage } = TaxExemptionModel.permissions;
    const { data: row, error } = TaxExemptionModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    return (
        <DetailView
            title={`No tax in ${row.region}`} subtitle={customerName(row)} icon="bi-shield-check" onClose={close} chips={[statusOf(row), ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            contextMenu={[
                { label: 'Edit', icon: 'bi-pencil', permissions: manage, onSelect: () => void openExemptionForm(context, row.account, row) },
                {
                    label: row.is_active ? 'End now' : 'Switch on', icon: 'bi-power', permissions: manage, danger: row.is_active, when: () => statusOf(row).text !== 'Over',
                    onSelect: () => void openSwitch(context, TaxExemptionModel, row, { name: `the exemption in ${row.region}`, off: 'Bills issued from now on have tax there again.', on: 'Bills issued from now on have no tax there, until its last day.' }),
                },
            ]}
            sections={[{
                key: 'exemption', label: 'Tax exemption', icon: 'bi-shield-check',
                render: () => (
                    <div className="detail-section">
                        <CustomerFact row={row} />
                        <FlatRow label="Where">{row.region}</FlatRow>
                        <FlatRow label="From">{fmt.date(row.starts_on)}</FlatRow>
                        <FlatRow label="Until">{row.expires_on ? fmt.date(row.expires_on) : 'No end'}</FlatRow>
                        <Fact label="Certificate number">{row.certificate_number}</Fact>
                        <Fact label="Reason">{row.reason}</Fact>
                    </div>
                ),
            }]}
        />
    );
}

const openExemptionForm = (context: GroupContextValue | null, account: BillingAccountRef, opened?: TaxExemption) =>
    openBillingForm<TaxExemption>(context, (dialog) => <ExemptionForm dialog={dialog} account={account} opened={opened} />);

function ExemptionForm({ dialog, account, opened }: { dialog: FormDialog<TaxExemption>; account: BillingAccountRef; opened?: TaxExemption }) {
    const row = TaxExemptionModel.useOne(opened?.id ?? null).data ?? opened, scope = useBillingScope(), qc = useQueryClient();
    const save = TaxExemptionModel.useSave(), edit = useBillingEdit(TaxExemptionModel);
    const [region, setRegion] = useState('');
    const before = { starts_on: (row?.starts_on ?? null) as BillingDate | null, expires_on: row?.expires_on ?? null, certificate_number: row?.certificate_number ?? '', reason: row?.reason ?? '' };
    // Only what was typed here, so a field that someone else changed shows their value.
    const [typed, setTyped] = useState<Partial<typeof before>>(row ? {} : { starts_on: today() });
    const set = (patch: Partial<typeof before>) => setTyped((now) => ({ ...now, ...patch }));
    const draft = { ...before, ...typed }, values = { ...draft, certificate_number: draft.certificate_number.trim(), reason: draft.reason.trim() }, changes = changedOnly(before, values);
    const create = async () => {
        const exemption = await save.mutateAsync({ id: null, changes: { ...values, ...scope.values, account: account.id, region } });
        void invalidateBilling(qc);
        return made(exemption as unknown as TaxExemption);
    };
    return (
        <WriteForm
            dialog={dialog} title={row ? `Edit the exemption in ${row.region}` : 'Add exemption'} submitText={row ? 'Save' : 'Add exemption'} done={row ? 'Saved' : 'Exemption added'}
            ready={!!values.starts_on && !!values.reason && (row ? Object.keys(changes).length > 0 : isRegion(region))}
            write={() => row ? edit.mutateAsync({ row, changes }) : create()} intro={<>{account.name} pays no tax there, on bills issued between the two days.</>}
        >
            <div className="form-grid">
                {!row && <TextField label="Where" required wide maxLength={6} value={region} onChange={(text) => setRegion(text.toUpperCase())} placeholder="US-TX" help="A country, or a part of one, such as US or US-TX. It cannot be changed later." />}
                <Field label="First day" required>{(id) => <DatePicker id={id} value={draft.starts_on} max={draft.expires_on} onChange={({ value }) => set({ starts_on: value })} />}</Field>
                <Field label="Last day" help="Empty has no end.">{(id) => <DatePicker id={id} value={draft.expires_on} min={draft.starts_on} onChange={({ value }) => set({ expires_on: value })} />}</Field>
                <TextField label="Certificate number" wide maxLength={64} value={draft.certificate_number} onChange={(certificate_number) => set({ certificate_number })} />
                <ReasonField value={draft.reason} onChange={(reason) => set({ reason })} help="Such as resale, or a school. Customers never see it." />
            </div>
        </WriteForm>
    );
}
