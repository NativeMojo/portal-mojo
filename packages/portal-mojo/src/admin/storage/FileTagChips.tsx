import { Badge } from '../../ui';
import type { FileTagRef } from './models';

/**
 * A file's tags (django-mojo #12676): kept tags as info badges, suggested
 * ones as dashed chips. `null` means the server has no tags: a dash.
 * `compact` shows three and a count.
 */
export function FileTagChips({ tags, compact = false }: { tags: FileTagRef[] | null | undefined; compact?: boolean }) {
    if (tags == null) return <span className="dim">—</span>;
    if (tags.length === 0) return compact ? <span className="dim">—</span> : <p className="dim">No tags.</p>;
    const shown = compact ? tags.slice(0, 3) : tags;
    const hidden = tags.length - shown.length;
    return <span className="storage-tags">
        {shown.map((tag) => tag.state === 'kept'
            ? <Badge key={tag.id} tone="info">{tag.name}</Badge>
            : <span key={tag.id} className="chip storage-tag-suggested" title="Suggested — not yet kept"><i className="bi bi-stars" />{tag.name}</span>)}
        {hidden > 0 && <span className="chip chip-muted" title={tags.slice(3).map((tag) => tag.name).join(', ')}>+{hidden}</span>}
    </span>;
}
