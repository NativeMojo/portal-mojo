import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { getAuthSessionRevision, getAuthSnapshot, subscribeAuth } from '../../client/auth';
import { mojoCall, usingMockTransport } from '../../client/client';
import { useAuthSnapshot } from '../../client/me';
import { createMediaEditorTransport, MediaProjects, type MediaFileRef, type MediaGroup } from '../../media';
import { CollectionSelect } from '../../ui/CollectionSelect';
import { modal } from '../../ui/modal';
import type { FileRow } from './models';

const SOURCE_TYPES = [
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm',
    'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/flac', 'audio/x-flac',
    'audio/ogg', 'audio/webm', 'application/ogg',
];
const GROUP_DIRECTORY = { sort: 'name', size: 100 };

type WorkspaceSource = MediaFileRef & Pick<FileRow, 'upload_status'>;

function projectWorkspaceSource(row: WorkspaceSource): WorkspaceSource {
    return { id: row.id, filename: row.filename, content_type: row.content_type, upload_status: row.upload_status };
}

function SourcePicker({ group, signal, close }: {
    group: number;
    signal?: AbortSignal;
    close: (file: MediaFileRef | null) => void;
}) {
    const [file, setFile] = useState<WorkspaceSource>();
    const eligible = file?.upload_status === 'completed' && SOURCE_TYPES.includes(file.content_type);
    useEffect(() => {
        const cancel = () => close(null);
        if (signal?.aborted) cancel();
        else signal?.addEventListener('abort', cancel, { once: true });
        return () => signal?.removeEventListener('abort', cancel);
    }, [signal, close]);
    return <div className="modal-pad">
        <h2 className="modal-title">Add from workspace Files</h2>
        <CollectionSelect endpoint="/api/fileman/file" sanitizeRow={projectWorkspaceSource} value={file?.id ?? null} onChange={(_, row) => setFile(row)}
            label="Workspace file" labelField="filename" placeholder="Find an image, clip or audio file"
            defaultParams={{ group, upload_status: 'completed', content_type__in: SOURCE_TYPES.join(',') }} />
        {file && !eligible && <p role="status">Choose a completed image, video clip, or supported audio file.</p>}
        <div className="modal-actions">
            <button type="button" className="btn" onClick={() => close(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={!eligible} onClick={() => {
                if (file && eligible) close({ id: file.id, filename: file.filename, content_type: file.content_type });
            }}>Add source</button>
        </div>
    </div>;
}

async function pickWorkspaceFile(group: number, signal?: AbortSignal): Promise<MediaFileRef | null> {
    if (signal?.aborted) return null;
    return modal.open<MediaFileRef | null>(
        close => <SourcePicker group={group} signal={signal} close={close} />,
        { size: 'lg', flush: true },
    );
}

function positiveId(value: string | null): number | undefined {
    if (!value || !/^[1-9]\d*$/.test(value)) return;
    const id = Number(value);
    return Number.isSafeInteger(id) ? id : undefined;
}

function ProjectSession({ projectId, groupId, session, uid }: {
    projectId?: number;
    groupId?: number;
    session: number;
    uid: string;
}) {
    const isCurrent = useMemo(() => () => {
        const actor = getAuthSnapshot();
        return actor.authenticated && actor.uid === uid && getAuthSessionRevision() === session;
    }, [session, uid]);
    const directory = useQuery({
        queryKey: ['media-project-workspaces', uid, session],
        async queryFn({ signal }) {
            const check = () => {
                signal.throwIfAborted();
                if (!isCurrent()) throw new DOMException('Session changed', 'AbortError');
            };
            check();
            const response = await mojoCall('/api/group', { params: GROUP_DIRECTORY, signal, beforeSend: check });
            check();
            return ((response.data ?? []) as MediaGroup[]).map(({ id, name }) => ({ id, name }));
        },
        refetchOnWindowFocus: false,
    });
    const groups = directory.data;
    const options = useMemo(() => ({
        ...createMediaEditorTransport(isCurrent),
        projectId, groupId, groups, isCurrent, pickSource: (group: number, signal?: AbortSignal) => pickWorkspaceFile(group, signal),
    }), [groupId, groups, isCurrent, projectId]);
    if (directory.isPending) return <p role="status">Loading media projects…</p>;
    return <>
        {directory.isError && <p className="dim" role="status">Workspace choices are unavailable. You can still open personal projects.</p>}
        <MediaProjects options={options} />
    </>;
}

export function MediaProjectsPage() {
    const actor = useAuthSnapshot();
    const session = useSyncExternalStore(subscribeAuth, getAuthSessionRevision, getAuthSessionRevision);
    const [search] = useSearchParams();
    if (!actor.authenticated || !actor.uid) return null;
    if (usingMockTransport()) return <div className="admin-list-page">
        <h1>Media projects</h1><p>Connect Portal to a django-mojo server to open media projects.</p>
        <Link to="../files" relative="path">Back to Files</Link>
    </div>;
    return <div className="admin-list-page">
        <ProjectSession key={session} uid={actor.uid} session={session}
            projectId={positiveId(search.get('project'))} groupId={positiveId(search.get('workspace'))} />
    </div>;
}
