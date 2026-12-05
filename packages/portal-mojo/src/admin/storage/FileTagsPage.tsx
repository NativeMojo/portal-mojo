import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { MojoError, useCan } from '../../client/runtime';
import { CollectionSelect, DetailView, FlatRow, ModelTable, fmt, modal, toast, type Column } from '../../ui';
import {
    FILE_TAG_MAX_NAME, FileModel, FileTagModel, GROUP_DIRECTORY_PERMS, STORAGE_MANAGE_PERMS,
    type FileTagRow, type RelationRow,
} from './models';
import { GroupModel } from '../identity/groups/models';
import { storageFilesWithTagHref } from './storage-navigation';

const COLUMNS: Column<FileTagRow>[] = [
    { key: 'name', label: 'Name', sortable: true, hideable: false },
    // An annotation on the server, not a column: it cannot be sorted.
    { key: 'file_count', label: 'Files', sortable: false, align: 'end', render: (row) => row.file_count == null ? '—' : String(row.file_count) },
    { key: 'created', label: 'Created', sortable: true, render: (row) => fmt.datetime(row.created) },
];

export interface FileTagScope { group: number; groupName: string }

function filesPhrase(count: number | null): string {
    return count == null ? 'every file' : `all ${count} file${count === 1 ? '' : 's'}`;
}

function parseGroup(raw: string | null): number | null {
    if (raw == null || !/^\d+$/.test(raw.trim())) return null;
    const id = Number(raw.trim());
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function RenameTagDialog({ tag, scope, pending, close }: { tag: FileTagRow; scope: FileTagScope; pending: { current: boolean }; close: (value: FileTagRow | null) => void }) {
    const queryClient = useQueryClient();
    const save = FileTagModel.useSave();
    const canManage = useCan(STORAGE_MANAGE_PERMS).can;
    const permission = useRef(canManage); permission.current = canManage;
    const [name, setName] = useState(tag.name);
    const [error, setError] = useState('');
    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (save.isPending || pending.current) return;
        if (!permission.current) { setError('You no longer have permission to rename tags.'); return; }
        setError(''); pending.current = true;
        try {
            const saved = await save.mutateAsync({ id: tag.id, changes: { name } });
            await FileModel.invalidate(queryClient);
            pending.current = false;
            close(saved);
        } catch (cause) {
            // A duplicate name stays inline, with the server's words; the form stays open.
            setError(cause instanceof Error ? cause.message : 'Rename failed');
        } finally { pending.current = false; }
    };
    return <div className="modal-pad">
        <h2 className="modal-title">Rename tag</h2>
        <p className="modal-message">Renaming changes this tag on {filesPhrase(tag.file_count)} in {scope.groupName}.</p>
        {error && <div className="form-alert">{error}</div>}
        <form onSubmit={(event) => void submit(event)}>
            <label className="field"><span className="field-label">Name</span><input className="input" value={name} maxLength={FILE_TAG_MAX_NAME} onChange={(event) => setName(event.target.value)} required autoFocus /></label>
            <div className="modal-actions"><button type="button" className="btn" disabled={save.isPending} onClick={() => close(null)}>Cancel</button><button className="btn btn-primary" disabled={save.isPending || name.trim() === '' || name === tag.name}>{save.isPending ? 'Saving…' : 'Rename'}</button></div>
        </form>
    </div>;
}

/** One group tag. Rename and delete change every file in the group. */
export function FileTagView({ id, scope, onClose }: { id: number; scope: FileTagScope; onClose: () => void }) {
    const queryClient = useQueryClient();
    const query = FileTagModel.useOne(id);
    const remove = FileTagModel.useDelete();
    const canManage = useCan(STORAGE_MANAGE_PERMS).can;
    const permission = useRef(canManage); permission.current = canManage;
    useEffect(() => { permission.current = canManage; return () => { permission.current = false; }; }, [canManage]);
    const navigate = useNavigate();
    const location = useLocation();
    const tag = query.data;
    if (query.isLoading) return <div className="empty"><p>Loading tag…</p></div>;
    if (!tag) return <div className="empty"><h2>Tag unavailable</h2><p>{query.error instanceof Error ? query.error.message : 'The record was not returned.'}</p><button className="btn" onClick={onClose}>Close</button></div>;

    const showFiles = () => { onClose(); navigate(storageFilesWithTagHref(location.pathname, scope.group, tag.id)); };
    const rename = async () => {
        if (!permission.current) return;
        // Escape and the backdrop wait for a pending rename: its refusal shows in this dialog.
        const pending = { current: false };
        const saved = await modal.open<FileTagRow>((close) => <RenameTagDialog tag={tag} scope={scope} pending={pending} close={(value) => close(value as FileTagRow)} />, { canDismiss: () => !pending.current });
        if (saved) await query.refetch();
    };
    const destroy = async () => {
        const ok = await modal.confirm({ danger: true, title: `Delete tag "${tag.name}"?`, message: `This takes the tag off ${filesPhrase(tag.file_count)} in ${scope.groupName}. It cannot be undone.`, confirmText: 'Delete tag' });
        if (!ok || !permission.current || remove.isPending) return;
        try {
            await remove.mutateAsync({ id: tag.id });
            await FileModel.invalidate(queryClient);
            onClose();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Delete failed');
            await FileTagModel.invalidate(queryClient);
        }
    };
    return <DetailView contextMenu={[
        { label: 'Show files with this tag', onSelect: showFiles },
        ...(canManage ? [{ label: 'Rename…', onSelect: () => void rename() }, { label: 'Delete…', danger: true, disabled: remove.isPending, onSelect: () => void destroy() }] : []),
    ]} title={tag.name} subtitle={`${scope.groupName} · ${tag.file_count == null ? 'unknown' : tag.file_count} file${tag.file_count === 1 ? '' : 's'}`} icon="bi-tag" sections={[
        { key: 'overview', label: 'Overview', icon: 'bi-info-circle', render: () => <div className="detail-section"><FlatRow label="Name">{tag.name}</FlatRow><FlatRow label="Files">{tag.file_count ?? '—'}</FlatRow><FlatRow label="Group">{scope.groupName}</FlatRow><FlatRow label="Created">{fmt.datetime(tag.created)}</FlatRow><FlatRow label="Modified">{fmt.datetime(tag.modified)}</FlatRow></div> },
    ]} initialSection="overview" onClose={onClose} />;
}

function GroupTagsTable({ scope }: { scope: FileTagScope }) {
    // The page's own list request; a 404 means django-mojo has no file tags.
    const probe = FileTagModel.useList({ group: scope.group, start: 0, size: 1 });
    if (probe.error instanceof MojoError && probe.error.status === 404) {
        return <div className="panel"><div className="empty"><i className="bi bi-tags" /><h2>File tags are not available</h2><p>This server does not support file tags.</p></div></div>;
    }
    return <ModelTable<FileTagRow> model={FileTagModel} paramsMode="local" fixedParams={{ group: scope.group }} title={`Tags in ${scope.groupName}`} columns={COLUMNS} searchable searchPlaceholder="Search tag names" defaultSort="name" onRowClick={(row) => void modal.detail((close) => <FileTagView id={row.id} scope={scope} onClose={() => close(null)} />)} />;
}

export function FileTagsPage() {
    const canChooseGroup = useCan(GROUP_DIRECTORY_PERMS).can;
    const [searchParams, setSearchParams] = useSearchParams();
    const group = parseGroup(searchParams.get('group'));
    const [groupName, setGroupName] = useState<{ id: number; name: string } | null>(null);
    // A group from the URL: read its name through the directory, only with that grant.
    const groupRow = GroupModel.useOne(canChooseGroup && group != null && groupName?.id !== group ? group : null);
    const [draft, setDraft] = useState(group == null ? '' : String(group));
    const choose = (id: number | null, name?: string) => {
        setGroupName(id != null && name ? { id, name } : null);
        setSearchParams(id == null ? {} : { group: String(id) });
    };
    const knownName = groupName?.id === group ? groupName.name : groupRow.data?.id === group ? groupRow.data.name : null;
    const scope: FileTagScope | null = group == null ? null : { group, groupName: knownName || `group #${group}` };
    return <div className="page">
        <div className="panel storage-tag-group">
            <div className="toolbar-heading"><div className="eyebrow">Infrastructure · Storage</div><h1 className="panel-title">File tags</h1><p className="dim">Each group has its own tags. Renaming or deleting one changes every file in that group.</p></div>
            {canChooseGroup
                ? <CollectionSelect<RelationRow> endpoint="/api/group" value={group} onChange={(id, row) => choose(id == null ? null : Number(id), row?.name ?? undefined)} label="Group" placeholder="Search authorized groups" />
                : <form onSubmit={(event) => { event.preventDefault(); choose(parseGroup(draft)); }} className="storage-action-row"><label className="field"><span className="field-label">Group ID</span><input className="input" inputMode="numeric" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Group number" /></label><button className="btn">Show tags</button></form>}
        </div>
        {scope == null
            ? <div className="panel"><div className="empty"><i className="bi bi-tags" /><h2>Choose a group to see its tags</h2><p>Tags belong to one group and never match across groups.</p></div></div>
            : <GroupTagsTable key={scope.group} scope={scope} />}
    </div>;
}
