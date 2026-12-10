import type { MediaEditorHandle, MediaEditorOptions, MediaKind, MediaSource } from './types';

export function mountProjectEditor(host: HTMLElement, options: MediaEditorOptions): MediaEditorHandle;
export const projectWorkflows: readonly (readonly [string, string])[];
export function newMediaDraft(kind: MediaKind): Record<string, unknown>;
export function addMediaSource<T extends Record<string, unknown>>(draft: T, source: MediaSource): T;
