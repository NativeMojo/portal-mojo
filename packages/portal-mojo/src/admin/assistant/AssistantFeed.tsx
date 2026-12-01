import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileReference } from '../../client/record-feed';
import { AttachmentQueue, type AttachmentQueueState } from '../../ui/AttachmentQueue';
import { AssistantFeedView, PassiveBlockView } from '../../assistant/presentation';
import { filesize } from '../../ui/format';
import { modal } from '../../ui/modal';
import { isSafeCapabilityUrl, openCapabilityUrl } from '../storage/models';
import type { AssistantBlock, AssistantMessage, AssistantUser } from './types';

function BlockView({ block, onAction, disabled }: { block: AssistantBlock; onAction(value: string): Promise<void>; disabled: boolean }) {
    if (block.type === 'table' || block.type === 'chart' || block.type === 'stat' || block.type === 'list' || block.type === 'alert') return <PassiveBlockView block={block} />;
    if (block.type === 'file') return <section className="assistant-block assistant-file"><i className="bi bi-file-earmark-arrow-down" aria-hidden="true" /><span><strong>{block.filename}</strong><small>{[block.format, block.size != null ? filesize(block.size) : null, block.row_count != null ? `${block.row_count} rows` : null, block.expires_in].filter(Boolean).join(' · ')}</small></span>{isSafeCapabilityUrl(block.url) ? <button type="button" className="btn btn-compact" onClick={() => openCapabilityUrl(block.url, true)}>Download</button> : <span className="storage-unsafe">Unsafe URL withheld</span>}</section>;
    if (block.type === 'attachment') return <section className="assistant-block assistant-attachments" aria-label="Message attachments">{block.files.map((file) => <span className="assistant-attachment-chip" key={file.id}><i className="bi bi-paperclip" aria-hidden="true" /> <strong>{file.filename}</strong><small>{file.content_type}</small></span>)}</section>;
    if (block.type === 'context') return <section className="assistant-block"><h4>References</h4><ul>{block.references.map((reference) => <li key={`${reference.model}:${reference.pk}`}><code>{reference.model} #{reference.pk}</code>{reference.label ? ` — ${reference.label}` : ''}</li>)}</ul></section>;
    return <section className="assistant-block assistant-action"><h4>{block.title ?? 'Confirm action'}</h4>{block.description && <p>{block.description}</p>}<div className="assistant-action-row">{block.actions.map((action) => <button key={`${block.action_id ?? block.title}:${action.value}`} type="button" className="btn btn-compact" disabled={disabled} onClick={async () => { const confirmed = await modal.confirm({ title: `${action.label}?`, message: `Send “${action.value}” to the Assistant as your response?`, confirmText: action.label }); if (confirmed) await onAction(action.value); }}>{action.label}</button>)}</div></section>;
}
export function AssistantFeed({ messages, user, onSend, responding, disabled = false, attachmentKey = 'new', viewerId = user.id, readOnly = false }: { messages: AssistantMessage[]; user: AssistantUser; onSend(text: string, attachments?: readonly FileReference[]): Promise<void>; responding: boolean; disabled?: boolean; attachmentKey?: number | string; viewerId?: number; readOnly?: boolean }) {
    const actionFlight = useRef(false);
    const [actionError, setActionError] = useState('');
    const [attachmentState, setAttachmentState] = useState<AttachmentQueueState>({ files: [], busy: false });
    const [attachmentReset, setAttachmentReset] = useState(0);
    const attachmentChange = useCallback((state: AttachmentQueueState) => setAttachmentState(state), []);
    useEffect(() => { if (disabled) setAttachmentState({ files: [], busy: false }); }, [disabled]);
    const sendAction = async (value: string) => { if (actionFlight.current || responding || disabled) return; actionFlight.current = true; setActionError(''); try { await onSend(value, []); } catch (error) { setActionError(error instanceof Error ? error.message : 'Action response failed'); } finally { actionFlight.current = false; } };
    const send = async (text: string) => { await onSend(text, attachmentState.files); setAttachmentReset((value) => value + 1); };
    const composerAddon = disabled ? null : <AttachmentQueue key={`assistant:${user.id}:${attachmentKey}:personal`} consumerKey={`assistant:${user.id}:${attachmentKey}:personal`} capacity={5} destination={{}} expectedGroupId={null} disabled={responding} resetKey={attachmentReset} onChange={attachmentChange} />;
    return <AssistantFeedView messages={messages} user={user} onSend={send} isSending={responding} disabled={disabled} submitBlocked={attachmentState.busy} composerAddon={composerAddon} currentUserId={viewerId} showInput={!readOnly} variant="bubbles" placeholder={disabled ? 'Only the owner can continue this conversation' : 'Message Assistant…'} sendLabel="Send" emptyLabel="Ask the Assistant about this deployment." ariaLabel="Assistant conversation" pending={responding ? <>Responding…</> : null} error={actionError || undefined} renderBlocks={(blocks, id) => { return blocks.length ? <div className="assistant-blocks">{blocks.map((entry, index) => <BlockView key={`${id}:${index}`} block={entry} onAction={sendAction} disabled={responding || disabled || actionFlight.current} />)}</div> : null; }} />;
}
