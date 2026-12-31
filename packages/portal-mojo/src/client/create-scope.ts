// A model create, with the group it sends. Internal: defineModel's useSave and
// the generic useSaveModel share it. Record calls never use it, because the
// server binds those to the row's own group.
import { useContext } from 'react';
import { getActiveGroupId } from './active-group';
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
 * The body is fixed when the create starts, so a retry of `send` repeats it
 * even if the group has changed since. An added group belongs to the user it was
 * read for: if another user has signed in by the time the request goes out,
 * `send` rejects and nothing is sent.
 */
export function useCreate<T>(endpoint: string): (changes: Record<string, unknown>) => () => Promise<T> {
    const groupCtx = useContext(GroupContext);
    const { uid } = useAuthSnapshot();
    return (changes) => {
        const reg = endpointScopeFor(endpoint);
        // useScopedQuery's rule: under a provider only the context counts, and a
        // null group means none. The signal is read only without a provider, and
        // only now: nothing re-renders this hook when the signal changes.
        const gid = groupCtx ? groupCtx.group?.id ?? null : getActiveGroupId();
        const added = reg && gid != null && !(reg.key in changes);
        const body = added ? { [reg.key]: endpointScopeValue(reg, gid), ...changes } : changes;
        const beforeSend = added ? () => {
            if (getAuthSnapshot().uid !== uid) throw new DOMException('Account changed', 'AbortError');
        } : undefined;
        return async () => (await mojoCall(endpoint, { method: 'POST', body, beforeSend })).data as T;
    };
}
