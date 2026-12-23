// Choosing how a bill ships, from what fits the account. The server prices it.
import { AmountInput } from '../../billing';
import { Select } from '../../ui';
import { readQuantity } from './LineEditor';
import { shippingPrice, useBillingOptions } from './options';
import { Field } from './parts';
import type { BillingAccountRef, DraftShipping, Invoice, ShippingOptionRow } from './types';

export interface ShippingDraft {
    option: Pick<ShippingOptionRow, 'slug' | 'name' | 'rule'> | null;
    /** As typed. */
    weight: string;
    amount: number | null;
}
/** Nothing chosen, or what the draft has. */
export function newShipping(now?: Invoice['shipping']): ShippingDraft {
    if (!now || !('option' in now)) return { option: null, weight: '', amount: null };
    const { option: slug, name, rule, weight = '', amount } = now as DraftShipping;
    return { option: { slug, name, rule }, weight, amount: rule === 'quoted' ? amount : null };
}

/** As the server takes it, or null while something is missing. */
export function shippingBody({ option, weight, amount }: ShippingDraft): Record<string, unknown> | null {
    if (!option) return null;
    if (option.rule === 'weight') return readQuantity(weight) == null ? null : { option: option.slug, weight: readQuantity(weight) };
    if (option.rule === 'quoted') return amount == null ? null : { option: option.slug, amount };
    return { option: option.slug };
}

export function ShippingFields({ account, value, onChange }: { account: BillingAccountRef; value: ShippingDraft; onChange: (value: ShippingDraft) => void }) {
    const { currency } = account, { option } = value;
    const { data, error } = useBillingOptions(account.id);
    const offered = data?.shipping_options ?? [];
    // A draft can have one that is no longer offered.
    const kept = option && !offered.some(({ slug }) => slug === option.slug) ? [{ value: option.slug, label: option.name }] : [];
    const options = [{ value: '', label: 'No shipping' }, ...kept, ...offered.map((row) => ({ value: row.slug, label: row.name, description: shippingPrice(row, currency) }))];
    return (
        <div className="form-grid">
            <Field label="Shipping" help={data && !offered.length ? 'No shipping option fits this customer.' : undefined}>
                {(id) => (
                    <>
                        <Select id={id} value={option?.slug ?? ''} options={options} disabled={!data} onChange={(slug) => onChange({ ...newShipping(), option: offered.find((row) => row.slug === slug) ?? null })} />
                        {error && <span className="field-error" role="alert">{error.message}</span>}
                    </>
                )}
            </Field>
            {option?.rule === 'weight' && (
                <Field label="Weight" required>{(id) => <input id={id} className="input" inputMode="decimal" autoComplete="off" value={value.weight} onChange={(event) => onChange({ ...value, weight: event.target.value })} />}</Field>
            )}
            {option?.rule === 'quoted' && (
                <Field label={`Shipping price (${currency})`} required>{(id) => <AmountInput id={id} currency={currency} value={value.amount} onChange={(amount) => onChange({ ...value, amount })} />}</Field>
            )}
        </div>
    );
}
