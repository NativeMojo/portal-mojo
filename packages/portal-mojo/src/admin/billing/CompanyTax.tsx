// How a company adds tax to its bills: who works it out, its own rates, and the tax numbers it prints.
import { useState, type ReactNode } from 'react';
import { useBillingEdit, type BillingAddress, type TaxId } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { Eyebrow, FlatRow, Select } from '../../ui';
import { AddressFields, addressBody } from './AddressFields';
import { TextField, changedOnly } from './editing';
import { isRegion } from './Exemptions';
import { IssuerModel } from './models';
import { Fact, Field, addressText } from './parts';
import { taxName } from './tax';
import type { Issuer, TaxRate } from './types';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

const WHO = [{ value: '', label: 'Nobody, no tax is added' }, { value: 'fixed', label: 'Our own rates' }, { value: 'stripe', label: 'Stripe Tax' }];
/** Cannot be chosen here. A project tries billing out with it. */
const TRIAL = { value: 'fake', label: 'Our own rates, at a trial service' };
const CODES = 'https://docs.stripe.com/tax/tax-codes';
const MAX_NUMBERS = 5;
/** Why a rate is 0. */
const ZERO = [{ value: 'no_tax_here', label: 'Nobody pays it there' }, { value: 'product_exempt', label: 'This is not taxed' }, { value: 'zero_rated', label: 'The rate is zero' }];

const rateText = (rate: TaxRate): string => [
    `${rate.region}: ${taxName(rate)}`, rate.category && `only for ${rate.category}`, rate.zero_reason && ZERO.find(({ value }) => value === rate.zero_reason)?.label.toLowerCase(),
    rate.reverse_charge && 'none for businesses with a confirmed tax number',
].filter(Boolean).join(', ');

/** Its part of the company's record. */
export const CompanyTax = ({ row }: { row: Issuer }) => (
    <>
        <Eyebrow>Tax</Eyebrow>
        <FlatRow label="Worked out by">{[...WHO, TRIAL].find(({ value }) => value === row.tax_provider)?.label}</FlatRow>
        <Fact label="Our rates">{usesRates(row.tax_provider) && (row.tax_rates.map(rateText).join('\n') || 'None yet, so no tax is added')}</Fact>
        <Fact label="Usual tax category">{row.tax_provider && row.default_tax_category}</Fact>
        <Fact label="Goods are sent from">{row.tax_provider === 'stripe' && addressText(row.ships_from)}</Fact>
        <Fact label="Our tax numbers">{row.tax_ids.map(({ name, value }) => `${name}: ${value}`).join('\n')}</Fact>
    </>
);

const usesRates = (provider: Issuer['tax_provider']) => provider === 'fixed' || provider === 'fake';

/** A rate as a person types it. */
type RateDraft = Required<Omit<TaxRate, 'zero_reason'>> & { zero_reason: string };
const NEW_RATE: RateDraft = { region: '', name: '', percent: '', category: '', zero_reason: '', reverse_charge: false };
const NEW_NUMBER: TaxId = { name: '', value: '' };

const isPercent = (text: string) => /^\d{1,3}(\.\d{1,4})?$/.test(text.trim()) && Number(text) <= 100;
const isZero = ({ percent }: RateDraft) => isPercent(percent) && !Number(percent);
const isRateRight = (rate: RateDraft) => isRegion(rate.region) && !!rate.name.trim() && isPercent(rate.percent) && (!isZero(rate) || !!rate.zero_reason);
/** Rows nobody typed in are left out. */
const typedRates = (rates: RateDraft[]) => rates.filter(({ region, name, percent, category }) => [region, name, percent, category].some((text) => text.trim()));
const typedNumbers = (numbers: TaxId[]) => numbers.filter(({ name, value }) => name.trim() || value.trim());

const read = (row: Issuer) => ({
    tax_provider: row.tax_provider, default_tax_category: row.default_tax_category, ships_from: row.ships_from as BillingAddress, tax_ids: row.tax_ids,
    tax_rates: row.tax_rates.map((rate): RateDraft => ({ ...NEW_RATE, ...rate })),
});
type Draft = ReturnType<typeof read>;
/** As the server takes it. What the chosen way does not use stays as it is. */
const body = (draft: Draft, provider: Issuer['tax_provider']): Record<string, unknown> => ({
    tax_provider: draft.tax_provider,
    ...(provider && { default_tax_category: draft.default_tax_category.trim() }),
    ...(usesRates(provider) && {
        tax_rates: typedRates(draft.tax_rates).map((rate) => ({
            region: rate.region, name: rate.name.trim(), percent: rate.percent.trim(), ...(rate.category.trim() && { category: rate.category.trim() }),
            ...(isZero(rate) ? { zero_reason: rate.zero_reason } : rate.reverse_charge && { reverse_charge: true }),
        })),
    }),
    ...(provider === 'stripe' && { ships_from: addressBody(draft.ships_from) }),
    tax_ids: typedNumbers(draft.tax_ids).map(({ name, value }) => ({ name: name.trim(), value: value.trim() })),
});

export const openCompanyTax = (context: GroupContextValue | null, opened: Issuer) =>
    openBillingForm<Issuer>(context, (dialog) => <TaxForm dialog={dialog} opened={opened} />, 'lg');

function TaxForm({ dialog, opened }: { dialog: FormDialog<Issuer>; opened: Issuer }) {
    const row = IssuerModel.useOne(opened.id).data ?? opened, edit = useBillingEdit(IssuerModel);
    // Only what was typed here, so a field that someone else changed shows their value.
    const [typed, setTyped] = useState<Partial<Draft>>({});
    const set = (patch: Partial<Draft>) => setTyped((now) => ({ ...now, ...patch }));
    const now = read(row), draft: Draft = { ...now, ...typed }, provider = draft.tax_provider, stripe = provider === 'stripe';
    const changes = changedOnly(body(now, provider), body(draft, provider));
    const ready = Object.keys(changes).length > 0 && typedNumbers(draft.tax_ids).every(({ name, value }) => name.trim() && value.trim())
        && (!usesRates(provider) || typedRates(draft.tax_rates).every(isRateRight)) && (!stripe || !!draft.default_tax_category.trim());
    return (
        <WriteForm
            dialog={dialog} title="Tax" submitText="Save" done="Saved" ready={ready} write={() => edit.mutateAsync({ row, changes })}
            intro={<>Tax comes on top of the prices of {row.legal_name}, on bills that are issued from now on.</>}
        >
            <div className="form-grid">
                <Field label="Who works it out" wide>
                    {(id) => <Select id={id} value={provider} options={row.tax_provider === 'fake' ? [...WHO, TRIAL] : WHO} onChange={(value) => set({ tax_provider: value as Issuer['tax_provider'] })} />}
                </Field>
            </div>
            {stripe && <p className="field-help">First enter your head office and registrations at Stripe, and the keys under Providers.</p>}
            {usesRates(provider) && (
                <>
                    <Eyebrow>Our rates</Eyebrow>
                    <p className="field-help">Where no row fits, no tax is added.</p>
                    <Rates rates={draft.tax_rates.length ? draft.tax_rates : [NEW_RATE]} onChange={(tax_rates) => set({ tax_rates })} />
                </>
            )}
            {provider && (
                <div className="form-grid">
                    <TextField
                        label="Usual tax category" required={stripe} wide maxLength={64} value={draft.default_tax_category} onChange={(default_tax_category) => set({ default_tax_category })} placeholder={stripe ? 'txcd_10103001' : undefined}
                        help={stripe ? <>What you sell most, for lines without a category of their own. Look it up in <a className="billing-admin-link" href={CODES} target="_blank" rel="noopener noreferrer">Stripe&apos;s list</a>.</> : 'A word from your rates, for lines without a category of their own.'}
                    />
                </div>
            )}
            {stripe && (
                <>
                    <Eyebrow>Goods are sent from</Eyebrow>
                    <p className="field-help">Leave it empty when that is your head office.</p>
                    <AddressFields value={draft.ships_from} onChange={(ships_from) => set({ ships_from })} />
                </>
            )}
            <Eyebrow>Our tax numbers</Eyebrow>
            <p className="field-help">Printed on every bill. At most {MAX_NUMBERS}.</p>
            <Numbers numbers={draft.tax_ids.length ? draft.tax_ids : [NEW_NUMBER]} onChange={(tax_ids) => set({ tax_ids })} />
        </WriteForm>
    );
}

/** Rows of a list that is sent whole. */
function Rows<T>({ rows, start, max, add, name, className, heads, onChange, children }: {
    rows: T[]; start: T; max?: number; add: string; name: string; className: string; heads: string[]; onChange: (rows: T[]) => void; children: (row: T, change: (patch: Partial<T>) => void) => ReactNode;
}) {
    return (
        <div className="billing-admin-lines">
            <div className={`billing-admin-line billing-admin-line-head ${className}`} aria-hidden="true">{heads.map((head) => <span key={head}>{head}</span>)}</div>
            {rows.map((row, index) => (
                <div className={`billing-admin-line ${className}`} key={index} role="group" aria-label={`${name} ${index + 1}`}>
                    {children(row, (patch) => onChange(rows.map((found) => found === row ? { ...found, ...patch } : found)))}
                    <button type="button" className="btn-icon" aria-label={`Remove ${name.toLowerCase()} ${index + 1}`} title="Remove" onClick={() => onChange(rows.filter((found) => found !== row))}><i className="bi bi-x-lg" aria-hidden="true" /></button>
                </div>
            ))}
            {(!max || rows.length < max) && <button type="button" className="btn btn-compact" onClick={() => onChange([...rows, { ...start }])}><i className="bi bi-plus-lg" aria-hidden="true" /> {add}</button>}
        </div>
    );
}

function Rates({ rates, onChange }: { rates: RateDraft[]; onChange: (rates: RateDraft[]) => void }) {
    return (
        <Rows rows={rates} start={NEW_RATE} add="Add rate" name="Rate" className="billing-admin-rate" heads={['Where', 'Name', 'Percent', 'Only for category']} onChange={onChange}>
            {(rate, change) => {
                const badPlace = !!rate.region && !isRegion(rate.region), badPercent = !!rate.percent && !isPercent(rate.percent);
                return (
                    <>
                        <div data-label="Where"><input className={`input ${badPlace ? 'input-invalid' : ''}`} aria-label="Where" placeholder="US-TX" title="A country, or a part of one, such as US or US-TX" autoComplete="off" maxLength={6} aria-invalid={badPlace || undefined} value={rate.region} onChange={(event) => change({ region: event.target.value.toUpperCase() })} /></div>
                        <div data-label="Name"><input className="input" aria-label="Name" placeholder="Sales tax" title="As it stands on the bill" maxLength={64} value={rate.name} onChange={(event) => change({ name: event.target.value })} /></div>
                        <div data-label="Percent"><input className={`input ${badPercent ? 'input-invalid' : ''}`} aria-label="Percent" placeholder="8.25" title="From 0 to 100, with at most 4 decimals" inputMode="decimal" autoComplete="off" aria-invalid={badPercent || undefined} value={rate.percent} onChange={(event) => change({ percent: event.target.value })} /></div>
                        <div data-label="Only for category"><input className="input" aria-label="Only for category" placeholder="Everything" title="A word of your own, as on a plan or a line" maxLength={64} value={rate.category} onChange={(event) => change({ category: event.target.value })} /></div>
                        <div className="billing-admin-rate-more">
                            {isZero(rate) ? <Select aria-label="Why" placeholder="Why is it 0?" value={rate.zero_reason || null} options={ZERO} onChange={(value) => change({ zero_reason: String(value) })} />
                                : <label className="check-row"><input type="checkbox" checked={rate.reverse_charge} onChange={(event) => change({ reverse_charge: event.target.checked })} /> Businesses with a confirmed tax number pay none</label>}
                        </div>
                    </>
                );
            }}
        </Rows>
    );
}

const Numbers = ({ numbers, onChange }: { numbers: TaxId[]; onChange: (numbers: TaxId[]) => void }) => (
    <Rows rows={numbers} start={NEW_NUMBER} max={MAX_NUMBERS} add="Add number" name="Number" className="billing-admin-number" heads={['Name', 'Number']} onChange={onChange}>
        {(number, change) => (
            <>
                <div data-label="Name"><input className="input" aria-label="Name of the number" placeholder="EIN" maxLength={64} value={number.name} onChange={(event) => change({ name: event.target.value })} /></div>
                <div data-label="Number"><input className="input" aria-label="Number" placeholder="12-3456789" autoComplete="off" maxLength={64} value={number.value} onChange={(event) => change({ value: event.target.value })} /></div>
            </>
        )}
    </Rows>
);
