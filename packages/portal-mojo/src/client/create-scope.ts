// A model create, with the group it sends. Internal: defineModel's useSave and
// the generic useSaveModel share it. Record calls never use it, because the
// server binds those to the row's own group.
import { useContext } from 'react';
import { getOwnedActiveGroup } from './active-group';
import { getAuthSnapshot } from './auth';
import { mojoCall } from './client';
import { endpointScopeFor, endpointScopeValue } from './endpoint-scope';
import { GroupContext } from './group-context';
import { useAuthSnapshot } from './me';

/**
 * Returns `(changes) => send` for creates on `endpoint`. On a registered family
 * the body gains the active group under the registered key, unless `changes`
 * already has that key.
 *
 * The group is fixed when the create starts, so a retry of `send` repeats it
 * even if the group has changed since. An added group must belong to the user
 * this hook rendered for, and that user must be signed in both when the group is
 * read and when the request goes out. Otherwise `send` rejects, sending nothing.
 */
export function useCreate<T>(endpoint: string): (changes: Record<string, unknown>) => () => Promise<T> {
    const groupCtx = useContext(GroupContext);
    const { uid } = useAuthSnapshot();
    return (changes) => {
        const reg = endpointScopeFor(endpoint);
        // useScopedQuery's rule: under a provider only the context counts, and a
        // null group means none. The signal is read only without a provider, and
        // only now: nothing re-renders this hook when the signal changes.
        const active = groupCtx ? { id: groupCtx.group?.id ?? null, uid } : getOwnedActiveGroup();
        const added = reg && active.id != null && !(reg.key in changes);
        const body = added ? { [reg.key]: endpointScopeValue(reg, active.id!), ...changes } : changes;
        const signedIn = () => {
            const now = getAuthSnapshot();
            return now.authenticated && now.uid === uid;
        };
        // A callback kept from an earlier user's page can find another user's
        // group in the signal, even when its own user is the one signed in.
        const own = active.uid === uid && signedIn();
        const beforeSend = added ? () => {
            if (!own || !signedIn()) throw new DOMException('Account changed', 'AbortError');
        } : undefined;
        return async () => (await mojoCall(endpoint, { method: 'POST', body, beforeSend })).data as T;
    };
}
