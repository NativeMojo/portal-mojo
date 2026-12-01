import { projectPassiveBlock } from '../../assistant/data';
import type { AssistantBlock, AssistantConversation, AssistantConversationSummary, AssistantMessage, AssistantReply, AssistantSkill, AssistantUser } from './types';
import { safeFileReference } from '../../client/record-feed';

const MAX_BLOCKS = 8;
const MAX_TEXT = 4_000;
const MAX_ITEMS = 24;
// Same bounds as the realtime tool projection (streaming.ts MAX_TOOL_NAME / MAX_TOOLS); MAX_TOOL_SCAN caps the entries read.
const MAX_TOOL_NAME = 160;
const MAX_TOOLS = 32;
const MAX_TOOL_SCAN = 128;
const obj = (value: unknown): Record<string, unknown> | null => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, cap = MAX_TEXT): string => typeof value === 'string' ? value.slice(0, cap) : '';
const id = (value: unknown): number | string | null => typeof value === 'number' || typeof value === 'string' ? value : null;
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
function block(value: unknown, allowAttachment = false): AssistantBlock | null {
    const raw = obj(value); if (!raw || typeof raw.type !== 'string') return null;
    const title = text(raw.title, 200) || undefined;
    const passive = projectPassiveBlock(value); if (passive) return passive;
    if (raw.type === 'action') {
        if (!Array.isArray(raw.actions) || raw.actions.length === 0 || raw.actions.length > 6) return null;
        const actions = raw.actions.map(obj).map((a) => a && text(a.label, 80) && text(a.value, 200) ? { label: text(a.label, 80), value: text(a.value, 200) } : null);
        return actions.every(Boolean) ? { type: 'action', title, description: text(raw.description, 500) || undefined, action_id: text(raw.action_id, 120) || undefined, actions: actions as Array<{ label: string; value: string }> } : null;
    }
    if (raw.type === 'file' && text(raw.filename, 255) && text(raw.url, 2_000)) return { type: 'file', filename: text(raw.filename, 255), url: text(raw.url, 2_000), ...(number(raw.size) != null ? { size: number(raw.size)! } : {}), ...(text(raw.format, 32) ? { format: text(raw.format, 32) } : {}), ...(number(raw.row_count) != null ? { row_count: number(raw.row_count)! } : {}), ...(text(raw.expires_in, 80) ? { expires_in: text(raw.expires_in, 80) } : {}) };
    if (allowAttachment && raw.type === 'attachment' && Array.isArray(raw.files)) {
        const files = raw.files.slice(0, 5).map(safeFileReference).filter((file): file is NonNullable<typeof file> => file != null);
        if (files.length && new Set(files.map((file) => file.id)).size === files.length) return { type: 'attachment', files };
    }
    if (raw.type === 'context' && Array.isArray(raw.references) && raw.references.length > 0 && raw.references.length <= MAX_ITEMS) {
        const references = raw.references.map(obj).map((r) => r && (r.model === 'incident.Incident' || r.model === 'incident.Ticket') && id(r.pk) != null ? { model: r.model, pk: id(r.pk)!, ...(text(r.label, 160) ? { label: text(r.label, 160) } : {}) } : null);
        return references.every(Boolean) ? { type: 'context', references: references as Array<{ model: 'incident.Incident' | 'incident.Ticket'; pk: number | string; label?: string }> } : null;
    }
    return null;
}

function toolNames(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const names: string[] = [];
    for (const entry of value.slice(0, MAX_TOOL_SCAN)) {
        const raw = obj(entry); const name = raw && raw.type === 'tool_use' ? text(raw.name, MAX_TOOL_NAME) : '';
        if (name && !names.includes(name)) names.push(name);
        if (names.length >= MAX_TOOLS) break;
    }
    return names;
}

export function projectBlocks(value: unknown, allowAttachment = false): AssistantBlock[] { return Array.isArray(value) ? value.slice(0, MAX_BLOCKS).map((entry) => block(entry, allowAttachment)).filter((v): v is AssistantBlock => v != null) : []; }
function projectUser(value: unknown): AssistantUser | null { const raw = obj(value); const userId = raw && number(raw.id); return raw && userId != null ? { id: userId, display_name: text(raw.display_name, 160) || `User #${userId}` } : null; }
export function projectMessage(value: unknown): AssistantMessage | null { const raw = obj(value); const messageId = raw && id(raw.id); if (!raw || messageId == null || (raw.role !== 'user' && raw.role !== 'assistant')) return null; const blocks = projectBlocks(raw.blocks, raw.role === 'user'); return { id: messageId, role: raw.role, content: text(raw.content, 20_000), created: typeof raw.created === 'number' || typeof raw.created === 'string' ? raw.created : 0, blocks: raw.role === 'user' ? blocks.filter((entry) => entry.type === 'attachment') : blocks, tools: raw.role === 'assistant' ? toolNames(raw.tool_calls) : [] }; }
export function projectConversation(value: unknown): AssistantConversation | null { const raw = obj(value); const conversationId = raw && number(raw.id); const user = raw && projectUser(raw.user); if (!raw || conversationId == null || !user) return null; return { id: conversationId, title: text(raw.title, 255) || `Conversation #${conversationId}`, created: typeof raw.created === 'number' || typeof raw.created === 'string' ? raw.created : 0, modified: typeof raw.modified === 'number' || typeof raw.modified === 'string' ? raw.modified : 0, user, messages: Array.isArray(raw.messages) ? raw.messages.map(projectMessage).filter((v): v is AssistantMessage => v != null) : [] }; }
export function projectConversationSummary(value: unknown): AssistantConversationSummary | null { const conversation = projectConversation(value); if (!conversation) return null; const { messages: _messages, ...summary } = conversation; return summary; }
export function projectSkill(value: unknown): AssistantSkill | null { const raw = obj(value); const skillId = raw && number(raw.id); if (!raw || skillId == null || !['global', 'user', 'group'].includes(String(raw.tier))) return null; const steps = Array.isArray(raw.steps) ? raw.steps.slice(0, MAX_ITEMS).map(obj).map((step) => step && text(step.tool, 160) && text(step.description, 500) ? { tool: text(step.tool, 160), description: text(step.description, 500), ...(text(step.condition, 500) ? { condition: text(step.condition, 500) } : {}) } : null).filter((step): step is { tool: string; description: string; condition?: string } => step != null) : []; return { id: skillId, tier: raw.tier as 'global' | 'user' | 'group', name: text(raw.name, 160) || `Skill #${skillId}`, description: text(raw.description, 2_000), auto_execute: raw.auto_execute === true, is_active: raw.is_active === true, created: typeof raw.created === 'number' || typeof raw.created === 'string' ? raw.created : 0, modified: typeof raw.modified === 'number' || typeof raw.modified === 'string' ? raw.modified : 0, user: projectUser(raw.user), triggers: Array.isArray(raw.triggers) ? raw.triggers.slice(0, 10).map((v) => text(v, 200)).filter(Boolean) : [], steps }; }
export function projectReply(value: unknown): AssistantReply | null { const raw = obj(value); const conversationId = raw && number(raw.conversation_id); if (!raw || conversationId == null || typeof raw.response !== 'string') return null; const toolCount = Array.isArray(raw.tool_calls_made) ? Math.min(raw.tool_calls_made.length, 32) : Math.min(Math.max(0, number(raw.tool_calls_made) ?? 0), 32); return { response: text(raw.response, 20_000), conversation_id: conversationId, tool_calls_made: toolCount, duration_ms: number(raw.duration_ms) ?? 0, blocks: projectBlocks(raw.blocks) }; }
