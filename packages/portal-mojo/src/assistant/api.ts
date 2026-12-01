import { mojoCall } from '../client/client';
import { MojoError } from '../client/errors';
import { projectPassiveBlocks } from './data';
import type { AssistantMessage, CustomerAssistantBinding, CustomerAssistantCapabilities, CustomerAssistantContext, CustomerAssistantConversation, CustomerAssistantHistory, CustomerAssistantReply, CustomerAssistantScope } from './types';

const ENDPOINT = '/api/assistant/customer';
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const offset = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const timestamp = (value: unknown): number | string => typeof value === 'string' ? value.slice(0, 100) : typeof value === 'number' && Number.isFinite(value) ? value : 0;
const text = (value: unknown, limit: number): string => typeof value === 'string' ? value.slice(0, limit) : '';

export class CustomerAssistantProtocolError extends Error {
    constructor() { super('Assistant access changed. Check availability to continue.'); this.name = 'CustomerAssistantProtocolError'; }
}
const invalid = (): never => { throw new CustomerAssistantProtocolError(); };

/** Canonical local reference only. The server alone supplies the opaque context_key. */
export function customerAssistantScope(ownerId: unknown, profile: unknown, groupId: unknown, context: unknown = null): CustomerAssistantScope | null {
    if (!positive(ownerId) || !positive(groupId) || typeof profile !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/.test(profile)) return null;
    let reference: CustomerAssistantContext = null;
    if (context != null) {
        const raw = object(context);
        if (!raw || raw.type !== 'kiosk' || !positive(raw.kiosk) || Object.keys(raw).length !== 2) return null;
        reference = { type: 'kiosk', kiosk: raw.kiosk };
    }
    return { ownerId, profile, groupId, context: reference };
}

export function sameCustomerBinding(a: CustomerAssistantBinding, b: CustomerAssistantBinding): boolean {
    return a.user === b.user && a.profile === b.profile && a.group === b.group && a.context_key === b.context_key;
}
export function customerBinding(value: unknown, scope: CustomerAssistantScope, expected?: CustomerAssistantBinding): CustomerAssistantBinding {
    const raw = object(value);
    if (!raw || raw.user !== scope.ownerId || raw.profile !== scope.profile || raw.group !== scope.groupId || typeof raw.context_key !== 'string' || !raw.context_key || raw.context_key.length > 2048) return invalid();
    const binding: CustomerAssistantBinding = { user: scope.ownerId, profile: scope.profile, group: scope.groupId, context_key: raw.context_key };
    if (expected && !sameCustomerBinding(binding, expected)) return invalid();
    return binding;
}
export interface CustomerAssistantRequest {
    signal: AbortSignal;
    /** Checks the live owner/session/scope immediately before native dispatch. */
    beforeSend(): void;
}
function params(scope: CustomerAssistantScope) { return { profile: scope.profile, group: scope.groupId, context: JSON.stringify(scope.context) }; }

export async function getCustomerAssistantCapabilities(scope: CustomerAssistantScope, request: CustomerAssistantRequest): Promise<CustomerAssistantCapabilities> {
    const body = await mojoCall(`${ENDPOINT}/capabilities`, { ...request, params: params(scope) });
    const raw = object(body.data); const features = object(raw?.features); const limits = object(raw?.limits);
    if (!raw || raw.protocol_version !== 1 || raw.read_only !== true || raw.transport !== 'rest' || typeof raw.available !== 'boolean'
        || !features || features.history !== true || features.attachments !== false || features.approvals !== false
        || !Array.isArray(raw.context_types) || !raw.context_types.includes('kiosk')
        || !limits || !positive(limits.message_chars) || limits.message_chars > 8000 || !positive(limits.history_messages) || limits.history_messages > 40 || !positive(limits.max_turns) || limits.max_turns > 8
        || !(raw.reason === null || ['disabled', 'llm_unavailable', 'quota_exhausted', 'rate_limited'].includes(String(raw.reason)))
        || (raw.available && raw.reason !== null) || (!raw.available && raw.reason === null)
        || !(raw.retry_after == null || (typeof raw.retry_after === 'number' && Number.isFinite(raw.retry_after) && raw.retry_after > 0))) return invalid();
    return { protocol_version: 1, binding: customerBinding(raw.binding, scope), context: { label: text(object(raw.context)?.label, 200) || 'Selected context' }, available: raw.available,
        reason: raw.reason as CustomerAssistantCapabilities['reason'], retry_after: typeof raw.retry_after === 'number' ? raw.retry_after : null,
        read_only: true, transport: 'rest', features: { history: true, attachments: false, approvals: false },
        limits: { message_chars: limits.message_chars, history_messages: limits.history_messages, max_turns: limits.max_turns } };
}
function summary(value: unknown, scope: CustomerAssistantScope, binding: CustomerAssistantBinding) {
    const raw = object(value); if (!raw || !positive(raw.id)) return invalid();
    return { id: raw.id, title: text(raw.title, 255) || 'Conversation', created: timestamp(raw.created), modified: timestamp(raw.modified), binding: customerBinding(raw.binding, scope, binding) };
}
export async function listCustomerAssistantHistory(scope: CustomerAssistantScope, binding: CustomerAssistantBinding, request: CustomerAssistantRequest, start = 0, size = 10): Promise<CustomerAssistantHistory> {
    if (!offset(start) || !positive(size) || size > 100) return invalid();
    const body = await mojoCall(`${ENDPOINT}/conversation`, { ...request, params: { ...params(scope), start, size, sort: '-modified' } });
    const raw = body as unknown as Record<string, unknown>;
    const echoed = customerBinding(raw.binding, scope, binding);
    if (!Array.isArray(body.data) || !offset(body.count) || body.start !== start || !positive(body.size) || body.size > size || body.data.length > body.size || body.data.length > body.count) return invalid();
    const rows = body.data.map((row) => summary(row, scope, binding));
    if (new Set(rows.map((row) => row.id)).size !== rows.length) return invalid();
    return { data: rows, count: body.count, start, size: body.size, binding: echoed };
}
export async function getCustomerAssistantConversation(scope: CustomerAssistantScope, binding: CustomerAssistantBinding, id: number, request: CustomerAssistantRequest, historyLimit: number): Promise<CustomerAssistantConversation> {
    if (!positive(id)) return invalid();
    const body = await mojoCall(`${ENDPOINT}/conversation/${id}`, { ...request, params: params(scope) });
    const raw = object(body.data); const row = summary(raw, scope, binding);
    if (!raw || row.id !== id || !Array.isArray(raw.messages) || raw.messages.length > historyLimit) return invalid();
    const messages: AssistantMessage[] = raw.messages.map((value) => {
        const entry = object(value);
        if (!entry || !(positive(entry.id) || (typeof entry.id === 'string' && entry.id.length > 0 && entry.id.length <= 200)) || !['user', 'assistant'].includes(String(entry.role)) || typeof entry.content !== 'string' || entry.content.length > 100_000) return invalid();
        return { id: entry.id, role: entry.role as 'user' | 'assistant', content: entry.content, created: timestamp(entry.created), blocks: entry.role === 'assistant' ? projectPassiveBlocks(entry.blocks) : [] };
    });
    if (new Set(messages.map((entry) => entry.id)).size !== messages.length) return invalid();
    return { ...row, messages };
}

/** Only allowlisted, caller-authorized failure metadata survives this boundary. */
export function customerAssistantFailure(cause: unknown, scope: CustomerAssistantScope, binding: CustomerAssistantBinding, dispatched: boolean) {
    const raw = cause instanceof MojoError ? object(cause.data) : null;
    let authorized = false;
    if (raw?.binding) { customerBinding(raw.binding, scope, binding); authorized = true; }
    return {
        revoked: cause instanceof CustomerAssistantProtocolError || (cause instanceof MojoError && [401, 403, 404].includes(cause.status)),
        uncertain: dispatched && raw?.request_committed !== false,
        conversationId: authorized && positive(raw?.conversation_id) ? raw.conversation_id : null,
        retryAfter: typeof raw?.retry_after === 'number' && Number.isFinite(raw.retry_after) && raw.retry_after > 0 ? raw.retry_after : null,
        // Provider/exception messages are intentionally never presentation text.
        message: cause instanceof MojoError && cause.status === 429 ? 'Assistant is at its current usage limit. Try again later.' : 'Assistant could not complete the request.',
    };
}
export async function sendCustomerAssistantMessage(scope: CustomerAssistantScope, binding: CustomerAssistantBinding, message: string, conversationId: number | null, request: CustomerAssistantRequest, limit: number): Promise<CustomerAssistantReply> {
    if (!message.trim() || message.length > limit || (conversationId !== null && !positive(conversationId))) return invalid();
    const body = await mojoCall(ENDPOINT, { ...request, method: 'POST', body: { ...params(scope), context: scope.context, message, ...(conversationId !== null ? { conversation_id: conversationId } : {}) } });
    const raw = object(body.data);
    if (!raw || !positive(raw.conversation_id) || (conversationId !== null && raw.conversation_id !== conversationId) || typeof raw.response !== 'string' || raw.response.length > 100_000) return invalid();
    const stepId = positive(raw.step_message_id) || (typeof raw.step_message_id === 'string' && raw.step_message_id.length <= 200 && raw.step_message_id.length > 0) ? raw.step_message_id as number | string : null;
    if (raw.response_repeats_step === true && stepId === null) return invalid();
    return { response: raw.response, conversation_id: raw.conversation_id, blocks: projectPassiveBlocks(raw.blocks), binding: customerBinding(raw.binding, scope, binding), response_repeats_step: raw.response_repeats_step === true, step_message_id: stepId };
}
