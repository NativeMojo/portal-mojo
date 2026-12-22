import { BillingTabs } from './BillingTabs';
import { Companies } from './Companies';
import { BillingPage } from './parts';
import { Providers } from './Providers';
import { Webhooks } from './Webhooks';

export function SetupPage() {
    return (
        <BillingPage title="Setup">
            <BillingTabs label="Setup" tabs={[
                { key: 'companies', label: 'Companies', render: () => <Companies /> },
                { key: 'providers', label: 'Payment providers', render: () => <Providers /> },
                { key: 'webhooks', label: 'Webhooks received', render: () => <Webhooks /> },
            ]} />
        </BillingPage>
    );
}
