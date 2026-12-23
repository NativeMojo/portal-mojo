import type { BillingAddress } from '../../billing';
import { AddressField } from '../../ui';
import { Field } from './parts';

const FOUND = { address1: 'line1', address2: 'line2', city: 'city', state_code: 'region', postal_code: 'postal_code', country_code: 'country' };

/** The server replaces an address as a whole, so send all of it. */
export const addressBody = (address: BillingAddress): BillingAddress =>
    Object.fromEntries(Object.entries(address).map(([part, value]) => [part, value?.trim()]).filter(([, value]) => value));

export function AddressFields({ value, onChange }: { value: BillingAddress; onChange: (value: BillingAddress) => void }) {
    const part = (name: keyof BillingAddress, label: string) => (
        <Field label={label}>
            {(id) => <input id={id} className="input" autoComplete="off" value={value[name] ?? ''} onChange={(event) => onChange({ ...value, [name]: event.target.value })} />}
        </Field>
    );
    return (
        <div className="form-grid">
            <Field label="Address" wide>
                {(id) => (
                    <AddressField
                        id={id} value={value.line1 ?? ''} country={value.country || 'US'} fields={FOUND}
                        onCommit={(line1) => onChange({ ...value, line1 })} onPatch={(found) => onChange({ ...value, ...found } as BillingAddress)}
                    />
                )}
            </Field>
            {part('line2', 'Apartment, suite or floor')}
            {part('city', 'City')}
            {part('region', 'State or region')}
            {part('postal_code', 'Postal code')}
            <Field label="Country" help="Two letters, such as US">
                {(id) => <input id={id} className="input" autoComplete="off" maxLength={2} value={value.country ?? ''} onChange={(event) => onChange({ ...value, country: event.target.value.toUpperCase() })} />}
            </Field>
        </div>
    );
}
