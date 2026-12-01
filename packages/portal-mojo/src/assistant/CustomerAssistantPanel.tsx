import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MojoError } from '../client/errors';
import { AssistantFeedView, AssistantPanelBody, PassiveBlockView } from './presentation';
import { CustomerAssistantProtocolError, customerAssistantFailure, getCustomerAssistantCapabilities, getCustomerAssistantConversation, listCustomerAssistantHistory, sendCustomerAssistantMessage, type CustomerAssistantRequest } from './api';
import type { CustomerAssistantLease } from './lifecycle';
import type { AssistantMessage, CustomerAssistantCapabilities, CustomerAssistantConversation, CustomerAssistantHistory } from './types';

const unavailableText = { disabled: 'Assistant is disabled for this selection.', llm_unavailable: 'Assistant is temporarily unavailable.', quota_exhausted: 'Assistant has reached its current usage limit.', rate_limited: 'Assistant is busy. Try again later.' };
interface Recovery { id: number | null; ready: boolean }

/** Local state only: no Query/Mutation cache, storage, URLs, or admin transport. */
export function CustomerAssistantPanel({ lease }: { lease: CustomerAssistantLease }) {
    const scope = lease.scope!;
    const [caps, setCaps] = useState<CustomerAssistantCapabilities | null>(null);
    const [conversation, setConversation] = useState<CustomerAssistantConversation | null>(null);
    const [messages, setMessages] = useState<AssistantMessage[]>([]);
    const [draft, setDraft] = useState('');
    const [history, setHistory] = useState<CustomerAssistantHistory | null>(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [busy, setBusy] = useState<'access' | 'history' | 'conversation' | 'send' | null>('access');
    const [error, setError] = useState('');
    const [denied, setDenied] = useState(false);
    const [recovery, setRecovery] = useState<Recovery | null>(null);
    const mounted = useRef(true);
    const generation = useRef(0);
    const flight = useRef(false);
    const requests = useRef(new Set<AbortController>());
    const clearRequests = () => { generation.current += 1; for (const request of requests.current) request.abort(); requests.current.clear(); flight.current = false; };
    const clearPrivate = () => { setConversation(null); setMessages([]); setDraft(''); setHistory(null); setHistoryOpen(false); setRecovery(null); setError(''); };
    const operation = () => {
        clearRequests(); const expected = generation.current; const controller = new AbortController(); requests.current.add(controller);
        const valid = () => mounted.current && lease.ready && expected === generation.current && !controller.signal.aborted;
        const request: CustomerAssistantRequest = { signal: controller.signal, beforeSend: () => { lease.assert(); if (!valid()) throw new DOMException('Assistant operation ended', 'AbortError'); } };
        return { valid, request, finish: () => { requests.current.delete(controller); } };
    };
    const revoke = () => { clearRequests(); clearPrivate(); setCaps(null); setDenied(true); setBusy(null); };
    const readFailed = (cause: unknown) => {
        if (cause instanceof CustomerAssistantProtocolError || (cause instanceof MojoError && [401, 403, 404].includes(cause.status))) revoke();
        else setError('Assistant history could not be loaded. Try again.');
    };
    const checkAccess = async () => {
        const op = operation(); clearPrivate(); setCaps(null); setDenied(false); setBusy('access');
        try {
            const next = await getCustomerAssistantCapabilities(scope, op.request);
            if (op.valid()) setCaps(next);
        } catch (cause) { if (op.valid()) { if (cause instanceof CustomerAssistantProtocolError || (cause instanceof MojoError && [401, 403, 404].includes(cause.status))) revoke(); else setError('Assistant availability could not be checked. Try again.'); } }
        finally { if (op.valid()) setBusy(null); op.finish(); }
    };
    useLayoutEffect(() => {
        mounted.current = true;
        const abort = () => {
            // Native cancellation and generation fences are synchronous even
            // when the parent aborts while rendering its replacement scope.
            clearRequests();
            queueMicrotask(() => {
                if (!mounted.current) return;
                clearPrivate(); setCaps(null); setBusy(null);
            });
        };
        lease.signal.addEventListener('abort', abort, { once: true });
        return () => { mounted.current = false; clearRequests(); lease.signal.removeEventListener('abort', abort); };
    }, [lease]);
    useEffect(() => { void checkAccess(); }, [lease]);

    const newConversation = () => {
        if (recovery && !recovery.ready) return;
        clearRequests(); clearPrivate(); setBusy(null);
    };
    const showHistory = async (start = 0) => {
        if (!caps) return;
        const pendingRecovery = recovery;
        const op = operation(); setDraft(''); setHistoryOpen(true); setHistory(null); setMessages([]); setConversation(null); setBusy('history'); setError('');
        try {
            const page = await listCustomerAssistantHistory(scope, caps.binding, op.request, start);
            if (op.valid()) { setHistory(page); if (pendingRecovery) setRecovery({ id: pendingRecovery.id, ready: true }); }
        } catch (cause) { if (op.valid()) readFailed(cause); }
        finally { if (op.valid()) setBusy(null); op.finish(); }
    };
    const selectConversation = async (id: number) => {
        if (!caps) return;
        const op = operation(); setDraft(''); setMessages([]); setConversation(null); setHistoryOpen(false); setHistory(null); setBusy('conversation'); setError('');
        try {
            const next = await getCustomerAssistantConversation(scope, caps.binding, id, op.request, caps.limits.history_messages);
            if (op.valid()) { setConversation(next); setMessages(next.messages); setRecovery(null); }
        } catch (cause) { if (op.valid()) readFailed(cause); }
        finally { if (op.valid()) setBusy(null); op.finish(); }
    };
    const send = async (text: string) => {
        if (flight.current || busy || recovery || !caps?.available || denied || !lease.ready) return;
        const op = operation(); flight.current = true; setBusy('send'); setError('');
        const before = messages; const knownId = conversation?.id ?? null;
        const now = Date.now(); const temporary: AssistantMessage = { id: `customer-local:${now}`, role: 'user', content: text, created: now, blocks: [] };
        setMessages([...before, temporary]);
        let dispatched = false;
        let deterministicError: Error | null = null;
        try {
            const reply = await sendCustomerAssistantMessage(scope, caps.binding, text, knownId, { ...op.request, beforeSend: () => { op.request.beforeSend(); dispatched = true; } }, caps.limits.message_chars);
            if (!op.valid()) return;
            // Prefer the authoritative transcript: final replies may repeat a stored step.
            const fallback = [...before, temporary];
            if (!reply.response_repeats_step || !fallback.some((message) => message.id === reply.step_message_id)) fallback.push({ id: reply.step_message_id ?? `customer-reply:${now}`, role: 'assistant', content: reply.response, blocks: reply.blocks, created: Date.now() });
            setConversation({ id: reply.conversation_id, title: conversation?.title ?? 'Conversation', binding: reply.binding, created: conversation?.created ?? now, modified: now, messages: fallback });
            setMessages(fallback);
            try {
                const next = await getCustomerAssistantConversation(scope, caps.binding, reply.conversation_id, op.request, caps.limits.history_messages);
                if (op.valid()) { setConversation(next); setMessages(next.messages); }
            } catch (cause) { if (op.valid() && (cause instanceof CustomerAssistantProtocolError || (cause instanceof MojoError && [401, 403, 404].includes(cause.status)))) revoke(); }
        } catch (cause) {
            if (!op.valid()) return;
            let failure;
            try { failure = customerAssistantFailure(cause, scope, caps.binding, dispatched); } catch { revoke(); return; }
            if (failure.revoked) { revoke(); return; }
            const notice = `${failure.message}${failure.retryAfter ? ` Retry after ${Math.ceil(failure.retryAfter)} seconds.` : ''}`;
            setError(notice);
            if (!failure.uncertain) {
                setMessages(before); deterministicError = new Error(notice);
            } else {
                setDraft(''); setMessages([]); setConversation(null);
                const id = failure.conversationId ?? knownId;
                setRecovery({ id, ready: false });
                if (id !== null) {
                    try {
                        const next = await getCustomerAssistantConversation(scope, caps.binding, id, op.request, caps.limits.history_messages);
                        if (op.valid()) { setConversation(next); setMessages(next.messages); setRecovery({ id, ready: true }); }
                    } catch (readCause) { if (op.valid()) readFailed(readCause); }
                } else {
                    setHistoryOpen(true); setHistory(null);
                    try {
                        const page = await listCustomerAssistantHistory(scope, caps.binding, op.request);
                        if (op.valid()) { setHistory(page); setRecovery({ id: null, ready: true }); }
                    } catch (readCause) { if (op.valid()) readFailed(readCause); }
                }
            }
        } finally { if (op.valid()) { setBusy(null); flight.current = false; } op.finish(); }
        // The existing controlled composer restores the exact unsent draft only for proven pre-write refusals.
        if (deterministicError) throw deterministicError;
    };

    if (denied) return <div className="customer-assistant-state" role="status"><p>Assistant access changed. Private conversation content has been cleared.</p><button type="button" className="btn" onClick={() => void checkAccess()}>Check availability</button></div>;
    if (!caps) return <div className="customer-assistant-state" role="status"><p>{busy === 'access' ? 'Checking Assistant availability…' : 'Assistant is unavailable.'}</p>{error && <p role="alert">{error}</p>}{!busy && <button type="button" className="btn" onClick={() => void checkAccess()}>Try again</button>}</div>;
    if (!caps.available) return <div className="customer-assistant-state" role="status"><p>{unavailableText[caps.reason ?? 'llm_unavailable']}</p>{caps.retry_after && <p>Try again after {Math.ceil(caps.retry_after)} seconds.</p>}<button type="button" className="btn" onClick={() => void checkAccess()}>Check availability</button></div>;
    return <AssistantPanelBody title={caps.context.label} status={<span className="chip chip-muted">Read only</span>} error={error}>
        <div className="customer-assistant-toolbar"><button type="button" className="btn btn-compact" disabled={Boolean(recovery && !recovery.ready)} onClick={newConversation}><i className="bi bi-plus-lg" aria-hidden="true" /> New conversation</button><button type="button" className="btn btn-compact" onClick={() => void showHistory()}>History</button></div>
        {recovery && <div className="customer-assistant-recovery" role="status"><p>Delivery could not be confirmed. Your message will not be sent again automatically. {recovery.id === null ? 'Select a saved conversation below, or start a new one after history refreshes.' : 'Review the saved conversation before continuing.'}</p>{recovery.id !== null && recovery.ready && conversation && <button type="button" className="btn btn-compact" onClick={() => { setRecovery(null); setError(''); }}>Continue this conversation</button>}{!recovery.ready && <button type="button" className="btn btn-compact" onClick={() => recovery.id !== null ? void selectConversation(recovery.id) : void showHistory()}>Refresh saved history</button>}</div>}
        {historyOpen ? <section className="customer-assistant-history" aria-label="Saved Assistant conversations">
            <h3>Conversation history</h3>
            {busy === 'history' ? <p role="status">Loading saved conversations…</p> : history ? <><ul>{history.data.map((row) => <li key={row.id}><button type="button" className="link-button" onClick={() => void selectConversation(row.id)}>{row.title}</button></li>)}</ul>{history.data.length === 0 && <p>No saved conversations in this selection.</p>}<div className="customer-assistant-pager"><button type="button" className="btn btn-compact" disabled={history.start === 0} onClick={() => void showHistory(Math.max(0, history.start - history.size))}>Previous</button><span>{history.count ? `${history.start + 1}–${history.start + history.data.length} of ${history.count}` : '0 conversations'}</span><button type="button" className="btn btn-compact" disabled={history.start + history.size >= history.count} onClick={() => void showHistory(history.start + history.size)}>Next</button></div></> : <button type="button" className="btn" onClick={() => void showHistory()}>Refresh history</button>}
        </section> : <AssistantFeedView key={conversation?.id ?? 'new'} messages={messages} user={{ id: scope.ownerId, display_name: 'You' }} draft={draft} onDraftChange={setDraft} maxLength={caps.limits.message_chars} imagePolicy="alt" avatarPolicy="initials" onSend={send} isSending={busy === 'send'} disabled={Boolean(busy && busy !== 'send') || Boolean(recovery)} placeholder="Ask about this selection…" emptyLabel={busy === 'conversation' ? 'Loading saved conversation…' : 'Ask for help or read-only diagnostics about this selection.'} ariaLabel="Customer Assistant conversation" pending={busy === 'send' ? 'Responding…' : null} renderBlocks={(blocks, id) => blocks.length ? <div className="assistant-blocks">{blocks.map((block, index) => <PassiveBlockView key={`${id}:${index}`} block={block} />)}</div> : null} />}
    </AssistantPanelBody>;
}
