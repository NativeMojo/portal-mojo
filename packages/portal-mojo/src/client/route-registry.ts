// App mock routes — lets a portal add its own endpoints to the in-memory mock
// (board #5924). LEAF module: it holds registrations only. mock.ts reads them
// on every request and runs them (the runner reuses the built-in list
// pipeline in place), so this file imports neither mock.ts nor anything that
// would pull it into a non-mock or packaged bundle. Deliberately not named
// `mock-*`: admin-artifact.mjs rejects packaged chunks with that name.
//
//   registerMockRoutes(myRoutes, { key: 'wallet' })
//   registerMockModel({ endpoint: '/api/example/order', rows: seedOrders })
//
// Outside the mock transport every call is a silent no-op.
import { usingMockTransport } from './client';
import type { Params, User } from './types';

/** A body the mock answers with — the envelope or a bare wire body. */
export type MockBody = Record<string, unknown>;

export interface MockRouteRequest {
    method?: string;
    params?: Params;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
}

export interface MockRouteContext {
    /** The bearer's user (`default` graph), or null for an anonymous call. */
    user: User | null;
    /** Run rows through the built-in list pipeline: paging, sort, lookups, search, dr_*. */
    list(rows: Record<string, unknown>[], params?: Params, opts?: { search?: (row: Record<string, unknown>) => string; defaultSort?: string }): MockBody;
    ok(data: unknown, extra?: Record<string, unknown>): MockBody;
    fail(error: string, code?: number): MockBody;
    denied(code?: number): MockBody;
}

/**
 * Answers a request, or returns `undefined` to fall through to the next app
 * route and then the built-ins. Call-compatible with a plain
 * `(method, path, opts) => body | undefined` function.
 */
export type MockRouteHandler = (method: string, path: string, opts: MockRouteRequest, ctx: MockRouteContext) => object | undefined | Promise<object | undefined>;

export interface MockRouteOptions {
    /** Replacement identity: re-registering the same key replaces the entry in place. */
    key?: string;
    /** Also consult this entry for the built-in sign-in paths (protected by default). */
    override?: boolean;
}

export interface MockModelSpec<T extends { id: number | string }> {
    endpoint: string;
    rows: T[] | (() => T[]);
    /** Used in errors and the export filename; defaults to the endpoint's last segment. */
    name?: string;
    /** Search fields, or a row → text function; defaults to every string field. */
    search?: (keyof T & string)[] | ((row: T) => string);
    defaultSort?: string;
    serialize?: (row: T, graph: string) => object;
    /** Require a signed-in caller (default true, like the built-ins). */
    auth?: boolean;
    allow?: { create?: boolean; update?: boolean; delete?: boolean };
    /** Runs before a create or update is stored; a returned string is a 400 error. */
    onSave?: (row: T, body: Record<string, unknown>, info: { created: boolean }) => string | void;
    override?: boolean;
}

export type MockRouteEntry =
    | { kind: 'routes'; key: string; override: boolean; handlers: MockRouteHandler[] }
    // `state.rows` is seeded by the runner on first hit; a replaced entry re-seeds.
    | { kind: 'model'; key: string; override: boolean; spec: MockModelSpec<{ id: number | string }>; state: { rows: Record<string, unknown>[] | null } };

const entries: MockRouteEntry[] = [];
const warned = new Set<string>();
let anonymous = 0;

function noop(): void {}

function store(entry: MockRouteEntry): () => void {
    const existing = entries.findIndex((e) => e.key === entry.key);
    if (existing >= 0) entries[existing] = entry;
    else entries.push(entry);
    return () => {
        const at = entries.indexOf(entry);
        if (at >= 0) entries.splice(at, 1);
    };
}

/** Add app routes to the mock, consulted before the built-ins in registration order. */
export function registerMockRoutes(handler: MockRouteHandler | MockRouteHandler[], opts: MockRouteOptions = {}): () => void {
    if (!usingMockTransport()) return noop;
    const handlers = Array.isArray(handler) ? [...handler] : [handler];
    let key = opts.key ?? (!Array.isArray(handler) && handler.name ? handler.name : '');
    if (!key) {
        console.warn('[mock] pass {key} so re-registration replaces instead of duplicating');
        key = `anonymous:${++anonymous}`;
    }
    return store({ kind: 'routes', key, override: Boolean(opts.override), handlers });
}

/** Add a whole REST model to the mock: list, detail, create, update, delete and export. */
export function registerMockModel<T extends { id: number | string }>(spec: MockModelSpec<T>): () => void {
    if (!usingMockTransport()) return noop;
    return store({
        kind: 'model',
        key: `model:${spec.endpoint}`,
        override: Boolean(spec.override),
        spec: spec as unknown as MockModelSpec<{ id: number | string }>,
        state: { rows: null },
    });
}

/** Remove every app route and model (tests, HMR). */
export function resetMockRoutes(): void {
    entries.length = 0;
    warned.clear();
}

/** INTERNAL (mock.ts): the live registrations, in precedence order. */
export function mockRouteEntries(): readonly MockRouteEntry[] {
    return entries;
}

/** INTERNAL (mock.ts): true the first time a notice tag is seen since the last reset. */
export function mockRouteNoticeOnce(tag: string): boolean {
    if (warned.has(tag)) return false;
    warned.add(tag);
    return true;
}
