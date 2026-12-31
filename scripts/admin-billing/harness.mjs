// What the checks of the staff billing pages share: the pages mounted in jsdom
// over the mock, as global Admin or in one business, and a record of every
// billing request. jsdom has no layout: how a page looks is not checked here.
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { createServer } from 'vite';

export const OPERATOR = 'showcase.operator@nativemojo.com';
/** Reads everything, writes nothing. */
export const VIEWER = 'billing.viewer@nativemojo.com';
/** Bills the first business only, as its member. */
export const MEMBER = 'billing.member@nativemojo.com';
/** The superuser: another person than the operator. */
export const SUPERUSER = 'dns.platform@nativemojo.com';
export const BUSINESS = 1;

delete process.env.VITE_MOJO_API;
/** What went wrong without stopping the check. */
export const faults = [];
// An error in a handler, which jsdom would only print.
const virtualConsole = new VirtualConsole().on('jsdomError', (error) => faults.push(String(error.detail ?? error)));
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', virtualConsole });
for (const name of ['window', 'document', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLFormElement', 'HTMLDialogElement', 'Event', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'Node', 'MutationObserver', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
dom.window.HTMLDialogElement.prototype.close = function close() { this.open = false; };
let brought = null;
// A newer browser answers with a promise, which an effect must not return.
dom.window.Element.prototype.scrollIntoView = function scrollIntoView() { brought = this; return Promise.resolve(); };
/** What was last scrolled to. */
export const scrolledTo = () => brought;
// An open list asks where it is drawn. jsdom answers `:modal` by asking itself
// until the stack is full, which took most of the run.
const { matches } = dom.window.Element.prototype;
dom.window.Element.prototype.matches = function match(selector) { return !/^:(modal|fullscreen|popover-open)$/.test(selector) && matches.call(this, selector); };
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

// A page loads its file and its data by itself, so React asks for act() all the
// time. Anything else that React says is a fault.
console.error = (text, ...more) => { if (!/act\(/.test(String(text))) faults.push([text, ...more].map(String).join(' ')); };

const SRC = '/packages/portal-mojo/src';
const wire = globalThis.__billing = { calls: [], held: null, change: null };
const recorder = `export * from '${SRC}/client/mock.ts'; import { mockFetch as real } from '${SRC}/client/mock.ts';
export const mockFetch = (path, opts) => {
    const { calls, held, change } = globalThis.__billing;
    if (path.startsWith('/api/billing/')) calls.push({ method: opts.method ?? 'GET', path, params: opts.params ?? {}, body: structuredClone(opts.body) });
    const reply = held ? held.then(() => real(path, opts)) : real(path, opts);
    return change?.path === path ? reply.then(change.reply) : reply;
};`;
// `watch: null`: a file saved during the run would load the mock again, with an empty state.
export const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, watch: null }, plugins: [{
    name: 'billing-recorder', enforce: 'pre',
    resolveId: (id) => id === '/__billing_mock.ts' ? id : null,
    load: (id) => id === '/__billing_mock.ts' ? recorder : null,
    transform: (source, id) => id.endsWith('/client/client.ts') ? source.replaceAll("import('./mock')", "import('/__billing_mock.ts')") : undefined,
}] });
const load = (path) => server.ssrLoadModule(`${SRC}/${path}`);

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { createMemoryRouter, Outlet, RouterProvider } = await import('react-router-dom');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const h = React.createElement;

export const client = await load('client/runtime.ts');
export const billing = await load('billing/index.ts');
export const admin = await load('admin/public/billing.ts');
const { adminSectionRoutes } = await load('admin/core/index.ts');
const { personaSectionRoutes } = await load('personas/index.ts');
const { ModalHost, ToastHost } = await load('ui/shell.ts');
client.initAuth();

const run = (work) => React.act(async () => { const out = await work(); await new Promise((resolve) => setTimeout(resolve, 0)); return out; });
const pause = () => run(() => new Promise((resolve) => setTimeout(resolve, 20)));
/** Wait until something is so, and answer with it. */
export async function wait(test, what) {
    for (let tries = 0; tries < 500; tries += 1) {
        const found = test();
        if (found) return found;
        await pause();
    }
    return assert.fail(`${what}. On screen: ${document.body.textContent.slice(0, 1500)}`);
}

let root = null, router = null;
/** Escape on the dialog on top. */
export const escape = () => run(() => dialog().dispatchEvent(new Event('cancel', { cancelable: true })));
export async function close() {
    // Open dialogs outlive the page.
    for (let left = 9; dialog() && left; left -= 1) await escape();
    if (root) await run(() => root.unmount());
    root = null;
}
/**
 * Sign in as this person and show a page. `business`: in that business's own
 * portal. `mount`: where Admin is. `context`: the pages of a portal alone, with
 * this group context around them.
 */
export async function open(page, user, business = null, { mount = '', context } = {}) {
    await close();
    document.body.innerHTML = '<div id="root"></div>';
    client.clearTokens({ silent: true });
    localStorage.clear();
    sessionStorage.clear(); // a new browser: GroupProvider keeps the last user of each tab here
    await client.login(user, 'mojo', { remember: false });
    client.setFreshAuthHandler(async () => { await client.login(user, 'mojo', { remember: false }); return true; });
    if (business) localStorage.setItem('active_group_id', String(business));
    const pages = admin.billingPortalPages({ basePath: '/billing' });
    const routes = context ? pages.map(({ path, element }) => ({ path: `billing/${path}`, element })) : business
        ? personaSectionRoutes([{ id: 'billing', label: 'Billing', icon: 'bi-receipt', basePath: 'billing', groupScoped: true, permissions: pages.flatMap((entry) => entry.permissions), personas: {}, children: pages }])
        : adminSectionRoutes([admin.BILLING_ADMIN_SECTION], { mount });
    // As in an app: the shell draws the dialogs, outside the business of the pages.
    const Pages = () => context ? h(client.GroupContext.Provider, { value: context }, h(Outlet)) : business ? h(client.GroupProvider, null, h(Outlet)) : h(Outlet);
    const Shell = () => h(React.Fragment, null, h('main', null, h(Pages)), h(ModalHost), h(ToastHost));
    router = createMemoryRouter([{ path: '/', element: h(Shell), children: routes }], { initialEntries: [`${mount}/billing${page}`] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wire.calls.length = 0;
    root = createRoot(document.getElementById('root'));
    await run(() => root.render(h(QueryClientProvider, { client: qc }, h(RouterProvider, { router }))));
}
export const go = (page) => run(() => router.navigate(`/billing${page}`));
/** Where the router is. */
export const at = () => router.state.location.pathname + router.state.location.search;

export const main = () => document.querySelector('main');
const dialogs = () => [...document.querySelectorAll('dialog')].filter((found) => found.open);
/** The dialog on top, or null. */
export const dialog = () => dialogs().at(-1) ?? null;
/** The dialog on top once it says this. */
export const opened = (text) => wait(() => dialog()?.textContent.includes(text) && dialog(), `a dialog with "${text}" must open`);
export const closed = (count = 0) => wait(() => dialogs().length === count, `${count} dialogs must be left`);
export const said = (text) => wait(() => [...document.querySelectorAll('.toast-card, [role="alert"]')].some((found) => found.textContent.includes(text)), `"${text}" must be said`);

const name = (found) => (found.getAttribute('aria-label') || found.textContent.trim() || found.title).trim();
/** The buttons with this name. */
export const buttons = (text, within = dialog() ?? main()) => [...within.querySelectorAll('button, a')].filter((found) => name(found) === text);
export const click = async (target, within) => {
    const found = typeof target === 'string' ? await wait(() => buttons(target, within)[0], `"${target}" must be there`) : target;
    assert(!found.disabled, `"${name(found)}" must not be off`);
    await run(() => found.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
};
/** Once more before the first click is answered. */
export const clickTwice = async (text) => {
    const [found] = buttons(text);
    await run(() => { for (let n = 0; n < 2; n += 1) found.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
};
/** Keep every answer back, until the function that this returns is called. */
export const hold = () => { let release; wire.held = new Promise((resolve) => { release = resolve; }); return () => { wire.held = null; release(); }; };
/** What the server says and the mock never does: change the record in every answer from this path, or the answer itself when it is only a count, until the function that this returns is called. */
export const answer = (path, change) => { wire.change = { path, reply: (reply) => 'data' in reply ? { ...reply, data: change(reply.data) } : change(reply) }; return () => { wire.change = null; }; };
/** The input with this label. */
export const input = (label, within = dialog()) => {
    const text = [...within.querySelectorAll('label')].find((found) => found.textContent.replace('*', '').trim() === label);
    return (text && (text.control ?? within.querySelector(`[id="${text.htmlFor}"]`))) ?? [...within.querySelectorAll('input, textarea')].find((found) => found.getAttribute('aria-label') === label) ?? assert.fail(`no input "${label}"`);
};
export const type = async (target, text) => {
    const found = typeof target === 'string' ? input(target) : target;
    const proto = found.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    await run(() => { Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(found, text); found.dispatchEvent(new Event('input', { bubbles: true })); });
};
/** Choose from a list that opens under an input. */
export const choose = async (target, option) => {
    const found = typeof target === 'string' ? input(target) : target;
    await wait(() => !found.disabled, `"${name(found)}" must not be off`);
    await run(() => { found.focus(); found.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); found.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const choice = await wait(() => [...document.querySelectorAll('[role="option"]')].find((entry) => entry.textContent.includes(option)), `"${option}" must be offered`);
    await run(() => { choice.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); choice.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
};
/** That many days from today, where this runs. */
export const day = (days = 0) => { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days)).toISOString().slice(0, 10); };
/** Choose a day in the calendar of this field. */
export const pickDay = async (label, date) => {
    const trigger = [...dialog().querySelectorAll('label')].find((found) => found.textContent.trim() === label).control;
    await click(trigger);
    const found = () => document.querySelector(`[data-ymd="${date}"]`);
    await wait(() => document.querySelector('[data-ymd]'), 'the calendar');
    for (let months = 0; !found() && months < 3; months += 1) await click(document.querySelector('.mojo-calendar-nav-btn[aria-label="Next"]'));
    await click(await wait(found, `${date} in the calendar`));
};
/** The rows of the list on the page. */
export const rows = (within = main()) => [...within.querySelectorAll('tbody tr')].filter((row) => !row.querySelector('.skel') && row.querySelectorAll('td').length > 1);
export const openRow = async (text) => click(await wait(() => rows().find((row) => row.textContent.includes(text)), `a row with "${text}"`));
/** Choose an entry of the menu of the record on top. */
export const menu = async (text) => { await click(buttonMenu()); await click(await wait(() => menuItem(text), `the menu must have "${text}"`)); };
const buttonMenu = () => dialog().querySelector('[aria-haspopup="menu"]') ?? assert.fail('this record has no menu');
const menuItem = (text) => [...document.querySelectorAll('[role="menuitem"]')].find((found) => found.textContent.trim() === text);
/** What the menu of the record on top offers. */
export async function menuItems() {
    const found = dialog().querySelector('[aria-haspopup="menu"]');
    if (!found) return [];
    await click(found);
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim());
    await click(found);
    return items;
}

/** The billing requests since the last `forget`. */
export const sent = (method, path) => wire.calls.filter((call) => call.method === method && (path instanceof RegExp ? path.test(call.path) : call.path === path));
export const forget = () => { wire.calls.length = 0; };
/** Read or write past the pages, as another window would. Not recorded. */
export async function api(path, options = {}) {
    const before = wire.calls.length;
    try { return (await client.mojoCall(path, options)).data; } finally { wire.calls.length = before; }
}
export const list = (path, params = {}) => api(`/api/billing/${path}`, { params: { size: 100, ...params } });
export const create = (path, body) => api(`/api/billing/${path}`, { method: 'POST', body: { idempotency_key: crypto.randomUUID(), ...body } });
/** One action of a record, such as `write('invoice', row, 'void', { reason: 'x' })`. */
export const write = (path, row, action, values = {}) => api(`/api/billing/${path}/${row.id}`, { method: 'POST', body: { [action]: { idempotency_key: crypto.randomUUID(), expected_revision: row.revision, ...values } } });
export const money = (amount, currency) => billing.money(amount, currency);
/** Give the member of the business these permissions, or take them away with 0. Each check puts them back. */
export async function member(permissions) { await open('', SUPERUSER); await api('/api/group/member/193', { method: 'POST', body: { permissions } }); }
/** Do something while the company has this approval limit. */
export async function withLimit(second_approval_amount, work) {
    const issuer = async () => api(`/api/billing/issuer/${(await list('issuer')).find((row) => row.slug === 'northwind').id}`);
    const set = async (amount) => { await open('', SUPERUSER); const { id, revision } = await issuer(); return api(`/api/billing/issuer/${id}`, { method: 'POST', body: { second_approval_amount: amount, expected_revision: revision } }); };
    await open('', SUPERUSER);
    const before = (await issuer()).second_approval_amount;
    await set(second_approval_amount);
    try { await work(); } finally {
        // Raising it again takes two people.
        await set(before).catch(() => {});
        const [raise] = await list('approval', { state: 'waiting', kind: 'limit_change' });
        await open('', OPERATOR);
        assert.equal((await write('approval', raise, 'approve')).status, 'approved');
    }
}
