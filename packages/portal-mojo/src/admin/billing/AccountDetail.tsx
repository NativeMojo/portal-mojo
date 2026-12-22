import { money } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { DetailView, FlatRow } from '../../ui';
import { BillingAccountModel } from './models';
import { RecordPending, TEST_CHIP } from './parts';
import { openBilling } from './scope';

export const openAccount = (context: GroupContextValue | null, id: number) =>
    openBilling<null>(context, (close) => <AccountDetail id={id} close={() => close(null)} />);

function AccountDetail({ id, close }: { id: number; close: () => void }) {
    const { data: row, error } = BillingAccountModel.useOne(id);
    if (!row) return <RecordPending error={error} close={close} />;
    return (
        <DetailView
            title={row.name} subtitle={row.email} icon="bi-person-vcard" onClose={close} chips={row.mode === 'test' ? [TEST_CHIP] : []}
            sections={[{
                key: 'account', label: 'Account', icon: 'bi-person-vcard',
                render: () => (
                    <div className="detail-section">
                        <FlatRow label="Billed by">{row.issuer.legal_name}</FlatRow>
                        <FlatRow label="Currency">{row.currency}</FlatRow>
                        <FlatRow label="Credit">{money(row.credit_amount, row.currency)}</FlatRow>
                    </div>
                ),
            }]}
        />
    );
}
