import { getAuthSessionRevision, getAuthSnapshot } from '../client/auth';
import { mojoCall, mojoReadBlob } from '../client/client';
import type { MediaEditorTransport, MediaSource } from './types';

const BASE = '/api/fileman/media';
const ACTION_PATH = /^\/api\/fileman\/media\/(?:project(?:\/[1-9]\d*)?|revision(?:\/[1-9]\d*)?|(?:render|walkthrough)\/[1-9]\d*)$/;
const CONTENT_PATH = /^\/api\/fileman\/media\/(?:source|render)-content\/[1-9]\d*(?:\?download=1)?$/;

/** Captures the current signed-in session. Recreate when your host changes actor. */
export function createMediaEditorTransport(isCurrent?: () => boolean): MediaEditorTransport {
    const { uid } = getAuthSnapshot();
    const session = getAuthSessionRevision();
    const check = (signal?: AbortSignal) => {
        signal?.throwIfAborted();
        const actor = getAuthSnapshot();
        if (!uid || !actor.authenticated || actor.uid !== uid || session !== getAuthSessionRevision() || isCurrent?.() === false)
            throw new DOMException('Media editor session changed', 'AbortError');
    };
    return {
        async request(path, options = {}) {
            if (!ACTION_PATH.test(path)) throw new Error('Invalid media project request');
            const { method, params, data: body, signal } = options;
            check(signal);
            const result = await mojoCall(path, { method, params, body, signal, beforeSend: () => check(signal) });
            check(signal);
            return result.data;
        },
        async readContent(path, signal) {
            if (!CONTENT_PATH.test(path)) throw new Error('Invalid media content link');
            check(signal);
            const content = await mojoReadBlob(path, { signal, beforeSend: () => check(signal) });
            check(signal);
            return content;
        },
        async uploadSource(projectId, file, signal) {
            if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new Error('Invalid media project');
            check(signal);
            const form = new FormData();
            form.set('upload_source', '1');
            form.set('file', file);
            const result = await mojoCall(`${BASE}/project/${projectId}`, { method: 'POST', form, signal, beforeSend: () => check(signal) });
            check(signal);
            return result.data as MediaSource;
        },
    };
}
