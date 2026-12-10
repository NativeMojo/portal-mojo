# Media Projects

`portal-mojo/media` exports `MediaProjects`, `createMediaEditorTransport`,
and the native mount `mountProjectEditor`. Portal Admin exposes **Storage →
Media projects** to signed-in storage operators. A product portal can mount the
same editor under its own navigation and supply groups from its workspace
membership. Opening a Media Project file in **Storage → Files** takes you to its authorized editor. The backend authorizes each project, source, and export operation.

```tsx
import { useMemo } from 'react';
import { createMediaEditorTransport, MediaProjects, type MediaGroup } from 'portal-mojo/media';

function SignedInMedia({ groups, ownerSession }: {
    groups: readonly MediaGroup[];
    ownerSession: number;
}) {
    const transport = useMemo(() => createMediaEditorTransport(), [ownerSession]);
    const options = useMemo(() => ({ ...transport, groups }), [transport, groups]);
    return <MediaProjects options={options} />;
}
```

Mount inside your signed-in route and unmount on sign-out. Supply a fresh
session value when the signed-in session changes, including a same-user
replacement. Keep options stable for the life of the editor. Updating the
options cancels in-flight work and opens the new selection. An explicit
`projectId` opens an existing project, and `groupId` selects the initial
workspace. Supply `initialFile` only after an intentional create-from-file
action. The editor uses project IDs returned by the server.

For a native JavaScript host, import `mountProjectEditor` from
`portal-mojo/media/editor`, load `portal-mojo/media.css`, then call
`mountProjectEditor(host, options)`. The synchronous handle provides
`ready`, `hasChanges()`, and `destroy()`. Destroy the handle when the user
leaves the route or changes session to cancel outstanding work and release
preview URLs. Pass an `isCurrent` guard when the host can be superseded.

## Files, revisions, and exports

- Personal and group lists use `GET /api/fileman/media/project`. Choose a
  workspace explicitly before creating there or copying a revision there.
- The editor reads and writes project details at `/api/fileman/media/project/<id>`.
  `add_source` links an authorized Fileman selection. Upload uses the same
  route and submits `upload_source=1` and a browser File in multipart form.
  The optional `pickSource(groupId, signal)` callback opens your own
  workspace file chooser.
- Saving sends a complete versioned recipe and `base_revision_id`. A server
  409 keeps the editor draft visible. Reload the latest saved revision before
  retrying. Version history reads use `/api/fileman/media/revision`.
- Export requests name a saved revision and preset. The editor waits for a
  server render and opens the completed file through an authenticated,
  backend-relative content request. Source and render bytes rely on the
  current session. The Portal adapter rejects foreign links and redirects.
- `copy_revision` places an editable copy and its referenced source snapshots
  in the selected workspace. A host can supply its own `saveExport` callback
  for explicit placement of a finished render in that host's file library.
- Product hosts can offer provider-backed creation through `generateSource`.
  Portal does not configure paid generation. The callback, where provided,
  should honor the service's own policy and entitlement check.

The Showcase demo uses in-memory project records and a fixture PNG, with a
visible label explaining the difference. Its video workflows exercise draft
editing and version history. A connected django-mojo render worker is required
to make a real MP4.

For a writable video project, **Explain a screenshot with AI** appears when the server advertises `can_draft_walkthrough`. The user chooses an existing screenshot and explicitly consents to paid processing. The editor shows suggested captions before applying anything. Applying replaces the local draft scenes and layers. Saving a revision and exporting the video are separate actions. Manual captions and highlights work without a provider.
