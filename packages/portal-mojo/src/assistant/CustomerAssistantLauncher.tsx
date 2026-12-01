import { Component, lazy, Suspense, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { getAuthSessionRevision, subscribeAuth } from '../client/auth';
import { useAuthSnapshot, useMe } from '../client/me';
import { useRightPanel, type RightPanelDescriptor } from '../ui/RightPanel';
import { customerAssistantScope } from './scope';
import { createCustomerAssistantLease, type CustomerAssistantLease } from './lifecycle';
import type { CustomerAssistantContext, CustomerAssistantScopeStatus } from './types';

class PanelLoadBoundary extends Component<{ children: ReactNode; retry(): void }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() { return this.state.failed ? <div className="customer-assistant-state" role="alert"><p>Assistant could not load.</p><button type="button" className="btn" onClick={this.props.retry}>Retry</button></div> : this.props.children; }
}
export interface CustomerAssistantLauncherProps {
    /** Local auth fence; never sent as request authority. */
    ownerId: number | null;
    profile: string;
    /** Original selected group. Never substitute a cached/fallback group. */
    groupId: number | null;
    context?: CustomerAssistantContext;
    scopeStatus?: CustomerAssistantScopeStatus;
    signal?: AbortSignal;
    /** Keep this controller mounted; the host may portal only this trigger DOM. */
    renderTrigger?: (buttonProps: ButtonHTMLAttributes<HTMLButtonElement>) => ReactNode;
}
function ScopePanel({ lease }: { lease: CustomerAssistantLease }) {
    useSyncExternalStore(lease.subscribe, lease.snapshot, lease.snapshot);
    const [attempt, setAttempt] = useState(0);
    const Panel = useMemo(() => lazy(() => import('./CustomerAssistantPanel').then((module) => ({ default: module.CustomerAssistantPanel }))), [attempt]);
    if (!lease.ready) return <div className="customer-assistant-state" role="status">{lease.status === 'denied' ? 'Assistant is not available for this selection.' : lease.status === 'unavailable' ? 'Assistant is unavailable.' : 'Checking Assistant access…'}</div>;
    return <PanelLoadBoundary key={attempt} retry={() => setAttempt((value) => value + 1)}><Suspense fallback={<div className="customer-assistant-state" role="status">Loading Assistant…</div>}><Panel key={lease.key} lease={lease} /></Suspense></PanelLoadBoundary>;
}

/** One mounted scope controller over the application's existing RightPanelProvider. */
export function CustomerAssistantLauncher({ ownerId, profile, groupId, context = null, scopeStatus, signal, renderTrigger }: CustomerAssistantLauncherProps) {
    const auth = useAuthSnapshot();
    const meQuery = useMe();
    const me = meQuery.data;
    const revision = useSyncExternalStore(subscribeAuth, getAuthSessionRevision, getAuthSessionRevision);
    const panel = useRightPanel();
    const instance = useId();
    const scope = customerAssistantScope(ownerId, profile, groupId, context);
    const identityReady = auth.authenticated && auth.uid === String(ownerId) && me?.id === ownerId && me.is_active !== false && !meQuery.isError;
    const status = scopeStatus ?? (scope && identityReady ? 'ready' : 'checking');
    const effectiveStatus = status === 'ready' && (!scope || !identityReady) ? 'checking' : status;
    const [mountEpoch, setMountEpoch] = useState(0);
    const signature = JSON.stringify([instance, revision, auth.uid, scope, effectiveStatus, mountEpoch]);
    const previous = useRef<CustomerAssistantLease | null>(null);
    const serial = useRef(0);
    const retired = useRef<CustomerAssistantLease[]>([]);
    const current = useRef<{ signature: string; signal?: AbortSignal; lease: CustomerAssistantLease } | null>(null);
    if (current.current?.signature !== signature || current.current.signal !== signal) {
        // An identity-guarded ref is intentional: StrictMode invokes useMemo
        // initializers twice, so lease creation/revocation cannot live in one.
        if (previous.current) { previous.current.fence(); retired.current.push(previous.current); }
        const next = createCustomerAssistantLease(`customer-assistant:${instance}:${++serial.current}`, scope, revision, effectiveStatus, signal);
        previous.current = next;
        current.current = { signature, signal, lease: next };
    }
    const lease = current.current.lease;
    useSyncExternalStore(lease.subscribe, lease.snapshot, lease.snapshot);
    const ownedKey = useRef<string | null>(null);
    const panelRef = useRef(panel); panelRef.current = panel;
    const descriptor = (): RightPanelDescriptor => ({ key: lease.key, title: 'AI Assistant', render: () => <ScopePanel lease={lease} /> });
    useLayoutEffect(() => {
        for (const oldLease of retired.current.splice(0)) oldLease.dispose();
        const old = ownedKey.current;
        if (old && old !== lease.key && panel.replaceIfCurrent(old, descriptor())) ownedKey.current = lease.key;
    }, [lease, panel.replaceIfCurrent]);
    useLayoutEffect(() => {
        // React's development mount→cleanup→mount replay gets a fresh lease.
        // Real unmount still clears/aborts synchronously and closes only our exact key.
        if (previous.current?.signal.aborted && !signal?.aborted) setMountEpoch((value) => value + 1);
        return () => {
            const current = previous.current;
            current?.dispose();
            if (ownedKey.current) panelRef.current.closeIfCurrent(ownedKey.current);
        };
    }, []);
    const buttonProps: ButtonHTMLAttributes<HTMLButtonElement> = {
        type: 'button', className: 'btn-icon', title: 'Open AI Assistant', 'aria-label': 'Open AI Assistant',
        'aria-pressed': panel.descriptor?.key === lease.key, disabled: !lease.ready,
        onClick: (event) => {
            if (!lease.ready) return;
            ownedKey.current = lease.key;
            panel.open(descriptor(), event.currentTarget);
        },
    };
    return renderTrigger ? renderTrigger(buttonProps) : <button {...buttonProps}><i className="bi bi-stars" aria-hidden="true" /></button>;
}
