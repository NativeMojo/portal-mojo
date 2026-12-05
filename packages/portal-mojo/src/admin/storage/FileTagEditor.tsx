import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MojoError, useCan } from '../../client/runtime';
import { TagInput, modal, toast } from '../../ui';
import { FileTagChips } from './FileTagChips';
import {
    FILE_TAG_MAX_NAME, FILE_TAG_MAX_PER_FILE, FileTagModel, STORAGE_MANAGE_PERMS, editFileTags, storageRelationId,
    type FileRow, type FileTagEdit, type FileTagRef,
} from './models';
import { storageFilesWithTagHref } from './storage-navigation';

function errorText(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
}

/** A 409 from django-mojo: the file moved to another group mid-edit. */
export function isTagGroupDrift(error: unknown): boolean {
    return error instanceof MojoError && error.status === 409;
}

/**
 * Add tags by name. Up to 20 of the group's tags not on the file are offered
 * as one-click picks; anything typed is sent as a name and the server
 * resolves it to the group's tag (case and spacing ignored) or makes it.
 */
function AddTagsDialog({ file, pending, close }: { file: FileRow; pending: { current: boolean }; close: (value: FileRow | null) => void }) {
    const queryClient = useQueryClient();
    const canManage = useCan(STORAGE_MANAGE_PERMS).can;
    const permission = useRef(canManage); permission.current = canManage;
    const inFlight = useRef(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [names, setNames] = useState<string[]>([]);
    const group = storageRelationId(file.group);
    const carried = new Set((file.tags ?? []).map((tag) => tag.name.toLocaleLowerCase()));
    const picks = FileTagModel.useList({ group: group ?? undefined, start: 0, size: 20 }, { enabled: group != null });
    const room = Math.max(0, FILE_TAG_MAX_PER_FILE - (file.tags?.length ?? 0));
    const offered = (picks.data?.rows ?? []).filter((tag) => !carried.has(tag.name.toLocaleLowerCase()) && !names.some((name) => name.toLocaleLowerCase() === tag.name.toLocaleLowerCase()));

    const submit = async () => {
        if (inFlight.current || names.length === 0) return;
        if (!permission.current) { setError('You no longer have permission to change tags.'); return; }
        inFlight.current = true; pending.current = true; setBusy(true); setError('');
        try {
            const saved = await editFileTags(queryClient, file.id, { add: names });
            pending.current = false;
            close(saved);
        } catch (cause) {
            pending.current = false;
            if (isTagGroupDrift(cause)) { toast.error(errorText(cause, 'The file moved to another group.')); close(null); return; }
            // The dialog stays open with the typed names; the server's words say why.
            setError(errorText(cause, 'Adding tags failed'));
        } finally { inFlight.current = false; pending.current = false; setBusy(false); }
    };

    return <div className="modal-pad">
        <h2 className="modal-title">Add tags</h2>
        <p className="modal-message">Type a name and press comma or Enter. A name the group already has is reused, whatever its case.</p>
        {error && <div className="form-alert">{error}</div>}
        <TagInput value={names} onChange={(_csv, tags) => setNames(tags)} maxLength={FILE_TAG_MAX_NAME} maxTags={room} disabled={busy} placeholder="Tag name" />
        {offered.length > 0 && <div className="storage-tag-picks" aria-label="Group tags">{offered.map((tag) => <button key={tag.id} type="button" className="btn btn-compact" disabled={busy || names.length >= room} onClick={() => setNames((current) => [...current, tag.name])}><i className="bi bi-plus" /> {tag.name}</button>)}</div>}
        <div className="modal-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => close(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || names.length === 0} onClick={() => void submit()}>{busy ? 'Adding…' : 'Add tags'}</button>
        </div>
    </div>;
}

export function openAddFileTags(file: FileRow): Promise<FileRow | null> {
    // Escape and the backdrop wait for a pending write: its refusal shows in this dialog.
    const pending = { current: false };
    return modal.open<FileRow>((close) => <AddTagsDialog file={file} pending={pending} close={(value) => close(value as FileRow)} />, { canDismiss: () => !pending.current }).then((value) => value ?? null);
}

/** Whether the Add tags menu entry applies: the server has tags and the file a group. */
export function canAddFileTags(file: FileRow): boolean {
    return file.tags != null && storageRelationId(file.group) != null;
}
/** A file at the per-file cap: Add tags shows, disabled. */
export function fileTagsFull(file: FileRow): boolean {
    return (file.tags?.length ?? 0) >= FILE_TAG_MAX_PER_FILE;
}

/**
 * The file view's Tags section. Managers keep or dismiss suggestions and
 * remove kept tags; everyone can jump to the files carrying a tag. Every
 * write refetches the file, refused or not.
 */
export function FileTagsSection({ file, onRefresh, onNavigate }: { file: FileRow; onRefresh: () => void; onNavigate: () => void }) {
    const queryClient = useQueryClient();
    const canManage = useCan(STORAGE_MANAGE_PERMS).can;
    const permission = useRef(canManage); permission.current = canManage;
    useEffect(() => { permission.current = canManage; return () => { permission.current = false; }; }, [canManage]);
    const navigate = useNavigate();
    const location = useLocation();
    const inFlight = useRef(false);
    const [busy, setBusy] = useState(false);
    const group = storageRelationId(file.group);
    const tags = file.tags ?? [];

    const run = async (edit: FileTagEdit) => {
        if (inFlight.current || !permission.current) return;
        inFlight.current = true; setBusy(true);
        try { await editFileTags(queryClient, file.id, edit); }
        catch (error) { toast.error(errorText(error, 'The tag change failed')); }
        finally { inFlight.current = false; setBusy(false); onRefresh(); }
    };
    const showFiles = (tag: FileTagRef) => {
        if (group == null) return;
        onNavigate();
        navigate(storageFilesWithTagHref(location.pathname, group, tag.id));
    };
    const controls = (tag: FileTagRef) => <div className="storage-action-row">
        {canManage && tag.state === 'suggested' && <>
            <button type="button" className="btn btn-compact" disabled={busy} aria-label={`Keep ${tag.name}`} onClick={() => void run({ keep: [tag.id] })}><i className="bi bi-check2" /> Keep</button>
            <button type="button" className="btn btn-compact" disabled={busy} aria-label={`Dismiss ${tag.name}`} onClick={() => void run({ remove: [tag.id] })}>Dismiss</button>
        </>}
        {canManage && tag.state === 'kept' && <button type="button" className="btn btn-compact" disabled={busy} aria-label={`Remove ${tag.name}`} onClick={() => void run({ remove: [tag.id] })}>Remove</button>}
        <button type="button" className="btn-icon" title="Show files with this tag" aria-label={`Show files with ${tag.name}`} onClick={() => showFiles(tag)}><i className="bi bi-funnel" /></button>
    </div>;

    return <div className="detail-section">
        <div className="storage-section-head"><div><h3>Tags</h3><p className="dim">Kept tags are solid; suggested tags are dashed until a person keeps them.</p></div></div>
        {group == null
            ? <p className="dim">Files with no group cannot be tagged.</p>
            : tags.length === 0
                ? <p className="dim">No tags.</p>
                : <div className="storage-tag-list">{tags.map((tag) => <div className="storage-tag-row" key={tag.id}><FileTagChips tags={[tag]} />{controls(tag)}</div>)}</div>}
        {group != null && tags.length >= FILE_TAG_MAX_PER_FILE && <p className="storage-tag-help">This file has the most tags it can carry ({FILE_TAG_MAX_PER_FILE}).</p>}
        {canManage && group != null && <p className="storage-tag-help">Removed and dismissed tags are not put back by the reader or host code; adding the tag again restores it.</p>}
    </div>;
}
