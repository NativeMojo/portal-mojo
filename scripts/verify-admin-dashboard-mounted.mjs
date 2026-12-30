// Mounted regression: one unknown Directory total must not blank its sibling, and only a broken reply is an error.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
for (const name of ['window', 'document', 'location', 'Element', 'HTMLElement', 'HTMLDialogElement', 'Node', 'localStorage', 'sessionStorage', 'CustomEvent']) globalThis[name] = dom.window[name];
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react'), { act } = React, { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { MemoryRouter } = await import('react-router-dom');
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } });
const SCALARS = '/api/metrics/value/get', OPERATOR_ERROR = 'Directory totals could not be loaded.';
const warnings = [], warn = console.warn;
console.warn = (...args) => { warnings.push(args); };
let root, client, auth;
const wait = async (predicate) => { for (let i = 0; i < 200; i++) { await act(async () => new Promise(resolve => setTimeout(resolve, 15))); if (predicate()) return; } assert.fail(`Timed out: ${document.querySelector('.admin-dashboard')?.textContent}`); };
const tiles = () => [...document.querySelectorAll('.admin-dashboard-kpi')].map(node => ({ value: node.querySelector('.admin-dashboard-kpi-value').textContent, text: node.textContent }));
const errors = () => [...document.querySelectorAll('.admin-dashboard .text-bad')];
const settled = () => tiles().length === 2 && tiles().every(tile => tile.value !== '…');
const dashboardWarnings = () => warnings.filter(([label]) => String(label).startsWith('[admin-dashboard]'));
try {
    auth = await server.ssrLoadModule('/packages/portal-mojo/src/client/auth.ts');
    const { mojoCall } = await server.ssrLoadModule('/packages/portal-mojo/src/client/runtime.ts');
    const { armMockResponseOnce } = await server.ssrLoadModule('/packages/portal-mojo/src/client/mock.ts');
    const { AdminDashboardPage } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/dashboard/AdminDashboardPage.tsx');
    auth.initAuth(); await auth.login('showcase.operator@nativemojo.com', 'mojo'); auth.stopAutoRefresh();
    const me = (await mojoCall('/api/user/me')).data;
    const mount = async () => {
        warnings.length = 0;
        client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        client.setQueryData(['me', auth.getAuthSnapshot().uid], me);
        root = createRoot(document.getElementById('root'));
        await act(async () => root.render(React.createElement(QueryClientProvider, { client }, React.createElement(MemoryRouter, null, React.createElement(AdminDashboardPage)))));
        await wait(settled);
    };
    const unmount = async () => { await act(async () => root.unmount()); root = null; client.clear(); };

    // One total was never set: its own tile is unknown, the sibling keeps its number.
    armMockResponseOnce('GET', SCALARS, { mapData: data => ({ ...data, total_users: '12', total_groups: null }) });
    await mount();
    assert.equal(tiles()[0].value, '12', 'the known total still renders');
    assert.doesNotMatch(tiles()[0].text, /Unavailable/);
    assert.equal(tiles()[1].value, '—', 'an unknown total is a dash, never zero');
    assert.match(tiles()[1].text, /Total groups.*Unavailable/);
    assert.equal(errors().length, 0, 'one unknown total is not a page error');
    assert(dashboardWarnings().length > 0 && dashboardWarnings().every(args => args.includes('total_groups')), 'the slug goes to the console');
    await unmount();

    // The reply itself is broken: one operator-worded error, and Retry recovers.
    armMockResponseOnce('GET', SCALARS, { mapData: () => 'not an object' });
    await mount();
    assert.deepEqual(tiles().map(tile => tile.value), ['—', '—']);
    assert.equal(errors().length, 1, 'a broken reply is reported once');
    assert(errors()[0].textContent.includes(OPERATOR_ERROR), errors()[0].textContent);
    assert.doesNotMatch(document.querySelector('.admin-dashboard').textContent, /total_|scalar|malformed/i, 'no developer detail in operator copy');
    const retry = [...errors()[0].querySelectorAll('button')].find(node => node.textContent === 'Retry');
    assert(retry, 'the error offers Retry');
    await act(async () => retry.click());
    await wait(() => errors().length === 0 && settled());
    assert(tiles().every(tile => /^\d/.test(tile.value)), 'Retry brings both totals back');
    await unmount();

    // Normal reply.
    await mount();
    assert(tiles().every(tile => /^\d/.test(tile.value) && !tile.text.includes('Unavailable')));
    assert.equal(errors().length, 0);
    assert.equal(dashboardWarnings().length, 0);
    await unmount();
    console.log('PASS mounted admin dashboard: an unknown total stays on its own tile; a broken reply is one operator error with Retry; normal totals render');
} finally {
    console.warn = warn;
    if (root) await act(async () => root.unmount());
    client?.clear(); auth?.stopAutoRefresh(); await server.close(); dom.window.close();
}
