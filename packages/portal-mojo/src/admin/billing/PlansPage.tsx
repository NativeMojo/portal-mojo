import { BillingTabs } from './BillingTabs';
import { DiscountList } from './Discounts';
import { BillingPage } from './parts';
import { WaitingCharges } from './WaitingCharges';

export function PlansPage() {
    return (
        <BillingPage title="Plans and discounts">
            <BillingTabs label="Plans and discounts" tabs={[
                { key: 'discounts', label: 'Discounts', render: () => <DiscountList /> },
                { key: 'charges', label: 'Waiting charges', render: () => <WaitingCharges /> },
            ]} />
        </BillingPage>
    );
}
