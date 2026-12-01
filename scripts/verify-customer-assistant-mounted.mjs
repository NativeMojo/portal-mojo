import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
const dom = new JSDOM('<div id="root"></div><div id="dock"></div>', { url: 'https://customer.example.test/' });
for (const name of ['window', 'document', 'HTMLElement', 'HTMLTextAreaElement', 'HTMLInputElement', 'HTMLSelectElement', 'Event', 'MouseEvent', 'KeyboardEvent', 'StorageEvent', 'CustomEvent', 'Node', 'DOMParser', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0); globalThis.cancelAnimationFrame = clearTimeout;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const React = await import('react'); const { act } = React;
const { createRoot } = await import('react-dom/client'); const { createPortal } = await import('react-dom');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const fixture = globalThis.__customerMounted = { call: null, user: { id: 7, is_active: true, display_name: 'Customer' }, calls: [], hold: null, held: [], gate: null, dock: false };
const client = `export const mojoCall=(...args)=>globalThis.__customerMounted.call(...args);export const mojoGet=async()=>globalThis.__customerMounted.user;export const apiOrigin=()=>window.location.origin;export const isPackagedAdmin=()=>false;export const installAuthHooks=()=>{};`;
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, plugins: [{ name: 'customer-mounted-wire', enforce: 'pre', resolveId: (id) => id === '/__customerMountedClient.ts' ? id : null, load: (id) => id === '/__customerMountedClient.ts' ? client : null,
    transform(source, id) {
        if (id.endsWith('/assistant/api.ts')) return source.replace("from '../client/client'", "from '/__customerMountedClient.ts'");
        if (/\/client\/(auth|me|markdown)\.ts$/.test(id)) return source.replaceAll("from './client'", "from '/__customerMountedClient.ts'");
    },
}] });
const logs = []; const warn = console.warn; const error = console.error;
console.warn = (...args) => { logs.push(args.map(String).join(' ')); }; console.error = (...args) => { logs.push(args.map(String).join(' ')); };
let root, qc, panel, auth, mock, MojoError, props;
let tokenSerial = 0;
const token = (uid = 7) => `x.${btoa(JSON.stringify({ uid, exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), serial: ++tokenSerial }))}.x`;
const button = (text) => [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text);
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); }); };
const click = async (text) => { const node = button(text); assert(node, `Missing ${text}`); assert(!node.disabled, `${text} is disabled`); await act(async () => node.click()); await flush(); };
const setDraft = async (value) => { const node = document.querySelector('textarea'); assert(node, 'Missing composer'); await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })); }); };
const send = async (value) => { await setDraft(value); await click('Send'); };
let Launcher, RightPanelProvider, RightPanelSlot, useRightPanel;
function Shell({ parentSignal }) {
    panel = useRightPanel();
    return React.createElement(React.Fragment, null,
        React.createElement(Launcher, { ...props, signal: parentSignal, renderTrigger: (buttonProps) => fixture.dock ? createPortal(React.createElement('button', buttonProps, 'AI Assistant'), document.getElementById('dock')) : React.createElement('button', buttonProps, 'AI Assistant') }),
        React.createElement('button', { onClick: () => panel.open({ key: 'assistant:admin-unrelated', title: 'Admin', render: () => 'unrelated-admin-private' }) }, 'Open unrelated'),
        React.createElement(RightPanelSlot));
}
function RenderAbortHost() {
    const scope = React.useRef(null);
    let signal = props.signal;
    if (fixture.abortDuringRender) {
        const key = JSON.stringify([props.groupId, props.context]);
        if (scope.current?.key !== key) {
            if (scope.current) {
                const prior = scope.current;
                const pending = fixture.held.at(-1);
                prior.controller.abort();
                let beforeSendBlocked = false;
                try { pending?.opts.beforeSend?.(); } catch { beforeSendBlocked = true; }
                fixture.renderAbortChecks.push({ parentAborted: prior.controller.signal.aborted, transportAborted: pending?.opts.signal.aborted, beforeSendBlocked });
            }
            scope.current = { key, controller: new AbortController() };
        }
        signal = scope.current.controller.signal;
    }
    return React.createElement(Shell, { parentSignal: signal });
}
const render = () => React.createElement(React.StrictMode, null, React.createElement(QueryClientProvider, { client: qc }, React.createElement(RightPanelProvider, null, React.createElement(RenderAbortHost))));
async function mount(extra = {}, abortDuringRender = false) {
    fixture.abortDuringRender = abortDuringRender; fixture.renderAbortChecks = [];
    fixture.hold = null; fixture.gate = null; fixture.held = []; fixture.calls = []; fixture.dock = false; fixture.user = { id: 7, is_active: true, display_name: 'Customer' }; mock.reset();
    auth.setTokens(token(), token()); props = { ownerId: 7, profile: 'kiosk_customer', groupId: 45, ...extra };
    qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    root = createRoot(document.getElementById('root')); await act(async () => root.render(render())); await flush();
}
async function rerender(extra = {}) { props = { ...props, ...extra }; await act(async () => root.render(render())); await flush(); }
async function unmount() { await act(async () => root.unmount()); qc.clear(); }
async function close() { const node = document.querySelector('[aria-label="Close panel"]'); assert(node); await act(async () => node.click()); await flush(); }
async function releaseHeld(index = 0, replacement, reject = false) { const held = fixture.held.splice(index, 1)[0]; assert(held, 'Missing held request'); await act(async () => { if (reject) held.reject(replacement); else held.resolve(replacement ?? mock.handle(held.path, held.opts, held.user)); }); await flush(); }
try {
    ({ MojoError } = await server.ssrLoadModule('/packages/portal-mojo/src/client/errors.ts'));
    auth = await server.ssrLoadModule('/packages/portal-mojo/src/client/auth.ts');
    const factory = await server.ssrLoadModule('/packages/portal-mojo/src/client/customer-assistant-mock.ts'); mock = factory.createCustomerAssistantMock();
    fixture.call = async (path, opts = {}) => {
        if (fixture.gate) await fixture.gate(path, opts);
        opts.beforeSend?.();
        if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        fixture.calls.push({ path, opts });
        if (path === '/api/token/refresh') return { status: true, data: { access_token: token(), refresh_token: token() } };
        if (path === '/api/docit/render') return { status: true, data: { html: `<p>cached-only-private-html<img src="https://tracker.example.test/cache" alt="cached" /></p>` } };
        if (`${opts.method ?? 'GET'} ${path}` === fixture.hold) return new Promise((resolve, reject) => fixture.held.push({ path, opts, user: fixture.user.id, resolve, reject }));
        const result = mock.handle(path, opts, fixture.user.id);
        if (!result) throw new Error('Unexpected wire path');
        if (result.status === false) throw new MojoError('private-provider-canary', result.code, result.error_code, result.data);
        return result;
    };
    await server.ssrLoadModule('/packages/portal-mojo/src/assistant/CustomerAssistantPanel.tsx');
    ({ CustomerAssistantLauncher: Launcher } = await server.ssrLoadModule('/packages/portal-mojo/src/assistant/launcher.ts'));
    ({ RightPanelProvider, RightPanelSlot, useRightPanel } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/RightPanel.tsx'));

    // Cold StrictMode mount, native keyboard/focus, route-like rerender and trigger-only portal.
    await mount(); await click('AI Assistant'); assert(document.querySelector('textarea')); assert.equal(document.activeElement.getAttribute('aria-label'), 'Close panel');
    await setDraft('private-draft-canary'); await rerender(); assert.equal(document.querySelector('textarea').value, 'private-draft-canary');
    fixture.dock = true; await rerender(); assert(document.querySelector('#dock button')); assert.equal(document.querySelector('textarea').value, 'private-draft-canary');
    assert.equal(panel.closeIfCurrent('unrelated-key'), false);
    assert.equal(panel.replaceIfCurrent('unrelated-key', { key: 'forged', title: 'Wrong', render: () => 'wrong' }), false);
    const key = panel.descriptor.key; await act(async () => panel.open({ key, title: 'Should be idempotent', render: () => 'wrong replacement' })); assert(!document.body.textContent.includes('wrong replacement'));
    const dialog = document.createElement('dialog'); dialog.setAttribute('open', ''); document.body.append(dialog);
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); assert(panel.descriptor, 'native dialog owns Escape before panel'); dialog.remove();
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); await flush(); assert.equal(panel.descriptor, null);
    await click('AI Assistant'); assert.equal(document.querySelector('textarea').value, '');
    await close(); await rerender({ groupId: 46 }); assert.equal(panel.descriptor, null, 'scope change must never reopen a closed pane');
    await click('Open unrelated'); await rerender({ groupId: 47 }); assert.equal(panel.descriptor.key, 'assistant:admin-unrelated'); assert(document.body.textContent.includes('unrelated-admin-private')); await unmount();

    // Host suspension and parent abort clear private state; no late POST can restore it.
    await mount(); await click('AI Assistant'); fixture.hold = 'POST /api/assistant/customer'; await send('held-private-canary'); assert.equal(fixture.held.length, 1);
    const held = fixture.held[0]; await rerender({ scopeStatus: 'checking' }); assert(held.opts.signal.aborted); assert(!document.body.textContent.includes('held-private-canary')); assert(!document.querySelector('textarea'));
    await releaseHeld(); assert(!document.body.textContent.includes('held-private-canary')); await rerender({ scopeStatus: 'ready' }); assert(document.querySelector('textarea')); assert.equal(document.querySelector('textarea').value, '');
    await rerender({ scopeStatus: 'denied' }); assert(document.body.textContent.includes('not available')); assert(!document.querySelector('textarea')); await unmount();
    const parent = new AbortController(); await mount({ signal: parent.signal }); await click('AI Assistant'); await setDraft('parent-private'); await act(async () => parent.abort()); assert(!document.querySelector('textarea')); assert(!document.body.textContent.includes('parent-private')); await unmount();

    const closingParent = new AbortController(); await mount({ signal: closingParent.signal }); await click('AI Assistant'); await setDraft('closing-parent-private');
    await act(async () => { closingParent.abort(); root.unmount(); }); qc.clear(); await flush();
    assert.equal(document.getElementById('root').textContent, '', 'queued abort publication cannot restore an unmounted panel');

    // Hosts may synchronously revoke the old scope while rendering the next one.
    await mount({}, true); await click('AI Assistant'); fixture.hold = 'POST /api/assistant/customer';
    for (const groupId of [46, 47]) {
        await send(`render-abort-private-${groupId}`);
        await rerender({ groupId });
        assert(!document.body.textContent.includes('render-abort-private'));
        assert.equal(document.querySelector('textarea').value, '');
        await releaseHeld();
        assert(!document.body.textContent.includes('render-abort-private'));
    }
    assert.deepEqual(fixture.renderAbortChecks, Array.from({ length: 2 }, () => ({ parentAborted: true, transportAborted: true, beforeSendBlocked: true })), 'authority and transport abort before parent render continues');
    assert(!logs.some((line) => /Cannot update a component|while rendering a different component/.test(line)), 'Parent render abort must not synchronously publish React updates');
    await unmount();

    // Ordinary same-tab renewal preserves drafts; explicit and cross-tab replacements reset even the same UID.
    await mount(); await click('AI Assistant'); await setDraft('renewal-private'); const originalRevision = auth.getAuthSessionRevision();
    await act(async () => assert.equal(await auth.refreshTokens(), true)); await flush(); assert.equal(auth.getAuthSessionRevision(), originalRevision); assert.equal(document.querySelector('textarea').value, 'renewal-private');
    await act(async () => auth.setTokens(token(), token())); await flush(); assert.equal(document.querySelector('textarea').value, '');
    await setDraft('cross-tab-private'); await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: 'access_token', newValue: localStorage.getItem('access_token') }))); await flush(); assert.equal(document.querySelector('textarea').value, '');
    await setDraft('logout-private'); await act(async () => auth.clearTokens()); await flush(); assert(!document.querySelector('textarea')); await unmount();

    // Native history paging/selection and full context partition.
    await mount(); await click('AI Assistant'); await click('History'); assert(document.querySelector('.customer-assistant-history').textContent.includes('of 12')); await click('Next'); assert(fixture.calls.some((call) => call.opts.params?.start === 10)); await click('Previous'); await click('Saved status'); assert(document.body.textContent.includes('The saved status is healthy'));
    await setDraft('old-scope-draft'); await rerender({ context: { type: 'kiosk', kiosk: 123 } }); assert(!document.body.textContent.includes('The saved status is healthy')); assert.equal(document.querySelector('textarea').value, ''); await unmount();

    // Two synchronous submits are one dispatch. New/close dispose held work.
    await mount(); await click('AI Assistant'); fixture.hold = 'POST /api/assistant/customer'; await setDraft('duplicate guard'); const form = document.querySelector('form'); await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await flush(); assert.equal(fixture.held.length, 1);
    await click('New conversation'); assert(fixture.held[0].opts.signal.aborted); await releaseHeld(); assert(!document.body.textContent.includes('duplicate guard'));
    await send('close guard'); await close(); await releaseHeld(); assert.equal(panel.descriptor, null); await unmount();

    // Proven pre-write restores the exact draft. 503/429/unknown writes never replay or title-match.
    await mount(); mock.setScenario('prewrite-refusal'); await click('AI Assistant'); await send('  preserve exact draft  '); assert.equal(document.querySelector('textarea').value, '  preserve exact draft  '); assert.equal(fixture.calls.filter((call) => call.opts.method === 'POST').length, 1); await unmount();
    for (const scenario of ['uncertain-known', 'uncertain-first']) {
        await mount(); mock.setScenario(scenario); await click('AI Assistant'); await send('Saved status');
        assert(document.body.textContent.includes('Delivery could not be confirmed')); assert.equal(fixture.calls.filter((call) => call.opts.method === 'POST').length, 1);
        if (scenario === 'uncertain-known') { assert(document.querySelector('textarea').disabled); await click('Continue this conversation'); assert(!document.querySelector('textarea').disabled); }
        else { assert(document.querySelector('.customer-assistant-history')); assert(!document.querySelector('textarea')); assert.equal(panel.descriptor.title, 'AI Assistant'); await click('New conversation'); assert.equal(document.querySelector('textarea').value, ''); }
        assert.equal(fixture.calls.filter((call) => call.opts.method === 'POST').length, 1); await unmount();
    }
    await mount(); await click('AI Assistant'); mock.setScenario('foreign-binding'); await send('foreign response'); assert(document.body.textContent.includes('Private conversation content has been cleared')); assert(!document.body.textContent.includes('foreign response')); assert(!document.querySelector('textarea')); await unmount();

    // Final-reply deduplication uses authoritative transcript IDs, not duplicate text/title heuristics.
    await mount(); await click('AI Assistant'); await send('first turn'); assert.equal([...document.querySelectorAll('.record-feed-message-assistant')].length, 1); await unmount();

    // Prime the shared source cache, then prove alt-only bypasses reads/writes and all recursive image paths.
    const markdown = await server.ssrLoadModule('/packages/portal-mojo/src/client/markdown.ts');
    const { MarkdownView } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/MarkdownView.tsx');
    const source = `private-customer-canary **nested ![tracker alt](https://tracker.example.test/private-customer-canary)**

> ![quoted alt](https://tracker.example.test/quote)

- *![list alt](https://tracker.example.test/list)*

| Evidence |
| --- |
| ![table alt](https://tracker.example.test/table) |

[Read the guide](https://docs.example.test/kiosks)`;
    await markdown.renderMarkdown(source);
    // The normal server prime resolves before its chained in-flight cleanup.
    // Finish that housekeeping before measuring customer-only cache access.
    await new Promise((resolve) => setImmediate(resolve));
    assert(markdown.peekMarkdown(source)?.includes('cached-only-private-html'));
    let hash = 0x811c9dc5; for (let i = 0; i < source.length; i++) { hash ^= source.charCodeAt(i); hash = Math.imul(hash, 0x01000193); } const cacheKey = `${(hash >>> 0).toString(36)}:${source.length}`;
    const mapGet = Map.prototype.get, mapSet = Map.prototype.set; let cacheReads = 0, cacheWrites = 0;
    Map.prototype.get = function(key) { if (key === cacheKey) cacheReads++; return mapGet.call(this, key); };
    Map.prototype.set = function(key, value) { if (key === cacheKey || value?.source === source) cacheWrites++; return mapSet.call(this, key, value); };
    try {
        await mount(); mock.setScenario('private-markdown'); await click('AI Assistant'); const beforeDocit = fixture.calls.filter((call) => call.path.includes('/docit/')).length; await send('privacy test');
        assert(document.body.textContent.includes('private-customer-canary')); for (const alt of ['tracker alt', 'quoted alt', 'list alt', 'table alt']) assert(document.body.textContent.includes(alt));
        for (const selector of ['blockquote', 'ul', 'table']) assert(document.querySelector(`.record-feed-message-assistant .md ${selector}`), `Private Markdown must exercise ${selector} recursion`);
        assert.equal(document.querySelectorAll('img,video,audio,iframe,source,object,embed').length, 0); assert(document.querySelector('a[href="https://docs.example.test/kiosks"]'));
        assert(!document.body.textContent.includes('cached-only-private-html')); assert.equal(fixture.calls.filter((call) => call.path.includes('/docit/')).length, beforeDocit); assert.equal(cacheReads, 0); assert.equal(cacheWrites, 0);
        assert(!JSON.stringify(qc.getQueryCache().getAll().map((query) => query.state.data)).includes('private-customer-canary'));
        assert(!JSON.stringify(qc.getMutationCache().getAll()).includes('private-customer-canary'));
        assert(!JSON.stringify({ ...localStorage, ...sessionStorage }).includes('private-customer-canary'));
        await unmount();
    } finally { Map.prototype.get = mapGet; Map.prototype.set = mapSet; }
    // Duplicate accepted passive labels must never become private React warning keys.
    await mount(); mock.setScenario('duplicate-labels'); await click('AI Assistant'); await send('Explain duplicate labels');
    for (const selector of ['.assistant-block table', '.assistant-chart', '.assistant-stat', '.assistant-list']) assert(document.querySelector(selector));
    assert(!logs.some((line) => line.includes('private-passive-label-canary')), 'Duplicate passive labels must not enter the console');
    await unmount();
    // Existing Markdown/Admin default still renders vetted images, including cache hits.
    root = createRoot(document.getElementById('root')); await act(async () => root.render(React.createElement(MarkdownView, { source }))); await flush(); assert(document.querySelector('img[src="https://tracker.example.test/cache"]')); await act(async () => root.unmount());
    root = createRoot(document.getElementById('root')); await act(async () => root.render(React.createElement(MarkdownView, { source, renderer: 'client' }))); await flush(); assert(document.querySelector('img[src="https://tracker.example.test/private-customer-canary"]')); await act(async () => root.unmount());
    assert(!logs.some((line) => /private-customer-canary|private-provider-canary|private-passive-label-canary/.test(line)), 'private source/provider content never enters the console');
    assert(!logs.some((line) => /Cannot update a component|not wrapped in act|Maximum update depth|unique.*key/.test(line)), `Mounted lifecycle warnings: ${logs.join('\n')}`);
} finally {
    console.warn = warn; console.error = error; await server.close(); dom.window.close(); delete globalThis.__customerMounted;
}
console.log('Customer Assistant mounted scope, auth, duplicate/send recovery, native history and private Markdown lifecycle verified');
