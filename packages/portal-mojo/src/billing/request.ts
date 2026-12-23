// Every billing write goes through here, so the money rules live in one place:
//
//  - A request ID (`idempotency_key`) belongs to what the person is doing, not
//    to the values typed. It survives a failure, a lost reply, a 440 and edited
//    input, so trying again can never move money twice. A new one is taken
//    after a success, after a payment that was refused, or when the page calls
//    `reset()` because it opened the form again.
//  - It also survives `idempotency_conflict`. The first try worked, with other
//    values: a new ID there would record the money a second time.
//  - Each record has its own. Going to another record and back keeps it.
//  - Above a set amount the server asks for a second person. That is an answer
//    (`approval`), not an error, and nothing has moved. The ID stays while it
//    waits, so a second click finds the same request. Once that was rejected,
//    failed or expired, the next click asks again with a new one.
import { useCallback, useRef } from 'react';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { mojoCall, MojoError, withFreshAuth, type ModelDef } from '../client/runtime';
import type { BillingApproval, BillingErrorCode } from './types';

const ROOT = '/api/billing/';

/** The answer to a billing write. One of the three is filled. */
export interface BillingOutcome<Row> {
    /** The record as it is now. */
    row: Row | null;
    /** Nothing moved: a second person must approve it first. */
    approval: BillingApproval | null;
    /** The reply of an action that does not answer with its record. */
    result: Record<string, unknown> | null;
}

/**
 * A billing model. Lists answer with `Row`; one record, and every write, with
 * `Full`. It is still a plain `ModelDef<Row>`, so `ModelTable` takes it.
 */
export type BillingModel<Row extends { id: number }, Full extends { id: number } = Row> =
    Pick<ModelDef<Full>, 'useOne' | 'fetchOne' | 'useSave' | 'useAction'> & ModelDef<Row>;

/** The billing reason of a failed call, or null for any other failure. */
export function billingErrorCode(error: unknown): BillingErrorCode | null {
    return error instanceof MojoError && typeof error.errorCode === 'string'
        ? error.errorCode as BillingErrorCode
        : null;
}

/** Mark everything billing has on screen as old. One write changes invoices, payments, credit and events. */
export function invalidateBilling(qc: QueryClient): Promise<void> {
    return qc.invalidateQueries({ predicate: ({ queryKey: [first] }) => typeof first === 'string' && first.startsWith(ROOT) });
}

// crypto.randomUUID is missing on plain http, as in client/duid.ts.
function newRequestId(): string {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/** An approval reply has no record in it, so nothing can store it as one. */
export function requireRow<Row extends { id: number }>(row: Row): Row {
    if (row?.id == null) throw new Error('This billing reply does not hold a record');
    return row;
}

interface BillingWrite<Row> {
    path: string;
    /** What the request ID belongs to: one action on one record, or one new record. */
    target: string;
    body: (requestId: string) => Record<string, unknown>;
    /** Where the record in the reply is cached. Without it the reply is a `result`. */
    cacheKey?: (row: Row) => readonly unknown[];
}

/** The one sender. `plan` turns a call's variables into the request. */
export function useBillingWrite<Vars, Row extends { id: number } = never>(plan: (vars: Vars) => BillingWrite<Row>) {
    const qc = useQueryClient();
    /** The request ID of each target that is not finished. */
    const held = useRef(new Map<string, string>());
    const mutation = useMutation({
        // `set_keys` sends provider keys: nothing of a finished call stays behind.
        gcTime: 0,
        mutationFn: async (vars: Vars): Promise<BillingOutcome<Row>> => {
            const { path, target, body, cacheKey } = plan(vars);
            const id = held.current.get(target) ?? newRequestId();
            held.current.set(target, id);
            // A double click may finish after a newer ID was taken: drop only our own.
            const drop = () => { if (held.current.get(target) === id) held.current.delete(target); };
            // Built once, so the retry after a 440 sends the same ID.
            const sent = body(id);
            try {
                const { data } = await withFreshAuth(() => mojoCall(path, { method: 'POST', body: sent, unscoped: true }));
                const outcome = readReply<Row>(data, cacheKey != null);
                if (outcome.row && cacheKey) qc.setQueryData(cacheKey(outcome.row), outcome.row);
                if (outcome.approval?.status !== 'waiting') drop();
                return outcome;
            } catch (error) {
                // That payment ended, so trying again is a new one.
                if (billingErrorCode(error) === 'payment_refused') drop();
                throw error;
            }
        },
        // Errors too: after `record_changed` or a lost reply the screen is old.
        onSettled: () => { void invalidateBilling(qc); },
    });
    const { reset: clear } = mutation;
    const reset = useCallback(() => { held.current.clear(); clear(); }, [clear]);
    return { ...mutation, reset };
}

function readReply<Row extends { id: number }>(data: unknown, holdsRow: boolean): BillingOutcome<Row> {
    const reply = (data ?? {}) as Record<string, unknown>;
    // It holds only `approval`: never the record, and never an `id`.
    if (reply.approval && reply.id == null) return { row: null, approval: reply.approval as BillingApproval, result: null };
    if (!holdsRow) return { row: null, approval: null, result: reply };
    return { row: requireRow(data as Row), approval: null, result: null };
}

/** A record as a write needs it: which one, and the version the person saw. */
export interface Revised { id: number; revision: number }

/** One action on one record: `mutateAsync({ row, values: { reason } })`. */
export function useBillingAction<Row extends { id: number }, Full extends { id: number }>(model: BillingModel<Row, Full>, action: string) {
    const def = model.actions[action];
    if (!def) throw new Error(`useBillingAction(${model.name}): unknown action "${action}"`);
    const key = def.key ?? action;
    return useBillingWrite<{ row: Revised; values?: Record<string, unknown> }, Full>(({ row, values }) => ({
        path: `${model.endpoint}/${row.id}`,
        target: `${model.endpoint}/${row.id} ${key}`,
        body: (requestId) => ({
            [key]: {
                ...values,
                // Without this it would be the change itself.
                ...(action === 'preview_change' ? { preview: true } : {}),
                idempotency_key: requestId,
                expected_revision: row.revision,
            },
        }),
        cacheKey: def.response === 'payload' ? undefined : (full) => model.keys.one(full.id),
    }));
}

/**
 * A new record that takes a request ID. Pass `account` when recording a payment:
 * the server compares its revision. An account, issuer, plan, shipping option, tax
 * exemption, provider or accounting connection takes no ID, so those use the
 * model's own `useSave`.
 */
export function useBillingCreate<Row extends { id: number }, Full extends { id: number }>(model: BillingModel<Row, Full>) {
    return useBillingWrite<{ values: Record<string, unknown>; account?: Revised }, Full>(({ values, account }) => ({
        path: model.endpoint,
        target: `${model.endpoint} ${account?.id ?? values.account}`,
        body: (requestId) => ({
            ...values,
            ...(account ? { account: account.id, expected_revision: account.revision } : {}),
            idempotency_key: requestId,
        }),
        cacheKey: (full) => model.keys.one(full.id),
    }));
}

/** A plain edit. It takes no request ID: the revision already stops a repeat. */
export function useBillingEdit<Row extends { id: number }, Full extends { id: number }>(model: BillingModel<Row, Full>) {
    return useBillingWrite<{ row: Revised; changes: Record<string, unknown> }, Full>(({ row, changes }) => ({
        path: `${model.endpoint}/${row.id}`,
        target: `${model.endpoint}/${row.id}`,
        body: () => ({ ...changes, expected_revision: row.revision }),
        cacheKey: (full) => model.keys.one(full.id),
    }));
}
