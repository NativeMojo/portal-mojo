// Choosing how a bill ships. The server prices it.
import { AmountInput } from '../../billing';
import { useCan } from '../../client/runtime';
import { CollectionSelect } from '../../ui';
import { ShippingOptionModel } from './models';
import { Field } from './parts';
import { readQuantity } from './LineEditor';
import { useBillingScope } from './scope';
import type { DraftShipping, Invoice, ShippingOptionRow } from './types';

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

/** The list of shipping options is for the whole business, so one customer's portal has no picker. */
export function useShippingPicker(): boolean {
    const { can } = useCan(ShippingOptionModel.permissions.view!);
    return can && useBillingScope().group == null;
}

/** As the server takes it, or null while something is missing. */
export function shippingBody({ option, weight, amount }: ShippingDraft): Record<string, unknown> | null {
    if (!option) return null;
    if (option.rule === 'weight') return readQuantity(weight) == null ? null : { option: option.slug, weight: readQuantity(weight) };
    if (option.rule === 'quoted') return amount == null ? null : { option: option.slug, amount };
    return { option: option.slug };
}

export function ShippingFields({ issuer, currency, value, onChange }: { issuer: number; currency: string; value: ShippingDraft; onChange: (value: ShippingDraft) => void }) {
    const { option } = value;
    return (
        <div className="form-grid">
            <div className="col-6 billing-admin-half">
                <CollectionSelect<ShippingOptionRow>
                    model={ShippingOptionModel} valueField="slug" label="Shipping" placeholder="No shipping" value={option}
                    defaultParams={{ issuer, currency, is_active: true, sort: 'name' }}
                    onChange={(_, row) => onChange({ ...newShipping(), option: row ?? null })}
                />
            </div>
            {option?.rule === 'weight' && (
                <Field label="Weight" required>{(id) => <input id={id} className="input" inputMode="decimal" autoComplete="off" value={value.weight} onChange={(event) => onChange({ ...value, weight: event.target.value })} />}</Field>
            )}
            {option?.rule === 'quoted' && (
                <Field label={`Shipping price (${currency})`} required>{(id) => <AmountInput id={id} currency={currency} value={value.amount} onChange={(amount) => onChange({ ...value, amount })} />}</Field>
            )}
        </div>
    );
}
