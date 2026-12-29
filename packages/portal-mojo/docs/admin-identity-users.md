# Admin Users

Reusable global User administration for django-mojo. Its semantic
`user-admin.css` stylesheet ships in `portal-mojo/styles.css`.

```tsx
import {
  UsersPage, UserDetail, UserModel, ApiKeyModel,
  USERS_ADMIN_SECTION, USER_VIEW_PERMISSIONS, USER_MANAGE_PERMISSIONS,
} from 'portal-mojo/admin';
```

`USERS_ADMIN_SECTION` is root-relative: `/users` in standalone Admin and
`/system/users` when embedded. Both the section and route are system-pinned:
view requires `sys.users | sys.view_users | sys.manage_users`; mutations
require `sys.users | sys.manage_users`. Active-group membership never satisfies
either clause, and Admin remains a no-group workspace.

## Table and detail inventory

`UsersPage` keeps server-owned URL params, search, filters, presets, sorting,
paging, chooser, persistence, export, expansion, recency grouping, selection,
create, and state-aware batch disable/reactivate. Disable collects one required
reason per batch; rows already in the target state are ineligible.

The detail preserves all 14 sections: Overview, Profile, Personal, Security,
OAuth, Groups, Sys Perms, conditional App Perms, API Keys, Devices, Logins,
Audit, Notifications, and Metadata. Permission sections are labeled **Sys
Perms** and **Product permissions** in the rail. Sys Perms opens with every
granted key (catalog keys neutral, app-registered accent, out-of-catalog
amber), then **Custom permissions**: out-of-catalog keys with remove (armed)
and a grant input, then the catalog tabs. Remove sends
`{permissions: {key: false}}` — django-mojo `User.set_permissions` deletes a
key on a falsy value (the mock matches). Consuming apps install
their product tabs with `registerFormTabs(USER_APP_PERMS_TABSET, tabs)`; the
section stays absent when none are registered. User grants can cover multiple
groups; use a Member product permission for a single group.
Subsidiary count/list queries are enabled
only when their exact system permission is present. Logs use
`sys.view_logs | sys.manage_logs | sys.security`; incident events use
`sys.view_security | sys.security`. Permission revocation therefore removes
the section and prevents background requests.

Pass `onOpenGroup(groupId)` to `UsersPage` or `UserDetail` to connect an
app-owned Group detail. Without it, organization and membership identities are
plain text—never false links. `UsersPage` closes the user detail before calling
`onOpenGroup`. If you show `UserDetail` in your own modal, close it in your
`onOpenGroup` (or use `modal.closeAll`).

**Logins ships a Map tab (#1291, shipped).** The section is `Map | Logins`;
the Map renders `<LoginLocationMap userId={user.id} height={280} />` over
`/api/account/logins/user?user_id=`, and it is present only when
`useCan(LOGIN_SUMMARY_PERMS)` passes — absent, it issues no request at all.
Login rows are clickable and open `showLoginEventDetail`. The dead
`loginTone(event_type)` map is gone: `UserLoginEvent` has never had an
`event_type` field, so every dot rendered muted. Tone now comes from
`loginRiskTone(row)` (`is_new_country` / `is_new_region`). Device rows are
clickable too and open the full device dossier. See
[admin-devices-geoip.md](admin-devices-geoip.md).

The device / device-location / login-event models are DEFINED in
`admin/security/devices/models.ts` and re-exported here — one `defineModel`
per endpoint, so `UserDetail` and the fleet-wide tables share one cache.

## Action contracts

- **Set temporary password** is available in the user header menu and Security
  section with `sys.users | sys.manage_users`. Confirmation identifies the user
  and explains that their password is replaced and all sessions are revoked.
  `POST /api/account/admin/user/password/temporary` sends only `{user: id}`
  through `withFreshAuth` (440 prompts and retries once). The generated password
  appears once in a copyable dialog; closing or losing permission removes it.
  It never enters Query/Mutation cache, storage, or a toast. The server requires
  a person session, restricts superuser recovery to superusers, and forces the
  recipient to replace the password before completing sign-in. This uses the
  existing django-mojo endpoint; no backend upgrade or new permission is added.
- Username changes use the `change_username` POST_SAVE_ACTION, not a direct
  field save. Model saves/actions retry one fresh-auth 440 automatically;
  combined `disable_totp` writes explicitly use `withFreshAuth`.
- Send invite, password reset, magic link, and verification email controls all
  require the User mutation tier even though public send responses
  anti-enumerate recipients.
- Disable rejects inactive users; reactivate rejects active users. There is no
  inactivity-warning reset action for an active account.
- API-key inventory/revoke uses `/api/account/api_keys`. Generation appears
  only for the signed-in caller and calls `/api/auth/generate_api_key`.
  `/api/auth/manage/generate_api_key` does not exist.
- Key generation splits the raw token inside the pending mutation, invokes a
  transient reveal callback, deletes `token`, `jti`, `auth_key`, and secret
  aliases, and resolves MutationCache with non-secret receipt metadata only.
- Notification preferences are interactive only for the signed-in caller;
  django-mojo ignores a target `user` parameter. Other-user details render an
  explicit unavailable state and make no request.

## Avatar uploads

The header avatar shows the attached image (thumbnail fetched from
`/api/fileman/file/<id>` into component state) and, for admins, is a button
that opens the same manager as the kebab's "Manage avatar…".

Manage avatar uses the shared `ImageField`: it uploads into the acting admin's
personal File scope, then saves that completed positive numeric File id (or
null to clear) on the target User. This matches django-mojo #1488's
admin-on-behalf rule: the File remains owned by the uploader, and replace/clear
detach without deleting it. Success requires the authoritative returned avatar
relation to match the requested id/null exactly. A failed or mismatched owner
save retains the uploaded candidate for attachment-only retry and reports an
abandoned candidate without deleting it.

Avatar selection opts into the shared editor before that upload begins. It
starts on a square crop and emits an exact alpha-preserving 200×200 PNG. Cancel
or edit failure leaves the original local selection available for retry or
discard; this required editor path does not offer Use original. Only an editor save converts the Blob to the File passed
into the existing personal-scope queue, so editing cannot create a File id or
trigger owner attachment early.

UserModel and `useMe` independently reduce expanded avatar relations to `{id}`
before their separate Query caches. The modal resolves a stored preview only
imperatively while mounted; capability URLs do not enter Query/Mutation cache,
storage, logs, or errors. Transfer and attach-save intervals both block modal
dismissal, while auth/permission loss closes the modal and cancels its queue.

## Known seams

The login map and the richer device/GeoIP dossiers SHIPPED with #1291 and are documented
in [admin-devices-geoip.md](admin-devices-geoip.md). Arbitrary-user key
creation, arbitrary-user notification administration, and active-user
inactivity-warning clear require new backend contracts and are intentionally
absent.
