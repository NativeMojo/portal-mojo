// The group a model create sends. Internal: defineModel's useSave and the
// generic useSaveModel share it. Record calls never use it, because the server
// binds those to the row's own group.
import { useContext } from 'react';
import { getActiveGroupId } from './active-group';
import { endpointScopeFor, endpointScopeValue } from './endpoint-scope';
import { GroupContext } from './group-context';

/**
 * Returns `(changes) => body` for a create on `endpoint`. On a registered
 * family the body gains the active group under the registered key, unless
 * `changes` already has that key.
 */
export function useCreateScope(endpoint: string): (changes: Record<string, unknown>) => Record<string, unknown> {
    const groupCtx = useContext(GroupContext);
    // useScopedQuery's rule: under a provider only the context counts, and a
    // null group means none. The signal is read only without a provider.
    const gid = groupCtx ? groupCtx.group?.id ?? null : getActiveGroupId();
    return (changes) => {
        const reg = endpointScopeFor(endpoint);
        if (!reg || gid == null) return changes;
        return { [reg.key]: endpointScopeValue(reg, gid), ...changes };
    };
}
