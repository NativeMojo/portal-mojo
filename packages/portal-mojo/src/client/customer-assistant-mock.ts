// Native customer protocol fixture, isolated from the admin conversation store.
import type { FetchOpts } from './client';
import type { CustomerAssistantBinding, CustomerAssistantConversation } from '../assistant/types';
import { projectPassiveBlocks } from '../assistant/data';

export type MockCustomerAssistantScenario = 'ready' | 'disabled' | 'llm-unavailable' | 'quota' | 'denied' | 'prewrite-refusal' | 'uncertain-known' | 'uncertain-first' | 'foreign-binding' | 'long-output' | 'private-markdown' | 'duplicate-labels';
export function createCustomerAssistantMock() {
    let scenario: MockCustomerAssistantScenario = 'ready';
    let revision = 1;
    let nextId = 40_000;
    const rows = new Map<number, CustomerAssistantConversation>();
    const seeded = new Set<string>();
    // Persistent per-conversation sequence, separate from bounded transcripts.
    // Resetting fixture rows does not recycle existing message identities.
    const messageCounters = new Map<number, number>();
    const nextMessageId = (conversationId: number): string => {
        const next = (messageCounters.get(conversationId) ?? 0) + 1;
        messageCounters.set(conversationId, next);
        return `${conversationId}:${next}`;
    };
    const keyOf = (binding: CustomerAssistantBinding) => JSON.stringify(binding);
    const safeResponse = 'The saved status is healthy. I can explain saved diagnostics and suggest checks. [Read the guide](https://docs.example.test/kiosks).';
    return {
        setScenario(next: MockCustomerAssistantScenario) { scenario = next; },
        changeAuthorizationRevision() { revision += 1; },
        reset() { rows.clear(); seeded.clear(); scenario = 'ready'; revision = 1; },
        handle(path: string, opts: FetchOpts, user: number | null, admitted = true): unknown {
            if (!path.startsWith('/api/assistant/customer')) return undefined;
            const method = opts.method ?? 'GET'; const input = method === 'POST' ? opts.body ?? {} : opts.params ?? {};
            const group = Number(input.group); const profile = input.profile;
            let context: unknown = input.context ?? null;
            try { if (typeof context === 'string') context = JSON.parse(context); } catch { return { status: false, code: 400, error_code: 'invalid_context', data: { request_committed: false } }; }
            const ref = context as { type?: unknown; kiosk?: unknown } | null;
            if (!user || !admitted || scenario === 'denied') return { status: false, code: user ? 403 : 401, error_code: 'customer_denied', data: { request_committed: false } };
            if (profile !== 'kiosk_customer' || !Number.isSafeInteger(group) || group <= 0 || (ref !== null && (typeof ref !== 'object' || Array.isArray(ref) || ref.type !== 'kiosk' || typeof ref.kiosk !== 'number' || !Number.isSafeInteger(ref.kiosk) || ref.kiosk <= 0 || Object.keys(ref).length !== 2))) return { status: false, code: 400, error_code: 'invalid_scope', data: { request_committed: false } };
            // Deliberately opaque: clients must not infer a textual fleet/kiosk format.
            const binding: CustomerAssistantBinding = { profile: 'kiosk_customer', user, group, context_key: btoa(JSON.stringify([revision, ref?.kiosk ?? null, group, user])) };
            const wireBinding = scenario === 'foreign-binding' ? { ...binding, user: user + 1 } : binding;
            const partition = keyOf(binding); const now = Math.floor(Date.now() / 1000);
            if (!seeded.has(partition)) {
                seeded.add(partition);
                for (let index = 0; index < 12; index++) {
                    const id = ++nextId;
                    rows.set(id, { id, title: index === 0 ? 'Saved status' : `Diagnostic question ${index}`, created: now - index * 60, modified: now - index * 60, binding, messages: [{ id: nextMessageId(id), role: 'user', content: 'Explain saved status', created: now, blocks: [] }, { id: nextMessageId(id), role: 'assistant', content: safeResponse, created: now + 1, blocks: [{ type: 'stat', items: [{ label: 'Saved status', value: 'Healthy' }] }] }] });
                }
            }
            if (path.endsWith('/capabilities')) {
                const reason = scenario === 'disabled' ? 'disabled' : scenario === 'llm-unavailable' ? 'llm_unavailable' : scenario === 'quota' ? 'quota_exhausted' : null;
                return { status: true, data: { protocol_version: 1, binding: wireBinding, context: { label: ref ? `Kiosk #${ref.kiosk}` : 'Fleet' }, available: !reason, reason, retry_after: reason === 'quota_exhausted' ? 30 : null, read_only: true, transport: 'rest', context_types: ['kiosk'], features: { history: true, attachments: false, approvals: false }, limits: { message_chars: 2000, history_messages: 20, max_turns: 6 } } };
            }
            const matches = [...rows.values()].filter((row) => keyOf(row.binding) === partition);
            const match = path.match(/^\/api\/assistant\/customer\/conversation\/(\d+)$/);
            if (match) {
                const row = matches.find((entry) => entry.id === Number(match[1]));
                if (!row) return { status: false, code: 404, data: { request_committed: false } };
                if (method === 'DELETE') { rows.delete(row.id); return { status: true, data: { deleted: true, binding } }; }
                return { status: true, data: { ...structuredClone(row), binding: wireBinding } };
            }
            if (path.endsWith('/conversation')) {
                const start = Number(input.start ?? 0); const size = Math.min(100, Number(input.size ?? 10));
                matches.sort((a, b) => Number(b.modified) - Number(a.modified));
                return { status: true, binding: wireBinding, count: matches.length, start, size, data: matches.slice(start, start + size).map(({ messages: _messages, ...row }) => structuredClone(row)) };
            }
            if (path !== '/api/assistant/customer' || method !== 'POST') return { status: false, code: 405 };
            if (scenario === 'prewrite-refusal' || scenario === 'quota') return { status: false, code: 429, error_code: 'rate_limited', data: { binding, request_committed: false, retry_after: 15 } };
            const message = typeof input.message === 'string' ? input.message : '';
            if (!message.trim() || message.length > 2000) return { status: false, code: 400, data: { binding, request_committed: false } };
            let row = input.conversation_id == null ? null : matches.find((entry) => entry.id === input.conversation_id);
            if (input.conversation_id != null && !row) return { status: false, code: 404, data: { request_committed: false } };
            if (!row) { const id = ++nextId; row = { id, title: message.slice(0, 80), created: now, modified: now, binding, messages: [] }; rows.set(id, row); }
            row.messages.push({ id: nextMessageId(row.id), role: 'user', content: message, created: now, blocks: [] });
            row.modified = now + 1;
            const response = scenario === 'private-markdown' ? `private-customer-canary **nested ![tracker alt](https://tracker.example.test/private-customer-canary)**

> ![quoted alt](https://tracker.example.test/quote)

- *![list alt](https://tracker.example.test/list)*

| Evidence |
| --- |
| ![table alt](https://tracker.example.test/table) |

[Read the guide](https://docs.example.test/kiosks)` : scenario === 'long-output' ? Array.from({ length: 20 }, () => safeResponse).join(`

`) : safeResponse;
            const duplicateLabel = 'private-passive-label-canary';
            const blocks = projectPassiveBlocks(scenario === 'duplicate-labels' ? [
                { type: 'table', columns: [duplicateLabel, duplicateLabel], rows: [[1, 2]] },
                { type: 'chart', chart_type: 'bar', labels: [duplicateLabel, duplicateLabel], series: [{ name: duplicateLabel, values: [1, 2] }, { name: duplicateLabel, values: [3, 4] }] },
                { type: 'stat', items: [{ label: duplicateLabel, value: 1 }, { label: duplicateLabel, value: 2 }] },
                { type: 'list', items: [{ label: duplicateLabel, value: 1 }, { label: duplicateLabel, value: 2 }] },
            ] : [{ type: 'stat', items: [{ label: 'Saved status', value: 'Healthy' }] }, { type: 'action', actions: [{ label: 'Forbidden', value: 'no' }] }, { type: 'file', url: 'https://tracker.example.test/no' }]);
            const step = { id: nextMessageId(row.id), role: 'assistant' as const, content: response, created: now + 1, blocks };
            row.messages.push(step); row.messages = row.messages.slice(-20);
            if (scenario === 'uncertain-known' || scenario === 'uncertain-first') return { status: false, code: 503, error_code: 'provider_timeout', data: { binding, request_committed: true, ...(scenario === 'uncertain-known' ? { conversation_id: row.id } : {}) } };
            return { status: true, data: { binding: wireBinding, context: { label: ref ? `Kiosk #${ref.kiosk}` : 'Fleet' }, response, conversation_id: row.id, blocks, response_repeats_step: true, step_message_id: step.id, duration_ms: 250, tool_calls_made: 1 } };
        },
    };
}
