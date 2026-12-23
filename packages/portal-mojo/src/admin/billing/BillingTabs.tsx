import { useContext, useEffect, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GroupContext, hasPermission, registerNonFilterParams, useMe, type PermSpec } from '../../client/runtime';
import { Tabs } from '../../ui';

// In the address, so a figure on the overview can open a tab. Not a filter of its list.
registerNonFilterParams('billing_tab');

export interface BillingTab { key: string; label: string; permissions?: PermSpec; render: () => ReactNode }

/** The lists of one page. Going to another tab starts it without the filters of this one. */
export function BillingTabs({ label, tabs }: { label: string; tabs: BillingTab[] }) {
    const [search, setSearch] = useSearchParams();
    const me = useMe().data ?? null, member = useContext(GroupContext)?.member ?? null;
    const shown = tabs.filter((tab) => !tab.permissions || hasPermission(me, tab.permissions, member));
    const active = shown.find((tab) => tab.key === search.get('billing_tab')) ?? shown[0];
    const box = useRef<HTMLDivElement>(null);
    // On a narrow screen the tabs scroll, and this one may be out of sight.
    useEffect(() => { box.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active?.key]);
    if (!active) return null;
    return (
        <div ref={box}>
            <Tabs
                ariaLabel={label} activeKey={active.key} onActiveKeyChange={(key) => setSearch({ billing_tab: key })}
                items={shown.map((tab) => ({ key: tab.key, label: tab.label, panel: tab === active && tab.render() }))}
            />
        </div>
    );
}
