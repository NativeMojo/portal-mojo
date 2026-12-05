import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTableParams } from '../../client/params';
import { useCan } from '../../client/runtime';
import { Badge, CollectionSelect, ModelTable, fmt, modal, type BatchAction, type Column, type FilterDef } from '../../ui';
import { FileUploadSurface } from './FileUploadSurface';
import { FileTagChips } from './FileTagChips';
import { FileView } from './FileView';
import { FileModel, FileTagModel, GROUP_DIRECTORY_PERMS, STORAGE_MANAGE_PERMS, exportFiles, openCapabilityUrl, saveFileAndReconcileGroup, type FileRow, type RelationRow } from './models';

const COLUMNS: Column<FileRow>[] = [
    { key: 'filename', label: 'Filename', sortable: true, hideable: false },
    { key: 'category', label: 'Category', sortable: true, render: (row) => <Badge tone="info">{row.category || 'unknown'}</Badge> },
    { key: 'tags', label: 'Tags', sortable: false, render: (row) => <FileTagChips tags={row.tags} compact /> },
    { key: 'content_type', label: 'Content type', sortable: true },
    { key: 'file_size', label: 'Size', sortable: true, align: 'end', render: (row) => row.file_size == null ? '—' : fmt.filesize(row.file_size) },
    { key: 'group', label: 'Group', render: (row) => typeof row.group === 'object' && row.group ? row.group.name || `#${row.group.id}` : row.group == null ? 'System' : `#${row.group}` },
    { key: 'file_manager', label: 'Backend', render: (row) => typeof row.file_manager === 'object' && row.file_manager ? row.file_manager.name || `#${row.file_manager.id}` : `#${row.file_manager ?? '—'}` },
    { key: 'upload_status', label: 'Upload', sortable: true, render: (row) => <Badge tone={row.upload_status === 'completed' ? 'success' : row.upload_status === 'failed' ? 'danger' : 'warning'}>{row.upload_status}</Badge> },
    { key: 'is_public', label: 'Access', sortable: true, render: (row) => <Badge tone={row.is_public ? 'warning' : 'muted'}>{row.is_public ? 'Public' : 'Private'}</Badge> },
    { key: 'user', label: 'Uploader', render: (row) => typeof row.user === 'object' && row.user ? row.user.display_name || row.user.name || `#${row.user.id}` : `#${row.user ?? '—'}` },
    { key: 'created', label: 'Created', sortable: true, render: (row) => fmt.datetime(row.created) },
];
const FILTERS: FilterDef[] = [
    { key: 'upload_status', label: 'Upload status', type: 'select', options: ['pending', 'uploading', 'completed', 'failed', 'expired'].map((value) => ({ value, label: value })) },
    { key: 'is_public', label: 'Public', type: 'boolean' },
    { key: 'category', label: 'Category', type: 'select', options: ['image', 'video', 'audio', 'document', 'spreadsheet', 'presentation', 'archive', 'text'].map((value) => ({ value, label: value })) },
    { key: 'created', label: 'Created', type: 'daterange' },
    { key: 'group', label: 'Group ID', type: 'number', lookup: 'exact' },
];

/** One positive group id from the URL (the Group ID filter's `group__exact`, else `group`), else null. */
function fileListGroupScope(params: URLSearchParams): number | null {
    const raw = params.get('group__exact') ?? params.get('group');
    if (raw == null || !/^\d+$/.test(raw.trim())) return null;
    const id = Number(raw.trim());
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const TAG_FILTER_KEYS = ['tags_all', 'tags_all__in', 'tags_any', 'tags_any__in'];

/** What the stale-tag rule compares between two URLs: the group in scope and the tag filters as written. */
interface GroupScope { group: number | null; tags: string }

function groupScopeOf(params: URLSearchParams): GroupScope {
    return { group: fileListGroupScope(params), tags: TAG_FILTER_KEYS.map((key) => `${key}=${params.get(key) ?? ''}`).join('&') };
}

/**
 * The URL carries the group under one key, the Group ID filter's. A bare
 * `group=` (an old bookmark) becomes `group__exact` when that key is absent
 * and is dropped when it is present; every other param is kept. Tags never
 * match across groups, so tag filters go when no group is in scope, or when
 * the group changed from `previous` while the tag filters did not: that is
 * an edit or removal of the Group ID filter, and the tags left are the old
 * group's. Anything that sets the group and its tags together (a tag link,
 * a restored view, a pasted URL) keeps both. `previous` is undefined on the
 * first render. Returns the params to write, or null.
 */
function canonicalGroupParams(params: URLSearchParams, previous?: GroupScope): URLSearchParams | null {
    const next = new URLSearchParams(params);
    const bare = next.get('group');
    if (bare != null) {
        next.delete('group');
        if (!next.has('group__exact')) next.set('group__exact', bare);
    }
    const scope = groupScopeOf(next);
    const groupEdited = previous !== undefined && previous.group !== scope.group && previous.tags === scope.tags;
    if (scope.group == null || groupEdited) for (const key of TAG_FILTER_KEYS) next.delete(key);
    return next.toString() === params.toString() ? null : next;
}

/** The only keys {@link canonicalGroupParams} changes. */
const GROUP_SCOPE_KEYS = ['group__exact', 'group', ...TAG_FILTER_KEYS];

/**
 * The first single-key params-store write that moves `current` toward `goal`
 * on the group and tag keys: sets before removals, so the group is never
 * absent in between. Null when those keys already match.
 */
function nextGroupWrite(current: URLSearchParams, goal: URLSearchParams): [string, string | null] | null {
    for (const key of GROUP_SCOPE_KEYS) {
        const value = goal.get(key);
        if (value != null && current.get(key) !== value) return [key, value];
    }
    for (const key of GROUP_SCOPE_KEYS) if (current.has(key) && !goal.has(key)) return [key, null];
    return null;
}

/**
 * Keeps the route's URL on {@link canonicalGroupParams}, writing only through
 * the params store (the same URL-mode store the table reads), one key per
 * write. Returns the current params.
 */
function useCanonicalGroupUrl(): URLSearchParams {
    const [searchParams] = useSearchParams();
    const store = useTableParams({ sort: '-created' });
    const setFilter = useRef(store.setFilter);
    setFilter.current = store.setFilter;
    const seen = useRef<GroupScope | undefined>(undefined);
    const goal = useRef<{ params: URLSearchParams; steps: number } | null>(null);
    useEffect(() => {
        if (!goal.current) {
            const canonical = canonicalGroupParams(searchParams, seen.current);
            if (canonical) goal.current = { params: canonical, steps: 0 };
        }
        const step = goal.current && nextGroupWrite(searchParams, goal.current.params);
        // Done, or a step that made no progress (never loop on a write the store refuses).
        if (!goal.current || !step || goal.current.steps >= 8) {
            goal.current = null;
            seen.current = groupScopeOf(searchParams);
            return;
        }
        goal.current.steps += 1;
        setFilter.current(step[0], step[1]);
    }, [searchParams]);
    return searchParams;
}

/**
 * Tag filters for one group. Offered only when the server returns `tags` on
 * that group's files (one-row probe) and the group's tag list loaded: no
 * group, an older server or a failed list means no tag filters.
 */
function useTagFilters(group: number | null): FilterDef[] {
    const probe = FileModel.useList({ group: group ?? undefined, start: 0, size: 1 }, { enabled: group != null });
    const supported = group != null && !probe.isPlaceholderData && (probe.data?.rows ?? []).some((row) => row.tags != null);
    const tags = FileTagModel.useList({ group: group ?? undefined, start: 0, size: 1000 }, { enabled: supported });
    return useMemo(() => {
        if (!supported || tags.isError || tags.isPlaceholderData || !tags.data || tags.data.rows.length === 0) return [];
        const options = tags.data.rows.map((tag) => ({ value: String(tag.id), label: tag.name }));
        return [
            { key: 'tags_all', label: 'Has all of these tags', type: 'multiselect', options },
            { key: 'tags_any', label: 'Has any of these tags', type: 'multiselect', options },
        ];
    }, [supported, tags.isError, tags.isPlaceholderData, tags.data]);
}

function MoveGroupDialog({ rows, close }: { rows: FileRow[]; close: (value: number | null) => void }) {
    const [group, setGroup] = useState<number | null>(null);
    return <div className="modal-pad"><h2 className="modal-title">Move {rows.length} selected file{rows.length === 1 ? '' : 's'}</h2><p className="modal-message">Choose the explicit target group. Cancelling sends no request.</p><CollectionSelect<RelationRow> endpoint="/api/group" value={group} onChange={(id) => setGroup(id == null ? null : Number(id))} label="Target group" required placeholder="Search authorized groups" /><div className="modal-actions"><button className="btn" onClick={() => close(null)}>Cancel</button><button className="btn btn-primary" disabled={group == null} onClick={() => close(group)}>Move files</button></div></div>;
}

export function showFileView(id: number): void { void modal.detail((close) => <FileView id={id} onClose={() => close(null)} />); }

export function FilesPage() {
    const queryClient = useQueryClient();
    const canManage = useCan(STORAGE_MANAGE_PERMS).can;
    const canChooseGroup = useCan(GROUP_DIRECTORY_PERMS).can;
    const searchParams = useCanonicalGroupUrl();
    const tagFilters = useTagFilters(fileListGroupScope(searchParams));

    const saveAccess = (row: FileRow, value: boolean) => saveFileAndReconcileGroup(queryClient, row.id, { is_public: value });
    const batches: BatchAction<FileRow>[] = [
        { key: 'public', label: 'Make public', eligible: (row) => !row.is_public, confirm: 'Make the selected files public?', run: (row) => saveAccess(row, true) },
        { key: 'private', label: 'Make private', eligible: (row) => row.is_public, run: (row) => saveAccess(row, false) },
        ...(canChooseGroup ? [{ key: 'move', label: 'Move to group', confirm: false as const, prepare: (rows: FileRow[]) => modal.open<number>((close) => <MoveGroupDialog rows={rows} close={(value) => close(value as number)} />), run: (row: FileRow, prepared: unknown) => saveFileAndReconcileGroup(queryClient, row.id, { group: Number(prepared) }, Number(prepared)) }] : []),
        { key: 'download', label: 'Download selected', confirm: false, run: async (row) => { if (!openCapabilityUrl(row.url ?? '', true)) throw new Error(`${row.filename} has no safe download URL`); } },
    ];
    const table = (openUpload?: () => void) => <ModelTable model={FileModel} eyebrow="Infrastructure · Storage" title="Files" columns={COLUMNS} filters={tagFilters.length ? [...FILTERS, ...tagFilters] : FILTERS} presets={[{ key: 'all', label: 'All', params: {} }, { key: 'ready', label: 'Ready', params: { upload_status: 'completed' } }, { key: 'failed', label: 'Failed', params: { upload_status: 'failed' } }, { key: 'public', label: 'Public', params: { is_public: 'true' } }]} defaultSort="-created" searchable searchPlaceholder="Search filename, content type or tag" selectable={canManage} batchActions={canManage ? batches : []} columnChooser persistState persistKey="admin:storage:files" exportFormats={['csv', 'json']} exporter={exportFiles} onAdd={openUpload} addLabel="Add File" onRowClick={(row) => showFileView(row.id)} />;
    // Do not mount picker/drop/manager queries for view-only operators.
    return canManage
        ? <FileUploadSurface canManage canChooseGroup={canChooseGroup}>{(openUpload) => table(openUpload)}</FileUploadSurface>
        : table();
}
