# Customer Assistant

```tsx
import { CustomerAssistantLauncher } from 'portal-mojo/assistant/launcher';
import { RightPanelProvider, RightPanelSlot, ModalHost } from 'portal-mojo/ui/shell';

function ProductRoot() {
  return <RightPanelProvider>
    <ProductShell />
    <ModalHost />
  </RightPanelProvider>;
}

// Keep this controller above route/detail replacements. Mount one slot in the
// current shell/detail dock, with the application's responsive panel layout.
<CustomerAssistantLauncher
  ownerId={me?.id ?? null}
  profile="kiosk_customer"
  groupId={originalSelectedGroupId}
  context={selectedKioskId ? { type: 'kiosk', kiosk: selectedKioskId } : null}
  scopeStatus={accessChecking ? 'checking' : accessDenied ? 'denied' : 'ready'}
  signal={scopeAbortSignal}
  renderTrigger={(buttonProps) => <button {...buttonProps}>AI Assistant</button>}
/>
<RightPanelSlot />
```

The broader `portal-mojo/assistant` entry exports the launcher and public
customer protocol types. The narrow `/assistant/launcher` loads the panel on
open. It does not import administrator setup, grants, upload queues or action
controls. There is no additional provider. The host supplies the existing auth
initialization, QueryClient for Me, theme tokens, icons and `styles.css`.

## Scope and ownership

`ownerId` is a positive numeric local identity fence, never request authority.
`groupId` is the original selected positive record ID; do not substitute cached
or ancestor group context. `profile` is a registered server profile slug. The
only v1 context is absent/null (fleet) or `{type:'kiosk', kiosk:<record id>}`.
No hardware identifiers, caller authorization keys or private prompt context.

`scopeStatus` accepts `ready`, `checking`, `denied`, `unavailable`. If omitted,
ready requires a complete valid scope and agreement between current JWT UID,
Me and ownerId. Explicit ready does not bypass this check. Suspend as soon as
the host starts checking access. An optional parent `signal` aborts the scope.

Keep **one launcher controller mounted** across shell/modal changes. A host
may use `renderTrigger` with `createPortal` to move only its button DOM. Do not
mount a second controller in a dialog or remount the controller on a route
change. Place the single RightPanelSlot in the current authorized dock; native
dialogs own Escape in the top layer. The panel has a visible Close control,
keyboard-operable history/composer and focus return to a connected trigger.

Owner, auth-session revision, profile, original group, canonical reference,
parent signal or host admission changes synchronously invalidate requests and
remove private content/drafts/errors/history. An already-open exact owned pane
is replaced with a fresh scope or nonprivate placeholder. Closed or unrelated
(including administrator) panes are never reopened or replaced by cleanup or
lazy completions. The existing RightPanel provider adds the small atomic
`replaceIfCurrent`/`closeIfCurrent` ownership seam for these exact-key checks;
it does not add a provider or alter ordinary open/close behavior. Logout and cross-tab token storage changes reset private
state even for the same UID. Ordinary same-tab token refresh and same-account
step-up preserve it; explicit session replacement resets it.

## Native protocol and recovery

The server must implement customer protocol v1: capabilities, one POST turn,
and native conversation collection/detail endpoints below
`/api/assistant/customer`. Every call carries profile/group/context through
`mojoCall`, with AbortSignal and a final pre-dispatch identity check. This is
REST only. The server authorizes every request; visibility adds no grant.

Capabilities must declare read-only REST, history on, attachments/approvals off,
valid adaptive limits and binding `{user,profile,group,context_key}`. The opaque
context_key is copied only from the server. It may change when rights, placement
or package revision changes. Every response, history envelope, row and detail
must match the current binding; malformed/foreign evidence clears private UI.
History reads `data[]`, envelope `count/start/size`, never `data.rows`.

The controlled composer uses the server's message character limit. New,
history selection, scope change and close discard drafts and invalidate late
results. Duplicate sends are blocked synchronously. Final response step IDs are
reconciled against authoritative transcript messages to avoid duplication.

Only `body.data.request_committed === false` proves a pre-write refusal and
restores the unsent draft. After dispatch, true or absent is uncertain,
including 429/503 or a lost network response: **no automatic replay or alternate
transport**. Authorized `body.data.binding/conversation_id/retry_after` metadata
is retained. A known ID reloads its scoped transcript and asks the user to
continue deliberately. An unknown first turn refreshes scoped histories for
explicit selection or New; it never matches by title. Failed recovery stays
blocked until an authoritative refresh succeeds. Provider text is not rendered.

## Private output

All content, history, drafts and errors remain component-local. They never
enter Query/Mutation caches, localStorage/sessionStorage, URLs or logs.
The shared RecordFeed and existing Markdown renderer are reused with
`imagePolicy="alt"` and initials-only avatars. This policy forces client
rendering, bypasses Docit and the global Markdown-source cache even on a cache
hit, and recursively replaces images with alt text (including nested lists,
quotes, formatting and tables). It creates no image/media elements or automatic
remote loads. Vetted clickable citations retain normal link behavior.

The client positively projects only `table`, `chart`, `stat`, `list`, `alert`.
Actions, files, attachments, context, progress and unknown blocks are dropped.
Customer v1 has no commands, uploads, approvals, memory or admin/model browser.
Administrator defaults and REST/WS/attachments/actions remain unchanged.

Run the mounted Showcase **Customer Assistant** example in either theme and at
390px. It includes native paging, host suspension, deterministic refusal,
unknown first-turn recovery, foreign bindings, long output and private Markdown.
`npm run verify:customer-assistant` covers protocol, mounted lifecycle/privacy
and package import boundaries. `npm run verify:customer-assistant-browser` runs
real Chromium network assertions in both themes at 1280px/390px, including
cached source, nested image suppression and default-feed image regression.
Set `CHROME_BIN` if Chromium is not in a standard location. The closing run
also covers administrator regressions and visual pixel inspection.
