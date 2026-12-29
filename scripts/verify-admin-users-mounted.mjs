// Mounted UsersPage group seam: with onOpenGroup, every way of opening a user's
// group closes that user's detail; without it, no way of opening one appears.
// USERS_REGRESSION_REF=<ref> runs the same checks against that ref's UsersPage.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/system/users' });
for (const key of ['window', 'document', 'location', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLDialogElement', 'Event', 'MouseEvent', 'Node', 'localStorage', 'sessionStorage', 'CustomEvent']) globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
const matches = HTMLElement.prototype.matches;
HTMLElement.prototype.matches = function (selector) { return selector === ':popover-open' ? this.hasAttribute('data-test-open') : matches.call(this, selector); };
HTMLElement.prototype.showPopover = function () { this.setAttribute('data-test-open', ''); };
HTMLElement.prototype.hidePopover = function () { this.removeAttribute('data-test-open'); };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = await import('react');
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { MemoryRouter } = await import('react-router-dom');

const ref = process.env.USERS_REGRESSION_REF;
const server = await createServer({
    root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true },
    plugins: [{
        name: 'users-mounted', enforce: 'pre',
        transform(source, id) {
            // Seeded users have no organization, so the test assigns one.
            if (id.endsWith('/client/mock.ts')) return `${source}\nexport { db as __usersMountedDb };\n`;
            if (ref && id.endsWith('/identity/users/UsersPage.tsx')) {
                return execFileSync('git', ['show', `${ref}:packages/portal-mojo/src/admin/identity/users/UsersPage.tsx`], { encoding: 'utf8' });
            }
        },
    }],
});

let root, qc, auth;
const failures = [];
const check = (name, fn) => {
    try { fn(); console.log(`  ok   ${name}`); }
    catch (err) { failures.push(name); console.log(`  FAIL ${name}: ${err.message.split('\n')[0]}`); }
};
const tick = () => act(async () => new Promise((resolve) => setTimeout(resolve, 15)));
const wait = async (find, label) => {
    for (let i = 0; i < 200; i++) { await tick(); const found = find(); if (found) return found; }
    assert.fail(`Timed out: ${label}`);
};
const click = (node) => act(async () => node.click());
const dialogs = () => [...document.querySelectorAll('dialog[open]')];
const card = () => dialogs().find((node) => node.querySelector('.detail-rail'));
const byText = (scope, selector, text) => [...(scope?.querySelectorAll(selector) ?? [])].find((node) => node.textContent.trim().startsWith(text));
const orgRow = () => [...(card()?.querySelectorAll('*') ?? [])].find((node) => node.children.length === 0 && node.textContent.trim() === 'Organization')?.parentElement;

try {
    auth = await server.ssrLoadModule('/packages/portal-mojo/src/client/auth.ts');
    const { __usersMountedDb: db } = await server.ssrLoadModule('/packages/portal-mojo/src/client/mock.ts');
    const ui = await server.ssrLoadModule('/packages/portal-mojo/src/ui/index.ts');
    const { UsersPage } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/identity/users/UsersPage.tsx');
    const org = db.groups.find((group) => group.kind === 'org');
    for (const user of db.users) user.org = { id: org.id, name: org.name };
    auth.initAuth();
    await auth.login('groups.manager@nativemojo.com', 'mojo');

    let target, membership;
    const mount = async (props) => {
        qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        root = createRoot(document.getElementById('root'));
        await act(async () => root.render(React.createElement(QueryClientProvider, { client: qc },
            React.createElement(MemoryRouter, null, React.createElement(UsersPage, props), React.createElement(ui.ModalHost)))));
    };
    const unmount = async () => {
        await act(async () => { ui.modal.closeAll(); root?.unmount(); root = null; });
        qc?.clear();
    };
    const openCard = async () => {
        const row = await wait(() => [...document.querySelectorAll('tr.row-click')].find((node) => {
            const email = node.querySelector('.cell-sub')?.textContent;
            target = db.users.find((user) => user.email === email);
            membership = db.members.find((member) => member.user === target?.id && member.group !== org.id);
            return membership;
        }), 'a listed user with a group other than their organization');
        await click(row);
        await wait(orgRow, 'user detail');
    };
    const openGroupsSection = async () => {
        await click(byText(card(), '.rail-item', 'Groups'));
        const name = db.groups.find((group) => group.id === membership.group).name;
        return wait(() => byText(card(), '.us-feed-row', name), 'group membership row');
    };
    const openMenu = async () => {
        await click(card().querySelector('.dv-kebab'));
        await wait(() => byText(document, '[role=menuitem]', 'Clear rate limit'), 'user menu');
        return byText(document, '[role=menuitem]', 'Open organization');
    };

    const entries = [
        ['Organization link', async () => orgRow().querySelector('a'), () => org.id],
        ['Groups row', openGroupsSection, () => membership.group],
        ['Open organization menu entry', openMenu, () => org.id],
    ];
    for (const [name, find, expected] of entries) {
        const opened = [];
        await mount({ onOpenGroup: (id) => opened.push(id) });
        await openCard();
        assert.equal(dialogs().length, 1, `${name}: only the user detail is open`);
        const control = await find();
        assert(control, `${name}: control present`);
        await click(control);
        await tick();
        check(`${name}: host opens the right group once`, () => assert.deepEqual(opened, [expected()]));
        check(`${name}: no dialog left open`, () => assert.equal(dialogs().length, 0, `${dialogs().length} dialog(s) still open`));
        await unmount();
    }

    // Only the user's own card closes: a dialog the host already had stays.
    await mount({ onOpenGroup: () => {} });
    await act(async () => { void ui.modal.open(() => React.createElement('p', null, 'Host dialog')); });
    await openCard();
    await click(orgRow().querySelector('a'));
    await tick();
    check('an unrelated host dialog stays open', () => assert(dialogs().some((node) => node.textContent.includes('Host dialog'))));
    await unmount();

    // Without the seam there is nothing to click, and the card stays open.
    await mount({});
    await openCard();
    check('no seam: organization is plain text', () => { assert(orgRow().textContent.includes(org.name)); assert.equal(orgRow().querySelector('a') === null, true, 'the organization is not a link'); });
    const row = await openGroupsSection();
    check('no seam: group rows are not clickable', () => assert.notEqual(row.tagName, 'BUTTON'));
    const entry = await openMenu();
    check('no seam: no Open organization entry', () => assert.equal(entry === undefined, true, 'no Open organization entry'));
    check('no seam: the detail stays open', () => assert.equal(dialogs().length, 1));
    await unmount();

    assert.equal(failures.length, 0, `${failures.length} check(s) failed: ${failures.join('; ')}`);
    console.log('admin users mounted contract verified');
} finally {
    auth?.stopAutoRefresh(); // its interval would keep the process alive
    if (root) await act(async () => root.unmount());
    qc?.clear();
    await server.close();
    dom.window.close();
}
