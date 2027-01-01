// What a signed-in customer reads and does. The server finds the accounts: a
// person's own, and those of the groups where their own membership has the
// permission. So nothing here sends a group.
//
// Rows have a `uuid` and no `id`, so these are not models and `ModelTable`
// does not take them. Every key holds the `uid`: two people who use one browser
// never share a cache.
import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mojoCall, useAuthSnapshot, type Envelope, type Params } from '../client/runtime';
import { invalidateBilling, useBillingWrite } from './request';
import type {
    MyAccount, MyAutopay, MyInvoice, MyInvoiceRow, MyOverview, MyPayment, MyPaymentMethod, MyPaymentMethods,
    MySubscription,
} from './types';

/** Menu hints only. A personal account needs none of them, so a page goes by what `useMyAccounts` returns. */
export const VIEW_ACCOUNT_BILLING = 'view_account_billing';
export const PAY_ACCOUNT_BILLING = 'pay_account_billing';
export const CHANGE_ACCOUNT_PLAN = 'change_account_plan';

export interface MyPage<Row> { rows: Row[]; count: number; start: number; size: number }

const MY = '/api/billing/my';

interface MyOptions<T> {
    enabled?: boolean;
    refetchInterval?: (data: T | undefined) => number | false;
    /** Keep the last page on screen while the next one loads. */
    paged?: boolean;
    /** Read it again when the person comes back to this tab. */
    comesBack?: boolean;
    /** Someone opens a record: the server keeps the first read as a view of it, and none that says `refresh`. */
    opening?: { read: boolean };
}

function useMy<T>(path: string, params: Params, read: (body: Envelope) => T, opts: MyOptions<T> = {}) {
    const { uid } = useAuthSnapshot();
    const endpoint = `${MY}/${path}`;
    return useQuery({
        queryKey: [endpoint, uid, params],
        queryFn: async () => {
            const body = await mojoCall(endpoint, { params: opts.opening?.read ? { ...params, refresh: 1 } : params, unscoped: true });
            if (opts.opening) opts.opening.read = true;
            return read(body);
        },
        enabled: uid != null && opts.enabled !== false,
        refetchInterval: (query) => opts.refetchInterval?.(query.state.data) ?? false,
        // Opening it always asks the server.
        ...(opts.opening ? { staleTime: 0 } : {}),
        ...(opts.comesBack ? { refetchOnWindowFocus: 'always' as const } : {}),
        // Never another person's page, and never another account's.
        placeholderData: (last: T | undefined, query) => {
            const [, owner, asked] = (query?.queryKey ?? []) as [string?, string?, Params?];
            return opts.paged && owner === uid && asked?.account === params.account ? last as never : undefined;
        },
    });
}

const one = <T>(body: Envelope) => body.data as T;
const page = <Row>(body: Envelope): MyPage<Row> => ({
    rows: (body.data ?? []) as Row[], count: body.count ?? 0, start: body.start ?? 0, size: body.size ?? 0,
});

/** Every account this person can see. Empty when there is none. */
export function useMyAccounts() {
    return useMy('accounts', { size: 100 }, page<MyAccount>);
}

/** Issued and void invoices, newest first. `account` is a `uuid`. `open` leaves only what is still owed. */
export function useMyInvoices({ open, ...params }: { account?: string; open?: boolean; start?: number; size?: number } = {}) {
    return useMy('invoices', { ...params, ...(open ? { open: 1 } : {}) }, page<MyInvoiceRow>, { paged: true });
}

/**
 * One invoice or receipt. An unknown one and another customer's are the same `not_found`.
 * It is read again when the person comes back to this tab: they may have paid it in another one.
 * Opening it is a view, which staff see. Reading it again is none, and neither is a dialog on top of its page.
 */
export function useMyInvoice(uuid: string | null) {
    const cache = useQueryClient().getQueryCache(), { uid } = useAuthSnapshot(), path = `invoice/${uuid}`;
    const opening = useMemo(() => {
        const shown = cache.find({ queryKey: [`${MY}/${path}`, uid, {}] });
        return { read: shown?.state.data !== undefined && shown.getObserversCount() > 0 };
    }, [cache, uid, path]);
    return useMy(path, {}, one<MyInvoice>, { enabled: uuid != null, comesBack: true, opening });
}

/** What one account owes, its credit, and its next bill for plans. */
export function useMyOverview(account: string | null) {
    return useMy('overview', { account }, one<MyOverview>, { enabled: account != null });
}

/** The plans of one account, newest first. */
export function useMySubscriptions(account: string | null) {
    return useMy('subscriptions', { account, size: 100 }, page<MySubscription>, { enabled: account != null });
}

/**
 * Whether automatic payment is on, and the words to agree to. Send their `version` back
 * with `useMyBillingAction('autopay')`.
 */
export function useMyAutopay(account: string | null) {
    return useMy('autopay', { account }, one<MyAutopay>, { enabled: account != null });
}

/**
 * `can_save` is false when no provider can keep a method. `refresh` makes
 * the server read the provider again: use it when a person comes back from saving one.
 */
export function useMyMethods(account: string | null, { refresh = false }: { refresh?: boolean } = {}) {
    return useMy('methods', { account, ...(refresh ? { refresh: 1 } : {}) }, (body): MyPaymentMethods => ({
        rows: (body.data ?? []) as MyPaymentMethod[],
        can_save: (body as { can_save?: boolean }).can_save === true,
    }), { enabled: account != null });
}

/**
 * Coming back from the provider proves nothing: this asks the server
 * until the payment is no longer `waiting`. The server reads the provider at
 * most every 3 seconds. Once the payment moves, the invoice and the account on
 * the same page are read again.
 */
export function useMyPayment(uuid: string | null) {
    const qc = useQueryClient();
    const query = useMy(`payment/${uuid}`, {}, one<MyPayment>, {
        enabled: uuid != null,
        refetchInterval: (payment) => payment?.status === 'waiting' && 3000,
    });
    const status = query.data?.status;
    useEffect(() => { if (status && status !== 'waiting') void invalidateBilling(qc); }, [status, qc]);
    return query;
}

/**
 * One customer action: `pay`, `use_credit`, `save_method`, `default_method`,
 * `remove_method`, `autopay`, `approve_charge`, `print`, `preview_change`,
 * `change`, `cancel_change` or `cancel`. The answer is always `result`, because
 * these rows have no `id`. `approve_charge`, a plan change and `cancel` also send
 * the `revision` they were made from. `pay` takes `embedded: true` for a form in your
 * own page, and `transfer: true` for a bank transfer, which needs no `return_url`.
 */
export function useMyBillingAction(name: string) {
    return useBillingWrite<{ uuid?: string; revision?: number; values?: Record<string, unknown> }>(({ uuid, revision, values }) => {
        const path = [MY, name, ...(uuid ? [uuid] : [])].join('/');
        return {
            path,
            target: `${path} ${values?.account}`,
            body: (requestId) => ({
                ...values,
                idempotency_key: requestId,
                ...(revision == null ? {} : { expected_revision: revision }),
            }),
        };
    });
}
