import { useCan } from '../../client/runtime';
import { BillingTabs } from './BillingTabs';
import { DisputeList } from './Disputes';
import { PaymentAttemptModel, PaymentModel, PayoutModel } from './models';
import { openPaymentForm } from './PaymentForms';
import { AttemptList, PaymentList } from './PaymentLists';
import { BillingPage } from './parts';
import { PayoutList } from './Payouts';
import { RefundList } from './Refunds';
import { useBillingScope } from './scope';

export function PaymentsPage() {
    const scope = useBillingScope(), canRecord = useCan(PaymentModel.permissions.manage!).can && scope.ready;
    return (
        <BillingPage
            title="Payments"
            action={canRecord && (
                <div className="billing-admin-buttons">
                    <button type="button" className="btn" onClick={() => void openPaymentForm(scope.context, { goodwill: true })}>Give credit</button>
                    <button type="button" className="btn btn-primary" onClick={() => void openPaymentForm(scope.context)}>Record a payment</button>
                </div>
            )}
        >
            <BillingTabs
                label="Payments"
                tabs={[
                    { key: 'received', label: 'Received', render: () => <PaymentList /> },
                    { key: 'online', label: 'Online tries', permissions: PaymentAttemptModel.permissions.view, render: () => <AttemptList /> },
                    { key: 'refunds', label: 'Refunds', render: () => <RefundList /> },
                    { key: 'disputes', label: 'Disputes and returns', render: () => <DisputeList /> },
                    // A payout is of the whole company.
                    ...(scope.ready && scope.group == null ? [{ key: 'payouts', label: 'Payouts', permissions: PayoutModel.permissions.view, render: () => <PayoutList /> }] : []),
                ]}
            />
        </BillingPage>
    );
}
