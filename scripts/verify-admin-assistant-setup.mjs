import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { readFile } from 'node:fs/promises';
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://portal.example.test/' });
for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLDialogElement', 'Element', 'Event', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { renderToString } = await import('react-dom/server');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } });
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
const root = createRoot(document.getElementById('root'));
const SENTINEL = 'fake-only-setup-secret-canary-8580';
const path = '/api/account/admin/assistant';
let auth;
try {
    const api = await server.ssrLoadModule('/packages/portal-mojo/src/admin/assistant/setup.ts');
    const page = await server.ssrLoadModule('/packages/portal-mojo/src/admin/assistant/AssistantSetupPage.tsx');
    const mock = await server.ssrLoadModule('/packages/portal-mojo/src/client/mock.ts');
    const client = await server.ssrLoadModule('/packages/portal-mojo/src/client/client.ts');
    auth = await server.ssrLoadModule('/packages/portal-mojo/src/client/auth.ts');
    const core = await server.ssrLoadModule('/packages/portal-mojo/src/admin/core/index.ts');
    const menus = await server.ssrLoadModule('/packages/portal-mojo/src/ui/menu-registry.ts');
    const { ASSISTANT_ADMIN_SECTION: section } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/domains/assistant.ts');
    const loginWire = async (email) => (await mock.mockFetch('/api/login', { method: 'POST', body: { username: email, password: 'mojo' } })).data;
    const owner = await loginWire('assistant.owner@nativemojo.com');
    const wildcard = await loginWire('assistant.wildcard@nativemojo.com');
    const headers = { Authorization: `Bearer ${owner.access_token}` };
    const raw = (body, extra = {}) => mock.mockFetch(path, { method: 'POST', headers, body, ...extra });
    const fakeToken = (token, patch) => { const parts = token.split('.'); parts[1] = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(parts[1], 'base64url').toString()), ...patch })).toString('base64url'); return parts.join('.'); };
    assert.equal((await mock.mockFetch(path, {})).error_code, 401);
    assert.equal((await mock.mockFetch(path, { headers: { Authorization: `Bearer ${wildcard.access_token}` } })).error_code, 403);
    for (const kind of ['api_key', 'group_scoped_token']) assert.equal((await raw({ action: 'activate_policy' }, { headers: { Authorization: `Bearer ${fakeToken(owner.access_token, { credential_kind: kind })}` } })).error_code, 403);
    assert.equal((await raw({ action: 'activate_policy' }, { headers: { Authorization: `Bearer ${fakeToken(owner.access_token, { auth_time: 1 })}` } })).error_code, 440);
    assert.equal((await raw({ action: 'activate_policy' }, { headers: { ...headers, Origin: 'https://other.example.test' } })).error_code, 403);
    client.installAuthHooks({ async preRequest() {}, authHeader: () => headers.Authorization });
    mock.setMockAssistantSetupScenario('missing-key');
    let state = await api.getAssistantSetup();
    assert.equal(state.route.provider, ''); assert.match(api.assistantSetupReadiness(state), /unavailable/);
    assert(!api.assistantSetupReadiness(state).includes('Assistant key is missing'), 'Unknown route must not guess its missing credential');
    assert.equal(state.mcp.discovery.ok, null, 'Passive read does not probe discovery');
    const payload = api.assistantSetupSave(state, { api_key: SENTINEL });
    assert.deepEqual(Object.keys(payload).sort(), ['action', 'api_key', 'enabled']);
    const saved = await api.mutateAssistantSetup(payload); state = saved.state;
    assert.equal(state.enabled, false); assert.equal(state.key.source, 'admin'); assert.equal(state.verify.ok, true);
    assert(!JSON.stringify(saved).includes(SENTINEL));
    const storedCheck = state.verify.at;
    const checked = await api.mutateAssistantSetup({ action: 'verify', target: 'handler', api_key: SENTINEL });
    assert.equal(checked.result.ok, true); assert.equal(checked.state.handler_verify.at, '', 'Candidate check cannot update stored-key record'); assert.equal(checked.state.verify.at, storedCheck);
    const rejected = await api.mutateAssistantSetup({ action: 'verify', target: 'assistant', api_key: 'fake-reject-key' });
    assert.equal(api.assistantSetupCredentialRefusal(new Error('The api key was not accepted. Anthropic rejected this key.')), 'The Assistant key was rejected. Check the replacement and try again. Nothing was stored.');
    assert.equal(api.assistantSetupCredentialRefusal(new Error(SENTINEL)), null);
    assert.equal(rejected.result.ok, false, 'A successful envelope can contain a failed provider check');
    await assert.rejects(api.mutateAssistantSetup(api.assistantSetupSave(state, { api_key: 'fake-reject-key' })));
    for (const body of [
        { action: 'save', api_key: SENTINEL },
        { action: 'set_model_selection', mode: 'auto', model: '' }, { action: 'set_model_selection', mode: 'pinned' }, { action: 'set_model_selection', mode: 'unknown' }, { action: 'set_model_selection', mode: 'pinned', model: 'bad:model' }, { action: 'set_model_selection', mode: 'auto', enabled: false }, { action: 'save', enabled: true, model: '', api_key: SENTINEL, clear_api_key: true },
        { action: 'verify', target: 'platform' }, { action: 'verify', target: 'assistant', unknown: true },
        { action: 'activate_policy', policy: {} }, { action: 'reset_breaker', provider: 'other' },
        { action: 'historical_triage', before: '2026-10-19T00:00:00Z', limit: 101 }, { action: 'historical_triage', before: 'bad', limit: 1 },
        { action: 'revoke_grant', grant_id: true }, { action: 'revoke_all_grants', grant_id: 1 },
    ]) assert.equal((await raw(body)).status, false, `Exact server contract rejects ${body.action}`);
    assert.throws(() => api.validateAssistantSetupAction({ action: 'save', enabled: true, model: '', api_key: SENTINEL, clear_api_key: true }));
    assert.throws(() => api.validateAssistantSetupAction({ action: 'historical_triage', before: 'bad', limit: 0 }));
    assert.throws(() => api.validateAssistantSetupAction({ action: 'verify', target: 'assistant', unknown: true }));
    mock.setMockAssistantSetupScenario('handler'); state = await api.getAssistantSetup(); assert.equal(state.route.credential, 'handler');
    mock.setMockAssistantSetupScenario('bedrock'); state = await api.getAssistantSetup(); assert.equal(state.route.credential, 'aws'); assert.equal(state.route.model, 'us.amazon.nova-2-lite-v1:0');
    assert.match(api.assistantSetupReadiness({ ...state, realtime_installed: false }), /realtime application is not installed/);
    mock.setMockAssistantSetupScenario('static-stop'); state = await api.getAssistantSetup();
    state = (await api.mutateAssistantSetup(api.assistantSetupSave(state, { emergency_stop: false }))).state;
    assert.equal(state.emergency_stop_static, true); assert.equal(state.emergency_stop_database, false); assert.equal(state.emergency_stop, true);
    const activated = await api.mutateAssistantSetup({ action: 'activate_policy' }); assert.equal(activated.activated, true); assert.equal(activated.state.emergency_stop, true);
    const reset = await api.mutateAssistantSetup({ action: 'reset_breaker', provider: 'anthropic' }); assert.equal(reset.reset, 1); assert.equal(reset.state.emergency_stop, true);
    mock.setMockAssistantSetupScenario('deployment'); state = await api.getAssistantSetup();
    state = (await api.mutateAssistantSetup(api.assistantSetupSave(state, { api_key: SENTINEL }))).state;
    state = (await api.mutateAssistantSetup(api.assistantSetupSave(state, { clear_api_key: true }))).state; assert.equal(state.key.source, 'deployment');
    mock.setMockAssistantSetupScenario('discovery-failure'); state = await api.getAssistantSetup(); assert.equal(state.mcp.discovery.ok, null);
    state = await api.getAssistantSetup({}, 'discovery'); assert.equal(state.mcp.discovery.ok, false);
    mock.setMockAssistantSetupScenario('grants'); state = await api.getAssistantSetup(); assert.equal(state.mcp.grant_count, 202); assert.equal(state.mcp.grants.length, 2);
    state = (await api.mutateAssistantSetup(api.assistantSetupSave(state, { mcp_enabled: false }))).state; assert.equal(state.mcp.grant_count, 202);
    assert.equal((await api.mutateAssistantSetup({ action: 'revoke_grant', grant_id: 1 })).revoked, 1);
    assert.equal((await api.mutateAssistantSetup({ action: 'revoke_all_grants' })).revoked, 201);
    assert.equal((await api.mutateAssistantSetup({ action: 'historical_triage', before: '2026-10-19T00:00:00Z', limit: 2 })).queued, 2);
    const rawState = (await mock.mockFetch(path, { headers })).data;
    const bounded = api.projectAssistantSetup({ ...rawState, api_key: SENTINEL, mcp: { ...rawState.mcp, grants: Array(250).fill({ id: 1, raw_token: SENTINEL, client: { name: 'Demo', secret: SENTINEL } }) }, safety: { requests: Array(250).fill({ requests: 1, raw_body: SENTINEL }), breakers: Array(150).fill({ count: 1, secret: SENTINEL }) } });
    assert.equal(bounded.mcp.grants.length, 200); assert.equal(bounded.safety.requests.length, 200); assert.equal(bounded.safety.breakers.length, 100); assert(!JSON.stringify(bounded).includes(SENTINEL));

    // Real flat schema-2 additive wire, exact protected writer, and legacy save compatibility.
    mock.setMockAssistantSetupScenario('ready'); state = await api.getAssistantSetup();
    assert.equal(state.model.capability.mode, 'auto'); assert.equal(state.model.effective, 'fixture-sonnet-2099-01');
    assert.equal(state.model.capability.refresh.ok, null, 'Ordinary reads never probe the model catalogue');
    const autoWire = (await mock.mockFetch(path, { headers })).data;
    assert.equal(autoWire.model.mode, 'auto'); assert(!Object.hasOwn(autoWire.model, 'capability'), 'The wire adds fields directly under model');
    for (const patch of [{ mode: 'future' }, { editable: 'true' }, { restriction: 'future' }, { source: 'invented' }, { policy_model: 12 }, { discovery: { ...autoWire.model.discovery, fetched_at: 12 } }, { refresh: { attempted: false, ok: 'true', code: '' } }, { mode: ['auto'] }, { mode: 'fixed', editable: true }]) {
        const projected = api.projectAssistantSetup({ ...autoWire, model: { ...autoWire.model, ...patch } });
        assert.equal(projected.model.capability, undefined, 'Malformed additive metadata fails closed');
        assert.equal(projected.model.effective, 'fixture-sonnet-2099-01', 'Runtime facts survive a malformed capability');
    }
    const modelProjection = api.projectAssistantSetup({ ...autoWire, model: { ...autoWire.model, raw_provider_payload: SENTINEL, choices: Array(250).fill({ id: 'fixture:punctuation', label: 'Bounded fixture', raw: SENTINEL }), discovery: { ...autoWire.model.discovery, provider_payload: SENTINEL }, refresh: { ...autoWire.model.refresh, secret: SENTINEL } } });
    assert.equal(modelProjection.model.choices.length, 200); assert.equal(modelProjection.model.choices[0].id, 'fixture:punctuation'); assert(!JSON.stringify(modelProjection).includes(SENTINEL));
    const baseline = (value) => [value.enabled, value.mcp.enabled, value.emergency_stop_database, value.autonomous_triage];
    const originalSwitches = baseline(state);
    state = (await api.mutateAssistantSetup({ action: 'set_model_selection', mode: 'pinned', model: 'fixture-manual-pin' })).state;
    assert.equal(state.model.capability.mode, 'pinned'); assert.equal(state.model.selected, 'fixture-manual-pin'); assert.equal(state.model.effective, 'fixture-manual-pin'); assert.equal(state.model.source, 'admin'); assert.deepEqual(baseline(state), originalSwitches);
    assert.deepEqual(api.assistantSetupSave(state, { enabled: false }), { action: 'save', enabled: false });
    assert.equal((await raw({ action: 'save', enabled: true, model: 'stale-client-pin' })).status, false, 'Differing legacy echo cannot revert the active selection');
    state = await api.getAssistantSetup({}, 'models'); assert.equal(state.model.effective, 'fixture-manual-pin'); assert.equal(state.model.capability.refresh.ok, true);
    state = (await api.mutateAssistantSetup(api.assistantSetupSave(state, { enabled: false }))).state;
    assert.equal(state.model.selected, 'fixture-manual-pin');
    state = (await api.mutateAssistantSetup({ action: 'set_model_selection', mode: 'auto' })).state;
    assert.equal(state.model.capability.mode, 'auto'); assert.equal(state.model.source, 'automatic'); assert.equal(state.model.effective, 'fixture-sonnet-2099-02'); assert.equal(state.enabled, false);
    for (const body of [{ action: 'set_model_selection', mode: 'auto', model: undefined }, { action: 'set_model_selection', mode: 'auto', enabled: true }, { action: 'set_model_selection', mode: 'pinned', model: '' }, { action: 'set_model_selection', mode: 'pinned', model: 'fixture:invalid-pin' }, { action: 'set_model_selection', mode: 'future' }]) assert.throws(() => api.validateAssistantSetupAction(body));
    mock.setMockAssistantSetupScenario('legacy-server'); state = await api.getAssistantSetup();
    assert.equal(state.model.capability, undefined); assert.deepEqual(api.assistantSetupSave(state, { enabled: false }), { action: 'save', enabled: false, model: 'fixture-legacy-pin' });
    assert.equal((await raw({ action: 'save', enabled: false })).status, false, 'Legacy backend requires its model baseline');
    for (const scenario of ['fixed-policy', 'bedrock', 'missing-policy']) {
        mock.setMockAssistantSetupScenario(scenario); state = await api.getAssistantSetup();
        assert.equal(state.model.capability.mode, 'fixed'); assert.equal(state.model.selected, 'fixture-inert-legacy-pin', 'An inert legacy pin does not change fixed mode');
        assert.equal((await raw({ action: 'set_model_selection', mode: 'pinned', model: 'fixture-invalid-override' })).status, false);
        const fixedRuntime = state.model.effective;
        state = (await api.mutateAssistantSetup({ action: 'save', enabled: state.enabled, model: 'fixture-inert-legacy-update' })).state;
        assert.equal(state.model.selected, 'fixture-inert-legacy-update', 'Nondelegated routes retain the inert legacy writer'); assert.equal(state.model.capability.mode, 'fixed'); assert.equal(state.model.effective, fixedRuntime, 'An inert legacy write cannot change a fixed runtime');
    }
    for (const scenario of ['deployment-pin', 'admin-over-deployment-pin']) {
        mock.setMockAssistantSetupScenario(scenario); state = await api.getAssistantSetup();
        assert.equal(state.model.capability.restriction, 'deployment_pin');
        assert.equal((await raw({ action: 'set_model_selection', mode: 'auto' })).status, false);
        state = (await api.mutateAssistantSetup({ action: 'set_model_selection', mode: 'pinned', model: 'fixture-owner-override' })).state;
        assert.equal(state.model.source, 'admin'); assert.equal(state.model.capability.restriction, 'deployment_pin');
    }
    for (const scenario of ['fresh-failure', 'stale-failure', 'unavailable-model', 'throttled', 'in-progress']) {
        mock.setMockAssistantSetupScenario(scenario); state = await api.getAssistantSetup({}, 'models');
        assert.equal(state.model.capability.refresh.ok, false); assert.equal(state.model.capability.refresh.attempted, !['throttled', 'in-progress'].includes(scenario));
        assert.equal(state.model.effective, scenario === 'unavailable-model' ? '' : 'fixture-sonnet-2099-01');
        if (scenario === 'unavailable-model') { assert.equal(state.route.ready, false); assert.equal(state.route.can_invoke, true); assert.match(api.assistantSetupReadiness(state), /Automatic model resolution is unavailable/); }
    }

    // Navigation/menu/embedded landing proof and denial before lazy loading.
    for (const grouped of [true, false]) {
        const menu = core.adminSectionsMenu([section], { mount: '/system', grouped });
        const walk = (items) => items.flatMap((item) => [item, ...walk(item.children ?? [])]);
        const setup = walk(menu.items).find((item) => item.route === '/system/assistant/setup'); assert(setup);
        assert.equal(menus.itemVisible(setup, { me: wildcard.user, member: { permissions: { admin: true } }, group: null }), false);
        assert.equal(menus.itemVisible(setup, { me: { ...owner.user, is_superuser: 1 }, member: null, group: null }), false);
        assert.equal(menus.itemVisible(setup, { me: owner.user, member: null, group: null }), true);
    }
    let loads = 0;
    const ownedSection = { ...section, routes: [{ path: 'setup', requireSuperuser: true, loadComponent: async () => { loads++; return { default: () => null }; } }] };
    const route = core.adminSectionRoutes([ownedSection], { mount: '/system' }).find((route) => route.path === 'system/assistant/setup');
    qc.setQueryData(['me', null], wildcard.user);
    renderToString(React.createElement(QueryClientProvider, { client: qc }, route.element)); assert.equal(loads, 0);

    // Mounted lifecycle: real auth, real mock endpoint, Query and Mutation caches inspected.
    client.installAuthHooks(null);
    auth.initAuth();
    const signIn = async (email = 'assistant.owner@nativemojo.com') => React.act(async () => {
        await auth.login(email, 'mojo'); auth.stopAutoRefresh();
        const uid = auth.getAuthSnapshot().uid;
        const me = (await client.mojoCall('/api/user/me')).data;
        qc.setQueryData(['me', uid], me);
    });
    const settle = async (ms = 25) => React.act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
    const waitFor = async (predicate, message, timeout = 2500) => {
        const deadline = Date.now() + timeout;
        while (!predicate() && Date.now() < deadline) await settle();
        assert(predicate(), message);
    };
    const button = (label) => [...document.querySelectorAll('button')].find((element) => element.textContent.trim() === label);
    const ready = () => document.body.textContent.includes('Owner access required') || ((document.querySelector('.assistant-setup-overview, .assistant-setup-mcp') || document.getElementById('assistant-replacement-key')) && !button('Refresh setup')?.disabled);
    const openTask = async (label) => {
        if (button('Done')) await React.act(async () => button('Done').click());
        assert(button(label), `Missing task ${label}`);
        await React.act(async () => button(label).click());
    };
    const render = async (key = 0) => {
        await React.act(async () => root.render(React.createElement(QueryClientProvider, { client: qc }, React.createElement(page.AssistantSetupPage, { key }))));
        await waitFor(ready, 'Setup finishes its initial read or renders owner denial');
        if (!document.body.textContent.includes('Owner access required')) {
            assert(!document.querySelector('input[type=password]'), 'Overview keeps credential editing in a focused dialog');
            assert.equal(document.querySelectorAll('details').length, 0, 'Setup does not stack expandable controls');
            await openTask('Manage keys');
        }
    };
    const click = async (label, wait = true) => {
        if (label === 'Open Platform credential') { await openTask('Manage keys'); await React.act(async () => [...document.querySelectorAll('[role=tab]')].find(el => el.textContent === 'Platform key').click()); return; }
        if (label === 'Acknowledge deployed policy' && !button(label)) await openTask('Review safety');
        if (['Disable Assistant', 'Enable Assistant'].includes(label) && button('Done')) await React.act(async () => button('Done').click());
        if (label === 'Refresh provider catalogue' && !button(label)) await openTask(button('Configure model') ? 'Configure model' : 'View model');
        const element = button(label); assert(element, `Missing button ${label}`); assert(!element.disabled, `Disabled button ${label}`);
        await React.act(async () => element.click());
        if (wait) await waitFor(ready, `Operation ${label} settles`);
    };
    const input = async (id, value) => { if (!document.getElementById(id)) await openTask(id.includes('model') ? (button('Configure model') ? 'Configure model' : 'View model') : 'Manage keys'); const element = document.getElementById(id); assert(element, `Missing input ${id}`); await React.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); }); };
    const select = async (value) => { if (!document.getElementById('assistant-model-mode')) await openTask(button('Configure model') ? 'Configure model' : 'View model'); const element = document.getElementById('assistant-model-mode'); assert(element); await React.act(async () => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); }); };
    const cacheSafe = () => {
        assert(!JSON.stringify(qc.getQueryCache().getAll().map((query) => query.state.data)).includes(SENTINEL));
        assert.equal(qc.getMutationCache().getAll().length, 0);
        assert(!JSON.stringify([Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])), Object.fromEntries(Object.keys(sessionStorage).map((key) => [key, sessionStorage.getItem(key)])), mock.getMockRequestHistory()]).includes(SENTINEL));
    };
    await signIn('assistant.wildcard@nativemojo.com'); mock.clearMockRequestHistory(); await render();
    assert.match(document.body.textContent, /Owner access required/); assert.equal(mock.getMockRequestHistory().filter((row) => row.path === path).length, 0, 'Denied direct mount sends no setup read');
    await signIn(); mock.setMockAssistantSetupScenario('missing-key'); await render(1);
    assert.match(document.body.textContent, /model and key selection are unavailable/);
    await input('assistant-replacement-key', SENTINEL); cacheSafe();
    await click('Check and save key'); assert.equal(document.getElementById('assistant-replacement-key')?.value ?? '', ''); assert.match(document.body.textContent, /Configuration saved/); cacheSafe();
    await input('assistant-replacement-key', SENTINEL);
    await React.act(async () => { await auth.refreshTokens(); }); await settle();
    assert.equal(document.getElementById('assistant-replacement-key').value, SENTINEL, 'Same-tab token renewal preserves draft');
    await React.act(async () => window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'access_token', newValue: auth.getAccessToken() }))); await waitFor(ready, 'Cross-tab replacement reload finishes');
    assert.equal(document.getElementById('assistant-replacement-key')?.value ?? '', '', 'Cross-tab auth change conservatively clears draft');
    await input('assistant-replacement-key', SENTINEL);
    await React.act(async () => auth.setTokens(auth.getAccessToken(), auth.getRefreshToken())); await waitFor(ready, 'Replacement session reload finishes');
    assert.equal(document.getElementById('assistant-replacement-key')?.value ?? '', '', 'Explicit same-person replacement clears draft');
    await input('assistant-replacement-key', SENTINEL); await React.act(async () => root.render(null)); await render(2);
    assert.equal(document.getElementById('assistant-replacement-key')?.value ?? '', '', 'Leaving setup destroys drafts');
    mock.setMockAssistantSetupScenario('handler'); await render(3); await click('Open Platform credential');
    assert.equal(document.querySelector('dialog').open, true); assert.equal(document.querySelector('dialog [role=tab][aria-selected=true]').textContent, 'Platform key');
    await input('handler-replacement-key', SENTINEL); await click('Check and save Platform key'); assert.equal(document.getElementById('handler-replacement-key').value, '');
    mock.setMockAssistantSetupScenario('rejected-key'); await render(4); await click('Check current key'); assert.match(document.body.textContent, /Anthropic rejected this key/);
    await input('assistant-replacement-key', SENTINEL); await click('Check and save key'); assert.match(document.body.textContent, /rejected|could not be confirmed/); cacheSafe();
    mock.setMockAssistantSetupScenario('ready'); await render(5);
    await input('assistant-replacement-key', SENTINEL); await click('Acknowledge deployed policy', false);
    assert(button('Confirm operation')); assert.equal(document.activeElement.textContent, 'Cancel');
    await click('Cancel', false); assert(!button('Confirm operation')); assert.equal(document.querySelector('input[type=password]') === null, true, 'Leaving key editor clears its secret draft');
    await click('Acknowledge deployed policy', false); const postCount = () => mock.getMockRequestHistory().filter((row) => row.path === path && row.method === 'POST').length;
    const countBeforeRevoke = postCount();
    await React.act(async () => qc.setQueryData(['me', auth.getAuthSnapshot().uid], { ...owner.user, is_superuser: false })); await settle();
    assert(!button('Confirm operation')); assert(!document.querySelector('input[type=password]')); assert.equal(postCount(), countBeforeRevoke, 'Revocation while confirming sends no action');
    await signIn(); await render(6);
    let releaseAuth; auth.setFreshAuthHandler(() => new Promise((resolve) => { releaseAuth = resolve; }));
    await input('assistant-replacement-key', SENTINEL); mock.armMockReauth('POST', path); await click('Check and save key', false);
    await waitFor(() => typeof releaseAuth === 'function', '440 opens the registered fresh-auth UI');
    assert.equal(document.getElementById('assistant-replacement-key')?.value ?? '', '', '440 clears draft before fresh-auth UI');
    const challengedCount = postCount(); await React.act(async () => qc.setQueryData(['me', auth.getAuthSnapshot().uid], { ...owner.user, is_superuser: false })); await React.act(async () => releaseAuth(true)); await settle();
    assert.equal(postCount(), challengedCount, 'Fresh-auth completion cannot replay old credentials after revocation');
    // #10670: a confirmed key save keeps its dialog but never replays the key.
    await signIn(); mock.setMockAssistantSetupScenario('ready'); await render(9); releaseAuth = undefined;
    await input('assistant-replacement-key', SENTINEL); mock.armMockReauth('POST', path); await click('Check and save key', false);
    await waitFor(() => typeof releaseAuth === 'function', 'Key 440 opens fresh auth');
    const keyChallenged = postCount(); await React.act(async () => releaseAuth(true)); await waitFor(ready, 'Key fresh auth settles');
    assert.equal(postCount(), keyChallenged, 'A confirmed key save is never replayed');
    assert.match(document.body.textContent, /Paste the key again, then save/); assert(document.getElementById('assistant-replacement-key'), 'Key dialog stays open, ready to save again');
    assert.equal(document.getElementById('assistant-replacement-key').value, '', 'The key is entered again, never held across the prompt');
    // #10670: Acknowledge deployed policy completes in place after confirmation.
    await openTask('Review safety'); releaseAuth = undefined; mock.armMockReauth('POST', path);
    await click('Acknowledge deployed policy', false); await click('Confirm operation', false);
    await waitFor(() => typeof releaseAuth === 'function', 'Acknowledge 440 opens fresh auth over the Safety dialog');
    const safetyOpen = () => Boolean(document.querySelector('dialog.assistant-setup-dialog[open]')) && document.body.textContent.includes('Policy & stops');
    assert(safetyOpen(), 'The Safety dialog stays open under the identity check');
    const ackChallenged = postCount(); await React.act(async () => releaseAuth(true)); await waitFor(ready, 'Acknowledge settles after confirmation');
    assert.equal(postCount(), ackChallenged + 1, 'The pressed action completes once after confirmation');
    assert.match(document.body.textContent, /Deployed policy acknowledged on this node/); assert(safetyOpen(), 'Completion lands in the same open dialog');
    assert(!button('Confirm operation'), 'The confirmation already given is not asked again');
    releaseAuth = undefined; mock.armMockReauth('POST', path);
    await click('Acknowledge deployed policy', false); await click('Confirm operation', false);
    await waitFor(() => typeof releaseAuth === 'function', 'Second acknowledge prompts again');
    const ackDismissed = postCount(); await React.act(async () => releaseAuth(false)); await waitFor(ready, 'Dismissed confirmation settles');
    assert.equal(postCount(), ackDismissed, 'A dismissed confirmation sends nothing more');
    assert.match(document.body.textContent, /Not confirmed — nothing was changed/); assert(safetyOpen(), 'Cancel leaves the dialog as it was');
    await signIn(); mock.setMockAssistantSetupScenario('ready'); await render(7); await input('assistant-replacement-key', SENTINEL);
    mock.armMockResponseOnce('POST', path, { extraDelayMs: 450 }); await click('Check and save key', false);
    let written; await React.act(async () => { written = await api.getAssistantSetup(); });
    assert.equal(written.verify.ok, true, 'Server processed the credential before the delayed response is released');
    assert(button('Refresh setup').disabled, 'Credential response remains deferred');
    await React.act(async () => auth.logout()); await settle(750);
    assert.match(document.body.textContent, /Owner access required/); assert(!document.querySelector('input[type=password]')); assert(!document.body.textContent.includes('Configuration saved')); cacheSafe();
    // A held auth preflight must recheck owner and session immediately before transmission.
    await signIn(); await render(8); await input('assistant-replacement-key', SENTINEL);
    let releaseGate; let gateCount = 0; client.installAuthHooks({ preRequest: () => gateCount++ === 0 ? new Promise((resolve) => { releaseGate = resolve; }) : Promise.resolve(), authHeader: () => `Bearer ${auth.getAccessToken()}` });
    const beforeGate = postCount(); await click('Check and save key', false);
    await React.act(async () => auth.setTokens(auth.getAccessToken(), auth.getRefreshToken()));
    await React.act(async () => releaseGate()); await waitFor(ready, 'Replacement read finishes after the stale preflight is released'); assert.equal(postCount(), beforeGate, 'Session replacement during auth wait cannot transmit the old draft');
    cacheSafe();
    // Mounted model lifecycle: drafts, explicit actions, cache verdicts, and security fences.
    auth.initAuth(); auth.stopAutoRefresh(); await signIn(); mock.setMockAssistantSetupScenario('ready'); await render(20);
    await openTask('Configure model');
    assert.equal(document.getElementById('assistant-model-mode').value, 'auto'); assert.match(document.body.textContent, /fixture-sonnet-2099-01/);
    assert.doesNotMatch(document.querySelector('.assistant-setup-overview').textContent, /Guarded request admission|Deployed policy model/);
    const beforeDraft = postCount(); await select('pinned'); await input('assistant-model-pin', 'fixture-mounted-pin'); assert.equal(postCount(), beforeDraft, 'Changing selection edits only the draft');
    await click('Save model selection'); assert.equal(document.getElementById('assistant-model-mode').value, 'pinned'); assert.match(document.body.textContent, /source: admin/);
    state = await api.getAssistantSetup(); assert.equal(state.model.effective, 'fixture-mounted-pin'); assert.deepEqual(baseline(state), [true, true, false, false]);
    await click('Refresh provider catalogue'); assert.match(document.body.textContent, /Provider catalogue refreshed/); assert.equal(document.getElementById('assistant-model-pin').value, 'fixture-mounted-pin');
    await click('Disable Assistant'); state = await api.getAssistantSetup(); assert.equal(state.model.selected, 'fixture-mounted-pin'); assert.equal(state.enabled, false);
    await select('auto'); assert.equal(document.getElementById('assistant-model-pin') === null, true, 'Automatic mode has no pin field'); await click('Save model selection');
    assert.match(document.body.textContent, /fixture-sonnet-2099-02/); state = await api.getAssistantSetup(); assert.equal(state.model.selected, ''); assert.equal(state.model.capability.mode, 'auto'); assert.equal(state.enabled, false);
    await click('Refresh setup'); state = await api.getAssistantSetup(); assert.equal(state.model.capability.refresh.ok, null);
    for (const [index, scenario] of ['fixed-policy', 'bedrock', 'missing-policy', 'legacy-server', 'malformed-capability', 'deployment-pin', 'admin-over-deployment-pin'].entries()) {
        mock.setMockAssistantSetupScenario(scenario); await render(30 + index); await openTask(button('Configure model') ? 'Configure model' : 'View model');
        if (scenario.includes('deployment-pin')) {
            assert.equal(document.getElementById('assistant-model-mode').value, 'pinned'); assert(document.querySelector('#assistant-model-mode option[value=auto]').disabled); assert(!button('Save model selection').disabled); assert.match(document.body.textContent, /remove the deployment pin/);
        } else {
            assert.equal(document.getElementById('assistant-model-mode') === null, true, 'No model mode control in this scenario'); assert.equal(button('Save model selection') === undefined, true, 'No model save button in this scenario');
            assert.match(document.body.textContent, scenario === 'fixed-policy' ? /policy fixes the model/ : scenario === 'bedrock' ? /deployment-owned model/ : scenario === 'missing-policy' ? /model policy is unavailable/ : /Upgrade the backend/);
        }
    }
    for (const [index, scenario] of ['fresh-failure', 'stale-failure', 'unavailable-model', 'throttled', 'in-progress'].entries()) {
        mock.setMockAssistantSetupScenario(scenario); await render(40 + index); await click('Refresh provider catalogue');
        assert.doesNotMatch((document.querySelector('[role=status]')?.textContent ?? ''), /refreshed|latest/i, 'Failed discovery never announces successful/latest resolution');
        assert.match(document.querySelector('[role=alert]').textContent, /not confirmed|already in progress|temporarily limited/);
        assert.match(document.body.textContent, scenario === 'stale-failure' ? /Stale cache/ : scenario === 'unavailable-model' ? /no usable automatic resolution/ : /Fresh cache/);
    }
    mock.setMockAssistantSetupScenario('ready'); await render(50); await select('pinned'); await input('assistant-model-pin', 'fixture-held-pin');
    mock.armMockResponseOnce('POST', path, { extraDelayMs: 450 }); const beforeHeldModel = postCount();
    await click('Save model selection', false); await React.act(async () => button('Save model selection').click());
    await waitFor(() => postCount() === beforeHeldModel + 1, 'One model action is sent'); assert(button('Refresh provider catalogue').disabled); await waitFor(ready, 'Held model operation completes before the next action'); assert.equal(postCount(), beforeHeldModel + 1, 'Repeat clicks cannot send overlapping selection actions');
    mock.armMockResponseOnce('GET', path, { extraDelayMs: 450 }); await click('Refresh provider catalogue', false);
    await React.act(async () => auth.setTokens(auth.getAccessToken(), auth.getRefreshToken())); await waitFor(ready, 'Replacement page loads'); await settle(650);
    assert.doesNotMatch((document.querySelector('[role=status]')?.textContent ?? ''), /refreshed/, 'Held refresh cannot announce success after session replacement');
    mock.setMockAssistantSetupScenario('ready'); await render(51); await select('pinned'); await input('assistant-model-pin', 'fixture-preflight-pin');
    gateCount = 0; client.installAuthHooks({ preRequest: () => gateCount++ === 0 ? new Promise((resolve) => { releaseGate = resolve; }) : Promise.resolve(), authHeader: () => `Bearer ${auth.getAccessToken()}` });
    const beforeModelGate = postCount(); await click('Save model selection', false); await React.act(async () => auth.setTokens(auth.getAccessToken(), auth.getRefreshToken())); await React.act(async () => releaseGate()); await waitFor(ready, 'Replacement read finishes'); assert.equal(postCount(), beforeModelGate, 'Held auth preflight cannot transmit an obsolete model action');
    auth.initAuth(); auth.stopAutoRefresh(); mock.setMockAssistantSetupScenario('ready'); await render(52); await input('assistant-replacement-key', SENTINEL); await select('pinned'); await input('assistant-model-pin', 'fixture-reauth-pin');
    releaseAuth = undefined; auth.setFreshAuthHandler(() => new Promise((resolve) => { releaseAuth = resolve; })); mock.armMockReauth('POST', path); await click('Save model selection', false); await waitFor(() => typeof releaseAuth === 'function', 'Model 440 opens fresh auth');
    assert.equal(document.querySelector('input[type=password]') === null, true, 'No key editor is open'); assert.equal(document.getElementById('assistant-model-mode').value, 'pinned', 'The model draft survives the in-place confirmation');
    const beforeModelAuth = postCount(); await React.act(async () => releaseAuth(true)); await waitFor(ready, 'Model fresh auth settles'); assert.equal(postCount(), beforeModelAuth + 1, 'The confirmed model action completes once');
    state = await api.getAssistantSetup(); assert.equal(state.model.selected, 'fixture-reauth-pin', 'The confirmed model selection is saved'); cacheSafe();

    mock.setMockAssistantSetupScenario('ready'); await render(53); await select('pinned'); await input('assistant-model-pin', 'fixture-unmounted-pin');
    mock.armMockResponseOnce('POST', path, { extraDelayMs: 450 }); await click('Save model selection', false);
    await React.act(async () => root.render(null)); await settle(650); assert(!document.body.textContent.includes('Configuration saved'), 'Held model response cannot update an unmounted page');
    mock.setMockAssistantSetupScenario('ready'); await render(54); mock.armMockResponseOnce('GET', path, { extraDelayMs: 450 }); await click('Refresh provider catalogue', false);
    await React.act(async () => qc.setQueryData(['me', auth.getAuthSnapshot().uid], { ...owner.user, is_superuser: false })); await settle(650);
    assert.match(document.body.textContent, /Owner access required/); assert(!document.body.textContent.includes('Provider catalogue refreshed'), 'Held catalogue response cannot revive a revoked page'); cacheSafe();

    await signIn();
    // A single recovery button opens the task that can address the reported blocker.
    for (const [index, [scenario, heading]] of [['missing-policy', 'Safety & usage'], ['missing-key', 'API keys'], ['unavailable-model', 'Model'], ['static-stop', 'Safety & usage']].entries()) {
        mock.setMockAssistantSetupScenario(scenario); await render(80 + index); await click('Done');
        await click('Review setup'); assert.equal(document.querySelector('dialog h2').textContent, heading, `${scenario} recovery opens ${heading}`);
        assert.doesNotMatch(document.body.textContent, /advanced controls/);
    }
    // MCP is independent from AI configuration, the chat switch, and LLM stops.
    const tab = label => [...document.querySelectorAll('[role=tab]')].find(el => el.textContent === label);
    for (const [index, scenario] of ['missing-key', 'missing-policy', 'static-stop'].entries()) {
        mock.setMockAssistantSetupScenario(scenario); await render(60 + index); await click('Done');
        const baselineState = await api.getAssistantSetup();
        mock.clearMockRequestHistory();
        await React.act(async () => tab('MCP connections').click());
        assert(document.getElementById('assistant-connect-address'));
        assert(!document.querySelector('input[type=password]'));
        assert(!button('Configure model')); assert(!button('Enable Assistant')); assert(!button('Acknowledge deployed policy'));
        assert(!document.querySelector('.assistant-setup-overview')); assert.equal(document.querySelectorAll('[role=alert]').length, 0, 'AI blockers are absent from MCP');
        assert.equal(mock.getMockRequestHistory().length, 0, 'Changing areas performs no provider probe or write');
        await click('Pause remote access', false); assert.equal(document.activeElement.textContent, 'Cancel');
        assert.equal(tab('AI Assistant').disabled, true, 'Area cannot change under an owned confirmation');
        await click('Cancel', false); assert.equal(mock.getMockRequestHistory().filter(row => row.method === 'POST').length, 0);
        await click('Pause remote access', false); await click('Confirm operation');
        state = await api.getAssistantSetup();
        assert.equal(state.mcp.enabled, false); assert.equal(state.enabled, baselineState.enabled);
        assert.equal(state.emergency_stop, baselineState.emergency_stop); assert.equal(state.key.source, baselineState.key.source);
        assert.equal(state.model.selected, baselineState.model.selected);
        await click('Enable remote access', false); await click('Confirm operation'); state = await api.getAssistantSetup(); assert.equal(state.mcp.enabled, true);
        await React.act(async () => tab('AI Assistant').click()); assert(document.querySelector('.assistant-setup-overview'));
    }
    mock.setMockAssistantSetupScenario('ready'); await render(70);
    await input('assistant-replacement-key', SENTINEL);
    await React.act(async () => tab('Platform key').click()); assert.equal(document.getElementById('handler-replacement-key').value, '');
    await React.act(async () => tab('Assistant key').click()); assert.equal(document.getElementById('assistant-replacement-key').value, '', 'Changing credential type destroys unsaved keys');
    await click('Done'); await select('pinned'); await input('assistant-model-pin', 'fixture-cancelled-model'); await click('Done');
    await openTask('Configure model'); assert.equal(document.getElementById('assistant-model-mode').value, 'auto', 'Closing model dialog discards unsaved selection');
    await click('Done'); await openTask('Review safety'); await click('Acknowledge deployed policy', false);
    const countBeforeCancel = postCount();
    await React.act(async () => document.querySelector('dialog.assistant-setup-dialog-confirm').dispatchEvent(new Event('cancel', { cancelable: true })));
    assert(!button('Confirm operation')); assert.equal(postCount(), countBeforeCancel, 'Native Escape cancels without submitting');
    await click('Acknowledge deployed policy', false); mock.armMockResponseOnce('POST', path, { extraDelayMs: 450 });
    const beforeDoubleConfirm = postCount(), confirmButton = button('Confirm operation');
    await React.act(async () => { confirmButton.click(); confirmButton.click(); });
    const taskDialog = document.querySelector('dialog');
    await React.act(async () => taskDialog.dispatchEvent(new Event('cancel', { cancelable: true })));
    assert(taskDialog.open, 'Native dismissal stays locked while a write is pending');
    await React.act(async () => { taskDialog.close(); taskDialog.dispatchEvent(new Event('close')); });
    assert(taskDialog.open, 'Non-cancelable native close reopens the pending task');
    await waitFor(ready, 'Confirmed write settles'); assert.equal(postCount(), beforeDoubleConfirm + 1, 'Double confirmation submits once');
    cacheSafe();

    const [source, release] = await Promise.all([readFile('packages/portal-mojo/src/admin/assistant/AssistantSetupPage.tsx', 'utf8'), readFile('package.json', 'utf8')]);
    assert.doesNotMatch(source, /withFreshAuth|useMutation|useQuery\(|defineModel|localStorage|sessionStorage|console\./);
    assert(JSON.parse(release).scripts['verify:release'].includes('verify:admin-assistant-setup'));
    console.log('Assistant setup: exact schema/actions, owner gates, safe projections, automatic/manual runtime selection, honest catalogue verdicts, legacy compatibility, route truth, static stops, credential provenance, bounded connections, MCP independence from missing AI keys/policy and static stops, area/key tabs, draft cancellation, native dismissal and duplicate-confirm protection, and mounted session/fresh-auth/transport/cache lifecycle passed.');
} finally {
    await React.act(async () => root.unmount());
    auth?.stopAutoRefresh(); auth?.setFreshAuthHandler(null); qc.clear(); await server.close(); dom.window.close();
}
