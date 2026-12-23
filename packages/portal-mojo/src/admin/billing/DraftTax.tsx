import { useCan } from '../../client/runtime';
import { StatusPanel } from '../../ui';
import { openAccount } from './AccountDetail';
import { openSetShipping } from './InvoiceActions';
import { InvoiceModel } from './models';
import { addressText } from './parts';
import { useBillingScope } from './scope';
import { TAX_PROBLEMS, isPlaceProblem } from './tax';
import { TryAgain } from './TryAgain';
import type { Invoice } from './types';

/** The server refuses to issue such a draft until its tax is worked out. */
export const isTaxStuck = ({ tax_status }: Pick<Invoice, 'tax_status'>): boolean => tax_status === 'waiting' || tax_status === 'held';
/** The total of such a draft can still change. */
export const isTaxOpen = (row: Pick<Invoice, 'tax_status'>): boolean => row.tax_status === 'needed' || isTaxStuck(row);

/** What is still to do about the tax of a draft. */
export function DraftTax({ row }: { row: Invoice }) {
    const { context } = useBillingScope(), { can } = useCan(InvoiceModel.actions.calculate_tax!.permissions!);
    const again = <TryAgain model={InvoiceModel} action="calculate_tax" id={row.id} said={(now) => now.tax_warning ? 'There is still no tax there' : 'The tax is worked out'} />;
    if (row.tax_status === 'needed') return <StatusPanel tone="info" state="Tax" headline="The tax is not worked out yet" meta="It is done when you issue the bill, or now." actions={can && again} />;
    if (row.tax_status === 'ready' && row.tax_warning) return <StatusPanel tone="warning" state="Tax" headline="Part of this bill has no tax, because of where it goes" meta="Must you register there? After you did, try again." actions={can && again} />;
    if (!isTaxStuck(row) || !row.tax_problem) return null;
    const place = isPlaceProblem(row.tax_problem), goesTo = place && addressText(row.ship_to).replace(/\n/g, ', ');
    return (
        <StatusPanel
            tone="warning" state="Tax" headline={row.tax_status === 'waiting' ? 'Waits for its tax' : 'The tax needs a correction'}
            meta={<>{TAX_PROBLEMS[row.tax_problem]}{goesTo && <><br />This bill goes to {goesTo}.</>}</>}
            actions={can && (
                <>
                    {goesTo && <button type="button" className="btn btn-compact" onClick={() => void openSetShipping(context, row)}>Change shipping</button>}
                    {(place || row.tax_problem === 'tax_number_invalid') && <button type="button" className="btn btn-compact" onClick={() => void openAccount(context, row.account.id)}>Open customer</button>}
                    {again}
                </>
            )}
        />
    );
}
