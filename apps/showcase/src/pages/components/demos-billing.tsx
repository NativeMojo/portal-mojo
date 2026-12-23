// The billing pages of a customer (#14843) on real routes under /my-billing, because
// /billing belongs to the staff pages. The operator sees a bill of their own and the
// example accounts of Acme Corp.
import { Navigate, Route, Routes } from 'react-router-dom';
import { armMockPayment, armMockReauth } from 'portal-mojo/client';
import { IssuerModel } from 'portal-mojo/admin/billing';
import { BillingPages, useBillingEdit, type BillingSectionDef, type MyPaymentStatus } from 'portal-mojo/billing';
import { toast } from 'portal-mojo/ui';
import { useDemoStepUp } from './demo-step-up';

const RESULTS: { result: MyPaymentStatus; label: string }[] = [
    { result: 'cleared', label: 'Paid' }, { result: 'pending', label: 'On its way' }, { result: 'awaiting_transfer', label: 'Bank transfer' }, { result: 'failed', label: 'Failed' },
    { result: 'canceled', label: 'Not paid' }, { result: 'returned', label: 'Taken back' }, { result: 'waiting', label: 'No answer' },
];
/** Who sends the bills of Acme Corp. */
const COMPANY = 1;
const LOGINS = [{ action: 'save_method', label: 'Add' }, { action: 'autopay', label: 'Turn on' }];

/** A tab that belongs to the project. */
const EXTRA: BillingSectionDef[] = [{
    key: 'locations', label: 'Locations', icon: 'bi-geo-alt',
    render: ({ account }) => (
        <div className="panel panel-pad">
            <h3 className="panel-title">Locations of {account.name}</h3>
            <p className="dim">The project adds this tab with <code>extraSections</code>, and shows here what it wants for the chosen account.</p>
        </div>
    ),
}];

function Controls() {
    const { data: company } = IssuerModel.useOne(COMPANY), edit = useBillingEdit(IssuerModel);
    return (
        <details className="panel panel-pad demo-controls">
            <summary>Demo controls · mock data</summary>
            <p>How the next payment ends. Used once. Pay a bill of Acme Corp and pick “Card or bank account” to see it checked first.</p>
            <div className="flex flex-wrap gap-2">
                {RESULTS.map(({ result, label }) => <button key={result} type="button" className="btn btn-compact" onClick={() => { armMockPayment(result); toast.info(`The next payment: ${label.toLowerCase()}`); }}>{label}</button>)}
            </div>
            <p>Ask for a login (440) at the next click on this button of Payment methods. The password is <code>mojo</code>.</p>
            <div className="flex flex-wrap gap-2">
                {LOGINS.map(({ action, label }) => <button key={action} type="button" className="btn btn-compact" onClick={() => { armMockReauth('POST', `/api/billing/my/${action}`); toast.info(`“${label}” asks for a login`); }}>{label}</button>)}
            </div>
            <label className="check-row mt-3">
                <input
                    type="checkbox" checked={company?.customer_can_cancel ?? false} disabled={!company || edit.isPending}
                    onChange={(event) => edit.mutate({ row: company!, changes: { customer_can_cancel: event.target.checked } }, { onError: (error) => { toast.error(error.message); } })}
                />
                Customers may cancel their plans. A new business has this off.
            </label>
        </details>
    );
}

export function BillingDemo() {
    useDemoStepUp();
    return (
        <>
            <Controls />
            <Routes>
                <Route path="/my-billing/*" element={<BillingPages basePath="/my-billing" extraSections={EXTRA} />} />
                <Route path="*" element={<Navigate to="/my-billing" replace />} />
            </Routes>
        </>
    );
}
