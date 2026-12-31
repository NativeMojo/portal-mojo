// GroupProvider — the active-group spine, ported from web-mojo
// PortalApp.checkActiveGroup / setActiveGroup (PortalApp.js:230-348):
//   · resolution order: `?group=` URL param BEATS the stored id
//   · the param rides the REAL search string (before the hash) —
//     `/?group=5#/users` — so it survives every hash navigation and never
//     fights the per-route params store
//   · storage key `active_group_id` (web-mojo parity)
//   · on activation the user's member record for that group is fetched
//     (`/api/group/<id>/member`) — group-context permissions flow from it
//   · URL-group failure falls back to the stored group, then to none
//   · a different user signing in starts with no group (`active_group_uid`
//     remembers whose group is stored)
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { mojoCall, mojoQueryDefaults, MojoError } from './client';
import { getAuthSnapshot } from './auth';
import { useAuthSnapshot, useMe } from './me';
import type { Me, MemberLike } from './me';
import { GroupContext, type Group, type GroupContextValue } from './group-context';
import { setActiveGroupSignal } from './active-group';

const STORAGE_KEY = 'active_group_id';
/** Whose group it is. In localStorage: the user the stored group belongs to,
 *  shared by all tabs. In sessionStorage: the last user of this tab, whose link
 *  `?group=` is. Both survive sign-out on purpose. */
const UID_KEY = 'active_group_uid';
const denied = (error: unknown) => error instanceof MojoError && [401, 403, 404].includes(error.status);
const temporary = (error: unknown) => !(error instanceof MojoError) || error.status === 0 || error.status >= 500 || [408, 429].includes(error.status);
const retry = (count: number, error: unknown) => !(error instanceof Error && error.name === 'AbortError') && mojoQueryDefaults().queries.retry(count, error);
// Query keeps old data when a refetch fails, and its latest error can change
// from 403 to 503. A known denial outlives either that error or a switcher row.
// Share its lifetime with the cache, including provider remounts.
const denials = new WeakMap<QueryClient, Map<string, { group: boolean; member: boolean }>>();

function readUrlGroupParam(): string | null {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('group');
}

function writeUrlGroupParam(id: number | null): void {
    const params = new URLSearchParams(window.location.search);
    if (id == null) params.delete('group');
    else params.set('group', String(id));
    const qs = params.toString();
    // Keep the entry's state: react-router's {usr, key, idx} lives there and
    // useBlocker needs it on Back (#5925).
    window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + (window.location.hash || ''));
}

function loadStoredGroupId(): number | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const id = raw == null ? NaN : Number(raw);
        return Number.isFinite(id) && id > 0 ? id : null;
    } catch {
        return null;
    }
}

function loadStoredUid(): string | null {
    try {
        return localStorage.getItem(UID_KEY);
    } catch {
        return null;
    }
}

/** Store a group and whose it is. Both old values go first and the owner is
 *  written first, so a refused write never leaves a group under another user. */
function saveStored(id: number | null, uid: string | null): void {
    try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(UID_KEY);
        if (uid != null) localStorage.setItem(UID_KEY, uid);
        if (id != null) localStorage.setItem(STORAGE_KEY, String(id));
    } catch { /* storage full or unavailable: only the link carries the choice */ }
}

/** Used only while sessionStorage refuses the write. */
let unsavedTabUid: string | null = null;

function loadTabUid(): string | null {
    try {
        return sessionStorage.getItem(UID_KEY) ?? unsavedTabUid;
    } catch {
        return unsavedTabUid;
    }
}

function saveTabUid(uid: string): void {
    unsavedTabUid = null;
    try {
        sessionStorage.removeItem(UID_KEY);
        sessionStorage.setItem(UID_KEY, uid);
    } catch {
        unsavedTabUid = uid;
    }
}

// The server's Group VIEW_PERMS: these users list every group, not their own.
// Not hasPermission(), which also passes user-level `admin`.
const SYSTEM_GROUP_PERMS = ['view_groups', 'manage_groups', 'manage_group', 'groups'];
function isSystemGroupViewer(me: Me): boolean {
    return me.is_superuser === true
        || SYSTEM_GROUP_PERMS.some((name) => me.permissions?.[name] === true || me.permissions?.[name] === 1);
}

/** Numbers each user's visit to a provider, across mounts: see `visit` below. */
let visits = 0;

/** Mounted only for `autoSelect`, so other portals make neither call. */
function AutoSelectGroup({ idle, visit, onSelect }: {
    /** No group is active, and none was auto-selected or cleared for this user. */
    idle: boolean;
    /** New for each mount and each change of user, so every visit reads the list again. */
    visit: number;
    onSelect(group: Group): void;
}) {
    const { authenticated, uid } = useAuthSnapshot();
    const { data: me } = useMe();
    const enabled = idle && authenticated && me != null && !isSystemGroupViewer(me);
    const list = useQuery({
        queryKey: ['group-autoselect', uid, visit],
        queryFn: ({ signal }) => mojoCall('/api/group', {
            params: { size: 2 }, // enough to tell none, one and several apart
            signal,
            beforeSend() {
                signal.throwIfAborted();
                if (getAuthSnapshot().uid !== uid) throw new DOMException('Account changed', 'AbortError');
            },
        }),
        enabled,
        // Read once per sign-in, and never act on an earlier session's answer.
        staleTime: Infinity,
        gcTime: 0,
        retry,
    });
    const sole = list.data?.count === 1 ? (list.data.data as Group[] | undefined)?.[0] : undefined;
    useEffect(() => {
        if (enabled && sole) onSelect(sole);
    }, [enabled, sole, onSelect]);
    useEffect(() => {
        if (list.isError) console.warn('[portal-mojo] membership list failed to load; staying groupless');
    }, [list.isError]);
    return null;
}

export interface GroupProviderProps {
    children: ReactNode;
    /** Activate the group of a non-system user who can open exactly one. */
    autoSelect?: boolean;
}

export function GroupProvider({ children, autoSelect = false }: GroupProviderProps) {
    const auth = useAuthSnapshot();
    const queryClient = useQueryClient();
    const [initial] = useState(() => {
        const urlRaw = readUrlGroupParam();
        const urlId = urlRaw == null ? NaN : Number(urlRaw);
        const linked = Number.isFinite(urlId) && urlId > 0;
        // A link belongs to this tab's last user, a stored group to whoever
        // stored it, perhaps in another tab. Without the one, go by the other.
        const [tabUid, storedUid] = [loadTabUid(), loadStoredUid()];
        const id = linked ? urlId : loadStoredGroupId();
        const uid = linked || id == null ? tabUid ?? storedUid : storedUid ?? tabUid;
        return { uid, id, resets: 0, visit: ++visits };
    });
    // The selected group and whose it is, together. A ref, not state: React may
    // replay a queued state update after a user switch and bring the group back.
    const selection = useRef<{ uid: string | null; id: number | null; resets: number; visit: number }>(initial);
    /** The user `autoSelect` is finished with on this mount. */
    const settledUid = useRef<string | null>(null);
    // When a different user signs in, drop the group while rendering: an effect
    // would be too late for a group this user has cached, because children
    // would commit with it and start requests.
    if (auth.authenticated && auth.uid != null && auth.uid !== selection.current.uid) {
        const { uid, id, resets, visit } = selection.current;
        const changed = uid != null; // null: first sign-in on this browser
        selection.current = { uid: auth.uid, id: changed ? null : id, resets: resets + (changed ? 1 : 0), visit: changed ? ++visits : visit };
        if (changed) settledUid.current = null; // a new session: `autoSelect` may act again
    }
    const { id: groupId, resets, visit } = selection.current;
    const appliedResets = useRef(0);
    useLayoutEffect(() => {
        // A tab that has served nobody yet goes by who stored last. Settle that
        // now: another tab may store for someone else before the next mount.
        if (loadTabUid() == null && initial.uid != null) saveTabUid(initial.uid);
        if (!auth.authenticated || auth.uid == null) return;
        const reset = appliedResets.current !== resets;
        appliedResets.current = resets;
        // Another user's link goes. One from a pick this user has already made
        // stays: a child's layout effect, for one, runs before this effect.
        const tabUid = loadTabUid();
        if (tabUid !== auth.uid) {
            if (tabUid != null && readUrlGroupParam() != null) writeUrlGroupParam(selection.current.id);
            saveTabUid(auth.uid);
        }
        // Another tab may already have stored this user's own choice: keep it.
        const owner = loadStoredUid();
        if (owner === auth.uid) return;
        // Never put this user's name on a group someone else stored.
        saveStored(reset || owner != null ? null : loadStoredGroupId(), auth.uid);
    }, [auth.authenticated, auth.uid, resets]);
    const current = useRef({ groupId, uid: auth.uid, authenticated: auth.authenticated, generation: 0 });
    const mounted = useRef(true);
    if (current.current.groupId !== groupId || current.current.uid !== auth.uid || current.current.authenticated !== auth.authenticated)
        current.current = { groupId, uid: auth.uid, authenticated: auth.authenticated, generation: current.current.generation + 1 };
    const deniedGroups = denials.get(queryClient) ?? new Map<string, { group: boolean; member: boolean }>();
    denials.set(queryClient, deniedGroups);
    const [, rerender] = useReducer((value: number) => value + 1, 0);
    const denialFor = (id: number, uid: typeof auth.uid) => {
        const key = JSON.stringify([uid, id]);
        let denial = deniedGroups.get(key);
        if (!denial) deniedGroups.set(key, denial = { group: false, member: false });
        return denial;
    };
    const select = (id: number | null, uid = selection.current.uid) => {
        selection.current = { ...selection.current, uid, id };
        current.current = { ...current.current, groupId: id, generation: current.current.generation + 1 };
        rerender();
    };
    /** Whose group a pick or a clear changes. While signed out, the group still
     *  belongs to whoever had it last. Once this provider is unmounted, only the
     *  tab knows who that is: another mount may have served a later user. */
    const actor = () => getAuthSnapshot().uid ?? (mounted.current ? selection.current.uid : loadTabUid());
    /** Store a pick or a clear together with whose it is. The next mount may read
     *  them before this one's effects run. */
    const store = (id: number | null, uid: string | null) => {
        saveStored(id, uid);
        if (uid != null) saveTabUid(uid);
        writeUrlGroupParam(id);
        select(id, uid); // the sign-in may not have rendered yet
    };
    /** A callback kept from one user's session must not act for another user.
     *  One from a signed-out page has no user: it acts for whoever signs in,
     *  so a login handler can pick the new user's group. */
    const outdated = () => auth.uid != null && actor() !== auth.uid;
    const assert = (id: number, uid: typeof auth.uid, generation: number, signal: AbortSignal) => {
        signal.throwIfAborted();
        const actor = getAuthSnapshot();
        if (!mounted.current || !actor.authenticated || actor.uid !== uid || current.current.uid !== uid || current.current.groupId !== id || current.current.generation !== generation)
            throw new DOMException('Group or account changed', 'AbortError');
    };

    const groupQuery = useQuery({
        queryKey: ['group', groupId, auth.uid],
        queryFn: async ({ signal }) => {
            const id = groupId!, uid = auth.uid, generation = current.current.generation;
            const check = () => assert(id, uid, generation, signal);
            check();
            try {
                const result = await mojoCall(`/api/group/${id}`, { signal, beforeSend: check });
                check();
                denialFor(id, uid).group = false;
                return result.data as Group;
            } catch (error) {
                check();
                if (denied(error)) Object.assign(denialFor(id, uid), { group: true, member: true });
                throw error;
            }
        },
        enabled: auth.authenticated && groupId != null,
        staleTime: 5 * 60_000,
        retry,
    });

    // web-mojo's fallback chain: a failing URL/stored group falls back to the
    // stored one (when different), else the context clears entirely.
    const { generation } = current.current;
    useEffect(() => {
        if (!groupQuery.isError || groupId == null || (groupQuery.data && temporary(groupQuery.error))) return;
        // A pick may have replaced this selection since it rendered.
        if (current.current.generation !== generation) return;
        // Another tab may have stored a different user's group: leave it alone.
        const owner = loadStoredUid();
        const own = owner == null || owner === auth.uid;
        const stored = own ? loadStoredGroupId() : null;
        if (stored != null && stored !== groupId) {
            console.warn(`[portal-mojo] active group ${groupId} failed to load; falling back to stored group ${stored}`);
            writeUrlGroupParam(stored);
            select(stored);
        } else {
            console.warn(`[portal-mojo] active group ${groupId} failed to load; clearing group context`);
            if (own) saveStored(null, auth.uid);
            writeUrlGroupParam(null);
            select(null);
        }
    }, [groupQuery.isError, groupQuery.data, groupQuery.error, groupId]);

    const groupDenied = groupId != null && (denialFor(groupId, auth.uid).group || denied(groupQuery.error));
    const group = auth.authenticated && groupId != null && !groupDenied ? (groupQuery.data ?? null) : null;

    // Mirror the RESOLVED group into the module signal (scoped.ts's plain-fn
    // consumers). The loaded id, not the candidate — a failing/loading group
    // must not scope requests. Cleared on unmount.
    //
    // LAYOUT timing is load-bearing (#5918). A child's query starts its fetch
    // from a passive effect, and React runs child passive effects before this
    // provider's, so a passive write here left the first request after a
    // switch carrying the previous group. A layout effect runs for committed
    // trees only and before every passive effect.
    useLayoutEffect(() => {
        setActiveGroupSignal(group?.id ?? null);
    }, [group?.id]);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            current.current.generation++;
            setActiveGroupSignal(null);
        };
    }, []);

    const memberQuery = useQuery({
        queryKey: ['group-member', group?.id, auth.uid],
        queryFn: async ({ signal }) => {
            const id = group!.id, uid = auth.uid, generation = current.current.generation;
            const check = () => assert(id, uid, generation, signal);
            check();
            try {
                const result = await mojoCall(`/api/group/${id}/member`, { signal, beforeSend: check });
                check();
                denialFor(id, uid).member = false;
                return result.data as MemberLike;
            } catch (error) {
                check();
                if (denied(error)) denialFor(id, uid).member = true;
                throw error;
            }
        },
        enabled: auth.authenticated && group != null,
        staleTime: 5 * 60_000,
        retry,
    });

    const memberDenied = groupId != null && (denialFor(groupId, auth.uid).member || denied(memberQuery.error));
    const value = useMemo<GroupContextValue>(() => ({
        group,
        member: (group != null && !memberDenied ? memberQuery.data : null) ?? null,
        accessDenied: groupDenied || memberDenied,
        loading: auth.authenticated && groupId != null
            && (groupQuery.isLoading || (group != null && memberQuery.isLoading)),
        setActiveGroup(next: Group) {
            if (outdated()) return;
            const groupKey = ['group', next.id, auth.uid];
            const memberKey = ['group-member', next.id, auth.uid];
            const denial = denialFor(next.id, auth.uid);
            if (denial.group || denial.member || denied(queryClient.getQueryState(groupKey)?.error) || denied(queryClient.getQueryState(memberKey)?.error)) {
                // Selecting an old row cannot re-authorize a denied context.
                // Forget both cached reads; keep the latch until each actual
                // guarded request succeeds.
                void queryClient.cancelQueries({ queryKey: groupKey, exact: true });
                void queryClient.cancelQueries({ queryKey: memberKey, exact: true });
                queryClient.removeQueries({ queryKey: groupKey, exact: true });
                queryClient.removeQueries({ queryKey: memberKey, exact: true });
            } else {
                // An authorized switcher row avoids an ordinary refetch flash.
                queryClient.setQueryData(groupKey, next);
            }
            store(next.id, actor());
        },
        clearActiveGroup() {
            if (outdated()) return;
            // Not auth.uid: this callback may be from before the first sign-in.
            // Signed out, the clear counts for the user the group belongs to.
            settledUid.current = actor();
            store(null, actor());
        },
    }), [group, memberQuery.data, memberDenied, memberQuery.isLoading, groupDenied, groupQuery.isLoading, groupId, auth.authenticated, auth.uid, queryClient]);

    const { setActiveGroup } = value;
    const selectSole = useCallback((next: Group) => {
        // The answer may be applied after a clear or a pick that has not rendered yet.
        if (selection.current.id != null || settledUid.current === auth.uid) return;
        settledUid.current = auth.uid;
        setActiveGroup(next);
    }, [auth.uid, setActiveGroup]);

    return (
        <GroupContext.Provider value={value}>
            {autoSelect && <AutoSelectGroup visit={visit} idle={groupId == null && settledUid.current !== auth.uid} onSelect={selectSole} />}
            {children}
        </GroupContext.Provider>
    );
}

/** Active-group context. Throws outside <GroupProvider> — mount it app-wide. */
export function useActiveGroup(): GroupContextValue {
    const ctx = useContext(GroupContext);
    if (!ctx) throw new Error('useActiveGroup requires a <GroupProvider> above it');
    return ctx;
}
