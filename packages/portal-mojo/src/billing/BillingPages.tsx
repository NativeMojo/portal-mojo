// The billing area of a customer portal, on one route of the project. This file is
// only its edge: the pages load as one chunk when somebody opens them.
// Docs: docs/billing-pages.md.
import { Component, Suspense, lazy, useState, type ReactNode } from 'react';
import { isChunkLoadError } from '../ui/route-error';
import type { MyAccount } from './types';

export type BillingSectionKey = 'overview' | 'invoices' | 'methods' | 'plans';

/** A tab of the project itself, after the built-in ones. */
export interface BillingSectionDef {
    /** Also its path. */
    key: string;
    label: string;
    /** Bootstrap-icons class, such as `bi-building`. */
    icon: string;
    render: (context: { account: MyAccount }) => ReactNode;
}

export interface BillingPagesProps {
    /** The route it is mounted on, such as `/billing`. */
    basePath: string;
    /** Which tabs, in which order. Default all four. */
    sections?: BillingSectionKey[];
    extraSections?: BillingSectionDef[];
    /** Only the accounts of this group. */
    groupId?: number;
}

const load = () => lazy(() => import('./pages/BillingArea'));

/** Only a file that did not arrive earns a Retry. Anything else belongs to the route's own error page. */
class LoadBoundary extends Component<{ retry: () => void; children: ReactNode }, { error: Error | null }> {
    state: { error: Error | null } = { error: null };
    static getDerivedStateFromError(error: Error) { return { error }; }
    render(): ReactNode {
        const { error } = this.state;
        if (!error) return this.props.children;
        if (!isChunkLoadError(error)) throw error;
        return (
            <div className="panel panel-pad bill-stack" role="alert">
                <h2 className="panel-title">Billing could not load</h2>
                <p className="dim">Check your connection and try again.</p>
                <div><button type="button" className="btn btn-primary" onClick={() => { this.setState({ error: null }); this.props.retry(); }}>Retry</button></div>
            </div>
        );
    }
}

export function BillingPages(props: BillingPagesProps) {
    const [Area, setArea] = useState(load);
    return (
        <LoadBoundary retry={() => setArea(load)}>
            <Suspense fallback={<div className="panel panel-pad" role="status" aria-label="Loading"><span className="skel skel-block" /></div>}>
                <Area {...props} />
            </Suspense>
        </LoadBoundary>
    );
}
