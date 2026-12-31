// verify-group-autoselect — whose group the portal starts with (#5916).
//
//   - A different user signing in on the same browser must not inherit the
//     previous user's group: not from storage, the mounted provider or
//     `?group=`, and no request for it may leave under the new user.
//   - `<GroupProvider autoSelect>` activates the group of a non-system user
//     who can open exactly one, and otherwise does nothing.
//
// Mounted: real React, TanStack Query, auth store and GroupProvider. Only
// `./client` is replaced, in group.tsx and me.ts, by a recorder that keeps
// {path, params, uid} for every request that passes its `beforeSend` guard.
// Every case runs and reports; the script exits 1 if any failed.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const fixture = globalThis.__groupAutoselect = { calls: [], me: {}, groups: {}, listError: null, groupErrors: {}, gate: null, MojoError: null };
const REAL_CLIENT = '/packages/portal-mojo/src/client/client.ts';
const recorder = `export * from '${REAL_CLIENT}';
import { getAuthSnapshot } from '/packages/portal-mojo/src/client/auth.ts';
const f = globalThis.__groupAutoselect;
const record = (path, params) => { const { uid } = getAuthSnapshot(); f.calls.push({ path, params: params ?? null, uid }); return uid; };
export const mojoGet = async (endpoint, id) => {
    const uid = record(endpoint + '/' + id);
    return { id: Number(uid), permissions: {}, ...f.me[uid] };
};
export const mojoCall = async (path, opts = {}) => {
    opts.beforeSend?.();
    opts.signal?.throwIfAborted();
    const uid = record(path, opts.params);
    if (path === '/api/group') {
        if (f.gate) await f.gate;
        if (f.listError) throw new f.MojoError('Denied', f.listError);
        const rows = f.groups[uid] ?? [];
        return { status: true, count: rows.length, data: rows.slice(0, opts.params?.size ?? 10) };
    }
    const id = Number(path.split('/')[3]);
    if (f.groupErrors[id]) throw new f.MojoError('Denied', f.groupErrors[id]);
    return { status: true, data: path.endsWith('/member') ? { id: 1, permissions: {} } : { id, name: 'group ' + id, kind: 'organization' } };
};`;
const RECORDER = '/__group_autoselect_client.ts';
const REWRITES = ['/client/group.tsx', '/client/me.ts'];
const rewritten = new Set();
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, plugins: [{
    name: 'group-autoselect-fixture', enforce: 'pre',
    resolveId: id => id === RECORDER ? id : null,
    load: id => id === RECORDER ? recorder : null,
    transform(source, id) {
        const suffix = REWRITES.find(name => id.split('?')[0].endsWith(name));
        if (!suffix) return;
        assert.ok(source.includes("from './client'"), `${suffix} must import from './client' for the fixture to take its place`);
        rewritten.add(suffix);
        return source.replace("from './client'", `from '${RECORDER}'`);
    },
}] });

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { flushSync } = await import('react-dom');
const { QueryClient, QueryClientProvider, useQuery } = await import('@tanstack/react-query');
const h = React.createElement;
const failures = [];
let passed = 0;

try {
    ({ MojoError: fixture.MojoError } = await server.ssrLoadModule('/packages/portal-mojo/src/client/errors.ts'));
    const { GroupProvider, useActiveGroup } = await server.ssrLoadModule('/packages/portal-mojo/src/client/group.tsx');
    const { getActiveGroupId } = await server.ssrLoadModule('/packages/portal-mojo/src/client/active-group.ts');
    const { setTokens, clearTokens, getAuthSnapshot } = await server.ssrLoadModule('/packages/portal-mojo/src/client/auth.ts');
    assert.deepEqual([...rewritten].sort(), [...REWRITES].sort(), 'the fixture must have replaced ./client in both modules');

    const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const tokenFor = uid => `${b64({ alg: 'none' })}.${b64({ uid, email: `u${uid}@example.com`, exp: Math.floor(Date.now() / 1000) + 3600 })}.x`;
    const A = 1, B = 2;
    const flush = (ms = 20) => React.act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
    const act = async fn => { await React.act(async () => fn()); await flush(); };
    const signIn = uid => act(() => setTokens(tokenFor(uid)));
    const signOut = () => act(() => clearTokens());
    const group = id => ({ id, name: `group ${id}`, kind: 'organization' });
    const stored = () => localStorage.getItem('active_group_id');
    const storedUid = () => localStorage.getItem('active_group_uid');
    const urlGroup = () => new URLSearchParams(window.location.search).get('group');
    const lists = () => fixture.calls.filter(call => call.path === '/api/group');
    const under = (uid, id) => fixture.calls.filter(call => call.uid === String(uid) && (call.path.startsWith(`/api/group/${id}`) || call.params?.group === id));

    let ctx = null;
    const seen = [];
    /** Runs after a commit's layout effects and before its passive effects. */
    let onCommit = null;
    /** Runs in a child's layout effect, before the provider's own. */
    let onLayout = null;
    function Capture() {
        ctx = useActiveGroup();
        const uid = getAuthSnapshot().uid;
        // Committed views only: a render React throws away reaches nobody.
        React.useLayoutEffect(() => { seen.push({ uid, group: ctx.group?.id ?? null }); onLayout?.(); });
        return null;
    }
    // A page query that takes its group from the signal, as scoped calls do.
    function PageProbe() {
        const { group: active } = useActiveGroup();
        const { uid } = getAuthSnapshot();
        useQuery({
            queryKey: ['page', active?.id ?? null, uid],
            enabled: !!active,
            staleTime: 0,
            queryFn: () => { fixture.calls.push({ path: '/api/page', params: { group: getActiveGroupId() }, uid: getAuthSnapshot().uid }); return 1; },
        });
        return null;
    }

    async function run(name, { url = '/', storage = {}, user = null, autoSelect, me = {}, groups = {}, listError = null, gate = null }, body) {
        Object.assign(fixture, { me, groups, listError, gate, groupErrors: {} });
        fixture.calls.length = seen.length = 0;
        ctx = onCommit = onLayout = null;
        localStorage.clear();
        sessionStorage.clear();
        for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, String(value));
        window.history.replaceState({ idx: 3 }, '', url);
        if (user) setTokens(tokenFor(user));
        const warnings = [];
        const { warn } = console;
        console.warn = (...args) => { warnings.push(args.join(' ')); };
        const qc = new QueryClient();
        const root = createRoot(document.getElementById('root'));
        const props = autoSelect === undefined ? null : { autoSelect };
        try {
            /** A new key replaces the provider; null leaves the page without one. */
            const mount = key => root.render(h(QueryClientProvider, { client: qc },
                h(React.Profiler, { id: 'provider', onRender: () => onCommit?.(qc) },
                    key == null ? null : h(GroupProvider, { key, ...props }, h(Capture), h(PageProbe)))));
            await act(() => mount('first'));
            await body({ warnings, mount, qc });
            passed += 1;
            console.log(`ok    ${name}`);
        } catch (error) {
            failures.push(name);
            console.error(`FAIL  ${name}\n      ${String(error?.message ?? error).split('\n').join('\n      ')}`);
        } finally {
            console.warn = warn;
            await React.act(async () => root.unmount());
            qc.clear();
            clearTokens({ silent: true });
        }
    }
    const groupless = uid => {
        assert.equal(ctx.group, null, 'no group is active');
        assert.equal(ctx.loading, false, 'nothing is loading');
        assert.equal(getActiveGroupId(), null, 'the active-group signal is empty');
        assert.equal(urlGroup(), null, '?group= is gone');
        assert.equal(stored(), null, 'no group is stored');
        assert.equal(storedUid(), String(uid), 'the stored user is the current one');
    };
    const active = (id, uid) => {
        assert.equal(ctx.group?.id, id, `group ${id} is active`);
        assert.equal(urlGroup(), String(id), `?group=${id}`);
        assert.equal(storedUid(), String(uid));
    };

    // ── A different user ──────────────────────────────────────────────
    await run('A  another user on the same mount starts with no group', { user: A }, async () => {
        await act(() => ctx.setActiveGroup(group(5)));
        active(5, A);
        assert.equal(under(A, 5).some(call => call.path === '/api/page'), true, 'control: the page probe does send the group');
        await signOut();
        await signIn(B);
        groupless(B);
        assert.deepEqual(under(B, 5), [], 'nothing for group 5 left under B');
        assert.deepEqual(window.history.state, { idx: 3 }, "the router's history state is kept");
    });
    await run('A2 a direct switch, with no sign-out between, resets too', { user: A, storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        assert.equal(ctx.group?.id, 5);
        await signIn(B);
        groupless(B);
        assert.deepEqual(under(B, 5), []);
    });
    await run("A3 a returning user's own cached group is not shown for a moment", { user: B }, async () => {
        await act(() => ctx.setActiveGroup(group(5)));
        await signIn(A);
        await act(() => ctx.setActiveGroup(group(5)));
        fixture.calls.length = seen.length = 0;
        await signIn(B);
        groupless(B);
        assert.deepEqual(seen.filter(view => view.uid === String(B) && view.group !== null), [], 'no committed view under B has a group');
        assert.deepEqual(under(B, 5), [], 'nothing for group 5 left under B');
    });
    await run('A4 another tab signed B in and stored their choice: it is kept', { user: A, storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        await act(() => {
            localStorage.setItem('active_group_uid', String(B));
            localStorage.setItem('active_group_id', '7');
            setTokens(tokenFor(B));
        });
        assert.equal(ctx.group, null, "A's group is dropped in this tab");
        assert.equal(urlGroup(), null);
        assert.equal(stored(), '7', "B's own stored choice survives");
        assert.deepEqual(under(B, 5), []);
    });
    await run('B  another user on a fresh mount: storage and link are dropped', { user: B, url: '/?group=5&x=1#/users', storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        groupless(B);
        assert.equal(window.location.search + window.location.hash, '?x=1#/users', 'the rest of the address is kept');
        assert.deepEqual(under(B, 5), []);
        await act(() => ctx.setActiveGroup(group(6)));
        active(6, B);
        assert.equal(stored(), '6', 'B can choose afterwards');
    });
    await run('B2 signed out at mount, then another user signs in', { url: '/?group=5', storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        assert.equal(urlGroup(), '5');
        await signIn(B);
        groupless(B);
        assert.deepEqual(under(B, 5), []);
    });
    // ── The same user, a first sign-in, a sign-out ────────────────────
    await run('C  the same user keeps group and link', { user: A, url: '/?group=5', storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        active(5, A);
        await signOut();
        await signIn(A);
        active(5, A);
        assert.equal(stored(), '5');
    });
    await run('D  the first sign-in on a browser keeps a group link', { user: A, url: '/?group=5' }, async () => active(5, A));
    await run('D2 so does signing in after the page opened', { url: '/?group=5' }, async () => {
        await signIn(A);
        active(5, A);
    });
    await run('E  signing out alone changes nothing', { user: A, url: '/?group=5', storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        await signOut();
        assert.deepEqual([stored(), storedUid(), urlGroup()], ['5', String(A), '5']);
    });

    // ── autoSelect ────────────────────────────────────────────────────
    const one = { [A]: [group(8)] };
    await run('F  exactly one group is activated', { user: A, autoSelect: true, groups: one }, async () => {
        active(8, A);
        assert.equal(stored(), '8');
        assert.deepEqual(lists().map(call => call.params), [{ size: 2 }], 'one list call, size 2');
    });
    for (const [label, rows] of [['none', []], ['several', [group(8), group(9), group(10)]]])
        await run(`G  ${label}: nothing happens`, { user: A, autoSelect: true, groups: { [A]: rows } }, async () => {
            groupless(A);
            assert.equal(lists().length, 1);
        });
    const system = [{ is_superuser: true }, ...['view_groups', 'manage_groups', 'manage_group', 'groups'].map(name => ({ permissions: { [name]: true } })), { permissions: { view_groups: 1 } }];
    for (const grant of system)
        await run(`H  system user ${JSON.stringify(grant)}: no list call`, { user: A, autoSelect: true, groups: one, me: { [A]: grant } }, async () => {
            assert.equal(fixture.calls.some(call => call.path === '/api/user/me'), true, 'control: the user was loaded');
            assert.equal(lists().length, 0);
            groupless(A);
        });
    await run('H2 user-level admin alone is not a system group viewer', { user: A, autoSelect: true, groups: one, me: { [A]: { permissions: { admin: true, view_groups: false } } } }, async () => {
        assert.equal(lists().length, 1);
        active(8, A);
    });
    for (const autoSelect of [undefined, false])
        await run(`I  autoSelect=${autoSelect}: no list call and no user call`, { user: A, autoSelect, groups: one }, async () => {
            await act(() => ctx.setActiveGroup(group(5)));
            await act(() => ctx.clearActiveGroup());
            groupless(A);
            assert.deepEqual(fixture.calls.filter(call => ['/api/group', '/api/user/me'].includes(call.path)), []);
        });
    await run('J  a cleared group stays cleared', { user: A, autoSelect: true, groups: one }, async () => {
        active(8, A);
        await act(() => ctx.clearActiveGroup());
        groupless(A);
        assert.equal(lists().length, 1, 'no second list call');
    });
    await run('J2 also when the cleared group came from a link', { user: A, autoSelect: true, groups: one, url: '/?group=5' }, async () => {
        await act(() => ctx.clearActiveGroup());
        groupless(A);
        assert.equal(lists().length, 0);
    });
    await run('K  a group link wins, with no list call', { user: A, autoSelect: true, groups: one, url: '/?group=5' }, async () => {
        active(5, A);
        assert.equal(lists().length, 0);
    });
    await run('K2 a stored group wins, with no list call', { user: A, autoSelect: true, groups: one, storage: { active_group_id: 5, active_group_uid: A } }, async () => {
        assert.equal(ctx.group?.id, 5);
        assert.equal(lists().length, 0);
    });
    await run('L  a failed list warns once and stays groupless', { user: A, autoSelect: true, groups: one, listError: 403 }, async ({ warnings }) => {
        await flush();
        assert.deepEqual(warnings, ['[portal-mojo] membership list failed to load; staying groupless']);
        groupless(A);
    });
    await run("M  another user lands in their own only group, not the last user's", { user: A, autoSelect: true, groups: { [A]: [group(5)], [B]: [group(9)] } }, async () => {
        active(5, A);
        await signOut();
        await signIn(B);
        active(9, B);
        assert.equal(stored(), '9');
        assert.deepEqual(under(B, 5), []);
    });
    await run('M2 a return visit reads the list again', { user: A, autoSelect: true, groups: { [A]: [group(5)], [B]: [] } }, async () => {
        await signIn(B);
        fixture.groups = { [A]: [group(5), group(6)] };
        await signIn(A);
        groupless(A);
        assert.equal(lists().filter(call => call.uid === String(A)).length, 2);
    });

    // ── Work left over from an earlier session ────────────────────────
    const five = { user: A, url: '/?group=5', storage: { active_group_id: 5, active_group_uid: A } };
    await run('N  a pick queued in a transition does not cross to the next user', five, async () => {
        await act(() => ctx.setActiveGroup(group(5)));
        fixture.calls.length = seen.length = 0;
        await act(() => {
            React.startTransition(() => ctx.setActiveGroup(group(5)));
            setTokens(tokenFor(B));
        });
        groupless(B);
        assert.deepEqual(seen.filter(view => view.uid === String(B) && view.group !== null), [], 'no committed view under B has a group');
        assert.deepEqual(under(B, 5), [], 'nothing for group 5 left under B');
    });
    await run('N2 nor does it replace what the next user picks', five, async () => {
        await act(() => {
            React.startTransition(() => ctx.setActiveGroup(group(5)));
            flushSync(() => setTokens(tokenFor(B)));
            ctx.setActiveGroup(group(7));
        });
        active(7, B);
        assert.equal(stored(), '7');
        assert.deepEqual(under(B, 5), []);
    });
    await run('N3 nor come back when the first user returns', five, async () => {
        await act(() => {
            React.startTransition(() => ctx.setActiveGroup(group(5)));
            flushSync(() => setTokens(tokenFor(B)));
            flushSync(() => setTokens(tokenFor(A)));
        });
        groupless(A);
    });
    await run("N4 a callback kept from the last user's page does nothing", five, async () => {
        const old = ctx;
        await signIn(B);
        await act(() => ctx.setActiveGroup(group(7)));
        await act(() => old.setActiveGroup(group(5)));
        active(7, B);
        assert.equal(stored(), '7');
        await act(() => old.clearActiveGroup());
        active(7, B);
        assert.equal(stored(), '7');
    });
    await run('N5 a pick by a callback from before the first sign-in works', {}, async () => {
        const old = ctx;
        await signIn(A);
        await act(() => old.setActiveGroup(group(5)));
        active(5, A);
        assert.equal(stored(), '5');
    });
    await run('N6 so does a clear, and autoSelect does not undo it', { autoSelect: true, groups: one, url: '/?group=5' }, async () => {
        const old = ctx;
        await signIn(A);
        active(5, A);
        await act(() => old.clearActiveGroup());
        groupless(A);
        assert.equal(lists().length, 0);
    });
    for (const [label, early] of [['before the list answers', true], ['between the answer and its effect', false]]) {
        const { promise, resolve } = Promise.withResolvers();
        await run(`O  a clear ${label} is kept`, { user: A, autoSelect: true, groups: one, gate: promise }, async () => {
            let cleared = false;
            const clear = () => { cleared = true; ctx.clearActiveGroup(); };
            if (early) await act(clear);
            else onCommit = qc => {
                if (!cleared && qc.getQueryCache().getAll().some(query => query.queryKey[0] === 'group-autoselect' && query.state.data)) clear();
            };
            await act(() => resolve());
            assert.equal(cleared, true, 'control: the clear happened');
            assert.equal(lists().length, 1);
            groupless(A);
        });
    }
    for (const [label, rows] of [['none', []], ['several', [group(5), group(6)]]])
        await run(`P  a rapid return reads the list again: now ${label}`, { user: A, autoSelect: true, groups: { [A]: [group(5)], [B]: [] } }, async () => {
            active(5, A);
            fixture.groups = { [A]: rows, [B]: [] };
            await act(() => {
                flushSync(() => setTokens(tokenFor(B)));
                flushSync(() => setTokens(tokenFor(A)));
            });
            groupless(A);
            assert.equal(lists().filter(call => call.uid === String(A)).length, 2);
        });

    // ── A clear or a pick around sign-out ─────────────────────────────
    const cleared = () => assert.deepEqual([stored(), urlGroup()], [null, null], 'the stored group and the link are gone');
    await run('Q1 sign out, then clear, in one handler', five, async () => {
        await act(() => {
            clearTokens();
            ctx.clearActiveGroup();
        });
        cleared();
        await signIn(A);
        groupless(A);
    });
    await run('Q2 a kept callback clears after the sign-out has rendered', five, async () => {
        const old = ctx;
        await signOut();
        await act(() => old.clearActiveGroup());
        cleared();
    });
    for (const [name, kept] of [['Q3 with autoSelect, that clear holds when the same user returns', true], ["Q6 so does one from the signed-out page's own callback", false]])
        await run(name, { ...five, autoSelect: true, groups: one }, async () => {
            const old = ctx;
            await signOut();
            await act(() => (kept ? old : ctx).clearActiveGroup());
            cleared();
            await signIn(A);
            groupless(A);
        });
    await run('Q4 clear, then sign out', five, async () => {
        await act(() => {
            ctx.clearActiveGroup();
            clearTokens();
        });
        await signIn(A);
        groupless(A);
    });
    await run('Q5 a pick after sign-out does not reach another user', five, async () => {
        const old = ctx;
        await signOut();
        await act(() => old.setActiveGroup(group(5)));
        await signIn(B);
        groupless(B);
        assert.deepEqual(under(B, 5), []);
    });

    for (const kind of ['pick', 'clear'])
        await run(`R  a ${kind} kept from the first user does nothing after the next one signs out`, five, async () => {
            const old = ctx;
            await signIn(B);
            await act(() => ctx.setActiveGroup(group(6)));
            await signOut();
            await act(() => kind === 'pick' ? old.setActiveGroup(group(5)) : old.clearActiveGroup());
            await signIn(B);
            active(6, B);
            assert.equal(stored(), '6');
        });

    // ── A login handler that signs in and picks a group ───────────────
    const pickSix = old => old.setActiveGroup(group(6));
    const logins = [
        ['after the sign-in renders', async old => {
            await signIn(B);
            await act(() => pickSix(old));
        }],
        ['one microtask after the sign-in', old => act(async () => {
            setTokens(tokenFor(B));
            await Promise.resolve();
            pickSix(old);
        })],
        ['in the same tick as the sign-in', old => act(() => {
            setTokens(tokenFor(B));
            pickSix(old);
        })],
    ];
    for (const [page, setup, leave] of [['a page opened signed out', { storage: five.storage }, false], ['the signed-out page', five, true]])
        for (const [when, login] of logins)
            await run(`S  a login handler from ${page} picks for the new user ${when}`, setup, async () => {
                if (leave) await signOut();
                await login(ctx);
                active(6, B);
                assert.equal(stored(), '6');
                assert.deepEqual(under(B, 5), [], 'nothing for group 5 left under B');
            });

    // ── The provider is replaced, e.g. keyed by user ──────────────────
    for (const kind of ['pick', 'clear'])
        await run(`T1 a ${kind} kept from the first user's provider does nothing after the next one signs out`, five, async ({ mount, qc }) => {
            const old = ctx;
            await signOut();
            await act(() => { mount(null); qc.clear(); });
            await act(() => { setTokens(tokenFor(B)); mount('B'); });
            await act(() => ctx.setActiveGroup(group(7)));
            await signOut();
            await act(() => kind === 'pick' ? old.setActiveGroup(group(5)) : old.clearActiveGroup());
            assert.deepEqual([stored(), storedUid(), urlGroup()], ['7', String(B), '7']);
            await act(() => { setTokens(tokenFor(B)); mount('B again'); });
            active(7, B);
            assert.deepEqual(under(B, 5), []);
        });
    for (const autoSelect of [false, true]) {
        const setup = { storage: five.storage, autoSelect, groups: { [B]: [group(7), group(8)] } };
        await run(`T2 a login pick survives a remount in the same tick, autoSelect ${autoSelect}`, setup, async ({ mount }) => {
            await act(() => {
                setTokens(tokenFor(B));
                ctx.setActiveGroup(group(7));
                mount('B');
            });
            active(7, B);
            assert.deepEqual([stored(), storedUid()], ['7', String(B)]);
            assert.deepEqual(under(B, 5), []);
        });
    }
    await run('T3 that pick is not restored for the earlier user', { storage: five.storage }, async ({ mount }) => {
        await act(() => {
            setTokens(tokenFor(B));
            ctx.setActiveGroup(group(7));
            clearTokens();
            mount(null);
        });
        await act(() => { setTokens(tokenFor(A)); mount('A'); });
        groupless(A);
        assert.deepEqual(under(A, 7), []);
    });
    for (const [label, rows] of [['none', []], ['several', [group(8), group(9)]]])
        await run(`T4 a rapid return through new providers reads the list again: now ${label}`,
            { storage: { active_group_uid: B }, user: A, autoSelect: true, groups: { [A]: [group(8)], [B]: [] } }, async ({ mount }) => {
                active(8, A);
                fixture.groups = { [A]: rows, [B]: [] };
                await act(() => {
                    flushSync(() => { setTokens(tokenFor(B)); mount('B'); });
                    flushSync(() => { setTokens(tokenFor(A)); mount('A'); });
                });
                groupless(A);
                assert.equal(lists().filter(call => call.uid === String(A)).length, 2);
            });

    // ── Another tab stored a different user's group ───────────────────
    const otherTab = () => { localStorage.setItem('active_group_uid', A); localStorage.setItem('active_group_id', 5); };
    for (const [what, foreign] of [["nothing when the stored one is another user's", true], ["the user's own stored one", false]])
        await run(`U1 a failed group falls back to ${what}`, { user: B, url: '/?group=7', storage: { active_group_uid: B, active_group_id: 6 } }, async ({ qc }) => {
            active(7, B);
            if (foreign) otherTab();
            fixture.groupErrors = { 7: 403 };
            await act(() => qc.invalidateQueries({ queryKey: ['group'] }));
            await flush(); // the fallback group loads
            if (!foreign) return active(6, B);
            assert.deepEqual([ctx.group, ctx.loading, urlGroup(), getActiveGroupId()], [null, false, null, null]);
            assert.deepEqual(under(B, 5), []);
            assert.deepEqual([stored(), storedUid()], ['5', String(A)], "the other tab's choice is kept");
        });
    await run('U2 signing in again does not claim the group another user stored', { user: B, url: '/?group=7' }, async ({ mount }) => {
        otherTab();
        await signOut();
        await signIn(B);
        active(7, B);
        assert.deepEqual([stored(), storedUid()], [null, String(B)]);
        window.history.replaceState(null, '', '/');
        await act(() => mount('later'));
        groupless(B);
        assert.deepEqual(under(B, 5), []);
    });

    // ── A tab's link and the shared stored choice are separate ────────
    const choices = { autoSelect: true, groups: { [B]: [group(7), group(8)] } };
    /** Another tab, signed in as B, stored B's choice. */
    const otherTabB = () => { localStorage.setItem('active_group_uid', B); localStorage.setItem('active_group_id', 7); };
    for (const options of [{}, choices])
        for (const together of [false, true])
            await run(`V1 the last user's link in this tab is dropped, whatever another tab stored: ${together ? 'mounted with' : 'mounted before'} the sign-in, autoSelect ${!!options.autoSelect}`, { ...five, ...options }, async ({ mount, qc }) => {
                await signOut();
                await act(() => { mount(null); qc.clear(); otherTabB(); });
                assert.equal(urlGroup(), '5', 'control: the link is still there');
                fixture.calls.length = seen.length = 0;
                if (together) await act(() => { setTokens(tokenFor(B), null, false); mount('B'); });
                else { await act(() => mount('B')); await act(() => setTokens(tokenFor(B), null, false)); }
                assert.deepEqual([ctx.group, urlGroup()], [null, null]);
                assert.deepEqual(under(B, 5), []);
                assert.deepEqual(seen.filter(view => view.uid === String(B) && view.group !== null), []);
                assert.deepEqual([stored(), storedUid()], ['7', String(B)], "B's own stored choice survives");
                await act(() => mount('next page load'));
                assert.equal(ctx.group?.id, 7, 'and is used from the next page load on');
            });
    await run('V2 the same user returning to this tab keeps the link', five, async ({ mount, qc }) => {
        await signOut();
        await act(() => { mount(null); qc.clear(); otherTabB(); });
        await act(() => { setTokens(tokenFor(A), null, false); mount('A'); });
        active(5, A);
        assert.deepEqual(under(A, 7), []);
    });

    await run('V3 a page opened signed out keeps treating its link as the last user\'s', { ...five, user: null }, async ({ mount }) => {
        await act(() => { otherTabB(); mount('again'); });
        await signIn(B);
        assert.deepEqual([ctx.group, urlGroup(), stored()], [null, null, '7']);
        assert.deepEqual(under(B, 5), []);
    });

    await run('V4 a login pick for a user who leaves at once does not leave its link to the next', { ...five, user: null }, async ({ mount }) => {
        const login = ctx;
        await act(() => mount('again'));
        await act(() => { setTokens(tokenFor(B)); login.setActiveGroup(group(7)); setTokens(tokenFor(A)); });
        active(5, A);
        assert.equal(stored(), null, "B's pick is not stored for A");
        assert.deepEqual(under(A, 7), []);
    });

    // ── Storage that refuses a write ──────────────────────────────────
    const { setItem } = dom.window.Storage.prototype;
    for (const [refused, leave] of [['active_group_id', false], ['active_group_uid', true]])
        await run(`W  a pick whose ${refused} cannot be stored leaves nothing for another user`, { storage: five.storage }, async ({ mount }) => {
            const login = ctx;
            dom.window.Storage.prototype.setItem = function (key, value) {
                if (this === localStorage && key === refused) throw new DOMException('Full', 'QuotaExceededError');
                return setItem.call(this, key, value);
            };
            try {
                await act(() => {
                    setTokens(tokenFor(B), null, false);
                    login.setActiveGroup(group(7));
                    if (leave) { clearTokens(); mount(null); }
                });
                if (!leave) assert.equal(ctx.group?.id, 7, 'the pick still works on this page');
            } finally { dom.window.Storage.prototype.setItem = setItem; }
            for (const next of leave ? [A, B] : [B, A]) {
                await act(() => { clearTokens(); mount(null); });
                window.history.replaceState(null, '', '/');
                await act(() => { setTokens(tokenFor(next)); mount(`user ${next}`); });
                groupless(next);
            }
            assert.deepEqual([under(B, 5), under(A, 7)], [[], []]);
        });

    await run('W2 a link is dropped even when this tab cannot record whose it is', { storage: five.storage }, async ({ mount }) => {
        dom.window.Storage.prototype.setItem = function (key, value) {
            if (this === sessionStorage) throw new DOMException('Full', 'QuotaExceededError');
            return setItem.call(this, key, value);
        };
        try {
            await signIn(B);
            await act(() => ctx.setActiveGroup(group(7)));
            await act(() => { clearTokens(); mount(null); otherTab(); });
            await act(() => { setTokens(tokenFor(A)); mount('A'); });
            assert.deepEqual([ctx.group, urlGroup()], [null, null]);
            assert.deepEqual(under(A, 7), []);
        } finally { dom.window.Storage.prototype.setItem = setItem; }
        await signIn(B); // the next write succeeds and replaces the fallback
        assert.equal(sessionStorage.getItem('active_group_uid'), String(B));
    });

    // ── Work that a newer pick has overtaken ──────────────────────────
    for (const kind of ['pick', 'nothing'])
        for (const options of [{}, choices])
            await run(`X  a failed group of the last user does not undo what the next one does (${kind}), autoSelect ${!!options.autoSelect}`, { storage: five.storage, ...options }, async ({ qc }) => {
                const login = ctx;
                await signIn(A);
                assert.equal(ctx.group?.id, 5);
                fixture.groupErrors = { 5: 403 };
                let switched = false;
                onCommit = () => {
                    if (switched || qc.getQueryState(['group', 5, String(A)])?.status !== 'error') return;
                    switched = true;
                    setTokens(tokenFor(B));
                    if (kind === 'pick') login.setActiveGroup(group(7));
                };
                await act(() => qc.invalidateQueries({ queryKey: ['group'] }));
                await flush();
                assert.equal(switched, true, 'control: the switch happened between the commit and its effects');
                if (kind === 'nothing') return groupless(B);
                active(7, B);
                assert.equal(stored(), '7');
            });
    for (const options of [{}, choices])
        for (const replaced of [false, true])
            await run(`Y  a pick while the next user's first page appears keeps its link, ${replaced ? 'new' : 'same'} provider, autoSelect ${!!options.autoSelect}`, { ...five, ...options }, async ({ mount }) => {
                await signOut();
                onLayout = () => {
                    if (getAuthSnapshot().uid !== String(B)) return;
                    onLayout = null;
                    ctx.setActiveGroup(group(7));
                };
                await act(() => { setTokens(tokenFor(B)); if (replaced) mount('B'); });
                assert.equal(onLayout, null, 'control: the pick happened');
                active(7, B);
                assert.equal(stored(), '7');
                assert.deepEqual(under(B, 5), []);
            });

    // ── The standalone Admin app has no group context ─────────────────
    try {
        const root = 'apps/portal/src';
        const files = readdirSync(root, { recursive: true }).filter(name => /\.tsx?$/.test(name));
        assert.ok(files.length > 0, 'control: the app has source files');
        // Comments there mention the name; only code counts.
        const using = files.filter(name => {
            const code = readFileSync(join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '');
            return /\bGroupProvider\b/.test(code);
        });
        assert.deepEqual(using, [], 'the standalone Admin app must not mount GroupProvider');
        passed += 1;
        console.log('ok    source guard: the standalone Admin app never uses GroupProvider');
    } catch (error) {
        failures.push('source guard');
        console.error(`FAIL  source guard\n      ${error.message}`);
    }
} finally {
    await server.close();
}
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
