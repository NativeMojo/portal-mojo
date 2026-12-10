import { useLayoutEffect, useRef } from 'react';
import { mountProjectEditor } from './project-editor.js';
import type { MediaEditorOptions } from './types';
import './project-editor.css';

export interface MediaProjectsProps {
    /** Memoize the options. Changing the object closes the previous editor and opens a new one. */
    options: MediaEditorOptions;
}

export function MediaProjects({ options }: MediaProjectsProps) {
    const host = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (!host.current) return;
        const node = host.current;
        let live = true;
        let editor: ReturnType<typeof mountProjectEditor> | undefined;
        // StrictMode probes the effect before the first launch can create a project.
        queueMicrotask(() => { if (live) editor = mountProjectEditor(node, options); });
        return () => { live = false; editor?.destroy(); };
    }, [options]);
    return <div ref={host} />;
}
