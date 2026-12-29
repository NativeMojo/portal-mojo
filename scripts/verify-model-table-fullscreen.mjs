// Mounted ModelTable full-screen contract (#12862). One real table under a
// controlled query adapter; no source-string assertions.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const dom = new JSDOM('<!doctype html><body style="overflow: scroll"><div id="root"></div></body>', { url: 'https://verify.invalid/' });
for (const name of ['window', 'document', 'location', 'Element', 'HTMLElement', 'HTMLInputElement', 'Event', 'MouseEvent', 'KeyboardEvent', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'silent', define: { 'import.meta.env.VITE_MOJO_API': JSON.stringify('https://verify.invalid') }, server: { middlewareMode: true } });
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const h = React.createElement;
const settle = () => new Promise(r => setTimeout(r, 15));
let root;
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
globalThis.fetch = async () => { throw new Error('the controlled adapter must not fetch'); };
try {
    const { ModelTable } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/ModelTable.tsx');
    const query = { data: { rows: [{ id: 1, name: 'Row one' }], count: 1 }, status: 'success', isFetching: false, refetch() {} };
    function Adapter({ children }) { return children(query); }
    const changes = [];
    const base = { endpoint: '/api/fullscreen-probe', columns: [{ key: 'name', label: 'Name' }], title: 'Records', queryAdapter: Adapter, columnChooser: true, paramsMode: 'local' };
    let props = base;
    let mounted = true;
    const render = async () => { await React.act(async () => { root.render(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, mounted ? h(ModelTable, props) : null))); await settle(); }); };
    const click = async element => { assert(element, 'click target exists'); await React.act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); await settle(); }); };
    const escape = async (target = document.body) => { await React.act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle(); }); };
    const panel = () => document.querySelector('#root > .panel');
    const toggle = () => document.querySelector('[title="Enter full screen"], [title="Exit full screen"]');
    const isOn = () => panel().classList.contains('panel-fullscreen');
    root = createRoot(document.getElementById('root'));

    // Off by default: no toggle, the panel class is exactly "panel".
    await render();
    const plainToolbar = document.querySelector('.toolbar').outerHTML;
    assert.equal(toggle() === null, true, 'absent prop renders no full-screen toggle');
    assert.equal(panel().className, 'panel', 'absent prop keeps the plain panel class');
    props = { ...base, fullscreen: false };
    await render();
    assert.equal(document.querySelector('.toolbar').outerHTML, plainToolbar, 'fullscreen={false} renders the toolbar byte for byte');

    // Opt in: the toggle sits right after Refresh and the rest of the toolbar is unchanged.
    props = { ...base, fullscreen: true, onFullscreenChange: (active) => changes.push(active) };
    await render();
    const button = toggle();
    assert(button, 'fullscreen renders the toggle');
    assert.equal(button.previousElementSibling?.getAttribute('title'), 'Refresh', 'toggle sits right after Refresh');
    assert.equal(button.getAttribute('aria-pressed'), 'false', 'toggle starts unpressed');
    assert(button.querySelector('i.bi-fullscreen'), 'toggle shows the enter icon');
    const withoutToggle = document.querySelector('.toolbar').cloneNode(true);
    withoutToggle.querySelector('[title="Enter full screen"]').remove();
    assert.equal(withoutToggle.outerHTML, plainToolbar, 'the toggle is the only toolbar addition');
    assert.deepEqual(changes, [], 'mounting reports nothing');

    // Enter: class, pressed state, icon, body lock and one callback.
    await click(button);
    assert(isOn(), 'toggle enters full screen');
    assert.equal(toggle().getAttribute('title'), 'Exit full screen');
    assert.equal(toggle().getAttribute('aria-pressed'), 'true');
    assert(toggle().querySelector('i.bi-fullscreen-exit'), 'toggle shows the exit icon');
    assert.equal(document.body.style.overflow, 'hidden', 'the page behind stops scrolling');
    assert.deepEqual(changes, [true], 'enter reports true once');

    // Toggle exits and restores the body's previous overflow.
    await click(toggle());
    assert(!isOn(), 'toggle exits full screen');
    assert.equal(document.body.style.overflow, 'scroll', 'exit restores the previous body overflow');
    assert.deepEqual(changes, [true, false], 'exit reports false once');

    // Escape exits and focuses the toggle.
    await click(toggle());
    await escape();
    assert(!isOn(), 'Escape exits full screen');
    assert.equal(document.activeElement === toggle(), true, 'Escape focuses the toggle');
    assert.equal(document.body.style.overflow, 'scroll');
    assert.deepEqual(changes, [true, false, true, false]);

    // Escape with an open dialog leaves full screen alone.
    await click(toggle());
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.appendChild(dialog);
    await escape(dialog);
    assert(isOn(), 'Escape with a dialog open does not exit');
    dialog.remove();

    // Escape with the Columns menu open closes only the menu.
    await click(document.querySelector('[title="Choose columns"]'));
    assert(panel().querySelector('[role="menu"]'), 'Columns menu opened');
    await escape();
    assert.equal(panel().querySelector('[role="menu"]') === null, true, 'Escape closes the menu');
    assert(isOn(), 'Escape with a menu open does not exit');
    await escape();
    assert(!isOn(), 'the next Escape exits');
    await click(toggle());

    // Escape with the page-size dropdown (the shared Popover) open closes only it.
    const size = document.querySelector('.pager [role="combobox"]');
    await click(size);
    assert(document.getElementById(size.getAttribute('aria-controls')), 'page-size listbox opened');
    await escape(size);
    assert.equal(document.getElementById(size.getAttribute('aria-controls')) === null, true, 'Escape closes the listbox');
    assert(isOn(), 'Escape with a popover open does not exit');

    // Escape in the search box keeps its own behavior (blur) and does not exit.
    const search = document.querySelector('input[type="search"]');
    search.focus();
    await escape(search);
    assert(isOn(), 'Escape in search does not exit');
    assert.equal(document.activeElement !== search, true, 'search keeps its own Escape (blur)');

    // A prevented Escape belongs to whoever prevented it.
    await React.act(async () => {
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        event.preventDefault();
        document.body.dispatchEvent(event);
        await settle();
    });
    assert(isOn(), 'a default-prevented Escape does not exit');
    assert.deepEqual(changes, [true, false, true, false, true, false, true], 'one report per transition');

    // Unmount (route change) while on restores the page and stops listening.
    mounted = false;
    await render();
    assert.equal(document.body.style.overflow, 'scroll', 'unmount restores the body');
    await escape();
    assert.equal(document.querySelector('.panel') === null, true, 'unmount removes the panel');
    console.log('PASS ModelTable full screen: off by default byte for byte, toggle after Refresh, class/aria/icon/body lock/callback, Escape exit + focus, dialog/menu/search/prevented Escape precedence, unmount restore');
} finally {
    if (root) await React.act(async () => root.unmount());
    qc.clear();
    await server.close();
    dom.window.close();
}
