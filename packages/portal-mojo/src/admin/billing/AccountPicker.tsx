import { money } from '../../billing';
import { CollectionSelect } from '../../ui';
import { BillingAccountModel } from './models';
import { useBillingScope } from './scope';
import type { BillingAccountRef, BillingAccountRow } from './types';

type Named = BillingAccountRow & { label?: string };
// A customer can have one account for each currency, and a test one.
const named = (row: Named): Named => ({ ...row, label: [row.name, row.currency, row.mode === 'test' && 'Test'].filter(Boolean).join(' · ') });

/** Chooses a customer's account by name. */
export function AccountPicker({ value, onChange }: { value: BillingAccountRef | null; onChange: (account: BillingAccountRef | null) => void }) {
    const params = useBillingScope().params({ sort: 'name' });
    return (
        <div className="billing-admin-block">
            <CollectionSelect<Named>
                model={BillingAccountModel} sanitizeRow={named} labelField="label" label="Customer" required placeholder="Search by name"
                value={value?.id ?? null} defaultParams={params ?? undefined} disabled={!params} onChange={(_, row) => onChange(row ?? null)}
            />
            {value && <AccountLine account={value} />}
        </div>
    );
}

/** The account's facts that matter for a bill or a payment. */
export function AccountLine({ account }: { account: BillingAccountRef }) {
    return (
        <span className="field-help">
            {[account.currency, account.mode === 'test' && 'test account, no real money', account.credit_amount > 0 && `${money(account.credit_amount, account.currency)} credit`, account.email].filter(Boolean).join(' · ')}
        </span>
    );
}
