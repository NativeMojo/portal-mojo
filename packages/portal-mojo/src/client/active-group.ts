// Active-group signal — GroupProvider OWNS the active group (context stays
// the React-side source of truth); this cell mirrors it so plain functions
// (mojoRpc, mojoScopedCall) can resolve the current scope without threading
// an id through every call site. Same subscribable-module-state idiom as
// ui/active-persona.ts (#1609).
//
// Do NOT read localStorage's `active_group_id` here instead — the URL
// `?group=` param BEATS the stored id (group.tsx resolution order), and only
// the provider computes that. The signal is written from the provider's
// activation path, so it always reflects the resolved truth.
//
// The provider writes it in the LAYOUT phase (#5918), so anything that reads
// it from a passive effect — every TanStack Query fetch — sees the committed
// group. A child's own layout effect, or a fetch started during render
// (suspense queries), runs earlier and still sees the previous one: pass
// `group` explicitly there.

let activeGroupId: number | null = null;
/** Whose group it is. After a user switch the signal follows only when the
 *  provider commits, so the signed-in user may not be its owner yet. */
let ownerUid: string | null = null;
const listeners = new Set<() => void>();

/** Written by GroupProvider only, with the user it rendered the group for. */
export function setActiveGroupSignal(id: number | null, uid: string | null): void {
    ownerUid = uid;
    if (id === activeGroupId) return;
    activeGroupId = id;
    for (const cb of listeners) cb();
}

export function getActiveGroupId(): number | null {
    return activeGroupId;
}

/** @internal The active group together with the user it belongs to. */
export function getOwnedActiveGroup(): { id: number | null; uid: string | null } {
    return { id: activeGroupId, uid: ownerUid };
}

export function subscribeActiveGroup(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
}
