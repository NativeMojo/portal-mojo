import { useMemo, useState } from 'react';
import { CustomerAssistantLauncher } from 'portal-mojo/assistant/launcher';
import { useMe } from 'portal-mojo/client/runtime';
import { setMockCustomerAssistantScenario, type MockCustomerAssistantScenario } from 'portal-mojo/client';
import { RightPanelProvider, RightPanelSlot, useRightPanel } from 'portal-mojo/ui/shell';
import type { CustomerAssistantScopeStatus } from 'portal-mojo/assistant';

function CustomerWorkspace() {
    const { data: me } = useMe();
    const panel = useRightPanel();
    const [group, setGroup] = useState(1);
    const [kiosk, setKiosk] = useState(false);
    const [route, setRoute] = useState('Overview');
    const [status, setStatus] = useState<CustomerAssistantScopeStatus>('ready');
    const [scenario, setScenario] = useState<MockCustomerAssistantScenario>('ready');
    const signal = useMemo(() => new AbortController().signal, [scenario]);
    return <div className="customer-assistant-demo">
        <header className="customer-assistant-demo-top"><strong>Customer workspace</strong><CustomerAssistantLauncher ownerId={me?.id ?? null} profile="kiosk_customer" groupId={group} context={kiosk ? { type: 'kiosk', kiosk: 123 } : null} scopeStatus={status} signal={signal} renderTrigger={(props) => <button {...props} className="btn btn-primary"><i className="bi bi-stars" aria-hidden="true" /> AI Assistant</button>} /></header>
        <div className={`right-panel-demo-shell customer-assistant-demo-shell${panel.isOpen ? ' is-open' : ''}`}>
            <main className={`right-panel-demo-main${panel.isOpen ? '' : ' right-panel-demo-main-only'}`}>
                <span className="eyebrow">{route}</span><h3>Saved fleet diagnostics</h3>
                <p className="dim">Ask about the selected fleet or kiosk while keeping your place. Switching scope clears the conversation and draft.</p>
                <div className="customer-assistant-demo-controls">
                    <label className="field"><span>Selected group</span><select className="input" value={group} onChange={(event) => setGroup(Number(event.target.value))}><option value={1}>Acme Corp</option><option value={2}>Engineering</option></select></label>
                    <label className="field"><span>Context</span><select className="input" value={kiosk ? 'kiosk' : 'fleet'} onChange={(event) => setKiosk(event.target.value === 'kiosk')}><option value="fleet">Fleet</option><option value="kiosk">Kiosk #123</option></select></label>
                    <label className="field"><span>Host access</span><select className="input" value={status} onChange={(event) => setStatus(event.target.value as CustomerAssistantScopeStatus)}>{['ready', 'checking', 'denied', 'unavailable'].map((value) => <option key={value}>{value}</option>)}</select></label>
                    <label className="field"><span>Protocol scenario</span><select className="input" value={scenario} onChange={(event) => { const next = event.target.value as MockCustomerAssistantScenario; setMockCustomerAssistantScenario(next); setScenario(next); }}>{['ready', 'disabled', 'llm-unavailable', 'quota', 'denied', 'prewrite-refusal', 'uncertain-known', 'uncertain-first', 'foreign-binding', 'long-output', 'private-markdown'].map((value) => <option key={value}>{value}</option>)}</select></label>
                </div>
                <button className="btn" type="button" onClick={() => setRoute((value) => value === 'Overview' ? 'Devices' : 'Overview')}>Navigate workspace</button>
                <p className="dim">Close or Escape returns focus to AI Assistant. History uses native pagination. Private Markdown retains citations and image descriptions without loading remote images.</p>
            </main>
            <RightPanelSlot />
        </div>
    </div>;
}
export function CustomerAssistantDemo() {
    return <div className="panel panel-pad"><RightPanelProvider><CustomerWorkspace /></RightPanelProvider></div>;
}
