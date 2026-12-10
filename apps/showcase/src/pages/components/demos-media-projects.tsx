import { useMemo, useState } from 'react';
import {
    MediaProjects, type MediaEditorOptions, type MediaFileRef, type MediaKind, type MediaProject,
    type MediaRender, type MediaSource,
} from 'portal-mojo/media';

type Revision = { id: number; project_id: number; number: number; manifest: Record<string, unknown> };
type FixtureProject = MediaProject & { sources: MediaSource[]; renders: MediaRender[]; revisions: Revision[] };

function demoOptions(): MediaEditorOptions {
    const projects = new Map<number, FixtureProject>();
    const bytes = new Map<string, Blob>();
    const group = { id: 12, name: 'Demo workspace' };
    const sample: MediaFileRef = { id: 701, filename: 'Sample screenshot.png', content_type: 'image/png' };
    let nextId = 100;

    function getProject(id: number) {
        const project = projects.get(id);
        if (!project) throw new Error('Project unavailable');
        return project;
    }

    function newProject(name: string, kind: MediaKind, groupId: number | null) {
        const id = ++nextId;
        const project: FixtureProject = {
            id, file_id: id, name, kind, group_id: groupId, head_revision_id: null,
            can_write: true, can_delete: true, sources: [], renders: [], revisions: [],
        };
        projects.set(id, project);
        return project;
    }

    function snapshot(project: FixtureProject) {
        return { ...project, head_revision: project.revisions.at(-1) ?? null };
    }

    function revision(project: FixtureProject, manifest: Revision['manifest']) {
        const row = { id: ++nextId, project_id: project.id, number: project.revisions.length + 1, manifest };
        project.revisions.push(row);
        project.head_revision_id = row.id;
        return row;
    }

    function importSource(project: FixtureProject, file: MediaFileRef, contents: Blob) {
        const id = ++nextId;
        const content_url = `/api/fileman/media/source-content/${id}`;
        const source = { id, file_id: file.id, name: file.filename, content_type: file.content_type, size: contents.size, content_url };
        bytes.set(content_url, contents);
        project.sources.push(source);
        return source;
    }

    function samplePNG(label: string): Promise<Blob> {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#172559';
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#8097ff';
        ctx.fillRect(32, 32, 576, 54);
        ctx.fillStyle = '#fff';
        ctx.font = '24px system-ui';
        ctx.fillText(label, 40, 140);
        ctx.font = '15px system-ui';
        ctx.fillText('Showcase sample image', 42, 175);
        return new Promise(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
    }

    return {
        groups: [group],
        pickSource: async () => sample,
        async uploadSource(projectId, file, signal) {
            signal.throwIfAborted();
            return importSource(getProject(projectId), { id: ++nextId, filename: file.name, content_type: file.type }, file);
        },
        async readContent(path, signal) {
            signal.throwIfAborted();
            const blob = bytes.get(path.split('?')[0]);
            if (!blob) throw new Error('Fixture content unavailable');
            return blob;
        },
        async request(path, options = {}) {
            options.signal?.throwIfAborted();
            const [, resource, rawId] = path.match(/^\/api\/fileman\/media\/(project|revision|render)(?:\/(\d+))?$/) ?? [];
            const id = Number(rawId);
            const data = options.data ?? {};
            if (resource === 'project' && !id) {
                if (options.method === 'POST') return newProject(String(data.name), data.kind as MediaKind, Number(data.group_id) || null);
                const groupId = Number(options.params?.group_id) || null;
                const projectsInScope = [...projects.values()].filter(project => project.group_id === groupId);
                return { projects: projectsInScope, next_offset: null };
            }
            if (resource === 'project') {
                const project = getProject(id);
                if (options.method !== 'POST') return structuredClone(snapshot(project));
                if (data.delete === true) {
                    projects.delete(id);
                    return { id, deleted: true };
                }
                if (data.add_source) return importSource(project, sample, await samplePNG(sample.filename));
                if (data.rename) {
                    project.name = (data.rename as { name: string }).name;
                    return project;
                }
                if (data.save_revision) {
                    const action = data.save_revision as { base_revision_id: number | null; manifest: Revision['manifest'] };
                    if (action.base_revision_id !== project.head_revision_id) throw Object.assign(new Error('Revision changed'), { status: 409 });
                    return revision(project, structuredClone(action.manifest));
                }
                if (data.copy_revision) {
                    const action = data.copy_revision as { revision_id: number; name: string; group_id: number };
                    const original = project.revisions.find(row => row.id === action.revision_id);
                    if (!original) throw new Error('Revision unavailable');
                    const copy = newProject(action.name, project.kind, action.group_id);
                    const replacements = new Map(project.sources.map(source => [
                        source.id, importSource(copy, { id: source.file_id, filename: source.name, content_type: source.content_type }, bytes.get(source.content_url)!).id,
                    ]));
                    const manifest = JSON.parse(JSON.stringify(original.manifest), (key: string, value: unknown) =>
                        key === 'source_id' ? replacements.get(Number(value)) : value);
                    revision(copy, manifest);
                    return snapshot(copy);
                }
                if (data.request_render) {
                    const action = data.request_render as Pick<MediaRender, 'revision_id' | 'preset'>;
                    const render: MediaRender = {
                        ...action, id: ++nextId, project_id: id, status: 'completed',
                    };
                    if (action.preset === 'image_png_v1') {
                        render.content_url = `/api/fileman/media/render-content/${render.id}`;
                        bytes.set(render.content_url, await samplePNG(project.name));
                    } else {
                        render.status = 'failed';
                        render.error = 'Video export requires a connected render worker.';
                    }
                    project.renders.unshift(render);
                    return render;
                }
            }
            if (resource === 'revision') {
                if (!id) return { revisions: getProject(Number(options.params?.project_id)).revisions.slice().reverse() };
                const row = [...projects.values()].flatMap(project => project.revisions).find(item => item.id === id);
                if (row) return structuredClone(row);
            }
            if (resource === 'render') {
                const render = [...projects.values()].flatMap(project => project.renders).find(row => row.id === id);
                if (render) return render;
            }
            throw new Error('Fixture action unavailable');
        },
    };
}

export function MediaProjectsDemo() {
    const [version, setVersion] = useState(0);
    const options = useMemo(demoOptions, []);
    return <div className="panel panel-pad">
        <p className="dim">Showcase fixture. Changes reset on refresh. Image export shows a sample PNG. Video export requires a connected worker.</p>
        <button type="button" className="btn" onClick={() => setVersion(value => value + 1)}>Reopen editor</button>
        <MediaProjects key={version} options={options} />
    </div>;
}
