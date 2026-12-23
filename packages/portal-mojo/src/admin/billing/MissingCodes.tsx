// What the books cannot place: lines, plans and shipping options without an accounting code.
import { money } from '../../billing';
import { useModelList } from '../../client/runtime';
import { ModelTable, type ModelTableQueryAdapterProps } from '../../ui';
import { BooksPicker, NO_COMPANY, useBooks } from './BooksPicker';
import { openInvoice } from './InvoiceDetail';
import { BillingPlanModel, ShippingOptionModel } from './models';
import { shippingPrice } from './options';
import { LINE_KIND_LABELS, listColumns } from './parts';
import { openPlan, pricesText } from './Plans';
import { useBillingScope } from './scope';
import { openShipping } from './ShippingPage';
import type { BillingPlanRow, MissingCode, ShippingOptionRow } from './types';

const LINES = '/api/billing/accounting/missing';
/** On, and without a code. The client leaves out an empty value, so it is sent as a list. */
const WITHOUT = { is_active: true, accounting_code__in: ',' };

type Line = MissingCode & { id: number };
/** These rows have no `id` of their own. */
function LinesQuery({ params, enabled, children }: ModelTableQueryAdapterProps<Line>) {
    const query = useModelList<MissingCode>(LINES, params, { enabled });
    return children({ ...query, data: query.data && { count: query.data.count, rows: query.data.rows.map((row) => ({ ...row, id: row.line })) } });
}

const lines = listColumns<Line>([
    { key: 'number', label: 'Invoice', hideable: false, render: (row) => <span className="billing-admin-inline">{row.number}</span> },
    { key: 'description', label: 'Line', render: (row) => row.description || '—' },
    { key: 'kind', label: 'Kind', render: (row) => LINE_KIND_LABELS[row.kind] },
    { key: 'net_amount', label: 'Amount', align: 'end', render: (row) => money(row.net_amount, row.currency) },
]);
const plans = listColumns<BillingPlanRow>([
    { key: 'name', label: 'Name', sortable: true, hideable: false }, { key: 'current_prices', label: 'Price today', render: (row) => pricesText(row) || 'None' },
]);
const options = listColumns<ShippingOptionRow>([
    { key: 'name', label: 'Name', sortable: true, hideable: false }, { key: 'rule', label: 'Price', render: (row) => shippingPrice(row, row.currency) },
]);

export function MissingCodes() {
    const { context } = useBillingScope(), books = useBooks(), { issuer, mode, error } = books;
    if (books.none) return NO_COMPANY;
    const own = issuer ? { ...WITHOUT, issuer: issuer.id } : null;
    return (
        <div className="billing-admin-books">
            {error && <div className="form-alert" role="alert">{error.message}</div>}
            <div className="billing-admin-choices"><BooksPicker {...books} /></div>
            <p className="billing-admin-note">Give a plan or a shipping option its code, and its next bills have it. A bill that is issued keeps its lines as they are, so your accountant places those.</p>
            <div className="billing-admin-pair">
                <ModelTable
                    model={BillingPlanModel} title="Plans without a code" paramsMode="local" searchable={false} columns={plans} fixedParams={own} defaultSort="name" defaultParams={{ size: 5 }}
                    onRowClick={(row) => void openPlan(context, row.id)}
                />
                <ModelTable
                    model={ShippingOptionModel} title="Shipping options without a code" paramsMode="local" searchable={false} columns={options} fixedParams={own} defaultSort="name" defaultParams={{ size: 5 }}
                    onRowClick={(row) => void openShipping(context, row.id)}
                />
            </div>
            <ModelTable<Line>
                endpoint={LINES} queryAdapter={LinesQuery} title="Issued lines without a code" paramsMode="local" searchable={false} columns={lines}
                fixedParams={issuer ? { issuer: issuer.slug, mode } : null} onRowClick={(row) => void openInvoice(context, row.invoice)}
            />
        </div>
    );
}
