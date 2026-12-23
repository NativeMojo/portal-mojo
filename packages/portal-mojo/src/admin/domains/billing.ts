import { createElement, type ComponentType, type ReactNode } from 'react';
import { namedPage } from './lazy-page';
import { AdminLazyPage, type AdminSection } from '../core';
import type { PermSpec } from '../../client/runtime';
import {
    AccountingConnectionModel, ApprovalModel, BillingAccountModel, DiscountModel, InvoiceModel, IssuerModel, PaymentModel, ShippingOptionModel, SubscriptionModel,
} from '../billing/models';
import { BillingBasePath } from '../billing/scope';

interface BillingPage {
    path: string;
    label: string;
    icon: string;
    permissions: PermSpec;
    /** Also for one business, inside its own portal. */
    portal: boolean;
    load: () => Promise<{ default: ComponentType }>;
}

const PAGES: BillingPage[] = [
    { path: '', label: 'Overview', icon: 'bi-speedometer2', portal: true, permissions: InvoiceModel.permissions.view!, load: () => import('../billing/OverviewPage').then(namedPage('OverviewPage')) },
    { path: 'invoices', label: 'Invoices', icon: 'bi-receipt', portal: true, permissions: InvoiceModel.permissions.view!, load: () => import('../billing/InvoicesPage').then(namedPage('InvoicesPage')) },
    { path: 'accounts', label: 'Accounts', icon: 'bi-person-vcard', portal: true, permissions: BillingAccountModel.permissions.view!, load: () => import('../billing/AccountsPage').then(namedPage('AccountsPage')) },
    { path: 'payments', label: 'Payments', icon: 'bi-cash-coin', portal: true, permissions: PaymentModel.permissions.view!, load: () => import('../billing/PaymentsPage').then(namedPage('PaymentsPage')) },
    { path: 'approvals', label: 'Approvals', icon: 'bi-person-check', portal: true, permissions: ApprovalModel.permissions.view!, load: () => import('../billing/ApprovalsPage').then(namedPage('ApprovalsPage')) },
    { path: 'subscriptions', label: 'Subscriptions', icon: 'bi-arrow-repeat', portal: true, permissions: SubscriptionModel.permissions.view!, load: () => import('../billing/SubscriptionsPage').then(namedPage('SubscriptionsPage')) },
    { path: 'plans', label: 'Plans and discounts', icon: 'bi-tags', portal: true, permissions: DiscountModel.permissions.view!, load: () => import('../billing/PlansPage').then(namedPage('PlansPage')) },
    { path: 'shipping', label: 'Shipping', icon: 'bi-truck', portal: false, permissions: ShippingOptionModel.permissions.view!, load: () => import('../billing/ShippingPage').then(namedPage('ShippingPage')) },
    { path: 'follow-up', label: 'Follow-up', icon: 'bi-telephone-outbound', portal: true, permissions: InvoiceModel.permissions.view!, load: () => import('../billing/FollowUpPage').then(namedPage('FollowUpPage')) },
    { path: 'accounting', label: 'Accounting', icon: 'bi-journal-check', portal: false, permissions: AccountingConnectionModel.permissions.view!, load: () => import('../billing/AccountingPage').then(namedPage('AccountingPage')) },
    { path: 'setup', label: 'Setup', icon: 'bi-sliders', portal: false, permissions: IssuerModel.permissions.view!, load: () => import('../billing/SetupPage').then(namedPage('SetupPage')) },
];

/** A name that a person must hold for the whole business, not as a member of one group. */
const everywhere = (permissions: PermSpec): string[] => [permissions].flat().map((name) => name.startsWith('sys.') ? name : `sys.${name}`);

/** Not in `ADMIN_SECTIONS`: a project that sends bills adds it itself. */
export const BILLING_ADMIN_SECTION: AdminSection = {
    id: 'billing', basePath: 'billing', title: 'Billing', icon: 'bi-receipt', navigationGroup: 'billing',
    permissions: [...new Set(PAGES.flatMap((page) => everywhere(page.permissions)))],
    routes: PAGES.map(({ path, label, permissions, load }) => ({ path, label, permissions: everywhere(permissions), loadComponent: load })),
};

export interface BillingPortalPage { path: string; label: string; icon: string; permissions: PermSpec; element: ReactNode }

/**
 * The same pages for one business: the `children` of a `PersonaSection` with
 * `groupScoped: true`. `basePath` is where they are mounted, such as `/billing`.
 */
export const billingPortalPages = ({ basePath }: { basePath: string }): BillingPortalPage[] =>
    PAGES.filter((page) => page.portal).map(({ path, label, icon, permissions, load }) => ({
        path, label, icon, permissions,
        // Its own key, or the router would keep showing the page before it.
        element: createElement(BillingBasePath.Provider, { key: path, value: basePath, children: createElement(AdminLazyPage, { load }) }),
    }));
