# portal-mojo (the package)

The React portal toolkit for django-mojo. Ships as **TypeScript source** via
subpath exports — consumers compile it with their own Vite + TS
(`moduleResolution: "bundler"`); there is no package build step here.

```bash
npm install portal-mojo react react-dom react-router-dom @tanstack/react-query
```

**Per-component reference docs (written for AI context): [`docs/`](docs/README.md).**
**Upgrading from 0.2:** raw calls now reject a flat HTTP-200 refusal — see
[Upgrading to 0.3](docs/client.md#upgrading-to-03).
Live demos for everything: run `npm run dev:showcase` → **Develop → Components**.

## Subpath surfaces

The `client/runtime`, `ui/shell`, `admin/registry`, and Assistant launcher
subpaths are stable, narrow package boundaries for first-party portal shells
and advanced hosts. They intentionally expose only the runtime pieces needed
at application startup; use the broader compatibility surfaces when those
additional exports are required.

| Subpath | Surface |
|---|---|
| `portal-mojo/client` | Typed django-mojo protocol layer: envelope unwrap at exactly one boundary (a failed save **rejects**), `start`/`size` paging, `'-field'` sort, Django lookups, the URL-synced `useTableParams` store (single source of truth for table state), TanStack Query hooks. Auth client: password / magic-link / passkey login, forgot/reset, cross-origin handoff (`?auth_code=` scrub-before-network), single-flight refresh + pre-request gate (synthetic-401 reject, `/api/token/refresh` recursion guard), `X-Mojo-UID` device header, `getAuthSnapshot`/`subscribeAuth` for React. Auth-challenged realtime transport: `RealtimeProvider`/`RealtimeClient`, refcounted topics, typed event projection, and a deterministic mock. Boot auth with `initAuth()`. The in-memory HTTP mock transport lives here too — it is the wire contract's executable spec and evolves in lockstep with the client (any seeded active user logs in with email + `"mojo"`). |
| `portal-mojo/client/runtime` | Stable, narrow client boundary for first-party application runtime code. It omits eager mock-test controls; the mock transport itself loads on the first mock request. |
| `portal-mojo/ui` | Mission-control UI: `ModelTable`, `FilterBar`/`FilterPills`, `SchemaForm`/`formModal`, `DetailView`, `RecordFeed`, `AttachmentQueue`/`UploadQueue`, `ImageEditor`/`imageEditorModal`, awaitable native-`<dialog>` `modal`, `toast`, `ThemeProvider`, `UserMenu` (top-nav account menu), `Guarded` (permission slot), `GroupSwitcher` (searchable tree selector), `RequiresGroup`, the sidebar engine (`registerMenus`/`setDefaultMenu` registry + `SidebarNav` — static or searchable accordion with a compact icon rail; global and group scopes are explicit), `Badge`/`MetricCard`/`Spark`, `fmt` formatter namespace. |
| `portal-mojo/ui/shell` | Stable, narrow boundary for application-shell primitives: theme, guards, menus/sidebar, right panel, account menu (`UserMenu`), modal/toast hosts, password helpers, and formatters. |
| `portal-mojo/charts` | Dependency-free SVG charts: `SeriesChart` (line/bar/area, stacked bars, legend toggle, crosshair tooltip) and `MetricsChart` (granularity/range/type control bar for `/api/metrics/fetch`). |
| `portal-mojo/admin/core` | Side-effect-light Admin contracts and host: `AdminSection`, the discriminated `AdminRoute` XOR, `adminSectionRoutes`, `adminSectionsMenu`, and `AdminLazyPage`. |
| `portal-mojo/admin/registry` | Stable, narrow built-in `ADMIN_SECTIONS` roster for first-party hosts, without broad page barrels. It installs the optional Email→DNS adapter synchronously so communications routes work before DNS navigation. |
| `portal-mojo/media` | React Media Projects and authenticated transport. The same browser-native editor is available at `portal-mojo/media/editor` with `portal-mojo/media.css`. See [Media Projects](docs/media-projects.md). |
| `portal-mojo/assistant` | Customer profile Assistant launcher and public scope/protocol types. See [Customer Assistant](docs/customer-assistant.md). |
| `portal-mojo/assistant/launcher` | Lightweight customer launcher over the existing RightPanel provider; panel loads on open, with no admin controls. |
| `portal-mojo/billing` | A customer's own bills: `<BillingPages>`, a ready-made area on one route, and the hooks under it. Also the money, request and error helpers that staff pages share. No Admin code. See [Billing pages for customers](docs/billing-pages.md) and [Billing](docs/billing.md). |
| `portal-mojo/admin/billing` | Staff billing: models, types and ready-made pages. A project adds `BILLING_ADMIN_SECTION` to its Admin or `billingPortalPages` to a business's portal; `ADMIN_SECTIONS` leaves it out. See [Staff billing pages](docs/admin-billing.md). |
| `portal-mojo/admin/assistant/launcher` | Stable, narrow shell launcher boundary without the Assistant page/data barrel. |
| `portal-mojo/admin/{identity,security,observability,operations,infrastructure,communications,assistant}` | Narrow domain APIs and registry contributions. Built-in routes use leaf-module `loadComponent` loaders; importing `infrastructure` synchronously installs the optional Email→DNS adapter. |
| `portal-mojo/admin` | Compatibility aggregate containing every historical named export and the stable `ADMIN_SECTIONS` roster. It intentionally installs the DNS adapter and Rule field registration synchronously. New code should prefer `admin/core` plus the domains it consumes. |

### Admin route contract

Routes are an explicit XOR. A host-owned page stays synchronous; a packaged
page supplies a separately named loader. The host never guesses from whether a
value is callable.

```tsx
const extension: AdminSection = {
  id: 'billing', title: 'Billing', icon: 'bi-receipt',
  permissions: ['sys.billing'],
  routes: [{ path: '', component: BillingHome }],
};

const packaged: AdminSection = {
  id: 'audit', title: 'Audit', icon: 'bi-journal-text',
  permissions: ['sys.view_logs'],
  routes: [{
    path: '',
    loadComponent: () => import('./AuditPage').then(({ AuditPage }) => ({ default: AuditPage })),
  }],
};
```

Lazy loading, chunk-error recovery, and retry render inside section and route
permission guards, so a denied route never invokes its loader. Routes stay
mount-relative: pass no mount for `#/…`, or `{mount: '/system'}` for the same
sections under `#/system/…`. Root denial and first-visible fallback semantics
are identical in both forms.

## What the consuming app must provide

- **A CSS entry that imports the package stylesheet.** Components render
  semantic classes (`panel`, `chip`, `tbl`, …). Their rules ship with the
  package as `portal-mojo/styles.css`. In the app's Tailwind CSS entry, in
  this order:

  ```css
  @import "tailwindcss";
  @import "portal-mojo/styles.css";

  :root { /* the app's tokens, light */ }
  :root[data-theme="dark"] { /* the app's tokens, dark */ }
  @theme inline { /* the app's own token-to-utility bridge, if it has one */ }

  /* the app's own overrides, outside any layer */
  ```

  - **Import it from the CSS entry only**, never from TypeScript, and with
    no `layer()` of your own. The file carries the package's Tailwind
    `@source` and its own cascade layer. Both need the app's Tailwind pass,
    and Tailwind rejects an `@source` inside a layered import.
  - **No `@source` line for this package.** The stylesheet scans the
    package's own markup, so utility classes used in package components are
    generated without the app knowing the install path.
  - **App rules always win.** Package rules sit in the `portal-mojo` cascade
    layer, ordered after Tailwind's `utilities`. A rule the app writes
    outside a layer beats a package rule whatever its specificity or order.
    Package rules still beat Tailwind utilities.
  - **`!important` is the exception.** For important declarations the layer
    order runs backwards, so a package `!important` (a handful, in
    `calendar`, `detailview`, `loading`, `admin-dns` and `core`) beats an
    unlayered app `!important`. To override one, write the app rule with
    `!important` inside one of Tailwind's layers, for example
    `@layer components { … }`.
- **Theme tokens.** The package ships no token values. The app declares
  every name in `src/styles/required-tokens.json`, under
  `data-theme="light"` **and** `"dark"` (reference set:
  `apps/portal/src/theme.css`). `npm run verify:package` keeps that list
  equal to what the package styles read.

### Migrating from copied theme files

Apps that copied the reference app's component CSS switch to the import:

1. Delete the copied component files and the copied component body of
   `theme.css` (everything that is not a token block or `@theme inline`).
2. Keep the token blocks and `@theme inline`. Check them against
   `src/styles/required-tokens.json`.
3. Import `portal-mojo/styles.css` from the Tailwind entry, right after
   `tailwindcss`, and drop any `@source` line that pointed at this package.
4. Keep the app's own override files after it, outside any layer.
5. Re-check every override. It now beats the package rule it targets
   whatever its specificity or position, so an override that used to lose
   now applies.

An app that keeps its old copies beside the import still renders: the
copies are unlayered and win. It just stops receiving package fixes for
those rules until the copies go.

- **bootstrap-icons.** Components emit `bi bi-*` classes; the app imports the
  icon font once.
- **Providers.** Every shell supplies `QueryClientProvider` (spread
  `mojoQueryDefaults()` into its defaults), a hash router (`useTableParams` is
  built on react-router's `useSearchParams`), `ThemeProvider`, `ModalHost`, and
  `ToastHost`. Mount one auth-owned `RealtimeProvider` before any realtime hook
  or Assistant surface; individual permission-gated consumers own topic/event
  lifetimes, not the shared connection. Product portals additionally install
  `GroupProvider` so their group-scoped pages and menus can fold active-member
  permissions into `useCan`/`Guarded`; user-level and platform gates use
  `sys.`-prefixed keys, which never read the member. The standalone Admin shell deliberately
  does not install group context; it does install one
  `RightPanelProvider`/`RightPanelSlot` for the globally gated Assistant panel.
- **`VITE_MOJO_API`.** Unset → the in-package mock transport (dev default);
  set to a django-mojo origin → the real backend, same code path.

## Rules

The non-negotiables live in the repo root `PLAN.md` ("Architecture rules") and
`CLAUDE.md`. Short list: params store owns table state; one envelope-unwrap
boundary; failure is unmissable; controlled inputs only; models are
definitions + hooks (TanStack Query owns cache); `ReactNode` slots, never
trusted-HTML strings; both themes from day one.

### Owner-only AI Assistant setup

The Assistant domain includes a dedicated `/assistant/setup` page (also embedded
under the Admin mount prefix), protected by the additive literal-superuser
`AdminRoute.requireSuperuser` / `MenuItem.requireSuperuser` gate. It provides
explicit key check/save and enablement, with separate advanced Platform key,
deployed policy/safety, remote access and incident triage sections. Setup secrets
and actions stay page-local and cache-free. Fresh-auth requires key re-entry,
and deployment owns the runtime route. See [Admin Assistant](docs/admin-assistant.md)
for exact schema-2 actions, lifecycle guarantees, mock showcase and verification;
[Admin credentials](docs/admin-credentials.md) documents the shared core gate.

### Interactive maps (optional)

`portal-mojo/maps` exports `MapLibreMap` for street tiles, clustered pins and live marker updates. Install the optional `maplibre-gl` peer, import `portal-mojo/maps.css`, and supply your provider's map style. Existing `WorldMap` stays dependency-free. See [MapLibre reference](docs/maplibre.md) and the Showcase MapLibre demo.
