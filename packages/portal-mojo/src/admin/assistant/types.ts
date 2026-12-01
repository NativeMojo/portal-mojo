import type { FileReference, RecordFeedId } from '../../client/record-feed';

import type { PassiveAssistantBlock, AssistantMessage as SharedAssistantMessage } from '../../assistant/types';
export type { AssistantScalar, AssistantUser } from '../../assistant/types';
import type { AssistantUser } from '../../assistant/types';
export type AssistantBlock = PassiveAssistantBlock
    | { type: 'action'; title?: string; description?: string; action_id?: string; actions: Array<{ label: string; value: string }> }
    | { type: 'file'; filename: string; url: string; size?: number; format?: string; row_count?: number; expires_in?: string }
    | { type: 'attachment'; files: FileReference[] }
    | { type: 'context'; references: Array<{ model: 'incident.Incident' | 'incident.Ticket'; pk: RecordFeedId; label?: string }> };

export type AssistantMessage = SharedAssistantMessage<AssistantBlock>;
export interface AssistantConversation {
    id: number; title: string; created: number | string; modified: number | string;
    user: AssistantUser; messages: AssistantMessage[];
}
export interface AssistantConversationSummary extends Omit<AssistantConversation, 'messages'> {}
export interface AssistantSkill {
    id: number; tier: 'global' | 'user' | 'group'; name: string; description: string;
    auto_execute: boolean; is_active: boolean; created: number | string; modified: number | string;
    user: AssistantUser | null; triggers: string[]; steps: Array<{ tool: string; description: string; condition?: string }>;
}
export interface AssistantReply { response: string; conversation_id: number; tool_calls_made: number; duration_ms: number; blocks: AssistantBlock[] }
