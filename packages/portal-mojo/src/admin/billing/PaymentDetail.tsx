import { money } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DetailView, FlatRow, fmt } from '../../ui';
import { PaymentModel } from './models';
import { METHOD_LABELS, RecordPending, TEST_CHIP, customerName, statusChip } from './parts';
import { openBilling } from './scope';

export const openPayment = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <PaymentDetail id={id} close={() => close(null)} />);

function PaymentDetail({ id, close }: { id: number; close: () => void }) {
    const { data: row, error } = PaymentModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    return (
        <DetailView
            title={money(row.amount, row.currency)} subtitle={customerName(row)} icon="bi-cash-coin" onClose={close}
            chips={[statusChip('payment', row.state), ...(row.account.mode === 'test' ? [TEST_CHIP] : [])]}
            sections={[{
                key: 'payment', label: 'Payment', icon: 'bi-cash-coin',
                render: () => (
                    <div className="detail-section">
                        <FlatRow label="How it was paid">{METHOD_LABELS[row.method_kind]}</FlatRow>
                        <FlatRow label="Received on">{fmt.date(row.received_on)}</FlatRow>
                        <FlatRow label="Still unused">{money(row.unused_amount, row.currency)}</FlatRow>
                    </div>
                ),
            }]}
        />
    );
}
