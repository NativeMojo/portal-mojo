// The staff billing pages (#14842) on real routes under /billing, so that the
// links between them work. Mounted both ways: global Admin, and one business.
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, useNavigate, useRoutes } from 'react-router-dom';
import { BILLING_ADMIN_SECTION, billingPortalPages } from 'portal-mojo/admin/billing';
import { adminSectionRoutes } from 'portal-mojo/admin/core';
import { GroupContext, getAuthSnapshot, login, mojoGet, type Group, type Me, type MemberLike } from 'portal-mojo/client';
import { personaSectionRoutes } from 'portal-mojo/personas';
import { Guarded } from 'portal-mojo/ui';

const PEOPLE = [
    { label: 'Operator', email: 'showcase.operator@nativemojo.com' },
    { label: 'Viewer', email: 'billing.viewer@nativemojo.com' },
    { label: 'Member of Acme Corp', email: 'billing.member@nativemojo.com' },
] as const;
const [OPERATOR] = PEOPLE;
const BUSINESS = 1;

const elsewhere = { path: '*', element: <Navigate to="/billing" replace /> };
const everyBusiness = [...adminSectionRoutes([BILLING_ADMIN_SECTION]), elsewhere];
const portalPages = billingPortalPages({ basePath: '/billing' });
const oneBusiness = [...personaSectionRoutes([{
    id: 'billing', label: 'Billing', icon: 'bi-receipt', basePath: 'billing', groupScoped: true, personas: [],
    permissions: portalPages.flatMap((page) => page.permissions), children: portalPages,
}]), elsewhere];

/** What a product portal's own `GroupProvider` does. The showcase has none. */
function Business({ children }: { children: ReactNode }) {
    const group = useQuery({ queryKey: ['billing-demo', 'group'], queryFn: () => mojoGet<Group>('/api/group', BUSINESS) });
    const member = useQuery({ queryKey: ['billing-demo', 'member'], queryFn: () => mojoGet<MemberLike>(`/api/group/${BUSINESS}`, 'member') });
    return (
        <GroupContext.Provider value={{ group: group.data ?? null, member: member.data ?? null, loading: group.isPending || member.isPending, setActiveGroup() {}, clearActiveGroup() {} }}>
            {children}
        </GroupContext.Provider>
    );
}

function Pages({ portal }: { portal: boolean }) {
    const page = useRoutes(portal ? oneBusiness : everyBusiness);
    return (
        <>
            <nav className="flex flex-wrap gap-2" aria-label="Billing pages">
                {(portal ? portalPages : BILLING_ADMIN_SECTION.routes).map(({ path, label, permissions }) => (
                    <Guarded key={path} permission={permissions!} fallback={null}>
                        <NavLink end to={`/billing${path && `/${path}`}`} className={({ isActive }) => `btn btn-compact${isActive ? ' btn-primary' : ''}`}>{label}</NavLink>
                    </Guarded>
                ))}
            </nav>
            {page}
        </>
    );
}

export function AdminBillingDemo() {
    const navigate = useNavigate(), queryClient = useQueryClient();
    const [email, setEmail] = useState<string>(OPERATOR.email), [portal, setPortal] = useState(false), [switching, setSwitching] = useState(false);
    useEffect(() => () => { void login(OPERATOR.email, 'mojo'); }, []);
    const signIn = async (next: string) => {
        setSwitching(true);
        setEmail(next);
        await login(next, 'mojo');
        queryClient.clear();
        const { uid } = getAuthSnapshot();
        if (uid) await queryClient.fetchQuery({ queryKey: ['me', uid], queryFn: () => mojoGet<Me>('/api/user', 'me') });
        setSwitching(false);
    };
    const mount = (one: boolean) => { setPortal(one); navigate('/billing'); };
    const pages = <Pages portal={portal} />;
    return (
        <div>
            <details className="panel panel-pad demo-controls">
                <summary>Demo controls · mock data</summary>
                <div className="seg" role="group" aria-label="Where the pages are">
                    {[false, true].map((one) => <button key={String(one)} type="button" className={`seg-btn${portal === one ? ' seg-active' : ''}`} aria-pressed={portal === one} disabled={switching} onClick={() => mount(one)}>{one ? 'One business' : 'Global Admin'}</button>)}
                </div>
                <div className="seg" role="group" aria-label="Signed in as">
                    {PEOPLE.map((person) => <button key={person.email} type="button" className={`seg-btn${email === person.email ? ' seg-active' : ''}`} aria-pressed={email === person.email} disabled={switching} onClick={() => void signIn(person.email)}>{person.label}</button>)}
                </div>
                <p>The operator may do everything, and the viewer only look. The member bills Acme Corp only, so global Admin is closed to them.</p>
            </details>
            <div className="flex flex-col gap-4">
                {switching ? <div className="panel panel-pad dim">Signing in…</div> : portal ? <Business>{pages}</Business> : pages}
            </div>
        </div>
    );
}
