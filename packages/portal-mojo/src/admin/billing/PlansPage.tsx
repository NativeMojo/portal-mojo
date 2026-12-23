import { BillingTabs } from './BillingTabs';
import { DiscountList } from './Discounts';
import { BillingPlanModel } from './models';
import { BillingPage } from './parts';
import { PlanList } from './Plans';
import { useBillingScope } from './scope';
import { WaitingCharges } from './WaitingCharges';

export function PlansPage() {
    const { group, ready } = useBillingScope();
    return (
        <BillingPage title="Plans and discounts">
            <BillingTabs label="Plans and discounts" tabs={[
                // Plans are for every business at once.
                ...(ready && group == null ? [{ key: 'plans', label: 'Plans', permissions: BillingPlanModel.permissions.view, render: () => <PlanList /> }] : []),
                { key: 'discounts', label: 'Discounts', render: () => <DiscountList /> },
                { key: 'charges', label: 'Waiting charges', render: () => <WaitingCharges /> },
            ]} />
        </BillingPage>
    );
}
