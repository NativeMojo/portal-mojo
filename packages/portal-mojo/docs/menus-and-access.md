# menus & access — global Admin, product menus, permissions, group context

```ts
import { registerMenus, setDefaultMenu, SidebarNav, Guarded, RequiresGroup, GroupSwitcher } from 'portal-mojo/ui';
import { useMe, useCan, useAuthSnapshot, useActiveGroup, GroupProvider, hasPermission, registerPermissionCategories } from 'portal-mojo/client';
```

## Menu registry + SidebarNav (A4)

Menus are DATA registered once (`registerMenus([...])`); the active menu is
**derived** from (route, active group, me) — no mutable menu state.

```ts
registerMenus([
    { name: 'admin', scope: 'global', presentation: 'accordion', items: [
        { divider: 'Main' },
        { id: 'identity', label: 'Identity & Access', icon: 'bi-people', children: [
            { label: 'Users', route: '/users', permissions: 'view_users' },
        ]},
    ]},
    { name: 'project', scope: 'group', groupKind: 'any', items: [ /* product menu */ ] },
]);
setDefaultMenu('admin');
```

Resolution: route containment in registration order (group menus eligible
only under a kind-matched active group) → defaultMenu → first non-group
visible. Items support `permissions` (any-of) ∧ `requiresGroupKind`;
dividers with no visible children drop. Only the destination row is selected;
an accordion parent is a neutral disclosure control and opens for its active
child. `exact: true` end-matches both the visual selection and `aria-current`.
`scope: 'admin' | 'group' | 'account' | 'global'` makes ownership
explicit; legacy `groupKind` menus still infer group scope. Static rendering
remains the default for compatibility. `presentation: 'accordion'` enables
searchable, single-open-section navigation. Give accordion parents stable
`id` values; `keywords` add non-rendered search terms, and
`permissionClauses` express AND-across / any-within checks when both a section
and its route have gates.

The standalone Admin app registers one global accordion menu and does not
mount `GroupProvider` or `GroupSwitcher`. Admin is system-wide: selecting a
group must never change which Admin pages or grants are visible. A product
portal owns its group-scoped menus and switcher. When it embeds Admin sections,
those routes still run inside a global-scope boundary so active-member grants
cannot satisfy `sys.*` or Admin section permission checks.

Until the identity bundle is fully consolidated, the app-local `/users` and
`/groups` routes must carry their own system-pinned route and menu clauses in
addition to nested control gates. A Group opened from `/groups` is inspected
route data only: it must not call `setActiveGroup`, add `?group=`, or treat an
active product membership as Admin authority.

`<SidebarNav collapsed onRequestExpand>` provides the compact icon rail.
Collapsed category buttons expose CSS tooltips and expand on click, Enter, or
Space. Accordion search matches labels plus `keywords` and reports its result
count through a live status region.

Admin section bundles contribute through `adminSectionsMenu`. Use
`{grouped: true, presentation: 'accordion'}` for the domain-grouped Admin
experience. Routes remain mount-relative; multiple embedded root sections
share one `/system` landing instead of emitting duplicate index routes.
Generated Admin destinations are exact matched, so an embedded mount’s root
Dashboard cannot remain selected on every nested page.

### Everyday Admin navigation

The built-in menu keeps the existing top-level Dashboard. Operations contains
Fleet, Maintenance, Deployments, Jobs Dashboard and Scheduled Tasks. Scheduled
Tasks stays primary because its audience can lack access to Jobs Dashboard. Domains & Hosting contains
Domains, Certificates and Serving. Storage has its own group. Configuration
contains GeoLocation and Settings. Purpose-specific dashboards are welcome;
their labels identify the task and their content should not duplicate Admin
Dashboard. These menu changes do not change Dashboard content.

`AdminRoute.searchOnly` is presentation metadata, carried to `MenuItem.searchOnly`.
Accordion menus show these secondary tools in navigation search and while that
exact destination is active. Static menus keep all entries. Permission filtering
happens before search; section/route clauses and literal-superuser gates still
apply. All routes remain registered, including embedded mounts and direct links.

Fleet exposes Configuration beside its capacity controls. Domains exposes
Purchases and a More menu for DNS records, provider credentials and registrant
contact; individual domain records retain their focused tasks. Serving links to
Upstreams. Jobs Dashboard links to Jobs, Runners and Scheduled tasks, each with
its own permission check. These contextual links are omitted when their target
is absent from an embedded Admin mount. Secondary tools remain searchable by
their full names without filling the ordinary sidebar.

Import the route/menu machinery from `portal-mojo/admin/core`, then import only
the registry domains the shell installs. The stable domains are `identity`,
`security`, `observability`, `operations`, `infrastructure`, `communications`,
and `assistant`. `portal-mojo/admin` remains the compatibility aggregate and
retains every historical export, but deliberately performs the legacy DNS and
Rule-field setup at import time.

Built-in routes use `loadComponent`; external sections may use `component`.
These properties are mutually exclusive. Loading and retryable error states
live inside both permission guards, so access denial performs no page import.
The infrastructure entry installs the optional managed-DNS adapter
synchronously, which makes Email-first navigation safe even before any DNS page
chunk has loaded. `admin/core` performs neither DNS nor field registration.

### Flat sections (`presentation: 'flat'`)

A section whose children should render as FLAT top-level sidebar rows under
labeled group dividers — no accordion (the persona-lens shape: a Settings
lens whose sidebar reads Brand / Access / Activity as divider groups):

```ts
{
    id: 'settings', label: 'Settings', icon: 'bi-gear', route: '/settings',
    presentation: 'flat', group: 'Brand',       // labels the hoisted home row
    children: [
        { label: 'Brand profile', route: '/settings/brand', group: 'Brand' },
        { label: 'Members', route: '/settings/members', group: 'Access' },
        // a nested child stays an accordion among the flat rows
        { label: 'Reports', group: 'Access', children: [/* … */] },
    ],
}
```

`SidebarNav` applies the exported pure `flattenMenuItems(items, ctx)`
automatically; flag-less menus pass through by identity. Semantics:

- **Divider on group CHANGE** (run semantics) — a repeated non-consecutive
  label is two runs. A registry divider immediately followed by the first
  group divider collapses (later wins).
- **The section's `route` hoists first** as its home row, `exact`-matched so
  it never prefix-lights over deep routes. The label stays the section's own
  (no auto-"Overview" — name it what you mean).
- **Nested children hoist as accordions** and RESET the run, so the next
  flat row re-emits its divider.
- **Icons fall back to the section's**; a child's `group` label joins its
  search `keywords`.
- **Gates compose section ∧ child** — a child's own `permissions` never
  bypass the section gate (stricter than the wmx source, deliberately: it
  matches the admin nav's clause idiom). An invisible flat parent drops its
  whole section.
- **Flat is presentation only.** Route resolution (`resolveActiveMenu`)
  walks the original tree, so active-menu selection cannot disagree with
  what renders. Rail density is an authoring concern — nest a long group.

The personas layer's `sectionMenuEntries` still pre-flattens its own menus;
converging it onto flat sections is a named follow-up.

## Permissions (A2) — client gates, server authority

`Me.permissions` is a dict; truthy `true` OR `1` grants. Semantics
(`hasPermission`):
- `is_superuser` → everything.
- system `admin` → full client-side grant (NOTE: the BACKEND does not
  honor `admin` as a wildcard — only `is_superuser` and category rollup.
  The client is deliberately more permissive; the server re-checks).
- category → granular rollup (`users` grants `view_users`… — one-way);
  apps extend via `registerPermissionCategories({cat: [perms]})`.
- `sys.X` is the user-only form of `X`: it resolves the user's own `X`
  (direct or category rollup) and never consults the group member.
- Otherwise the ACTIVE GROUP MEMBER's permissions fold in (member `admin`
  grants within the group only).

`useCan(permission | permissions[]) → {can, isLoading, me}`;
`<Guarded permission="view_admin" fallback?>…</Guarded>` renders nothing
(or fallback) without the grant — fail-closed.

### Which check do I use

Every gate (`useCan`, `<Guarded>`, menu `permissions`/`permissionClauses`,
DetailView and FormView tab gates) calls `hasPermission`, so the key you
write picks the mode. There is no separate user-only hook.

| What the gate protects | Key to use | Example |
|---|---|---|
| A group page or action (the active member may grant it) | unprefixed key | `useCan('manage_group')` |
| Something that belongs to the user, or to the whole platform | `sys.`-prefixed key | `useCan('sys.manage_billing')` |
| Both (either grant is enough) | an array mixing the two | `['sys.manage_billing', 'manage_group']` |

An unprefixed key on a user-level or platform control is a bug: a member
`admin`, or a member holding that key, shows the control and the server
then refuses the request. If your app has a local "check the user only"
helper, replace it with `sys.`-prefixed keys through the same APIs.

Semantics (`npm run verify:permissions` pins the rows marked yes):

| Case | `X` with a member | `sys.X` with a member | Pinned |
|---|---|---|---|
| `me` null (loading or anonymous) | false | false | yes |
| `is_superuser` | true | true | yes |
| User holds `X` or its category | true | true | yes |
| Only the member holds `X` | **true** | **false** | yes |
| Only the member holds `admin` | true on the client, see below | **false** | `sys.X` column only |
| Only the member holds `X`'s category | false on the client, see below | false | `sys.X` column only |
| User holds `admin` | true on the client, see below | true on the client, see below | no |
| Array | any-of, per element | any-of, per element | yes |

Outside a `GroupProvider` the two forms agree. Categories added with
`registerPermissionCategories` roll up under `sys.` too, for the user only.

**Known differences from the server — don't rely on these.** The server is
authoritative. No gate may depend on either `admin` wildcard, and these rows
may change when the client is brought in line:

| Case | Client today | Server |
|---|---|---|
| User holds `admin` | passes every key, including `sys.*` | no wildcard, so the request is refused |
| Only the member holds `admin` | passes every unprefixed key | no wildcard, so the request is refused |
| Only the member holds `X`'s category | fails the unprefixed key | passes for a domain category's `view_`/`manage_` forms |

## Group context (A3)

Product portals place `<GroupProvider>` at the app root. `useActiveGroup() → {group, member,
loading, accessDenied, setActiveGroup, clearActiveGroup}`. The active group id rides the
REAL `?group=` search param (hash-safe, deep-linkable) with localStorage
fallback; activating a group fetches the caller's member record
(`/api/group/<id>/member`) whose permissions feed `useCan`.
`GroupSwitcher` is the searchable tree picker (300ms server search,
embedded-parent rows, kind chips); `RequiresGroup` wraps pages that need a
group and shows the pick-a-group state otherwise. Do not install these in the
standalone Admin shell; they belong to group-scoped product navigation.

The stored group belongs to the user who chose it. When a different user signs
in on the same browser, the provider starts with no group: it clears the stored
id, its own state and `?group=`. A group link opened at that sign-in is
therefore dropped once, and the user picks again. A link counts as the last
user's of its tab, and the stored id as the user's who stored it. So one stored
id is kept: a choice this same user already made in another tab. This tab still
starts with no group, and the next page load uses that choice. If the browser
refuses to store a choice, only the link carries it. `setActiveGroup` and
`clearActiveGroup` do nothing when called from one user's page after a different
user has signed in, for example after a slow save. Called from a signed-out page
they act for whoever signs in, so a login handler can pick the new user's group.
The same user signing in again keeps their group and link, and so does the first
sign-in on a browser. Signing out alone changes nothing. No setup is needed.

`<GroupProvider autoSelect>` (off by default) activates the group of a user who
can open exactly one, when no link or stored choice names one. The server's
list includes child groups, so a member of one group that has children can open
several. With none or several nothing happens, and the app's own choose panel
shows. System users (superusers, and anyone directly granted `view_groups`,
`manage_groups`, `manage_group` or `groups`) are skipped, because they can list
every group. A group the user clears stays cleared until the page reloads, the
provider is mounted again or another user signs in. If the list fails to load,
the provider warns in the console and stays groupless.

A cached group and membership remain resolved during network errors and server
5xx responses. The URL, stored selection and active-group signal stay in place.
An unresolved initial group still follows the URL/stored fallback chain.
Group 401/403/404 suppress the cached group immediately and run that fallback;
membership 401/403/404 keep the group identity but expose `member: null` and
`accessDenied: true`. These definitive denials do not retry.
Once denied, a later network failure or selecting an old switcher row cannot
restore cached grants. Recovery requires successful guarded group and member
reads; membership-only denial requires a successful member read.

A private workspace must treat `accessDenied === true` as a boundary: cancel
pending work, hide cached private results and remove temporary preview URLs.
Removing `member` only removes member-derived grants; user/system grants may
still satisfy `useCan`. This flag is not a loading state. Global Admin clears
it along with the group/member context. The server checks every request.
Provider requests check their candidate group, selection generation and authenticated actor both
before dispatch and after resolving, and consume TanStack's cancellation signal.
Provider teardown invalidates pending request closures even if another query
observer keeps their cache key alive.
