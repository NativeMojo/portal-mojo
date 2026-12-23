// A discount as a person types it, on one bill or on an account.
import { AmountInput, type LineKind } from '../../billing';
import { Select } from '../../ui';
import { Field, ReasonField } from './parts';

export interface DiscountDraft {
    name: string;
    kind: 'percent' | 'fixed';
    /** As typed: `12.5` is 12.5%. */
    percent: string;
    fixed_amount: number | null;
    /** Comma separated. Empty: items and plans. */
    covers: string;
    reason: string;
}
export const newDiscount = (): DiscountDraft => ({ name: '', kind: 'percent', percent: '', fixed_amount: null, covers: '', reason: '' });

const KINDS = [{ value: 'percent', label: 'Percent' }, { value: 'fixed', label: 'Amount' }];
const COVERS = [
    { value: '', label: 'Items and plans' }, { value: 'item', label: 'Items' }, { value: 'subscription', label: 'Plans' }, { value: 'charge', label: 'Charges' },
    { value: 'item,subscription,charge', label: 'Everything but shipping' }, { value: 'shipping', label: 'Shipping' },
];

/** Hundredths of a percent, from 1 to 10000, or null. */
export function readPercent(text: string): number | null {
    const bps = /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(text.trim()) ? Math.round(Number(text) * 100) : 0;
    return bps >= 1 && bps <= 10_000 ? bps : null;
}

/** The discount as the server takes it, or null while it is not finished. */
export function discountBody(draft: DiscountDraft): Record<string, unknown> | null {
    const { name, kind, percent, fixed_amount, covers, reason } = draft;
    const size = kind === 'percent' ? { percent_bps: readPercent(percent) } : { fixed_amount: fixed_amount || null };
    if (!name.trim() || !reason.trim() || Object.values(size)[0] == null) return null;
    return { name: name.trim(), reason: reason.trim(), ...size, ...(covers ? { covers: covers.split(',') as LineKind[] } : {}) };
}

/** `percentOnly`: for one subscription, which takes nothing else. */
export function DiscountFields({ value, currency, onChange, percentOnly }: { value: DiscountDraft; currency: string; onChange: (value: DiscountDraft) => void; percentOnly?: boolean }) {
    const set = (patch: Partial<DiscountDraft>) => onChange({ ...value, ...patch });
    const wrong = value.kind === 'percent' && value.percent !== '' && readPercent(value.percent) == null;
    return (
        <div className="form-grid">
            <Field label="Name" required>{(id) => <input id={id} className="input" maxLength={128} value={value.name} onChange={(event) => set({ name: event.target.value })} />}</Field>
            {!percentOnly && (
                <>
                    <Field label="Applies to" help="Shipping is only discounted when you choose it.">
                        {(id) => <Select id={id} value={value.covers} options={COVERS} onChange={(covers) => set({ covers: String(covers) })} />}
                    </Field>
                    <Field label="Type">{(id) => <Select id={id} value={value.kind} options={KINDS} onChange={(kind) => set({ kind: kind as DiscountDraft['kind'] })} />}</Field>
                </>
            )}
            {value.kind === 'percent' ? (
                <Field label="Percent" required>
                    {(id) => (
                        <>
                            <input id={id} className={`input ${wrong ? 'input-invalid' : ''}`} inputMode="decimal" autoComplete="off" placeholder="10" aria-invalid={wrong || undefined} value={value.percent} onChange={(event) => set({ percent: event.target.value })} />
                            {wrong && <span className="field-error">From 0.01 to 100, with at most 2 decimals</span>}
                        </>
                    )}
                </Field>
            ) : (
                <Field label={`Amount (${currency})`} required>{(id) => <AmountInput id={id} currency={currency} value={value.fixed_amount} onChange={(fixed_amount) => set({ fixed_amount })} />}</Field>
            )}
            <ReasonField value={value.reason} onChange={(reason) => set({ reason })} />
        </div>
    );
}
