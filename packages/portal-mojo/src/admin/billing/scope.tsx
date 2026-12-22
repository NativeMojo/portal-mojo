// Which business a billing page works for, and how its dialogs keep it.
import { createContext, useContext, type ReactNode } from 'react';
import { GroupContext, buildQuery, type GroupContextValue, type Params } from '../../client/runtime';
import { modal, type ModalOptions } from '../../ui/modal';
import { useAdminRouteContext } from '../core/route-context';

/** Where `billingPortalPages` is mounted. null in global Admin. */
export const BillingBasePath = createContext<string | null>(null);

export interface BillingScope {
    /** For `openBilling`. */
    context: GroupContextValue | null;
    /** The one business these pages are for. null: all of them. */
    group: number | null;
    /** Off while the business is not known yet: nothing new can be made. */
    ready: boolean;
    /** What a list sends. null while the business is not known yet, so the list waits. */
    params: (own?: Params) => Params | null;
    /** What a new record starts with. An edit, an action and a preview never send it. */
    values: { group?: number };
    /** Another billing page. Not for a dialog, which opens the next record as a dialog. */
    link: (page: string, params?: Params) => string;
}

export function useBillingScope(): BillingScope {
    const context = useContext(GroupContext), base = useContext(BillingBasePath), admin = useAdminRouteContext();
    const ready = !context?.loading && !context?.accessDenied;
    const group = context?.group?.id ?? null;
    const values = group == null ? {} : { group };
    const root = base ?? `${admin?.mount ?? ''}/billing`.replace('//', '/');
    return {
        context, group, ready, values,
        params: (own) => ready ? { ...own, ...values } : null,
        link: (page, params) => `${root}${page && `/${page}`}${buildQuery(params ?? {})}`,
    };
}

/**
 * Opens a record, or a form when `options` are given. The dialog is drawn by the
 * app's shell, so without the page's own context it would see the app's group.
 */
export function openBilling<T>(context: GroupContextValue | null, render: (close: (value: T | null) => void) => ReactNode, options?: ModalOptions): Promise<T | null> {
    const body = (close: (value: T | null) => void) => <GroupContext.Provider value={context}>{render(close)}</GroupContext.Provider>;
    return options ? modal.open<T | null>(body, options) : modal.detail(body) as Promise<T | null>;
}
