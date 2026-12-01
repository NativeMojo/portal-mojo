import { useMemo, type ReactNode } from 'react';
import type { RecordFeedItem } from '../client/record-feed';
import { ControlledRecordFeed, type ControlledRecordFeedProps } from '../ui/RecordFeedControlled';
import type { AssistantMessage, AssistantUser, PassiveAssistantBlock } from './types';

export function PassiveBlockView({ block }: { block: PassiveAssistantBlock }) {
    // Bounded passive snapshots use index keys so duplicate private labels never enter React warnings.
    if (block.type === 'table') return <section className="assistant-block"><h4>{block.title ?? 'Results'}</h4><div className="assistant-table-scroll"><table><thead><tr>{block.columns.map((column, columnIndex) => <th key={columnIndex}>{column}</th>)}</tr></thead><tbody>{block.rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{String(cell ?? '—')}</td>)}</tr>)}</tbody></table></div></section>;
    if (block.type === 'chart') return <section className="assistant-block"><h4>{block.title ?? 'Chart data'}</h4><div className="assistant-chart" role="img" aria-label={`${block.chart_type} chart: ${block.title ?? 'Assistant chart'}`}>{block.labels.map((label, index) => <div key={index}><strong>{label}</strong>{block.series.map((series, seriesIndex) => <span key={seriesIndex}>{series.name}: {series.values[index]}</span>)}</div>)}</div></section>;
    if (block.type === 'stat' || block.type === 'list') return <section className={`assistant-block assistant-${block.type}`}><h4>{block.title ?? (block.type === 'stat' ? 'Summary' : 'Details')}</h4><dl>{block.items.map((item, itemIndex) => <div key={itemIndex}><dt>{item.label}</dt><dd>{String(item.value ?? '—')}</dd></div>)}</dl></section>;
    if (block.type === 'alert') return <section className={`assistant-block assistant-alert assistant-alert-${block.level}`} role={block.level === 'error' ? 'alert' : undefined}><strong>{block.title ?? block.level}</strong><p>{block.message}</p></section>;
    return null;
}

export function AssistantPanelBody({ title, status, error, children }: { title: ReactNode; status?: ReactNode; error?: ReactNode; children: ReactNode }) {
    return <div className="assistant-panel"><div className="assistant-panel-meta"><span>{title}</span>{status}</div>{error && <div className="form-alert" role="alert">{error}</div>}{children}</div>;
}

/** Neutral, controlled RecordFeed presentation; admin additions stay in caller slots. */
export function AssistantFeedView<Block>({ messages, user, renderBlocks, ...props }: Omit<ControlledRecordFeedProps, 'items'> & {
    messages: readonly AssistantMessage<Block>[]; user: AssistantUser; renderBlocks?: (blocks: Block[], id: number | string) => ReactNode;
}) {
    const items = useMemo<RecordFeedItem[]>(() => messages.map((message) => ({ id: message.id, kind: message.role === 'assistant' ? 'assistant' : 'comment', created: message.created, content: message.content, author: message.role === 'assistant' ? { id: null, name: 'AI Agent' } : { id: user.id, name: user.display_name }, metadata: {}, raw: { blocks: message.blocks } })), [messages, user.id, user.display_name]);
    return <ControlledRecordFeed {...props} items={items} currentUserId={props.currentUserId ?? user.id} variant="bubbles" renderAddon={(item) => renderBlocks?.(item.raw.blocks as Block[], item.id)} />;
}
