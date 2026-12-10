// Mini @mojo/client — the typed django-mojo protocol layer.
//
// Contract (from the web-mojo port extraction):
//   - Envelope: {status, ...} — status:false carries error/message. Unwrapped
//     HERE, at exactly one boundary. A failed save REJECTS (MojoError); it is
//     never resolved as success. (web-mojo's Model.save() never-rejects trap
//     is deliberately not carried forward.) A handler's flat refusal inside
//     the 200 — top-level `success:false` — rejects too (ActionRefusedError,
//     #5922) unless the call passes `refusal: 'return'`.
//   - Lists: {status, data: T[], count, size, start} → MojoList<T>.
//   - Singles: {status, data: T} → T.
//   - Paging: start/size. Sort: 'field' | '-field'. Filters: Django lookups.
//   - Every request carries the X-Mojo-UID device header; when auth is
//     initialized (initAuth), a pre-request gate + Authorization header are
//     installed via installAuthHooks — the client core itself has zero auth
//     knowledge (web-mojo's Rest-interceptor shape).
//
// With VITE_MOJO_API unset the transport is the in-memory mock; set it to a
// django-mojo origin and the same code talks to the real backend.
import { ActionRefusedError, MojoError, readActionResult } from './errors';
import { assertScoped } from './endpoint-scope';
import { DUID_HEADER, getDuid } from './duid';
import type { MojoList, Params } from './types';

export { MojoError, AuthRequiredError } from './errors';

const API_BASE: string = import.meta.env.VITE_MOJO_API ?? '';
/** Reserved for the controlled Django artifact producer; ordinary dev stays mock-backed. */
export function isPackagedAdmin(): boolean {
    return import.meta.env.VITE_MOJO_PACKAGED_ADMIN === '1';
}
let mockModule: Promise<typeof import('./mock')> | null = null;

function loadMockModule(): Promise<typeof import('./mock')> {
    if (import.meta.env.VITE_MOJO_PACKAGED_ADMIN === '1') throw new Error('Mock transport is unavailable in packaged Admin');
    return mockModule ??= import('./mock');
}

/** True when the in-memory mock transport is active (VITE_MOJO_API unset). */
export function usingMockTransport(): boolean {
    return !isPackagedAdmin() && !API_BASE;
}

/** The configured django-mojo origin ('' under the mock transport). */
export function apiOrigin(): string {
    return isPackagedAdmin() ? window.location.origin : API_BASE;
}

/**
 * TanStack Query defaults tuned for the mojo protocol — spread these into the
 * app's QueryClient:
 *   · 4xx MojoErrors never retry (a 404/401/403 is deterministic — retrying
 *     it only delays the error surfacing, e.g. the group-context fallback);
 *     nor does an inside-the-200 refusal (the same request gets the same no)
 *   · networkMode 'always' under the mock (an in-memory backend can't be
 *     offline; online-pausing would wedge failures forever), 'online' for
 *     real backends.
 */
export function mojoQueryDefaults() {
    return {
        queries: {
            networkMode: (usingMockTransport() ? 'always' : 'online') as 'always' | 'online',
            retry: (failureCount: number, error: unknown): boolean => {
                if (error instanceof MojoError && error.status >= 400 && error.status < 500) return false;
                if (error instanceof ActionRefusedError) return false;
                return failureCount < 1;
            },
            // No refetch storm on window focus (web-mojo parity: freshness
            // comes from explicit refresh + the opt-in autoRefresh interval).
            // With it on, every hop back from devtools/another window refired
            // EVERY active query — read as phantom duplicate fetches.
            refetchOnWindowFocus: false,
        },
    };
}

export function buildQuery(params: Params): string {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue;
        qs.set(key, String(value));
    }
    const s = qs.toString();
    return s ? `?${s}` : '';
}

export interface FetchOpts {
    /** Domain receipt identity; the only caller-supplied request header. */
    idempotencyKey?: string;
    params?: Params;
    method?: 'GET' | 'POST' | 'DELETE';
    body?: Record<string, unknown>;
    /** An alternative to a JSON body; the browser supplies the multipart boundary. */
    form?: FormData;
    /** Cancels the selected transport request. */
    signal?: AbortSignal;
    /** Optional final validity check after auth refresh and immediately before sending. */
    beforeSend?: () => void;
    /** Explicit opt-out from a registered endpoint scope (scoped.ts) — for
     *  genuinely global calls inside a scoped family. Greppable, never silent. */
    unscoped?: boolean;
    /** A flat `success:false` inside the 200 is a handler's refusal: by
     *  default ('reject') unwrap rejects it with ActionRefusedError. 'return'
     *  resolves it as a result, for calls whose `success:false` is a real
     *  answer (a connection test) or that read the refusal themselves (the
     *  action layer). Greppable, never silent. */
    refusal?: 'reject' | 'return';
}

export interface Envelope {
    status: boolean;
    code?: number;
    data?: unknown;
    error?: string;
    error_code?: number | string;
    message?: string;
    count?: number;
    size?: number;
    start?: number;
    /**
     * A replacement session pair, beside `data`. django-mojo sends it when the
     * request ended every other session of the caller's own account — today a
     * save that changed the caller's own password (User.on_rest_save_and_respond).
     * The tokens the request was sent with are already dead.
     */
    tokens?: SessionTokens;
}

export interface SessionTokens {
    access_token: string;
    refresh_token?: string;
}

/** Installed by auth (initAuth). The transport stays auth-agnostic. */
export interface AuthHooks {
    /** Pre-request gate; may throw AuthRequiredError → synthetic-401 reject, no fetch. */
    preRequest(path: string): Promise<void>;
    /** Authorization header value, or null when no session exists. */
    authHeader(): string | null;
    /** The server replaced this session's tokens (Envelope.tokens): store them.
     *  Optional: a harness that installs its own hooks holds no stored session. */
    tokensReplaced?(tokens: SessionTokens): void;
}

let authHooks: AuthHooks | null = null;

export function installAuthHooks(hooks: AuthHooks | null): void {
    authHooks = hooks;
}

function requestHeaders(opts: Pick<FetchOpts, 'beforeSend' | 'signal'>): Record<string, string> {
    opts.signal?.throwIfAborted();
    opts.beforeSend?.();
    const headers: Record<string, string> = { [DUID_HEADER]: getDuid() };
    const bearer = authHooks?.authHeader();
    if (bearer) headers.Authorization = bearer;
    return headers;
}

async function transport(path: string, opts: FetchOpts): Promise<Envelope> {
    if (opts.idempotencyKey !== undefined && (typeof opts.idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(opts.idempotencyKey))) {
        throw new TypeError('idempotencyKey must contain 1–128 safe receipt characters');
    }
    if (opts.form && opts.body) throw new TypeError('Choose one request body format');
    // Refresh before the final session guard and bearer capture.
    if (authHooks) await authHooks.preRequest(path);
    const headers = requestHeaders(opts);
    if (!opts.form) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey !== undefined) headers['Idempotency-Key'] = opts.idempotencyKey;

    if (usingMockTransport()) {
        if (opts.form) throw new Error('Multipart calls require a connected backend');
        const { mockFetch } = await loadMockModule();
        return (await mockFetch(path, { ...opts, headers })) as Envelope;
    }
    const res = await fetch(`${apiOrigin()}${path}${buildQuery(opts.params ?? {})}`, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
        signal: opts.signal,
        ...(opts.form ? { redirect: 'error' as const } : {}),
    });
    if (!res.ok) {
        // django-mojo sends its envelope on error responses too — surface the
        // real message ("Invalid username or password"), not "HTTP 401".
        let detail = `HTTP ${res.status}`;
        let errorCode: string | number | undefined;
        let data: unknown;
        try {
            const body = (await res.json()) as Envelope;
            detail = body.error ?? body.message ?? detail;
            errorCode = body.error_code;
            data = body.data;
        } catch {
            // Non-JSON error body — keep the status text.
        }
        throw new MojoError(detail, res.status, errorCode, data);
    }
    return (await res.json()) as Envelope;
}

/** Read binary bytes through the same auth gate as JSON. Paths are backend-relative. */
export async function mojoReadBlob(path: string, opts: Pick<FetchOpts, 'beforeSend' | 'signal'> = {}): Promise<Blob> {
    if (!path.startsWith('/api/') || /[\\#]/.test(path)) throw new TypeError('Invalid binary API path');
    if (usingMockTransport()) throw new Error('Binary calls require a connected backend');
    // Refresh before the final session guard and bearer capture.
    if (authHooks) await authHooks.preRequest(path);
    const headers = requestHeaders(opts);
    const response = await fetch(`${apiOrigin()}${path}`, { headers, signal: opts.signal, redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw new MojoError(`Media unavailable (HTTP ${response.status})`, response.status);
    return response.blob();
}

/** The single envelope-unwrap boundary. */
async function unwrap(path: string, opts: FetchOpts): Promise<Envelope> {
    // Dev tripwire: a scope-registered path with the scope missing from both
    // params and body throws before the request leaves (endpoint-scope.ts,
    // board #1936).
    assertScoped(path, opts);
    const body = await transport(path, opts);
    if (body.status === false) {
        const legacyStatus = typeof body.error_code === 'number' ? body.error_code : 0;
        throw new MojoError(
            body.error ?? body.message ?? 'Request failed',
            body.code ?? legacyStatus,
            body.error_code,
            body.data,
        );
    }
    // Stored here, at the one boundary, so every caller is covered: a save
    // that changed the caller's own password comes back with the only tokens
    // that still work. Dropping them would sign the user out on the next call.
    if (body.tokens && typeof body.tokens.access_token === 'string' && body.tokens.access_token) {
        authHooks?.tokensReplaced?.(body.tokens);
    }
    // Flat only: a top-level success:false is always the handler's own reply
    // (model actions answer flat). A wrapped data.success:false can be
    // ordinary data on a successful POST, so it stays data here.
    if ((body as { success?: unknown }).success === false && opts.refusal !== 'return') {
        throw new ActionRefusedError(path, readActionResult(body));
    }
    return body;
}

/**
 * Typed escape hatch over the unwrap boundary for protocol modules (auth) and
 * one-off endpoints. Still the same single boundary — never parse envelopes
 * anywhere else.
 */
export function mojoCall(path: string, opts: FetchOpts = {}): Promise<Envelope> {
    return unwrap(path, opts);
}

export async function mojoList<T>(endpoint: string, params: Params = {}): Promise<MojoList<T>> {
    const body = await unwrap(endpoint, { params });
    return {
        rows: (body.data ?? []) as T[],
        count: body.count ?? 0,
        start: body.start ?? 0,
        size: body.size ?? 0,
    };
}

export async function mojoGet<T>(endpoint: string, id: number | string, opts: { unscoped?: boolean } = {}): Promise<T> {
    const body = await unwrap(`${endpoint}/${id}`, { unscoped: opts.unscoped });
    return body.data as T;
}

export interface MetricsResponse {
    labels: string[];
    datasets: { label: string; data: number[] }[];
}

/**
 * django-mojo metrics. The wire shape (verified live) is
 * `{data: {<slug>: number[]}, labels: string[]}` — a slug-keyed map with NO
 * granularity/range echo. Normalized HERE (the one boundary) into the
 * datasets array the chart components consume; display names for slugs are a
 * presentation concern (MetricsChart), not a wire fact.
 */
export async function mojoMetrics(params: Params): Promise<MetricsResponse> {
    const body = await unwrap('/api/metrics/fetch', { params });
    const raw = (body.data ?? {}) as { data?: Record<string, number[]>; labels?: string[] };
    return {
        labels: raw.labels ?? [],
        datasets: Object.entries(raw.data ?? {}).map(([slug, data]) => ({ label: slug, data: data ?? [] })),
    };
}

/** Create (no id) or update (with id). Rejects on any failure. `unscoped`
 *  is the record-route opt-out from a registered scope (FetchOpts.unscoped);
 *  mojoGet and mojoDelete take the same option. */
export async function mojoSave<T>(endpoint: string, id: number | string | null, changes: Record<string, unknown>, opts: { unscoped?: boolean } = {}): Promise<T> {
    const path = id == null ? endpoint : `${endpoint}/${id}`;
    const body = await unwrap(path, { method: 'POST', body: changes, unscoped: opts.unscoped });
    return body.data as T;
}

/**
 * Delete a record. django-mojo answers `{status: "deleted"}` (a string — the
 * envelope's only non-boolean status; it passes the unwrap's `=== false`
 * failure check by design). Failures reject like every other call.
 */
export async function mojoDelete(endpoint: string, id: number | string, opts: { unscoped?: boolean } = {}): Promise<void> {
    await unwrap(`${endpoint}/${id}`, { method: 'DELETE', unscoped: opts.unscoped });
}

/** Trigger a browser download of an in-memory file. Shared by safe client exports. */
export function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

/**
 * Server-side export (mojo/models/rest.py on_rest_list_response): the list
 * endpoint with `download_format=csv|json` + `filename` streams a file built
 * from the model's graph fields under the CURRENT filters (paging params are
 * stripped here — an export is the whole result set). Under the mock the
 * same filter pipeline synthesizes the file content in-memory.
 */
export async function mojoDownload(endpoint: string, params: Params, format: 'csv' | 'json'): Promise<void> {
    const cleaned: Params = { ...params };
    delete cleaned.start;
    delete cleaned.size;
    const filename = `export-${endpoint.split('/').filter(Boolean).pop() ?? 'data'}.${format}`;
    const withFormat: Params = { ...cleaned, download_format: format, filename };

    if (authHooks) await authHooks.preRequest(endpoint);
    const headers: Record<string, string> = { [DUID_HEADER]: getDuid() };
    const bearer = authHooks?.authHeader();
    if (bearer) headers['Authorization'] = bearer;

    if (usingMockTransport()) {
        const { mockFetch } = await loadMockModule();
        const body = (await mockFetch(endpoint, { params: withFormat, headers })) as Envelope;
        if (body.status === false) {
            const legacyStatus = typeof body.error_code === 'number' ? body.error_code : 0;
            throw new MojoError(body.error ?? 'Export failed', body.code ?? legacyStatus, body.error_code, body.data);
        }
        const file = body.data as { filename: string; content: string; mime: string };
        downloadBlob(new Blob([file.content], { type: file.mime }), file.filename);
        return;
    }
    const res = await fetch(`${apiOrigin()}${endpoint}${buildQuery(withFormat)}`, { headers });
    if (!res.ok) throw new MojoError(`Export failed (HTTP ${res.status})`, res.status);
    downloadBlob(await res.blob(), filename);
}
