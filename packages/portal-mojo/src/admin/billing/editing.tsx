// What the forms of companies, shipping options and providers share.
import type { ReactNode } from 'react';
import { useBillingEdit, type BillingModel, type Revised } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { Field } from './parts';
import { WriteForm, openBillingForm, type FormDialog } from './WriteForm';

/** Only what a person changed, so an edit never puts back what someone else changed in the meantime. */
export const changedOnly = (before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(after).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(before[name])));

/** `Ground, 3 days` as `ground-3-days`: a first suggestion. */
export const shortName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);

/** A whole number, null when it is empty, or undefined when it is none. */
export const readWhole = (text: string): number | null | undefined => !text.trim() ? null : /^\d{1,4}$/.test(text.trim()) ? Number(text) : undefined;

interface TextFieldProps {
    label: string;
    value: string;
    onChange: (value: string) => void;
    maxLength?: number;
    /** More than one line. */
    rows?: number;
    required?: boolean;
    help?: ReactNode;
    wide?: boolean;
    placeholder?: string;
    /** What is wrong with it, or nothing. */
    wrong?: string | false;
}

export function TextField({ label, value, onChange, maxLength, rows, required, help, wide = rows != null, placeholder, wrong }: TextFieldProps) {
    const input = {
        className: `input ${wrong ? 'input-invalid' : ''}`, 'aria-invalid': !!wrong || undefined, maxLength, value, placeholder,
        onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    };
    return (
        <Field label={label} required={required} help={help} wide={wide}>
            {(id) => (
                <>
                    {rows ? <textarea id={id} rows={rows} {...input} /> : <input id={id} autoComplete="off" {...input} />}
                    {wrong && <span className="field-error">{wrong}</span>}
                </>
            )}
        </Field>
    );
}

/** The same field on a plan, a shipping option and a line of a bill. */
export const CodeField = ({ value, onChange, help }: Pick<TextFieldProps, 'value' | 'onChange' | 'help'>) =>
    <TextField label="Accounting code" maxLength={64} value={value} onChange={onChange} help={help} />;

export function WholeField({ label, value, onChange, required, help }: TextFieldProps) {
    const wrong = readWhole(value) === undefined;
    return (
        <Field label={label} required={required} help={help}>
            {(id) => (
                <>
                    <input id={id} className={`input ${wrong ? 'input-invalid' : ''}`} inputMode="numeric" autoComplete="off" aria-invalid={wrong || undefined} value={value} onChange={(event) => onChange(event.target.value)} />
                    {wrong && <span className="field-error">A whole number of days</span>}
                </>
            )}
        </Field>
    );
}

interface Switched extends Revised { is_active: boolean }
/** What each of the two does, as a sentence. */
export interface SwitchWords { name: string; off: string; on: string }

/** Switches a record off, or on again. */
export const openSwitch = <Row extends { id: number }, Full extends Switched>(context: GroupContextValue | null, model: BillingModel<Row, Full>, opened: Full, words: SwitchWords) =>
    openBillingForm<Full>(context, (dialog) => <SwitchForm dialog={dialog} model={model} opened={opened} words={words} />, 'sm');

function SwitchForm<Row extends { id: number }, Full extends Switched>({ dialog, model, opened, words: { name, off, on } }: { dialog: FormDialog<Full>; model: BillingModel<Row, Full>; opened: Full; words: SwitchWords }) {
    const row = model.useOne(opened.id).data ?? opened;
    const { mutateAsync } = useBillingEdit(model);
    // What was asked for, also when the record changes in the meantime.
    const is_active = !opened.is_active, text = is_active ? 'Switch on' : 'Switch off';
    return <WriteForm dialog={dialog} title={`${text} ${name}?`} submitText={text} danger={!is_active} done={is_active ? 'Switched on' : 'Switched off'} write={() => mutateAsync({ row, changes: { is_active } })} intro={is_active ? on : off} />;
}
