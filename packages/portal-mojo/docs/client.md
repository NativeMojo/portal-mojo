# client — the typed django-mojo protocol layer

```ts
import {
    mojoList, mojoGet, mojoSave, mojoDelete, mojoDownload, mojoMetrics,
    mojoCall, mojoQueryDefaults, usingMockTransport, apiOrigin,
    MojoError, AuthRequiredError,
} from 'portal-mojo/client';
```

## Transport

- The controlled Django Admin artifact explicitly selects packaged mode:
  `isPackagedAdmin()` is true, `apiOrigin()` is `window.location.origin`, and
  `usingMockTransport()` is false. Every API path stays `/api/...`, independently
  of the Admin asset mount. Upload/provider credentials retain their existing
  isolation; realtime, hosted auth, exports and Shortlinks reuse `apiOrigin()`.
  This mode is set by the Admin producer, not by ordinary deployment dotenv.

- `VITE_MOJO_API` unset → the in-memory mock answers every call
  (`npm run dev`). Set to a django-mojo origin → real backend
  (`npm run dev:live`, configured in `apps/portal/.env.live`).
- Every request carries `X-Mojo-UID` (device id) and, once `initAuth()` ran
  and a session exists, `Authorization: Bearer <jwt>`.
- CORS note (dev, cross-origin): every request shows an `OPTIONS` preflight
  twin in devtools. Not a duplicate fetch.

## Envelope — the ONE unwrap boundary

django-mojo wraps everything: `{status, data, …}`. `status: false` (or a
non-2xx with an envelope body) becomes a **thrown `MojoError(message,
status, errorCode, data)`** carrying the server's real message, numeric HTTP
status, semantic `error_code`, and structured safe failure evidence. Nothing outside `client.ts`
parses envelopes; `mojoCall(path, {method, params, body})` is the typed
escape hatch for protocol modules and returns the unwrapped `Envelope`.

**Replacement tokens.** An envelope may carry `tokens: {access_token,
refresh_token}` beside `data`. django-mojo sends it when the request ended every
other session of the caller's own account — today a save that changed the
caller's own password (for example an admin using "Set password" on their own
row). The tokens the request was sent with are already dead, so the boundary
stores the new pair through the auth hook `tokensReplaced`, in the storage the
session already lives in. Callers do nothing; the realtime socket reconnects
with the new token. No `tokens` means no change. A token refresh that was in
flight when the session was replaced is discarded when it answers, success or
401: it was for the old session, and it neither overwrites the new pair nor
reports it unauthorized. The same guard keeps a late refresh from signing a
user back in after a sign-out.

`FetchOpts.beforeSend` is an optional synchronous final validity check, invoked
after the auth gate refreshes credentials and before headers/network activity.
The packaged app uses it to recheck its source-generation binding at the cookie
boundary. Throwing rejects the request. Ordinary consumers need no callback.

Live non-2xx responses and mock `status:false` envelopes preserve the same
shape. Modern envelopes use numeric top-level `code` plus a string semantic
`error_code`; numeric legacy `error_code` remains a status fallback. Failed
envelopes always reject. Structured `data` can contain deliberately safe
recovery evidence, but callers must still avoid logging it indiscriminately.

A handler's **flat refusal inside an HTTP 200** — a top-level
`success:false`, as a model action answers — rejects too, on every call
through the boundary (`mojoCall`, `mojoList`, `mojoGet`, `mojoSave`,
`mojoDelete`, `mojoMetrics`, `mojoScopedCall`). It throws
**`ActionRefusedError`**, a `MojoError` with `status: 200`, `message` = the
server's `error` (or `message`) text, `errorCode` = the string refusal
`code`, and `data`/`result.payload` = the full reply; a raw call's label is
its request path. A wrapped `{status:true, data:{success:false}}` is **data**
here — a successful POST can legitimately carry it. A call whose flat
`success:false` is a real answer (a connection test) passes
**`refusal: 'return'`** and reads the reply itself with `readActionResult`.
See [Upgrading to 0.3](#upgrading-to-03).

## Functions

| Fn | Wire | Returns |
|---|---|---|
| `mojoList<T>(endpoint, params)` | `GET endpoint?start&size&sort&search&<lookups>` | `{rows: T[], count, start, size}` |
| `mojoGet<T>(endpoint, id)` | `GET endpoint/<id>` | `T` |
| `mojoSave<T>(endpoint, id\|null, changes)` | `POST endpoint[/<id>]` | `T` (server-authoritative row). REJECTS on failure |
| `mojoDelete(endpoint, id)` | `DELETE endpoint/<id>` | `void` — server answers `{status:"deleted"}` (string; deliberate) |
| `mojoDownload(endpoint, params, 'csv'\|'json')` | `GET endpoint?download_format&filename&<filters>` (start/size stripped) | triggers a browser download of the WHOLE filtered set |
| `mojoMetrics(params)` | `GET /api/metrics/fetch?slugs&range&granularity` | `{labels, datasets:[{label: slug, data}]}` — normalized from the wire's `{data:{slug: number[]}, labels}` |

Wire facts (measured against live django-mojo): list sort is `'-field'`
desc; filters are Django lookups (`field`, `field__in=a,b`,
`field__icontains`, `field__gte`, `field__isnull=true`); the daterange
triple is `dr_field/dr_start/dr_end`; datetimes serialize as epoch seconds;
unknown params are silently ignored by the server.

`mojoGet`, `mojoSave` and `mojoDelete` take an optional last argument,
`{ unscoped?: boolean }` — the record-route opt-out from a registered
endpoint scope (see "Record routes vs custom views" below). `defineModel`
passes it for you.

The executable mock coerces comparisons narrowly: both operands must be
fully numeric for numeric comparison; temporal comparison only recognizes
canonical `YYYY[-MM[-DD]]` or full ISO datetime shapes; everything else is
text. This keeps numeric IDs (`10 > 2`) and `User.dob` DateFields correct
without turning arbitrary date-looking labels into timestamps. The showcase
Filters demo exercises both `dob__gte=YYYY-MM-DD` and epoch-backed `dr_*`.

Mock-only contract controls are exported in development: call
`armMockReauth(method, path)` to make one authenticated method+path match
answer 440. Ordinary requests and real transports are unaffected.

## Actions — `mojoAction` / `readActionResult`

django-mojo POST_SAVE_ACTION handlers can refuse **inside an HTTP 200**, in
two wire shapes — flat `{success:false, code, error}` or wrapped
`{status:true, data:{success:false, …}}`. The unwrap boundary rejects the
flat shape for every call (see the envelope section above); the wrapped shape
can be ordinary data on a successful POST, so only the action layer, which
knows it posted an action, reads it as a refusal. `mojoAction` and
`useAction` pass `refusal: 'return'` to unwrap and read the reply
themselves, so their error names the action rather than the path (envelope
`status:false` is a different failure and already rejects). Never
hand-sniff these shapes; there is one reader:

- `readActionResult(body)` → `{ok, code, error, payload}`. `payload` merges
  the envelope with the action dict (action fields win), so one-shot
  secrets/counters read from one place whichever direction they rode.
  Payload `status:false` (the `revoke_sessions` spelling) also refuses;
  bodies with no flag resolve `ok: true`. A refusal with no string `error`
  takes its text from a string `message`; numeric codes are ignored.
- `mojoAction(endpoint, id, action, payload?)` — the raw-path primitive:
  POSTs `{[action]: payload ?? true}` to `endpoint/<id>` under
  `withFreshAuth`, normalizes the reply, and **REJECTS with
  `ActionRefusedError`** (a `MojoError` with `status: 200`, `errorCode` =
  the refusal code, `message` = the server's text) on an inside-the-200
  refusal. Returns the `ActionResult` on success.

Which to use: **model-bound → `defineModel(...).useAction`** (same
normalizer + cache maintenance; see defineModel.md "Action refusals" for
`refusal: 'reject' | 'return'`); **raw one-off action POST →
`mojoAction`**; **never** parse `success`/`status` off an action body at a
call site. Diagnostics whose flag is a result datum (connection testers)
either declare `refusal:'return'` on the model or, posted raw, pass
`refusal: 'return'` to `mojoCall` and read the verdict with a comment.

## Endpoint scoping — the middle tier

The model layer needs no scope on record routes — `<endpoint>/<id>` gets,
saves, deletes and actions send none, because the server binds the row's own
group (see "Record routes vs custom views" below). A model create on a
registered family sends the active group ([defineModel.md](defineModel.md#group-scope)).
Everything hand-rolled
with `useQuery` + `mojoCall` historically forgot the scope param — the largest
bug class in the first consumer audit (eight files, every one a raw read or
verb missing its `group`). The middle tier makes the raw path as safe as the
blessed one:
apps *declare* their scoped endpoint families once, and every helper —
plus a dev tripwire in the transport itself — enforces the declaration.

### `registerEndpointScope(prefix | prefix[], {key?, required?, format?})`

App-side, at boot (before the first fetch). Longest registered prefix wins;
re-registering a prefix replaces it. `key` defaults to `'group'`, `required`
defaults to `true`; `format` maps the group id to the wire value for
spellings like `account=group-<pk>`. Import it from `portal-mojo/client/runtime`
or `portal-mojo/client`; both share one registry:

```ts
import { registerEndpointScope } from 'portal-mojo/client/runtime';

registerEndpointScope('/api/wallet/', { key: 'group' });
registerEndpointScope('/api/mojoverify/', { key: 'group' });
registerEndpointScope('/api/store/order', { key: 'gid' });
registerEndpointScope('/api/invoicing/', { key: 'account', format: (id) => `group-${id}` });
```

The base admin portal registers none — it is deliberately no-group. A
`required` scope that cannot be resolved fails loudly (throw or disabled
query, below); `required: false` families only inject when a group is active.

### Where the group id comes from

`GroupProvider` **owns** the active group. Three rules decide which group a
request carries:

1. **Hooks read the group context.** `useScopedQuery`, `useCan` and
   `CollectionSelect` take the group from `GroupContext` at render time.
   Under a mounted `GroupProvider`, `useScopedQuery` uses the context and
   nothing else: a null context group means *no group*, never "whatever the
   signal still holds". Only with no provider mounted at all does it fall
   back to the signal.
2. **Plain functions read the signal.** `mojoScopedCall` and `mojoRpc` have
   no React context, so the provider mirrors its *resolved* group into a
   module-level signal (`setActiveGroupSignal` / `getActiveGroupId`). It
   writes the signal in the **layout phase** of the commit, before any child
   query starts its fetch, so the first request after a group switch already
   carries the new group.
3. **An explicit `group` id wins everywhere**, on hooks and plain functions
   alike. `group: null` differs: on `useScopedQuery` it means "unscoped by
   choice"; on `mojoScopedCall` and `mojoRpc` a null `group` is treated as
   not passed and the signal is used.

Do not read `localStorage.active_group_id` yourself: the URL `?group=` param
BEATS the stored id (group.tsx resolution order), and only the provider
computes that resolution.

**Recommended default**

- Reads: `useScopedQuery`.
- Writes and other calls from event handlers: `mojoRpc` / `mojoScopedCall`.
- A query you write by hand with `useQuery`: put the group id in its key
  (`['things', group?.id]`). The package cannot key a hand-rolled query for
  you, and a key without the group serves one group's rows to the next.

**While the group is resolving.** At boot, or on a switch the cache was not
seeded for (`?group=`, or the fallback after a failed load), the provider
reports `loading` with a null group. `useScopedQuery` holds a registered
query, required or optional, **disabled** for that window, so nothing goes
out under the previous group or unscoped. A query given an explicit `group`
option is not held: it has nothing to wait for. A plain `mojoScopedCall` in the
same window sees an empty signal: a required family throws in dev and an
optional one goes out unscoped, exactly as at boot. Gate on `loading` or
render under `RequiresGroup`.

**Upgrading.** A blanket "invalidate everything when the group changes" is
no longer needed for `useScopedQuery`, nor for hand-rolled queries whose key
carries the group id.

**Caveats**

- A child's own `useLayoutEffect` runs before the provider's and still sees
  the previous group in the signal. Use a hook, or pass `group` explicitly.
- A fetch started during render (`useSuspenseQuery`, `fetchOptimistic`) runs
  before the commit, so the signal is not yet current. Pass `group`
  explicitly.
- Signed out with a stored group, the provider is not `loading`, so an
  optional family can fire once unscoped and again after sign-in. Scoped
  product routes sit behind `RequireAuth`; nothing is held for this case.

### `useScopedQuery<T>(path, params?, {read?, group?, ...queryOpts})`

`useQuery` over a scoped GET. The registered spelling is injected into the
request params, and the group id rides the query key —
`[path, params, gid]` — so a brand switch can never serve another brand's
cached rows, while invalidation by `[path]` prefix keeps working. Keep that
key discipline if you write a raw scoped query by hand.

While the provider is still resolving its group, a registered query with no
explicit `group` is held disabled (see above). When a REQUIRED scope has no active group, the query renders **disabled** —
and a disabled query has *neither data nor error*. Do not draw an empty box
or a spinner that never resolves: state the wait honestly at the call site
("select a brand to load …").

### `mojoScopedCall` / `mojoRpc`

- `mojoScopedCall(path, opts)` — `mojoCall` with the registered scope
  injected: into `params` for parameter-only requests, into the `body` when
  a body is present. Throws in dev when a REQUIRED scope cannot be resolved
  — an unscoped write to a scoped family must never leave the machine.
- `mojoRpc<T>(path, body, opts?)` — the scoped RPC verb: POST `body` under
  `withFreshAuth` with the scope injected; resolves `env.data as T`.
  Action-shaped `{key: payload}` saves belong to `mojoAction`, not here.

### `mojoAction` sends no scope

`mojoAction(endpoint, id, action, payload?)` posts exactly
`{[action]: payload}` to `<endpoint>/<id>` and never adds a scope key, on any
family, with or without an active group. Two reasons:

- A REST record route needs no group. django-mojo authorizes the request
  against the **row's own** group, whatever the caller sends.
- A `group` in the body is not only a selector there: the save handler
  writes it as the row's `group` field, and its presence turns the action
  into a full field save. An action on a record read outside the active
  group could move that record to the active group.

The call is declared `unscoped: true`, so it passes the dev tripwire on a
registered-REQUIRED family. Earlier versions injected the scope here.

### The dev tripwire — and `unscoped: true`

`assertScoped` runs inside the unwrap boundary on **every** dev request: a
registered-REQUIRED path whose params *and* body both lack the scope key
throws before the request leaves the machine, naming the registration and
the fix. So even a raw `mojoCall` that bypasses every helper still fails at
the desk, not in production data. Passing the scope explicitly satisfies it;
for the rare genuinely-global call to a scoped family, mark it
`{ unscoped: true }` — an explicit, greppable opt-out. Production builds
skip the check (`import.meta.env.DEV` only); it is a development tripwire,
not a runtime gate.

### Record routes vs custom views

Two kinds of URL end in an id, and only the caller knows which it has:

- **REST record routes** — the model's own `<endpoint>/<id>` (get, save,
  delete, POST_SAVE_ACTIONS). The server binds the row's group; send no
  scope. `defineModel`'s record hooks, the generic `useModel` and
  `useSaveModel` (with an id) and `mojoAction` already declare these
  `unscoped: true`. A raw call to one does the same:
  `mojoGet(endpoint, id, { unscoped: true })`.
- **Custom views on a record path** — `requests/<id>/resend`, a download by
  id, any view the backend gates with a group permission decorator. These
  read the group from the request and **do** need it: keep using `mojoRpc` /
  `mojoScopedCall` / `useScopedQuery`, which inject it.

No path rule can tell the two apart, so the tripwire does not try. A
collection create (`POST <endpoint>`) is not a record route: the group on
the request decides where the new row lands, so pass it in the body.

## App mock routes

The built-in mock answers only the package's own endpoints. A portal adds its
own endpoints with `registerMockRoutes` (hand-written handlers) or
`registerMockModel` (a whole REST model). Both come from `portal-mojo/client`
and `portal-mojo/client/runtime`. Register at boot, before or after the first
request: the mock reads the registry on every request. Outside the mock
transport (`VITE_MOJO_API` set, or packaged Admin) every call is a silent
no-op that stores nothing and never loads the mock.

### `registerMockRoutes(handler | handler[], {key?, override?})`

```ts
import { registerMockRoutes } from 'portal-mojo/client/runtime';

registerMockRoutes((method, path, opts, ctx) => {
    if (path === '/api/example/quote' && method === 'POST') {
        return ctx.ok({ total: Number(opts.body?.qty ?? 1) * 5 });
    }
    return undefined; // not mine: fall through
}, { key: 'example-quote' });
```

- A handler returns a body, `undefined` to fall through, or a Promise of
  either. `opts` is `{method, params, body, headers}` (copies; mutating them
  changes nothing).
- `ctx.user` is the bearer's user (`default` graph) or `null`.
  `ctx.list(rows, params?, {search?, defaultSort?})` runs rows through the
  built-in list pipeline. `ctx.ok(data, extra?)`, `ctx.fail(error, code = 400)`
  and `ctx.denied(code = 403)` build envelopes.
- The call returns an unregister function. `resetMockRoutes()` removes
  everything.

### `registerMockModel({endpoint, rows, …})`

```ts
import { registerMockModel } from 'portal-mojo/client/runtime';

registerMockModel({
    endpoint: '/api/example/order',
    name: 'Order',
    rows: () => seedOrders(),        // or an array; cloned on first use
    search: ['number', 'customer'],  // default: every string field
    defaultSort: '-created',
    onSave: (row) => (row.qty < 1 ? 'qty must be at least 1' : undefined),
    allow: { delete: false },
    // auth: false,                  // default true: a signed-in caller is required
});
```

| Request | Answer |
|---|---|
| `GET endpoint` | A list through the built-in pipeline: `start`/`size`, `'-field'` sort, Django lookups (FK `group=3` included), `search`, the `dr_*` triple. With `download_format=csv\|json`, the whole filtered set as an export. |
| `POST endpoint` | Create. Numeric ids get max+1; string ids need `id` in the body. Stamps `created`/`modified` (epoch seconds). |
| `GET endpoint/<id>` | `{status: true, data, graph: 'default'}`, or `<Name> not found` (404). |
| `POST endpoint/<id>` | Update: merges the body, stamps `modified`. |
| `DELETE endpoint/<id>` | `{status: 'deleted'}`. |

`onSave(row, body, {created})` runs before a create or update is stored; a
returned string is a 400 and nothing is stored. `allow.{create,update,delete}:
false` answers 403 (`DELETE not allowed: Order`). `serialize(row, graph)`
shapes the wire row. With `auth` left on, an anonymous call is a 401. Only
`endpoint` and `endpoint/<id>` match; deeper paths fall through.
Re-registering an endpoint replaces the model and re-seeds its rows.

### Precedence

- App routes run before the built-ins, in registration order, and may
  override a built-in path. `undefined` falls through to the next app route,
  then the built-ins, then the `No mock for` 404.
- The built-in sign-in paths are protected: `/api/login`,
  `/api/token/refresh`, `/api/user/me` and the built-in `/api/auth/*` cases
  (config, TOTP, SMS, password reset, magic link, exchange, passkey login). A
  registration is not consulted for them unless it passes
  `{override: true}`; each skip is logged once with `console.info`. Other
  `/api/auth/*` paths reach app routes normally.
- `armMockReauth(method, path)` covers app routes: the armed call answers 440.

### Keys and HMR

Always pass `key`. Re-registering a key replaces the entry in place and keeps
its position; an array under one key is one entry, replaced as a group. A
single named function defaults to its name. An anonymous handler or an array
without `key` warns and cannot be replaced, so a hot reload would leave the
stale copy answering first.

### What a body may be

- A plain object that survives `JSON.stringify` (a `Date` arrives as a
  string). Anything else is a 500 failure envelope.
- A present `status` must be `true`, `false` or `'deleted'`; anything else is
  a 500. `status: false` without `error` gets `'Request failed'`.
- A body without `status` passes through, because the wire has bare bodies
  too, and warns once per path.
- A handler that throws is a 500 carrying its message.

## Mock admin contracts

The mock carries measured GroupView/admin transports, not UI-shaped
shortcuts:

- group API keys use `/api/group/apikey`; ordinary/default rows omit the raw
  token, create returns it, and only explicit `graph=token` reads it later;
- webhook subscriptions validate HTTPS URLs, reject URL credentials, and
  keep metadata detail-only; `/api/group/webhook_secret` is the deliberate
  read/rotate secret endpoint;
- member invites stamp the requested group and member edits preserve the
  backend permission-dict behavior; group incident rows filter through
  `/api/incident/event?group_id=`;
- `/api/auth/config` resolves defaults → deployment → root → child, replaces
  lists, preserves nested dict keys, ignores unknown/inactive UUIDs, and
  returns only the public whitelist;
- settings keep plaintext for secret rows in a private mock slot, while every
  wire response carries `value:''` + `display_value:'******'`. Payload order
  deliberately mirrors live `set_value`: serialize `is_secret` before
  `value`. Non-null group scopes enforce `(key, group)` uniqueness; repeated
  global `(key, null)` rows remain possible because PostgreSQL NULL uniqueness
  does. REST delete is denied;
- metrics permissions are top-level `/api/metrics/permissions` responses, not
  model envelopes. Single permission reads may be strings, multiple are
  lists, and cleared values read as null. Clearing/deleting retains the
  account row in the list, matching the separate Redis account index.

Stable mock permission identities (password `mojo`) make gates reproducible:
`ian@mojoverify.com` is only an odd-group admin;
`security.viewer@nativemojo.com` has global security/geofence view;
`security.manager@nativemojo.com` has security/geofence/settings/metrics
management; `groups.manager@nativemojo.com` has global groups/users
management. `/api/geo/check?__mock_country=CN` is the deterministic public
deny case; the default US case allows.

The record-feed mock follows the shared Django feed shape rather than a
component-specific adapter. `/api/incident/ticket/note` and
`/api/incident/incident/history` return the newest 100 rows, support parent
and group filtering, and explicitly use `graph=default`. Posts reject unknown
parents, inherit the parent's group, stamp the authenticated user, embed that
user in the response, and keep `media` null.

Bouncer operator data is available to the stable global security identities:
signals and devices provide seeded list/detail graphs, while bot signatures
exercise create, update, uniqueness validation, and enable/disable; DELETE
matches the live endpoint's denial. The security
viewer is read-only; the security manager can mutate supported resources.
Signal detail deliberately omits `token_nonce`: it is neither needed by the
admin portal nor safe to type, store, or cache as operator-facing data. Block
and monitor decisions are also seeded into the incident-event feed. The
read-only `/api/incident/incident` mock follows the real reporter contract:
Bouncer device investigations filter the security category and search the
incident details for the device MUID, without invented model linkage.

The mock-only component showcase signs in as
`showcase.operator@nativemojo.com`, an explicit broad demo identity. The
narrow `security.viewer`, `security.manager`, `groups.manager`, and Ian
fixtures remain unchanged for permission-boundary verification.

Communications mock parity includes `/api/aws/email/{domain,mailbox,sent,template,send}`
and `/api/account/public_message`. Credential plaintext is reduced to masks
and discarded, managed onboarding writes through the registered DNS adapter,
audit persists domain status, send may return a 2xx `failed` row, and mailbox
and domain deletes reproduce local audit cascades. Stable email/support
operator identities are listed in [admin-messaging.md](admin-messaging.md).

DNSMan's mock contract is central-state-backed and capability-first. Stable
identities `dns.viewer@nativemojo.com`, `dns.manager@nativemojo.com`, the
group-1-only member `dns.tenant@nativemojo.com`, and the house-only superuser
`dns.platform@nativemojo.com` (password `mojo`) exercise the exact global
view/manage, tenant, and platform split. Credential
assignment searches only `/api/dnsman/credential/group-choice`; an exact
selection hydrates with `?id=…`, and inactive or over-depth groups never
appear. First-link verification failure creates no row. Failed rotation marks
the existing row unverified while retaining its old masks. Successful raw
keys are used only by the imperative call and are never stored in mock state
or returned. Registrar confirmation tokens, legal-contact PII, WHOIS PII, and
certificate material likewise stay outside model/query state.

## Imperative file uploads

`startFileUpload(file, options?)` implements django-mojo's three stages:
initiate the File, transfer bytes to the returned capability, then reconcile
and mark the File completed. It returns a `FileUploadTask` immediately; its
`result` always resolves to a fixed `completed`, `failed`, or `uncertain`
outcome.

```ts
const task = startFileUpload(file, { fileManagerId: 12, groupId: 4, use: 'attachments' });
const unsubscribe = task.subscribe(({ phase, loadedBytes, totalBytes }) => {
    console.log(phase, loadedBytes, totalBytes);
});
const outcome = await task.result;
unsubscribe();
```

Progress is the count reported by the actual byte transport. Multipart POST
progress therefore includes wire overhead. Provider fields are appended
before `file`, and the browser owns the multipart boundary. The #1485 response
keeps `upload_url`, `method`, `fields`, and `headers` flat beside the safe File
lifecycle fields. PUT and POST are supported only. The server-echoed MIME type
governs the byte request.
Root-relative direct-upload paths missing the deployment's `/api` prefix are
repaired before transfer. API Bearer and DUID headers are never forwarded;
an unsafe backend-provided Bearer transfer header produces only a fixed safe
outcome.

Snapshots and outcomes never contain capability URLs, provider fields or
headers, API bearer/DUID values, raw response bodies, or File URLs. A completed
outcome exposes only an `UploadedFileRef`: authoritative id, name, MIME, size,
category, manager id, and group id.

Every task generates one private strict `idempotency_key`. `cancel()` aborts
current work. Even an initiation abort is `uncertain` with a
nullable File id: the server may have committed before the response became
observable. `recover()` cannot act without an id and returns the same outcome;
calling `retry()` replays the same key so a committed-but-lost initiation
returns the same File. Cancellation after a known initiation, dropped provider responses,
and ambiguous completion responses are likewise `uncertain`, since remote
bytes or a completed File may already exist. `recover()` reconciles and
attempts completion without replaying bytes. `retry()` reconciles first and
replays the retained private capability only while the File is still
uploading. If reconciliation proves failed/expired, that same Retry rotates to
a fresh key and attempt; completed replays need no target. Both are single-flight and generation guarded. A successful
completion POST is never authoritative by itself; a following File GET must
confirm `completed` before the task returns success. Completed scalar
`file_manager_id` and `group_id` must match an explicitly selected destination.

## `mojoQueryDefaults()`

Spread into the app's `QueryClient` defaults. Provides: no retry on 4xx
`MojoError`s or `ActionRefusedError` (deterministic failures), `networkMode: 'always'` under the
mock ('online' live), and `refetchOnWindowFocus: false` (freshness comes
from explicit refresh + opt-in autoRefresh — focus storms read as phantom
fetches).

## Errors

- `MojoError{message, status, errorCode, data}` — server-reported failure;
  `message` is the server's text, `status` is numeric, `errorCode` preserves
  the semantic wire code, and `data` preserves safe structured evidence.
- `AuthRequiredError` — thrown by the pre-request gate when a request needs
  a session that doesn't exist (synthetic 401; no network was touched).

## Upgrading to 0.3

0.3.0 is a breaking minor release: a raw call through the unwrap boundary
now **rejects** a flat HTTP-200 refusal (top-level `success:false`) with
`ActionRefusedError` instead of resolving it.

- Find raw `mojoCall` / `mojoScopedCall` sites that read a top-level
  `.success`. Those refusal checks are now dead code: delete them. Their
  `catch` receives `ActionRefusedError`, which is a `MojoError`, so existing
  `instanceof MojoError` handling keeps working.
- A call whose flat `success:false` is a real answer, such as a connection
  test, adds `refusal: 'return'` and keeps reading the reply.
- Reads of a wrapped `data.success` are unaffected.
- `err.errorCode` carries the refusal code and `err.data` the full reply, so
  the server's reason is no longer lost.
- `defineModel` actions and `mojoAction` behave as before.

`mojoCall` accepts optional `idempotencyKey` for a reviewed operation receipt. The
transport validates 1–128 ASCII receipt characters (`A-Z`, `a-z`, `0-9`, `.`, `_`,
`:`, `-`) and emits only the `Idempotency-Key` header. It does not expose arbitrary
custom headers or record the key with sensitive bodies. Preserve the same receipt
for a deliberate retry of the same operation; observe uncertain outcomes before
creating another operation.
