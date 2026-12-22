import { CollectionSelect } from '../../ui';
import { IssuerModel } from './models';
import { Field } from './parts';
import type { IssuerRow } from './types';

export type IssuerChoice = Pick<IssuerRow, 'id' | 'slug' | 'legal_name'>;

/** Chooses the company that sends the bills, by name. The server wants its `slug`. */
export function IssuerPicker({ value, onChange, help }: { value: IssuerChoice | null; onChange: (issuer: IssuerChoice | null) => void; help?: string }) {
    return (
        <div className="billing-admin-block">
            <CollectionSelect<IssuerRow>
                model={IssuerModel} valueField="slug" labelField="legal_name" label="Company" required placeholder="Search by name" help={help}
                value={value} defaultParams={{ is_active: true, sort: 'legal_name' }} onChange={(_, row) => onChange(row ?? null)}
            />
        </div>
    );
}

/** The names of the companies, because a list holds only their number. */
export function useIssuerNames(): (id: number) => string {
    const names = new Map(IssuerModel.useList({ size: 100 }).data?.rows.map((row) => [row.id, row.legal_name]));
    return (id) => names.get(id) ?? `Company ${id}`;
}

/** Three letters, or not a currency yet: amounts wait for it. */
export const isCurrency = (code: string): boolean => /^[A-Z]{3}$/.test(code);

export function CurrencyField({ value, onChange, help, required = true }: { value: string; onChange: (code: string) => void; help?: string; required?: boolean }) {
    return (
        <Field label="Currency" required={required} help={help ?? 'Three letters, such as USD'}>
            {(id) => <input id={id} className="input" autoComplete="off" maxLength={3} value={value} onChange={(event) => onChange(event.target.value.toUpperCase())} />}
        </Field>
    );
}
