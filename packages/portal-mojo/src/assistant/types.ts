import type { RecordFeedId } from '../client/record-feed';

export type AssistantScalar = string | number | boolean | null;
export type PassiveAssistantBlock =
    | { type: 'table'; title?: string; columns: string[]; rows: AssistantScalar[][] }
    | { type: 'chart'; title?: string; chart_type: 'line' | 'bar' | 'pie' | 'area'; labels: string[]; series: Array<{ name: string; values: number[] }> }
    | { type: 'stat'; title?: string; items: Array<{ label: string; value: AssistantScalar }> }
    | { type: 'list'; title?: string; items: Array<{ label: string; value: AssistantScalar }> }
    | { type: 'alert'; level: 'info' | 'success' | 'warning' | 'error'; title?: string; message: string };

export interface AssistantUser { id: number; display_name: string }
export interface AssistantMessage<Block = PassiveAssistantBlock> {
    id: RecordFeedId; role: 'user' | 'assistant'; content: string; created: number | string;
    blocks: Block[];
    tools?: string[];
}
export interface CustomerAssistantBinding { profile: string; group: number; user: number; context_key: string }
export type CustomerAssistantContext = { type: 'kiosk'; kiosk: number } | null;
export type CustomerAssistantScopeStatus = 'ready' | 'checking' | 'denied' | 'unavailable';
export interface CustomerAssistantScope { ownerId: number; profile: string; groupId: number; context: CustomerAssistantContext }
export interface CustomerAssistantCapabilities {
    protocol_version: 1; binding: CustomerAssistantBinding; context: { label: string };
    available: boolean; reason: 'disabled' | 'llm_unavailable' | 'quota_exhausted' | 'rate_limited' | null;
    retry_after: number | null; read_only: true; transport: 'rest';
    features: { history: true; attachments: false; approvals: false };
    limits: { message_chars: number; history_messages: number; max_turns: number };
}
export interface CustomerAssistantConversationSummary {
    id: number; title: string; created: number | string; modified: number | string; binding: CustomerAssistantBinding;
}
export interface CustomerAssistantConversation extends CustomerAssistantConversationSummary { messages: AssistantMessage[] }
export interface CustomerAssistantHistory {
    data: CustomerAssistantConversationSummary[]; count: number; start: number; size: number; binding: CustomerAssistantBinding;
}
export interface CustomerAssistantReply {
    response: string; conversation_id: number; blocks: PassiveAssistantBlock[]; binding: CustomerAssistantBinding;
    response_repeats_step: boolean; step_message_id: RecordFeedId | null;
}
