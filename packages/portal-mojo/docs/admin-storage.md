# Storage Admin

```ts
import {
    STORAGE_ADMIN_SECTION, BucketsPage, BackendsPage, FilesPage, FileView,
    FileUploadSurface, FileManagerModel, FileManagerUploadPolicyModel, FileModel,
} from 'portal-mojo/admin';
```

`STORAGE_ADMIN_SECTION` contributes global/no-group Infrastructure routes at
`storage/buckets`, `storage/backends`, `storage/files` and `storage/rendering`
(or the same paths under an embedded `/system` mount). `storage/rendering` is
the Media rendering editor — see [admin-media-rendering.md](admin-media-rendering.md);
it carries the Settings gate (`sys.manage_settings | sys.groups`), which the
section audience therefore includes. There are no record routes: buckets,
backends, nested files, and files use `modal.detail`.

## Permissions

- Buckets: `sys.manage_aws | sys.files`.
- Backends/Files view: `sys.view_fileman | sys.manage_files | sys.files`.
- Backend/File mutations: `sys.manage_files | sys.files`.
- Add File, its whole-page drop surface, and upload destination requests mount
  only with the File mutation grant.
- Group and user selectors mount only with their respective system-pinned
  directory grants. Admin never reads an active group.

The section audience is the union of child audiences; each route retains its
exact clause. A member-only grant cannot satisfy any Storage route.

## Buckets

`GET /api/aws/s3/bucket` is one complete account inventory, rendered with
explicitly local name search/order and no paging claims. Failed inventory is
an Error/Retry state, never “No buckets.”

All writes are `POST /api/aws/s3/bucket/<encoded-name>`:

- create: `{}` → `{id,name,created_new:true|false|null}`;
- access: `{set_public:boolean}` → verified `is_public`, `complete:true`,
  `mutation_state:'complete'`;
- empty: `{empty:{confirm_name:name}}` under `withFreshAuth`, after an
  `ArmedButton` and exact case-sensitive UI confirmation.

Every POST invalidates and actively refetches in `finally`. A primary failure
is preserved if refresh also fails. HTTP 409
`s3_operation_incomplete` retains finite `none|partial|unknown` evidence,
acknowledged counts, classified failures, nullable remaining values, and the
access safety-lock posture without fabricating zeros or atomic completion.
Bucket DELETE is absent.

## Backends

`FileManagerModel` forces `graph=list` and allowlists graph fields before any
cache write. Readable credentials are masks only. Credential inputs begin
blank; blank means preserve. `saveFileManagerAtomic` runs imperatively outside
MutationCache, strips masks and blank secrets, fresh-auth retries the same
closure, refetches authoritatively, and compares requested owner FKs.

Creation supports runtime backends `file` and `s3`, explicitly starts private,
and requires an authorized group/user owner unless the caller is superuser and
chooses System. Supported payload actions are `test_connection`, `check_cors`,
`fix_cors`, `clone`, and the CDN trio `enable_cdn`, `check_cdn`, `disable_cdn`
(django-mojo #8250); inner `{status:false}` rejects. CORS and CDN are S3-only.
FileManager DELETE and `check_public_access` are absent.

**CDN delivery.** The manager graph carries a read-only `cdn` object
(`projectCdn` keeps only its named keys; `{enabled: false}` otherwise), shown
as the Overview's CDN row: not enabled, or the CDN address with "public
links" or "signed links" and whether the distribution is still deploying.
The detail menu offers **Check CDN**, **Enable CDN…** and **Disable CDN…**
to every storage manager (`manage_files` / `files`; django-mojo enforces the
same global grant on the actions), the two mutating ones behind a confirm
that says what changes in AWS (enable provisions CloudFront for the whole
bucket under the deployment's identity and creates nothing twice; disable
reverts every manager on the bucket to S3 links and leaves AWS alone).
Results render as a findings list — status badge, code, message, remedy —
through `cdnFindings`, never raw JSON. The mock serves the field (the
"Public media" backend starts enabled) and the three actions, with a
MANUAL KMS finding on the private uploads backend so the remedy rendering
is exercised.

## Files and capability URLs

`FileModel` forces the list graph and normal saves to `filename`, `is_public`,
and explicit `group`. Group moves refetch and compare the authoritative FK.
Selection supports public/private, explicit prepared group move, safe
same-gesture download. File deletion is absent from detail and batch controls;
`is_active` is not presented as a safe revocation mechanism. Authorized operators
also get **Add File** and a drag-only whole-page drop overlay. Both open one
configuration modal; the bounded queue lives above it, so closing the modal
does not cancel work or discard outcomes.

Every batch chooses an explicit manager. System choices request only active
`graph=upload_policy` rows with null group/user owners. Group choices first use
the independently gated active-group directory, then request null-user policy
rows for that exact group. User-owned and dual-owned managers never enter these
Admin lists. The safe policy projection contains only name/use, size,
extension/MIME guidance, and transfer-route support. A false
`supports_direct_upload` means a local API target, not an unavailable manager.

The queue caps at six files and three concurrent transfers. It reports actual
byte progress, truthful cancel/retry/recovery, partial acceptance, and uncertain
remote state. Permission loss closes the destination modal, stops its queries,
and best-effort cancels queued transfers. Completion compares authoritative
scalar `file_manager_id`/`group_id` with the immutable destination. Terminal
changes coalesce into one authoritative active Files refetch plus one trailing
pass; refresh failure remains visible and current filters may hide the new row.

Each task owns a private strict `idempotency_key`. A lost initiation response
reuses it to recover the same File. A server-proven failed/expired lifecycle
rotates it and creates a fresh attempt on the same Retry click. Keys, browser
`File` objects, targets/tokens, and completion payloads never enter Query or
persistent storage.

File, thumbnail, rendition, and share URLs are bearer capabilities. The shared
validator accepts ordinary relative paths or explicit `http:`/`https:` URLs
without userinfo, and rejects protocol-relative, malformed, `javascript:`, and
`data:` values. Open/Download uses an anchor with `rel=noreferrer`. Safe exports
omit every URL, storage path, mask, metadata object, token, and transient.

`FileView` sections are Overview, Preview, Details, Renditions, Shares, and
Metadata. Category precedes MIME fallback: image inline; native audio/video;
PDF open; office-like documents use the best safe image rendition; archive
downloads; text/CSV/unknown remain generic. No returned HTML is embedded.
`StableMediaPreview` captures its safe source for the mounted File id so normal
query refreshes do not replace the media node; reopening refreshes policy.

## File tags

django-mojo file tags (#12676) give each group its own tags; a file carries up to
32. The file payload's `tags` is `[{id, name, state}]`, `state` `kept` or
`suggested`, ordered by name. `sanitizeFileRow` keeps those three keys only;
an unknown state shows as suggested with one `console.warn`. A payload with
**no `tags` key** (an older server) sanitizes to `tags: null`, and `null` hides
every tag control: the Files column shows `—`, the file view has no Tags
section or **Add tags…** entry, and no tag filter is offered.

- **Chips** (`FileTagChips`): kept tags are info badges; suggested tags are
  dashed chips with a sparkle and the title "Suggested — not yet kept". The
  Files list column (not sortable, hideable) shows three and `+N`.
- **Controls** (`FileTagEditor`), behind `STORAGE_MANAGE_PERMS`, which matches
  the server's tag write gate (`manage_files | files`): Keep and Dismiss on a
  suggestion, Remove on a kept tag, and **Add tags…** in the file view's header
  menu (a `TagInput` capped at 64 characters and the file's remaining room,
  plus up to 20 of the group's tags as one-click picks). View-only operators
  see the chips without controls. A file with no group shows "Files with no
  group cannot be tagged". A file at 32 tags shows Add tags disabled.
- **Names, not ids.** Everything a person types goes in `add` by name; the
  server reuses the group's tag of that name, case and spacing ignored, or
  makes it. `keep` and `remove` take ids from the payload. `add_ids` is not
  used.
- **One edit, alone.** `editFileTags(queryClient, id, {add, keep, remove})`
  posts `{edit_tags}` as the whole body, so a refusal can never leave other
  fields saved and the tags not. Whether it succeeds or is refused, the file is
  refetched and the file and tag lists invalidated; a failed refetch is
  attached to the primary error (`storageRefreshFailure`).
- **Filters.** Tags belong to a group and never match across groups, and
  Storage never reads an active group, so tag filters appear only once one
  group is in scope: the **Group ID** filter (`group__exact`). "Show files
  with this tag" links write that same key, so editing or removing the filter
  afterwards changes the one group in scope. An old `group=` bookmark is
  rewritten to `group__exact` on load (dropped if both are present). Tag
  filters are cleared when the group is removed or changed, since tags never
  match across groups. The page then lists that group's
  tags (`size=1000`) as two checkbox filters, "Has all of these tags" and "Has
  any of these tags". They use portal-only keys `tags_all` and `tags_any`
  because the params store turns one value into `field=` and several into
  `field__in=`; `normalizeFileListParams` translates them to the server's
  `tags=` (every) and `tags__in=` (any) and cuts more than 10 ids with a
  warning. Raw `tags`/`tags__in` in a URL are dropped. Both set send both, and
  the server's 400 shows in the table. A checkbox list of up to 1000 tags is
  long; a searchable picker needs a `FilterBar` change.
- **Search.** `search=` already matches tag names on the server; the
  placeholder says so.
- **File tags page** (`storage/tags`, `STORAGE_VIEW_PERMS`): choose a group
  (the group directory with `GROUP_DIRECTORY_PERMS`, else a typed group
  number), then a table of name, files and created. A row opens `FileTagView`,
  whose header menu has **Show files with this tag** for everyone and
  **Rename…** / **Delete…** for managers. Both warn that the change reaches
  every file in the group and name the count. A 404 from the tag list says
  "This server does not support file tags".

Refusals are shown as the server's own message (a toast, or inline in the
Add tags and Rename dialogs, which stay open; while either one's write is
pending, Escape and the backdrop do not close it). The mock keys tag names the
way the server does, approximately: upper then lower case stands in for
Python's casefold, which covers ß and ligatures ("Straße" and "STRASSE" are
one tag) but not every Unicode case rule. The texts the mock and
`verify:admin-storage` hold to django-mojo's `fileman/tags.md`:

| Server says | Portal does |
|---|---|
| `This file has no group, so it cannot be tagged` | No controls are offered; the toast is a backstop. |
| `Unknown tag`, `Tag 9 is named in more than one list` | Toast; the refetch shows the true tags. |
| `A file can have at most 32 tags` | `maxTags` stops it first. |
| `This group already has <n> tags; it can have at most 1000` | Shown in the Add tags dialog, names kept. |
| `This group already has the tag "Invoice" (id 12)` | Shown inline in the Rename dialog. |
| `403` `You can add this group's existing tags, but not make new ones` / `You do not have permission to change this file's tags` | Toast; controls follow the live grant. |
| `409` `This file moved to another group while you were editing its tags. Reload it and try again.` | Toast, Add tags closes, the file is refetched. Never retried. |

The mock keeps `fileTags` and `fileTagLinks` (states `suggested`, `kept`,
`removed`), serves `/api/fileman/tag` with `file_count`, applies `edit_tags`
all-or-nothing with the texts above, filters by `tags`/`tags__in`, searches
tag names and drops a file's tags when it moves group.
`armMockTagFault('tags-group-drift')` makes the next edit answer the 409.
`metadata.tags` is unrelated plain data and stays in the Metadata tab.

## Renditions and shares

Role-keyed rendition objects normalize to stable rows. Signatures include
role, rendition id, status, modified, width, height, and size. Recursive
non-overlapping polling waits five seconds, makes at most 12 fetch attempts,
and stops on signature change/arrival, failed or expired upload, close/id
change, or timeout. Timeout leaves manual Refresh.

Regeneration sends `{regenerate_renditions:true|string[]}` with deduped roles
capped at 20. Share creation sends `{share:true|options}` imperatively; options
and the newly returned capability URL stay in one modal-local result and never
enter Query/Mutation caches. The response parser uses the collision-safe
`shortlink_code` key and validates the ISO `expires_at`. Separately authorized
rows are labeled “Visible shares”; the backend owner fallback remains available
without granting global Shortlinks Admin. Safe `track_clicks` and bounded note
values are retained, and operators can use the live active toggle or permanent
DELETE contract.

## Mock and verification

The central mock owns bucket, FileManager, File, upload attempts/byte sessions,
canonical rendition, and shortlink rows. It implements the safe policy graph,
flat lifecycle/target response, idempotent replay, terminal retry, and local or
provider paths. Credential writes derive masks and discard raw values. Stable
personas are `storage.viewer@nativemojo.com`,
`storage.manager@nativemojo.com`, `bucket.manager@nativemojo.com`, and
`storage.member@nativemojo.com` (password `mojo`); the showcase operator has
the broad demo grants.

Run `npm run verify:admin-storage`, `npm run verify:file-upload`, and
`npm run verify:upload-ux` for the focused route, permission, upload,
cache-safety, URL, FK-reconciliation, and bounded-polling contracts. Browser
evidence belongs in the Portal mock for viewer/member gates and in Showcase
for the exported surface, in both themes.
