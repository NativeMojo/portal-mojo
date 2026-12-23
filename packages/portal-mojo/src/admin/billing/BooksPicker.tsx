// Whose books: a company, and its real or its test accounts.
import { useState } from 'react';
import { Select } from '../../ui';
import { IssuerModel } from './models';
import { Field } from './parts';
import type { IssuerRow } from './types';

export interface BooksChoice {
    /** Missing while the companies load, or when there is none. */
    issuer?: IssuerRow;
    mode: 'live' | 'test';
    error: Error | null;
    set: (choice: { slug?: string; mode?: 'live' | 'test' }) => void;
    issuers: IssuerRow[];
    /** There is no company at all. */
    none: boolean;
}

/** Starts with the first company that is on. One that is off still has its books. */
export function useBooks(): BooksChoice {
    const { data, error } = IssuerModel.useList({ size: 100, sort: 'legal_name' });
    const [{ slug, mode }, setChoice] = useState<{ slug?: string; mode: 'live' | 'test' }>({ mode: 'live' });
    const issuers = data?.rows ?? [];
    return {
        issuer: issuers.find((row) => row.slug === slug) ?? issuers.find((row) => row.is_active) ?? issuers[0], mode, error, issuers, none: !!data && !issuers.length,
        set: (choice) => setChoice({ slug, mode, ...choice }),
    };
}

export const NO_COMPANY = <p className="billing-admin-note">There is no company yet. Add one at Setup.</p>;

/** The two choices. They stand in a `billing-admin-choices`. */
export function BooksPicker({ issuer, mode, issuers, set }: BooksChoice) {
    return (
        <>
            <Field label="Company">
                {(id) => <Select id={id} value={issuer?.slug ?? null} options={issuers.map((row) => ({ value: row.slug, label: row.legal_name + (row.is_active ? '' : ' (off)') }))} onChange={(slug) => set({ slug: String(slug) })} />}
            </Field>
            <Field label="Accounts">
                {(id) => <Select id={id} value={mode} options={[{ value: 'live', label: 'Real customers' }, { value: 'test', label: 'Test accounts' }]} onChange={(value) => set({ mode: value as 'live' | 'test' })} />}
            </Field>
        </>
    );
}
