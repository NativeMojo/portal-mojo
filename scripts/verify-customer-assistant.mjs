import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import ts from 'typescript';
import { resolve, dirname } from 'node:path';

const f = globalThis.__customerProtocol = { call: null };
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, plugins: [{
    name: 'customer-protocol-wire', enforce: 'pre',
    resolveId: (id) => id === '/__customerProtocolClient.ts' ? id : null,
    load: (id) => id === '/__customerProtocolClient.ts' ? 'export const mojoCall=(...args)=>globalThis.__customerProtocol.call(...args);' : null,
    transform(source, id) { if (id.endsWith('/assistant/api.ts')) return source.replace("from '../client/client'", "from '/__customerProtocolClient.ts'"); },
}] });
try {
    const api = await server.ssrLoadModule('/packages/portal-mojo/src/assistant/api.ts');
    const data = await server.ssrLoadModule('/packages/portal-mojo/src/assistant/data.ts');
    const { MojoError } = await server.ssrLoadModule('/packages/portal-mojo/src/client/errors.ts');
    const { createCustomerAssistantMock } = await server.ssrLoadModule('/packages/portal-mojo/src/client/customer-assistant-mock.ts');
    const mock = createCustomerAssistantMock();
    const calls = [];
    f.call = async (path, opts) => {
        opts.beforeSend?.();
        if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        calls.push({ path, opts });
        const result = mock.handle(path, opts, 7);
        if (result.status === false) throw new MojoError('private-provider-exception-canary', result.code, result.error_code, result.data);
        return result;
    };
    const scope = api.customerAssistantScope(7, 'kiosk_customer', 45, { kiosk: 123, type: 'kiosk' });
    assert.deepEqual(scope, { ownerId: 7, profile: 'kiosk_customer', groupId: 45, context: { type: 'kiosk', kiosk: 123 } });
    for (const args of [[null, 'kiosk_customer', 45], [7, '', 45], [7, 'kiosk_customer', 0], [7, 'kiosk_customer', 45, { type: 'kiosk', kiosk: '123' }], [7, 'kiosk_customer', 45, { type: 'kiosk', kiosk: 123, authorization: 'forged' }]]) assert.equal(api.customerAssistantScope(...args), null);
    const controller = new AbortController(); let checks = 0;
    const request = { signal: controller.signal, beforeSend() { checks++; } };
    const capabilities = await api.getCustomerAssistantCapabilities(scope, request);
    const binding = capabilities.binding;
    assert.equal(capabilities.limits.message_chars, 2000, 'adaptive server ceiling is retained');
    assert(!binding.context_key.includes('kiosk'), 'fixture deliberately supplies an opaque binding');
    const first = await api.listCustomerAssistantHistory(scope, binding, request, 0, 10);
    const second = await api.listCustomerAssistantHistory(scope, binding, request, 10, 10);
    assert.equal(first.count, 12); assert.equal(first.data.length, 10); assert.equal(second.data.length, 2);
    assert.equal(calls.at(-1).opts.params.start, 10); assert.equal(calls.at(-1).opts.params.size, 10);
    assert.equal(calls.at(-1).opts.params.group, 45); assert.equal(calls.at(-1).opts.params.profile, 'kiosk_customer');
    assert.equal(calls.at(-1).opts.params.context, '{"type":"kiosk","kiosk":123}');
    const transcript = await api.getCustomerAssistantConversation(scope, binding, first.data[0].id, request, capabilities.limits.history_messages);
    assert.equal(transcript.messages.length, 2);
    const reply = await api.sendCustomerAssistantMessage(scope, binding, 'Explain saved status', null, request, capabilities.limits.message_chars);
    assert.equal(reply.response_repeats_step, true); assert(reply.step_message_id);
    assert.deepEqual(reply.blocks.map((block) => block.type), ['stat']);
    assert.equal(calls.at(-1).opts.body.ownerId, undefined); assert.equal(calls.at(-1).opts.body.context_key, undefined);
    assert.equal(calls.at(-1).opts.signal, controller.signal); assert(checks >= 5);

    // Persisted message identity cannot depend on the bounded history window.
    let continued = await api.getCustomerAssistantConversation(scope, binding, reply.conversation_id, request, capabilities.limits.history_messages);
    const seenMessages = new Set(continued.messages.map((message) => message.id));
    for (let turn = 0; turn < 14; turn++) {
        await api.sendCustomerAssistantMessage(scope, binding, `Continuation ${turn}`, reply.conversation_id, request, capabilities.limits.message_chars);
        continued = await api.getCustomerAssistantConversation(scope, binding, reply.conversation_id, request, capabilities.limits.history_messages);
        assert.equal(new Set(continued.messages.map((message) => message.id)).size, continued.messages.length);
        const added = continued.messages.filter((message) => !seenMessages.has(message.id));
        assert.equal(added.length, 2, 'every turn retains two new persistent message IDs after truncation');
        for (const message of added) seenMessages.add(message.id);
    }
    assert.equal(continued.messages.length, capabilities.limits.history_messages);
    assert.equal(seenMessages.size, 30, 'bounded history never recycles earlier message identities');
    mock.setScenario('long-output');
    const longReply = await api.sendCustomerAssistantMessage(scope, binding, 'Long output', reply.conversation_id, request, capabilities.limits.message_chars);
    assert.equal(longReply.response.split('\n\n').length, 20, 'long output has real paragraph separators');
    mock.setScenario('ready');

    // Positive projection copies bounded presentation fields only.
    assert.deepEqual(data.projectPassiveBlocks([
        { type: 'alert', level: 'info', message: 'Safe', action: 'hidden-private-action' },
        ...['action', 'file', 'attachment', 'context', 'progress', 'video', 'unknown'].map((type) => ({ type, url: 'private-url-canary', data: 'private-data' })),
    ]), [{ type: 'alert', level: 'info', title: undefined, message: 'Safe' }]);
    for (const mutation of [
        (body) => ({ ...body, data: { rows: body.data } }),
        (body) => ({ ...body, count: undefined }),
        (body) => ({ ...body, start: 1 }),
        (body) => ({ ...body, binding: { ...body.binding, user: 8 } }),
        (body) => ({ ...body, data: body.data.map((row, index) => index ? row : { ...row, binding: { ...binding, context_key: 'different-rights-revision' } }) }),
    ]) {
        const original = f.call; f.call = async (...args) => mutation(await original(...args));
        await assert.rejects(() => api.listCustomerAssistantHistory(scope, binding, request), api.CustomerAssistantProtocolError);
        f.call = original;
    }
    for (const property of ['user', 'group', 'profile', 'context_key']) {
        const forged = { ...binding, [property]: property === 'user' || property === 'group' ? 999 : 'foreign' };
        assert.throws(() => api.customerBinding(forged, scope, binding), api.CustomerAssistantProtocolError);
    }
    mock.changeAuthorizationRevision();
    await assert.rejects(() => api.listCustomerAssistantHistory(scope, binding, request), api.CustomerAssistantProtocolError);
    const changed = await api.getCustomerAssistantCapabilities(scope, request);
    assert.notEqual(changed.binding.context_key, binding.context_key);

    // Metadata lives in body.data. Status alone never proves a pre-write refusal.
    for (const status of [429, 503, 0]) for (const committed of [true, undefined, false]) {
        const cause = new MojoError('never render this private provider text', status, 'provider_timeout', { binding, ...(committed !== undefined ? { request_committed: committed } : {}), conversation_id: 123, retry_after: 7 });
        const failure = api.customerAssistantFailure(cause, scope, binding, true);
        assert.equal(failure.uncertain, committed !== false); assert.equal(failure.conversationId, 123); assert.equal(failure.retryAfter, 7);
        assert(!failure.message.includes('private'));
    }
    assert.equal(api.customerAssistantFailure(new Error('network private'), scope, binding, true).uncertain, true);
    assert.equal(api.customerAssistantFailure(new Error('auth preflight'), scope, binding, false).uncertain, false);
    assert.equal(api.customerAssistantFailure(new MojoError('failed', 503, undefined, { conversation_id: 123 }), scope, binding, true).conversationId, null);
    assert.throws(() => api.customerAssistantFailure(new MojoError('failed', 503, undefined, { binding: { ...binding, user: 8 }, request_committed: false }), scope, binding, true), api.CustomerAssistantProtocolError);

    // Static import closure of both public customer entries cannot pull admin/upload/action controls.
    // Dynamic client/mock is the existing transport fixture; the customer panel itself is inspected too.
    const visited = new Set();
    async function visit(file) {
        file = resolve(file); if (visited.has(file)) return; visited.add(file);
        assert.doesNotMatch(file, /\/admin\/|\/upload(?:\.ts|\/)|AttachmentQueue|UploadQueue|action-result/);
        const source = await readFile(file, 'utf8');
        if (file.includes('/assistant/')) assert.doesNotMatch(source, /console\.|localStorage|sessionStorage|useQuery\(|useMutation\(|WebSocket|EventSource|data\.rows/);
        const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
        for (const node of ast.statements) {
            if ((!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier) || node.importClause?.isTypeOnly || (ts.isExportDeclaration(node) && node.isTypeOnly)) continue;
            const specifier = node.moduleSpecifier.text; if (!specifier.startsWith('.')) continue;
            // Mixed type/value imports with only type entries have no runtime graph.
            if (node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings) && !node.importClause.name && node.importClause.namedBindings.elements.every((entry) => entry.isTypeOnly)) continue;
            const path = resolve(dirname(file), specifier);
            const resolved = ts.resolveModuleName(specifier, file, { moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext }, ts.sys).resolvedModule?.resolvedFileName;
            if (resolved) await visit(resolved); else assert.fail(`Unresolved customer dependency ${path}`);
        }
    }
    for (const path of ['packages/portal-mojo/src/assistant/index.ts', 'packages/portal-mojo/src/assistant/launcher.ts', 'packages/portal-mojo/src/assistant/CustomerAssistantPanel.tsx']) await visit(path);
    const launcherSource = await readFile('packages/portal-mojo/src/assistant/CustomerAssistantLauncher.tsx', 'utf8');
    assert.match(launcherSource, /lazy\(\(\) => import\('\.\/CustomerAssistantPanel'\)/);
    const manifest = JSON.parse(await readFile('packages/portal-mojo/package.json', 'utf8'));
    assert.equal(manifest.exports['./assistant'], './src/assistant/index.ts'); assert.equal(manifest.exports['./assistant/launcher'], './src/assistant/launcher.ts');
    console.log('Customer Assistant native protocol, positive projection, failure metadata and import boundaries verified');
} finally { await server.close(); delete globalThis.__customerProtocol; }
