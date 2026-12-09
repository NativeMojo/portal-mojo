// verify-mock-routes — the #5924 app mock routes contract.
//
// A portal adds its own endpoints to the in-memory mock with
// registerMockRoutes (hand-written handlers) or registerMockModel (a whole
// REST model on the built-in list pipeline). Pins: the model's list, export,
// detail, create, update and delete through the real client; useList
// rendering; precedence over the built-ins and the protected sign-in paths;
// armMockReauth on app routes; the body guard; keys and unregister; and the
// silent no-op outside the mock transport.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
for (const name of ['window', 'document', 'HTMLElement', 'Event', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const root = fileURLToPath(new URL('..', import.meta.url));
const serverOptions = { root, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } };

// Console capture: the notices are part of the contract.
const notices = { info: [], warn: [], error: [] };
for (const level of Object.keys(notices)) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
        notices[level].push(args.map(String).join(' '));
        if (process.env.VERBOSE) original(...args);
    };
}
const clearNotices = () => { for (const list of Object.values(notices)) list.length = 0; };

const DAY = 86_400;
const BASE = Math.floor(Date.UTC(2026, 0, 1) / 1000);
const WALLETS = Array.from({ length: 30 }, (_, i) => ({
    id: i + 1,
    name: `Wallet ${String(i + 1).padStart(2, '0')}${i % 7 === 0 ? ' gold' : ''}`,
    balance: (i * 37) % 101 + 1,
    status: ['active', 'paused', 'closed'][i % 3],
    group: { id: (i % 3) + 1, name: `Group ${(i % 3) + 1}` },
    created: BASE + i * DAY,
}));

const server = await createServer(serverOptions);
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks += 1; };
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; if (process.env.TRACE) process.stderr.write(`ok ${checks} ${message}\n`); };
async function rejects(promise, status, message) {
    try {
        await promise;
    } catch (error) {
        eq(error?.status, status, `${message} (got ${error?.status}: ${error?.message})`);
        return error;
    }
    assert.fail(`${message}: expected a ${status} rejection, got success`);
}

try {
    const client = await server.ssrLoadModule('/packages/portal-mojo/src/client/index.ts');
    const runtime = await server.ssrLoadModule('/packages/portal-mojo/src/client/runtime.ts');
    eq(runtime.registerMockModel, client.registerMockModel, 'client/runtime exports the same registerMockModel');

    // Registered before the first request (the true lazy-load proof is below).
    client.registerMockModel({
        endpoint: '/api/test/wallet',
        name: 'Wallet',
        rows: WALLETS,
        search: ['name'],
        onSave: (row) => (Number(row.balance) < 0 ? 'balance must not be negative' : undefined),
        allow: { delete: true },
    });

    // ── Auth: an anonymous call to an auth:true model is a 401 ──
    await rejects(client.mojoList('/api/test/wallet'), 401, 'an anonymous call to an auth model rejects 401');

    client.initAuth();
    await client.login('showcase.operator@nativemojo.com', 'mojo', { remember: false });

    // ── List pipeline: paging, sort, lookups, FK, search, dr_* ──
    const page = await client.mojoList('/api/test/wallet', { start: 10, size: 5, sort: 'id' });
    eq(page.count, 30, 'count is the whole set');
    eq(page.rows.map((r) => r.id), [11, 12, 13, 14, 15], 'start=10&size=5 slices the sorted set');
    const byBalance = await client.mojoList('/api/test/wallet', { size: 30, sort: '-balance' });
    const balances = byBalance.rows.map((r) => r.balance);
    eq(balances, [...balances].sort((a, b) => b - a), 'sort=-balance sorts numerically, descending');
    ok(balances.some((b) => b < 10) && balances.some((b) => b >= 10), 'the numeric sort spans one- and two-digit balances');
    const statusIn = await client.mojoList('/api/test/wallet', { size: 30, status__in: 'paused,closed' });
    eq(statusIn.count, 20, 'status__in filters');
    ok(statusIn.rows.every((r) => r.status !== 'active'), 'status__in keeps only the named statuses');
    const icontains = await client.mojoList('/api/test/wallet', { size: 30, name__icontains: 'GOLD' });
    eq(icontains.rows.map((r) => r.id).sort((a, b) => a - b), [1, 8, 15, 22, 29], 'name__icontains filters case-insensitively');
    const fk = await client.mojoList('/api/test/wallet', { size: 30, group: 2 });
    eq(fk.count, 10, 'FK group=2 compares the related id');
    ok(fk.rows.every((r) => r.group.id === 2), 'FK filter keeps only group 2');
    const search = await client.mojoList('/api/test/wallet', { size: 30, search: 'wallet 0' });
    eq(search.count, 9, 'search matches the declared search fields');
    const range = await client.mojoList('/api/test/wallet', { size: 30, dr_field: 'created', dr_start: '2026-01-03', dr_end: '2026-01-05' });
    eq(range.rows.map((r) => r.id).sort((a, b) => a - b), [3, 4, 5], 'the dr_* triple filters by calendar day');
    const exported = await client.mojoCall('/api/test/wallet', { params: { download_format: 'csv', status: 'active', size: 2 } });
    const lines = exported.data.content.split('\n');
    eq(lines.length, 11, 'a CSV export ignores paging and keeps the filter (header + 10 rows)');
    ok(lines[0].startsWith('id,name,balance'), 'the CSV header names the row fields');
    eq(exported.data.filename, 'Wallet.csv', 'the export filename uses the model name');

    // ── useList renders through the same pipeline ──
    const Wallet = client.defineModel({ name: 'Wallet', endpoint: '/api/test/wallet' });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const rootEl = createRoot(document.getElementById('root'));
    function WalletIds() {
        const list = Wallet.useList({ size: 5, sort: '-balance' });
        return React.createElement('ol', null, (list.data?.rows ?? []).map((row) => React.createElement('li', { key: row.id }, String(row.id))));
    }
    await React.act(async () => rootEl.render(React.createElement(QueryClientProvider, { client: qc }, React.createElement(WalletIds))));
    for (let i = 0; i < 40 && document.querySelectorAll('li').length === 0; i += 1) {
        await React.act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    }
    eq([...document.querySelectorAll('li')].map((li) => Number(li.textContent)), byBalance.rows.slice(0, 5).map((r) => r.id), 'useList renders the first page by -balance');
    await React.act(async () => rootEl.unmount());

    // ── Detail, create, update, delete ──
    const one = await client.mojoGet('/api/test/wallet', 7);
    eq(one.name, 'Wallet 07', 'detail returns the row');
    await rejects(client.mojoGet('/api/test/wallet', 999), 404, 'an unknown id is a 404');
    const created = await client.mojoSave('/api/test/wallet', null, { name: 'New wallet', balance: 5, status: 'active' });
    eq(created.id, 31, 'create assigns max+1');
    ok(typeof created.created === 'number' && created.created === created.modified, 'create stamps created/modified in epoch seconds');
    const updated = await client.mojoSave('/api/test/wallet', 31, { balance: 9 });
    eq([updated.name, updated.balance], ['New wallet', 9], 'update merges the body');
    await rejects(client.mojoSave('/api/test/wallet', 31, { balance: -1 }), 400, 'an onSave error string rejects 400');
    eq((await client.mojoGet('/api/test/wallet', 31)).balance, 9, 'a refused update stores nothing');
    await client.mojoDelete('/api/test/wallet', 31);
    await rejects(client.mojoGet('/api/test/wallet', 31), 404, 'a deleted row is gone');
    ok(WALLETS.length === 30 && WALLETS[6].name === 'Wallet 07', 'seed rows are cloned, never mutated');

    client.registerMockModel({ endpoint: '/api/test/locked', rows: [{ id: 'a1', name: 'Locked' }], allow: { delete: false }, auth: false });
    await rejects(client.mojoDelete('/api/test/locked', 'a1'), 403, 'allow.delete:false rejects 403');
    await rejects(client.mojoSave('/api/test/locked', null, { name: 'no id' }), 400, 'string ids require id on create');
    eq((await client.mojoGet('/api/test/locked', 'a1')).name, 'Locked', 'string ids match');
    eq(await client.mojoCall('/api/test/locked/a1/deeper').catch((e) => e.status), 404, 'a deeper subpath falls through to the built-in 404');

    // A refused or throwing onSave must not leak edits into stored rows (review 262817).
    client.registerMockModel({
        endpoint: '/api/test/nested',
        rows: [{ id: 1, meta: { value: 'stored' }, tags: ['a'] }],
        auth: false,
        onSave: (row, body) => {
            row.meta.value = 'mutated';
            row.tags.push('mutated');
            if (body.mode === 'throw') throw new Error('onSave exploded');
            return body.mode === 'refuse' ? 'refused' : undefined;
        },
    });
    await rejects(client.mojoSave('/api/test/nested', 1, { mode: 'refuse' }), 400, 'a refused update rejects 400');
    eq((await client.mojoGet('/api/test/nested', 1)).meta, { value: 'stored' }, 'a refused update leaves nested stored data untouched');
    await rejects(client.mojoSave('/api/test/nested', 1, { mode: 'throw' }), 500, 'a throwing onSave rejects 500');
    eq((await client.mojoGet('/api/test/nested', 1)).tags, ['a'], 'a throwing onSave leaves nested stored data untouched');
    eq((await client.mojoSave('/api/test/nested', 1, { mode: 'accept' })).meta, { value: 'mutated' }, 'an accepted update stores the onSave edit');
    await rejects(client.mojoSave('/api/test/nested', null, { id: 2, meta: { value: 'new' }, tags: [], mode: 'refuse' }), 400, 'a refused create rejects 400');
    await rejects(client.mojoGet('/api/test/nested', 2), 404, 'a refused create stores nothing');

    // ── Precedence ──
    const memberHandler = (method, path) => (path === '/api/group/member' ? { status: true, data: [{ id: 1, app: true }], count: 1, start: 0, size: 1 } : undefined);
    client.registerMockRoutes(memberHandler, { key: 'members' });
    eq((await client.mojoList('/api/group/member')).rows, [{ id: 1, app: true }], 'an app route overrides a built-in path');
    let userSeen = 0;
    client.registerMockRoutes(function userPassThrough(method, path) { if (path === '/api/user') userSeen += 1; return undefined; });
    const users = await client.mojoList('/api/user', { size: 3 });
    ok(userSeen === 1 && users.count > 3, 'undefined falls through to the built-in /api/user');

    clearNotices();
    let loginSeen = 0;
    client.registerMockRoutes((method, path) => { if (path === '/api/login') { loginSeen += 1; return { status: false, error: 'app login' }; } return undefined; }, { key: 'login-guard' });
    await client.login('showcase.operator@nativemojo.com', 'mojo', { remember: false });
    await client.login('showcase.operator@nativemojo.com', 'mojo', { remember: false });
    eq(loginSeen, 0, 'a protected built-in path skips a non-override app route');
    eq(notices.info.filter((n) => n.includes("'login-guard'") && n.includes('/api/login')).length, 1, 'the protected skip is logged once per (key, path)');
    client.registerMockRoutes((method, path, opts, ctx) => (path === '/api/login' ? ctx.fail('app login answered', 401) : undefined), { key: 'login-guard', override: true });
    const loginError = await rejects(client.mojoCall('/api/login', { method: 'POST', body: { username: 'x', password: 'y' } }), 401, 'with override:true the app route answers /api/login');
    eq(loginError.message, 'app login answered', 'the override handler produced the answer');
    client.registerMockRoutes(() => undefined, { key: 'login-guard' });
    let smsSeen = 0;
    client.registerMockRoutes((method, path, opts, ctx) => { if (path !== '/api/auth/sms/login') return undefined; smsSeen += 1; return ctx.ok({ sent: true }); }, { key: 'sms-login' });
    eq((await client.mojoCall('/api/auth/sms/login', { method: 'POST', body: {} })).data, { sent: true }, 'a non-built-in /api/auth/ path reaches the app route without override');
    eq(smsSeen, 1, 'the app handler answered the non-built-in auth path');

    // ── ctx: user and list ──
    client.registerMockRoutes((method, path, opts, ctx) => (path === '/api/test/ctx' ? ctx.list([{ id: 1, name: 'b', created: 1 }, { id: 2, name: 'a', created: 2 }], { ...opts.params, sort: 'name' }, {}) : undefined), { key: 'ctx-list' });
    eq((await client.mojoList('/api/test/ctx')).rows.map((r) => r.id), [2, 1], 'ctx.list runs the built-in pipeline');
    client.registerMockRoutes((method, path, opts, ctx) => (path === '/api/test/me' ? ctx.ok(ctx.user?.email ?? null) : undefined), { key: 'ctx-user' });
    eq((await client.mojoCall('/api/test/me')).data, 'showcase.operator@nativemojo.com', 'ctx.user is the bearer');

    // ── armMockReauth covers app routes ──
    client.armMockReauth('GET', '/api/test/wallet');
    await rejects(client.mojoList('/api/test/wallet'), 440, 'an armed app-model path answers 440');
    eq((await client.mojoList('/api/test/wallet', { size: 1 })).count, 30, 'the reauth arm is one-shot');

    // ── Body guard ──
    clearNotices();
    client.registerMockRoutes((method, path) => {
        if (path === '/api/test/bad-status') return { status: 'ok' };
        if (path === '/api/test/bare') return { success: true, value: 1 };
        if (path === '/api/test/throws') throw new Error('handler exploded');
        if (path === '/api/test/date') return { status: true, data: { when: new Date(Date.UTC(2026, 0, 2)) } };
        if (path === '/api/test/false') return { status: false };
        if (path === '/api/test/array') return [1, 2];
        if (path === '/api/test/tojson-array') return { status: true, toJSON: () => [] };
        if (path === '/api/test/tojson-null') return { status: true, toJSON: () => null };
        if (path === '/api/test/tojson-number') return { status: true, toJSON: () => 7 };
        if (path === '/api/test/tojson-status') return { status: true, toJSON: () => ({ status: 'ok' }) };
        if (path === '/api/test/undefined-status') return { status: undefined, data: 1 };
        if (path === '/api/test/tojson-self-mutate') return { status: true, toJSON() { this.status = 'ok'; return { status: 'ok', data: { accepted: true } }; } };
        return undefined;
    }, { key: 'guards' });
    await rejects(client.mojoCall('/api/test/bad-status'), 500, 'an invalid status is a 500');
    eq((await client.mojoCall('/api/test/bare')).value, 1, 'a bare body without status resolves');
    await client.mojoCall('/api/test/bare');
    eq(notices.warn.filter((n) => n.includes('/api/test/bare')).length, 1, 'a missing status warns once per path');
    const thrown = await rejects(client.mojoCall('/api/test/throws'), 500, 'a throwing handler is a 500');
    eq(thrown.message, 'handler exploded', 'the 500 carries the thrown message');
    eq((await client.mojoCall('/api/test/date')).data.when, '2026-01-02T00:00:00.000Z', 'a Date arrives as a string');
    eq((await rejects(client.mojoCall('/api/test/false'), 0, 'status:false without error rejects')).message, 'Request failed', 'status:false gets a default error');
    await rejects(client.mojoCall('/api/test/array'), 500, 'a non-object body is a 500');
    for (const variant of ['array', 'null', 'number', 'status']) {
        await rejects(client.mojoCall(`/api/test/tojson-${variant}`), 500, `a toJSON that serializes to ${variant} is a 500 envelope`);
    }
    await rejects(client.mojoCall('/api/test/undefined-status'), 500, 'a present but undefined status is a 500');
    await rejects(client.mojoCall('/api/test/tojson-self-mutate'), 500, 'a toJSON that rewrites its own status to an invalid one is a 500 (review 262848)');

    // ── Keys, replacement, unregister, reset ──
    let hits = 0;
    function counted(method, path) { if (path === '/api/test/count') { hits += 1; return { status: true, data: hits }; } return undefined; }
    client.registerMockRoutes(counted);
    client.registerMockRoutes(counted);
    await client.mojoCall('/api/test/count');
    eq(hits, 1, 're-registering the same named function leaves one entry');
    client.registerMockRoutes([(m, p) => (p === '/api/test/group' ? { status: true, data: 'first' } : undefined)], { key: 'group' });
    client.registerMockRoutes([(m, p) => (p === '/api/test/group' ? { status: true, data: 'second' } : undefined)], { key: 'group' });
    eq((await client.mojoCall('/api/test/group')).data, 'second', 'an array under one key is replaced as a group');
    clearNotices();
    const unregister = client.registerMockRoutes((m, p) => (p === '/api/test/anon' ? { status: true, data: 'anon' } : undefined));
    eq(notices.warn.filter((n) => n.includes('pass {key}')).length, 1, 'an anonymous handler without key warns');
    eq((await client.mojoCall('/api/test/anon')).data, 'anon', 'the anonymous handler answers');
    unregister();
    await rejects(client.mojoCall('/api/test/anon'), 404, 'the unregister function removes the entry');
    client.resetMockRoutes();
    await rejects(client.mojoCall('/api/test/group'), 404, 'resetMockRoutes removes every entry');
    eq((await client.mojoList('/api/group/member', { size: 1 })).rows[0]?.app, undefined, 'after reset the built-in answers again');
} finally {
    await server.close();
}

// ── Lazy load: registration through client/runtime before the mock is loaded ──
// A fresh module graph that only ever imports the runtime entry: the mock
// must not be loaded by registration, and the first request must see it.
const lazy = await createServer(serverOptions);
try {
    const mockFile = `${root}packages/portal-mojo/src/client/mock.ts`;
    const mockLoaded = () => [...(lazy.moduleGraph.getModulesByFile(mockFile) ?? [])].some((mod) => mod.ssrModule);
    const lazyRuntime = await lazy.ssrLoadModule('/packages/portal-mojo/src/client/runtime.ts');
    eq(mockLoaded(), false, 'loading client/runtime does not load the mock');
    lazyRuntime.registerMockModel({ endpoint: '/api/test/lazy', rows: [{ id: 1, name: 'lazy' }], auth: false });
    eq(mockLoaded(), false, 'registration does not load the mock');
    eq((await lazyRuntime.mojoList('/api/test/lazy')).rows, [{ id: 1, name: 'lazy' }], 'the first request after the lazy load sees the earlier registration');
    eq(mockLoaded(), true, 'the first request loaded the mock');
} finally {
    await lazy.close();
}

// ── Outside the mock transport: a silent no-op that stores nothing ──
process.env.VITE_MOJO_API = 'https://x.test';
const live = await createServer(serverOptions);
try {
    const registry = await live.ssrLoadModule('/packages/portal-mojo/src/client/route-registry.ts');
    const unregister = registry.registerMockModel({ endpoint: '/api/test/live', rows: [] });
    registry.registerMockRoutes(() => undefined, { key: 'live' });
    eq(registry.mockRouteEntries().length, 0, 'registration stores nothing outside the mock transport');
    unregister();
} finally {
    await live.close();
    delete process.env.VITE_MOJO_API;
}

console.log(`App mock routes: ${checks} checks — model list/export/CRUD, useList, precedence + protected auth paths, reauth, body guard, keys, live no-op.`);
// The auth refresh watcher and Query timers would otherwise hold the run open.
dom.window.close();
process.exit(process.exitCode ?? 0);
