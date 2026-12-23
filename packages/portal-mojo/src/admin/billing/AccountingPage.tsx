import { BillingTabs } from './BillingTabs';
import { AccountingConnections } from './AccountingConnections';
import { AccountingDocuments } from './AccountingDocuments';
import { MissingCodes } from './MissingCodes';
import { AccountingLinkModel, TaxRecordModel } from './models';
import { BillingPage } from './parts';
import { Spreadsheet } from './Spreadsheet';
import { TaxRecords } from './TaxRecords';

const { view } = AccountingLinkModel.permissions;

export function AccountingPage() {
    return (
        <BillingPage title="Accounting">
            <BillingTabs
                label="Accounting"
                tabs={[
                    { key: 'connection', label: 'Connection', render: () => <AccountingConnections /> },
                    { key: 'documents', label: 'Documents', permissions: view, render: () => <AccountingDocuments /> },
                    { key: 'codes', label: 'Missing codes', permissions: view, render: () => <MissingCodes /> },
                    { key: 'spreadsheet', label: 'Spreadsheet', permissions: view, render: () => <Spreadsheet /> },
                    { key: 'tax', label: 'Tax records', permissions: TaxRecordModel.permissions.view, render: () => <TaxRecords /> },
                ]}
            />
        </BillingPage>
    );
}
