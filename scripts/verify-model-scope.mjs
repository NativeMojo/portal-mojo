// verify-model-scope — model record calls send no scope and are never blocked for lacking one (#5923).
//
// On a REST record route (`<endpoint>/<id>`) django-mojo binds the request to
// the ROW's own group, whatever the caller sends. A `group` key sent there is
// also saved as the row's `group` field. So the model layer and mojoAction
// declare their record calls `unscoped: true` and send no scope key. This
// script mounts the real defineModel hooks against the real mock and reads
// what reached the transport.
//
// Method notes:
//   - The mock's own request history keeps no bodies. A Vite transform points
//     client.ts's `import('./mock')` at a module that re-exports the real mock
//     and wraps mockFetch to record {method, path, params, body}.
//   - '/api/user' is registered REQUIRED. On code that does not declare record
//     calls unscoped, cases A-E reject at the assertScoped tripwire and nothing
//     reaches the recorder.
//   - A collection create is NOT a record call: on a registered family it
//     sends the active group, unless the caller's `changes` carry the key
//     (cases D and G-L). An added group never leaves under another user's
//     session, and a retry keeps the first group (cases M-O).
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost' });
for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const MOCK = '/packages/portal-mojo/src/client/mock.ts';
// `gate` holds a request in preRequest; `answer` runs once it is recorded, before the mock replies.
const fixture = globalThis.__modelScope = { calls: [], gate: null, answer: null };
const recorder = `export * from '${MOCK}'; import { mockFetch as real } from '${MOCK}';
export const mockFetch = async (path, opts) => { globalThis.__modelScope.calls.push({ method: opts.method ?? 'GET', path, params: opts.params, body: opts.body }); await globalThis.__modelScope.answer?.(); return real(path, opts); };`;
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, plugins: [{
    name: 'model-scope-recorder', enforce: 'pre',
    resolveId: id => id === '/__model_scope_mock.ts' ? id : null,
    load: id => id === '/__model_scope_mock.ts' ? recorder : null,
    transform(source, id) {
        if (id.endsWith('/client/client.ts')) return source.replaceAll("import('./mock')", "import('/__model_scope_mock.ts')");
    },
}] });
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
const root = createRoot(document.getElementById('root'));

/** The one recorded request to `path` with `method`; the log is cleared before each case. */
const sent = (method, path) => {
    const hits = fixture.calls.filter(call => call.method === method && call.path === path);
    assert.equal(hits.length, 1, `exactly one ${method} ${path} must reach the transport (saw ${hits.length})`);
    return hits[0];
};
const noScope = (call, what) => {
    assert.equal('group' in (call.params ?? {}), false, `${what}: params must carry no 'group'`);
    assert.equal('group' in (call.body ?? {}), false, `${what}: body must carry no 'group'`);
};

try {
    const client = await server.ssrLoadModule('/packages/portal-mojo/src/client/client.ts');
    const mock = await server.ssrLoadModule(MOCK);
    const { registerEndpointScope, resetEndpointScopes } = await server.ssrLoadModule('/packages/portal-mojo/src/client/endpoint-scope.ts');
    const { setActiveGroupSignal } = await server.ssrLoadModule('/packages/portal-mojo/src/client/active-group.ts');
    const { GroupContext } = await server.ssrLoadModule('/packages/portal-mojo/src/client/group-context.ts');
    const { defineModel } = await server.ssrLoadModule('/packages/portal-mojo/src/client/model.ts');
    const { useSaveModel } = await server.ssrLoadModule('/packages/portal-mojo/src/client/hooks.ts');
    const { mojoAction } = await server.ssrLoadModule('/packages/portal-mojo/src/client/action-result.ts');

    // Auth hooks installed directly with a mock-minted token (the
    // verify-endpoint-scoping pattern — no JWT refresh machinery).
    const loginBody = await mock.mockFetch('/api/login', {
        method: 'POST', body: { username: 'groups.manager@nativemojo.com', password: 'mojo' },
    });
    const token = loginBody?.data?.access_token;
    assert.equal(typeof token, 'string', 'mock login must mint an access token');
    client.installAuthHooks({ async preRequest() { await fixture.gate?.(); }, authHeader: () => `Bearer ${token}` });
    const directory = await mock.mockFetch('/api/user', { headers: { Authorization: `Bearer ${token}` }, params: { size: 100 } });
    const target = directory.data.find(row => row.is_active && row.id !== 13);
    const other = directory.data.find(row => row.id !== target?.id && row.id !== 13);
    assert(target && other, 'mock seeds must include two target users');

    resetEndpointScopes();
    registerEndpointScope('/api/user', { key: 'group' });
    const M = defineModel({ name: 'user', endpoint: '/api/user', actions: { disable: {}, reactivate: {} } });

    let probe = null;
    const Probe = ({ oneId }) => {
        probe = { disable: M.useAction('disable'), reactivate: M.useAction('reactivate'), save: M.useSave(), remove: M.useDelete(), one: M.useOne(oneId), genericSave: useSaveModel('/api/user') };
        return null;
    };
    // A group is active in the React context throughout: record calls must
    // stay unscoped even so.
    const group = { group: { id: 4, name: 'G', kind: 'org' }, member: null, loading: false, setActiveGroup() {}, clearActiveGroup() {} };
    // A null `value` is what useContext reads with no provider at all.
    const render = (oneId, value = group) => React.act(async () => root.render(React.createElement(QueryClientProvider, { client: qc },
        React.createElement(GroupContext.Provider, { value }, React.createElement(Probe, { oneId })))));
    const settle = () => React.act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    // A mutation's observers are notified a tick after it settles; keep that inside act.
    const run = fn => React.act(async () => { const out = await fn(); await new Promise(resolve => setTimeout(resolve, 0)); return out; });
    await render(null);
    const path = `/api/user/${target.id}`;

    // ── A. Action: the body is exactly {[key]: payload} ──
    fixture.calls.length = 0;
    const outcome = await run(() => probe.disable.mutateAsync({ id: target.id, payload: { reason: 'admin' } }));
    assert.equal(outcome.row.is_active, false, 'A: the action must succeed on a required family');
    let call = sent('POST', path);
    assert.deepEqual(call.body, { disable: { reason: 'admin' } }, 'A: the action body must be exactly {[key]: payload}');
    noScope(call, 'A: useAction');
    await run(() => probe.reactivate.mutateAsync({ id: target.id }));

    // ── B. Update: the body is exactly the caller's changes ──
    fixture.calls.length = 0;
    await run(() => probe.save.mutateAsync({ id: target.id, changes: { display_name: 'x' } }));
    call = sent('POST', path);
    assert.deepEqual(call.body, { display_name: 'x' }, 'B: an update must send exactly the caller\'s changes');
    noScope(call, 'B: useSave with an id');

    // ── C. Get: useOne and fetchOne ──
    fixture.calls.length = 0;
    await render(target.id);
    // The mock answers after its own latency: wait for the query, not a fixed time.
    for (let tries = 0; probe.one.isFetching && tries < 100; tries += 1) await settle();
    assert.equal(probe.one.error, null, `C: useOne must not be blocked (${probe.one.error?.message})`);
    assert.equal(probe.one.data?.id, target.id, 'C: useOne must resolve the record');
    noScope(sent('GET', path), 'C: useOne');
    const fetched = await M.fetchOne(qc, other.id);
    assert.equal(fetched.id, other.id, 'C: fetchOne must resolve the record');
    noScope(sent('GET', `/api/user/${other.id}`), 'C: fetchOne');
    await render(null);

    // ── D. Delete — and the collection create that feeds it is unchanged ──
    fixture.calls.length = 0;
    const changes = { username: 'scope.probe', email: 'scope.probe@nativemojo.com', group: 4 };
    const created = await run(() => probe.save.mutateAsync({ id: null, changes }));
    assert.deepEqual(sent('POST', '/api/user').body, changes, 'D: the caller\'s group is kept');
    await run(() => probe.remove.mutateAsync({ id: created.id }));
    noScope(sent('DELETE', `/api/user/${created.id}`), 'D: useDelete');

    // ── E. Update through the generic useSaveModel hook ──
    fixture.calls.length = 0;
    await run(() => probe.genericSave.mutateAsync({ id: target.id, changes: { display_name: 'y' } }));
    call = sent('POST', path);
    assert.deepEqual(call.body, { display_name: 'y' }, 'E: a generic update must send exactly the caller\'s changes');
    noScope(call, 'E: useSaveModel with an id');

    // ── F. mojoAction: no injection, with a group active in the signal ──
    setActiveGroupSignal(4, '1');
    fixture.calls.length = 0;
    const disabled = await mojoAction('/api/user', target.id, 'disable', { reason: 'admin' });
    assert.equal(disabled.ok, true, 'F: mojoAction must succeed on a required family');
    call = sent('POST', path);
    assert.deepEqual(call.body, { disable: { reason: 'admin' } }, 'F: mojoAction must send exactly {[action]: payload} — a sent group is saved as the row\'s group field');
    noScope(call, 'F: mojoAction');
    await mojoAction('/api/user', target.id, 'reactivate');

    // ── G-L. What a collection create sends ──
    setActiveGroupSignal(null, null);
    // An added group needs a signed-in owner: user 1 from here on.
    const { setTokens, clearTokens, setFreshAuthHandler } = await server.ssrLoadModule('/packages/portal-mojo/src/client/auth.ts');
    const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const signIn = uid => setTokens(`${b64({ alg: 'none' })}.${b64({ uid, exp: Math.floor(Date.now() / 1000) + 3600 })}.x`);
    await run(() => signIn(1));
    let serial = 0;
    const fields = () => { serial += 1; return { username: `create.${serial}`, email: `create.${serial}@nativemojo.com` }; };
    const create = async (hook, sentChanges) => {
        fixture.calls.length = 0;
        await run(() => probe[hook].mutateAsync({ id: null, changes: sentChanges }));
        return sent('POST', '/api/user').body;
    };
    const inGroup = id => ({ ...group, group: id == null ? null : { id, name: `G${id}`, kind: 'org' } });

    for (const [letter, hook] of [['G', 'save'], ['I', 'genericSave']]) {
        let mine = fields();
        await render(null, inGroup(4));
        const untouched = { ...mine };
        assert.deepEqual(await create(hook, mine), { group: 4, ...mine }, `${letter}: ${hook} create must carry the active group`);
        assert.deepEqual(mine, untouched, `${letter}: the caller's object must not be changed`);
        await render(null, inGroup(9));
        mine = fields();
        assert.deepEqual(await create(hook, mine), { group: 9, ...mine }, `${letter}: after a switch the next create must carry the new group`);

        // H. The caller's key wins, null included.
        for (const chosen of [7, null]) {
            mine = { ...fields(), group: chosen };
            assert.deepEqual(await create(hook, mine), mine, `H: ${hook} must keep the caller's group ${chosen}`);
        }

        // J. A null context group means none, even with another group in the signal.
        setActiveGroupSignal(4, '1');
        await render(null, inGroup(null));
        fixture.calls.length = 0;
        await run(() => assert.rejects(probe[hook].mutateAsync({ id: null, changes: fields() }), /scope-registered/, `J: ${hook} on a required family must be stopped in development`));
        assert.equal(fixture.calls.length, 0, 'J: a stopped create must not reach the transport');
        registerEndpointScope('/api/user', { required: false });
        mine = fields();
        assert.deepEqual(await create(hook, mine), mine, `J: ${hook} on a system-wide page must send no group`);

        // K. No provider: the signal is used, under the registered key and format.
        await render(null, null);
        mine = fields();
        assert.deepEqual(await create(hook, mine), { group: 4, ...mine }, `K: ${hook} without a provider must carry the signal's group`);
        registerEndpointScope('/api/user', { key: 'account', format: id => `group-${id}` });
        mine = fields();
        assert.deepEqual(await create(hook, mine), { account: 'group-4', ...mine }, `K: ${hook} must use the registered key and format`);

        // L. Unregistered: exactly the caller's changes.
        resetEndpointScopes();
        await render(null, inGroup(4));
        mine = fields();
        assert.deepEqual(await create(hook, mine), mine, `L: ${hook} on an unregistered endpoint must send only the changes`);
        registerEndpointScope('/api/user', { key: 'group' });
        setActiveGroupSignal(null, null);
    }

    // ── M-O. When the group is read, and whose it is ──
    const { useAuthSnapshot } = await server.ssrLoadModule('/packages/portal-mojo/src/client/me.ts');
    // User 1 is in group 4 and user 2 in group 9. Like GroupProvider, both
    // pages follow the signed-in user: one by context, one by the signal alone.
    const groupOf = { 1: 4, 2: 9 };
    const ContextPage = ({ children }) => React.createElement(GroupContext.Provider, { value: inGroup(groupOf[useAuthSnapshot().uid]) }, children);
    const SignalPage = ({ children }) => {
        const { uid } = useAuthSnapshot();
        React.useLayoutEffect(() => { setActiveGroupSignal(groupOf[uid] ?? null, uid); }, [uid]);
        return children;
    };
    const open = async (Page, uid) => {
        await React.act(async () => root.render(null));
        fixture.calls.length = 0;
        await React.act(async () => {
            if (uid == null) clearTokens(); else signIn(uid);
            root.render(React.createElement(QueryClientProvider, { client: qc }, React.createElement(Page, null, React.createElement(Probe, { oneId: null }))));
        });
    };
    const groupsSent = () => fixture.calls.filter(({ method, path: to }) => method === 'POST' && to === '/api/user').map(({ body }) => body.group);
    const accountChanged = { name: 'AbortError', message: 'Account changed' };
    /** A point the request waits at: `reached` resolves there, `release` lets it go on. */
    const hold = () => {
        const reached = Promise.withResolvers(), released = Promise.withResolvers();
        return { wait: () => { reached.resolve(); return released.promise; }, reached: reached.promise, release: released.resolve };
    };
    const challengeFirst = before => {
        let answered = false;
        return async () => {
            if (answered) return;
            answered = true;
            await before?.();
            throw new client.MojoError('reauth_required', 440);
        };
    };

    for (const hook of ['save', 'genericSave']) {
        // M. No provider: the signal when the create starts. Nothing re-renders the hook.
        registerEndpointScope('/api/user', { required: false });
        await run(() => signIn(1));
        setActiveGroupSignal(4, '1');
        await render(null, null);
        setActiveGroupSignal(9, '1');
        assert.equal((await create(hook, fields())).group, 9, `M: ${hook} must carry the signal's group after a switch`);
        setActiveGroupSignal(null, '1');
        let mine = fields();
        assert.deepEqual(await create(hook, mine), mine, `M: ${hook} must send no group once the signal is cleared`);
        // Signed out, even a group without an owner is not sent.
        await run(() => clearTokens());
        setActiveGroupSignal(4, null);
        fixture.calls.length = 0;
        await run(() => assert.rejects(probe[hook].mutateAsync({ id: null, changes: fields() }), { name: 'AbortError', message: 'Account changed' }, `M: ${hook} must not add a group while signed out`));
        assert.equal(fixture.calls.length, 0, `M: ${hook} must send nothing while signed out`);
        setActiveGroupSignal(null, null);
        registerEndpointScope('/api/user', { key: 'group' });

        for (const [source, Page] of [['context', ContextPage], ['signal', SignalPage]]) {
            const label = `${hook}, group from the ${source}`;
            // N. Another user signs in while the request waits in preRequest.
            await open(Page, 1);
            const held = hold();
            fixture.gate = held.wait;
            await run(async () => {
                const result = assert.rejects(probe[hook].mutateAsync({ id: null, changes: fields() }), accountChanged, `N: ${label}: a waiting create must stop when the user changes`);
                await held.reached;
                signIn(2);
                held.release();
                await result;
            });
            fixture.gate = null;
            assert.deepEqual(groupsSent(), [], `N: ${label}: nothing must be sent for the last user`);
            await create(hook, fields());
            assert.deepEqual(groupsSent(), [9], `N: ${label}: the new user's own create carries their group`);

            // A callback kept from the last user's page, after that page is gone.
            await open(Page, 1);
            const kept = probe[hook];
            await open(Page, 2);
            await run(() => assert.rejects(kept.mutateAsync({ id: null, changes: fields() }), accountChanged, `N: ${label}: a kept callback must stop`));
            assert.deepEqual(groupsSent(), [], `N: ${label}: a kept callback must send nothing`);

            // The same callback, but its own user is back before the request leaves.
            const away = hold();
            fixture.gate = away.wait;
            await run(async () => {
                const result = assert.rejects(kept.mutateAsync({ id: null, changes: fields() }), accountChanged, `N: ${label}: a create started under another user must stop even if its own user returns`);
                result.catch(() => {});
                await away.reached;
                signIn(1);
                away.release();
                await result;
            });
            fixture.gate = null;
            assert.deepEqual(groupsSent(), [], `N: ${label}: another user's group must not go out for the returning user`);

            // Its own user returns right after the call. The create starts as them,
            // while the signal still holds user 2's group: it has not followed yet.
            await open(Page, 2);
            await run(async () => {
                const result = kept.mutateAsync({ id: null, changes: fields() });
                signIn(1);
                await (source === 'context' ? result : assert.rejects(result, accountChanged, `N: ${label}: a create must not start with another user's group`));
            });
            assert.deepEqual(groupsSent(), source === 'context' ? [4] : [], `N: ${label}: a returning user's create must not carry the last user's group`);

            // A callback from a signed-out page, and the user signs out right after the call.
            if (source === 'signal') {
                await open(Page, null);
                const anonymous = probe[hook];
                await open(Page, 2);
                await run(async () => {
                    const result = assert.rejects(anonymous.mutateAsync({ id: null, changes: fields() }), accountChanged, `N: ${label}: a create needs a signed-in user for an added group`);
                    clearTokens();
                    await result;
                });
                assert.deepEqual(groupsSent(), [], `N: ${label}: no group may leave after a sign-out`);
            }

            // The user signs out while their own create waits.
            await open(Page, 1);
            const leaving = hold();
            fixture.gate = leaving.wait;
            await run(async () => {
                const result = assert.rejects(probe[hook].mutateAsync({ id: null, changes: fields() }), accountChanged, `N: ${label}: a waiting create must stop at sign-out`);
                await leaving.reached;
                clearTokens();
                leaving.release();
                await result;
            });
            fixture.gate = null;
            assert.deepEqual(groupsSent(), [], `N: ${label}: nothing must be sent after a sign-out`);

            // TanStack starts a mutation a little later, with the newest render: this is user 2's create.
            await open(Page, 1);
            await run(() => {
                signIn(2);
                return probe[hook].mutateAsync({ id: null, changes: fields() });
            });
            assert.deepEqual(groupsSent(), [9], `N: ${label}: a create in the same tick as the sign-in must not carry the last user's group`);
        }

        // With nothing added there is nothing to protect: the create goes out as before.
        for (const [what, extra, registered] of [['their own group', { group: 7 }, true], ['an unregistered endpoint', {}, false]]) {
            await open(ContextPage, 1);
            if (!registered) resetEndpointScopes();
            const kept = probe[hook];
            await open(ContextPage, 2);
            mine = { ...fields(), ...extra };
            await run(() => kept.mutateAsync({ id: null, changes: mine }));
            assert.deepEqual(sent('POST', '/api/user').body, mine, `N: ${hook} with ${what} is sent unchanged`);
            registerEndpointScope('/api/user', { key: 'group' });
        }

        // An own `undefined` key is the caller's: no group is added, and JSON drops the key.
        await open(ContextPage, 1);
        mine = fields();
        assert.deepEqual(JSON.parse(JSON.stringify(await create(hook, { ...mine, group: undefined }))), mine, `N: ${hook} must not replace the caller's undefined`);
    }

    // O. The fresh-auth retry (useSave only).
    for (const [source, Page] of [['context', ContextPage], ['signal', SignalPage]]) {
        await open(Page, 1);
        const held = hold();
        fixture.answer = challengeFirst(held.wait);
        setFreshAuthHandler(async () => true);
        await run(async () => {
            const result = assert.rejects(probe.save.mutateAsync({ id: null, changes: fields() }), accountChanged, `O: ${source}: the retry must stop when the user changed`);
            await held.reached;
            signIn(2);
            held.release();
            await result;
        });
        assert.deepEqual(groupsSent(), [4], `O: ${source}: the retry must not go out under the new user`);
    }
    await render(null, null);
    await run(() => signIn(1));
    setActiveGroupSignal(4, '1');
    fixture.calls.length = 0;
    fixture.answer = challengeFirst();
    // The group changes between the 440 and the retry.
    setFreshAuthHandler(async () => { setActiveGroupSignal(9, '1'); return true; });
    await run(() => probe.save.mutateAsync({ id: null, changes: fields() }));
    const [first, retry, ...more] = fixture.calls.filter(({ method }) => method === 'POST').map(({ body }) => body);
    assert.equal(first.group, 4, 'O: the first request carries the group at the start');
    assert.deepEqual([retry, more], [first, []], 'O: one retry, with the first group');
    fixture.answer = null;
    setFreshAuthHandler(null);
    setActiveGroupSignal(null, null);
    await run(() => clearTokens());

    console.log('Model scope: action, update (useSave and useSaveModel), get, delete and mojoAction send no group on record routes and pass a required family; a create on a registered family sends the active group unless the caller passes one, and on any other endpoint only the caller\'s changes; an added group never leaves under another user, and a retry keeps the first group.');
} finally {
    await React.act(async () => root.unmount());
    qc.clear();
    await server.close();
    dom.window.close();
    delete globalThis.__modelScope;
}
