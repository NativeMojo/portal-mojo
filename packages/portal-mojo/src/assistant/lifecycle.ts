import { getAuthSessionRevision, getAuthSnapshot } from '../client/auth';
import type { CustomerAssistantScope, CustomerAssistantScopeStatus } from './types';

/** One local lease per full scope/session generation. No content enters this object. */
export function createCustomerAssistantLease(key: string, scope: CustomerAssistantScope | null, revision: number, status: CustomerAssistantScopeStatus, parentSignal?: AbortSignal) {
    let currentStatus = status;
    let alive = true;
    let version = 0;
    const controller = new AbortController();
    const listeners = new Set<() => void>();
    const publish = () => { for (const listener of listeners) listener(); };
    const invalidate = (next: CustomerAssistantScopeStatus = 'checking', notify = true) => {
        alive = false; currentStatus = next; version += 1; controller.abort();
        if (notify) publish();
    };
    const onAbort = () => {
        // Hosts may revoke during their render. Authority, version and native
        // abort change immediately; only React subscriber publication waits.
        invalidate('checking', false);
        const endedVersion = version;
        queueMicrotask(() => { if (version === endedVersion) publish(); });
    };
    if (parentSignal?.aborted) invalidate('checking', false);
    else parentSignal?.addEventListener('abort', onAbort, { once: true });
    return {
        key, scope, signal: controller.signal,
        subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        snapshot: () => version,
        get status() { return currentStatus; },
        get ready() { return alive && currentStatus === 'ready' && scope !== null && !controller.signal.aborted; },
        assert() {
            const auth = getAuthSnapshot();
            if (!alive || currentStatus !== 'ready' || !scope || controller.signal.aborted || getAuthSessionRevision() !== revision || !auth.authenticated || auth.uid !== String(scope.ownerId)) throw new DOMException('Assistant scope ended', 'AbortError');
        },
        // Render-time fence has no React notifications or abort callbacks.
        fence() { alive = false; currentStatus = 'checking'; version += 1; },
        invalidate,
        dispose(notify = true) { parentSignal?.removeEventListener('abort', onAbort); invalidate('checking', notify); },
    };
}
export type CustomerAssistantLease = ReturnType<typeof createCustomerAssistantLease>;
