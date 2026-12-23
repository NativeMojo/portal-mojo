// An amount that a person types in dollars and cents, and that a form keeps in
// the currency's smallest unit, as every `*_amount` of billing.
import { useId, useState, type ComponentProps } from 'react';
import { currencyDecimals } from './money';

export interface AmountInputProps extends Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'type'> {
    /** In the smallest unit, or null when it is empty. */
    value: number | null;
    currency: string;
    /**
     * `error` is not null when what was typed is no amount. `value` is null then
     * too, so do not send the form: an empty amount can mean "all of it".
     */
    onChange: (value: number | null, error: string | null) => void;
}

const written = (value: number | null, decimals: number) => value == null ? '' : (value / 10 ** decimals).toFixed(decimals);

/** Text to smallest units, digit by digit: nothing is rounded. */
function read(text: string, currency: string): { value: number | null; error: string | null } {
    if (!text.trim()) return { value: null, error: null };
    const decimals = currencyDecimals(currency);
    const [, whole = '', part = ''] = /^(\d*)(?:\.(\d*))?$/.exec(text.trim()) ?? [];
    const value = Number(whole + part.padEnd(decimals, '0'));
    if (!(whole || part) || !Number.isSafeInteger(value)) return { value: null, error: `Type an amount, such as ${written(1250, decimals)}` };
    if (part.length > decimals) return { value: null, error: decimals ? `${currency} has at most ${decimals} decimals` : `${currency} has no decimals` };
    return { value, error: null };
}

/** `12.5` is 1250 in USD, and yen takes no decimals. Too many are an error. */
export function AmountInput({ value, currency, onChange, className, ...input }: AmountInputProps) {
    // What was typed stays on screen for as long as it is the form's value.
    const [text, setText] = useState('');
    const typed = read(text, currency), errorId = useId();
    const error = typed.value === value ? typed.error : null;
    const described = [input['aria-describedby'], error && errorId].filter(Boolean).join(' ');
    return (
        <>
            <input
                inputMode="decimal" autoComplete="off" placeholder={written(0, currencyDecimals(currency))} {...input}
                type="text" className={['input', (error || input['aria-invalid']) && 'input-invalid', className].filter(Boolean).join(' ')}
                aria-invalid={error ? true : input['aria-invalid']} aria-describedby={described || undefined}
                value={typed.value === value ? text : written(value, currencyDecimals(currency))}
                onChange={(event) => {
                    const next = read(event.target.value, currency);
                    setText(event.target.value);
                    onChange(next.value, next.error);
                }}
            />
            {error && <span id={errorId} className="field-error">{error}</span>}
        </>
    );
}
