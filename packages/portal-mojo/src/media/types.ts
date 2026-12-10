import type { Params } from '../client/types';

export type MediaKind = 'image' | 'video';
export type MediaPreset = 'image_png_v1' | 'video_mp4_v1';

export interface MediaFileRef {
    id: number;
    filename: string;
    content_type: string;
}

export interface MediaSource {
    id: number;
    file_id: number;
    name: string;
    content_type: string;
    size: number;
    content_url: string;
}

export interface MediaGroup {
    id: number;
    name: string;
}

export interface MediaProject {
    id: number;
    file_id: number;
    name: string;
    kind: MediaKind;
    group_id: number | null;
    head_revision_id: number | null;
    can_write: boolean;
    can_delete?: boolean;
    can_draft_walkthrough?: boolean;
}

export interface MediaRender {
    id: number;
    project_id: number;
    revision_id: number;
    preset: MediaPreset;
    status: string;
    content_url?: string;
    error?: string;
}

export interface MediaRequestOptions {
    method?: 'GET' | 'POST';
    params?: Params;
    data?: Record<string, unknown>;
    signal?: AbortSignal;
}

export interface MediaEditorTransport {
    request(path: string, options?: MediaRequestOptions): Promise<unknown>;
    readContent(path: string, signal: AbortSignal): Promise<Blob>;
    uploadSource?(projectId: number, file: File, signal: AbortSignal): Promise<MediaSource>;
}

export interface MediaEditorOptions extends MediaEditorTransport {
    groupId?: number | null;
    groups?: readonly MediaGroup[];
    projectId?: number;
    initialFile?: MediaFileRef;
    pickSource?(groupId: number, signal?: AbortSignal): Promise<MediaFileRef | null>;
    saveExport?(input: { project: number; render: number; group: number; folder: string }, signal: AbortSignal): Promise<unknown>;
    generateSource?(input: {
        project: number;
        operation: 'generate_image' | 'edit_image' | 'generate_video' | 'edit_video';
        prompt: string;
        source: number | null;
        transparent: boolean;
        request_id: string;
        consent: 'google-project-media-v1';
    }, signal: AbortSignal): Promise<MediaSource>;
    isCurrent?(): boolean;
}

export interface MediaEditorHandle {
    readonly ready: Promise<void>;
    hasChanges(): boolean;
    destroy(): void;
}
