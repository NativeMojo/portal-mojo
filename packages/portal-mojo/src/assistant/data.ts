import type { AssistantScalar, PassiveAssistantBlock } from './types';

const MAX_TEXT = 4_000;
const MAX_ITEMS = 24;
const MAX_COLUMNS = 12;
const MAX_ROWS = 50;
const obj = (value: unknown): Record<string, unknown> | null => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, cap = MAX_TEXT): string => typeof value === 'string' ? value.slice(0, cap) : '';
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const scalar = (value: unknown): AssistantScalar | null => value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ? value : typeof value === 'string' ? value.slice(0, 500) : null;

function pairItems(value: unknown): Array<{ label: string; value: AssistantScalar }> | null {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) return null;
    const out = value.map(obj).map((item) => item && text(item.label, 120) && scalar(item.value) !== null ? { label: text(item.label, 120), value: scalar(item.value)! } : null);
    return out.every(Boolean) ? out as Array<{ label: string; value: AssistantScalar }> : null;
}

export function projectPassiveBlock(value: unknown): PassiveAssistantBlock | null {
    const raw = obj(value); if (!raw || typeof raw.type !== 'string') return null;
    const title = text(raw.title, 200) || undefined;
    if (raw.type === 'table') {
        if (!Array.isArray(raw.columns) || !Array.isArray(raw.rows) || raw.columns.length === 0 || raw.columns.length > MAX_COLUMNS || raw.rows.length > MAX_ROWS) return null;
        const columns = raw.columns.map((v) => text(v, 120)); if (columns.some((v) => !v)) return null;
        const rows = raw.rows.map((row) => Array.isArray(row) && row.length === columns.length ? row.map(scalar) : null);
        if (rows.some((row) => !row || row.some((v) => v === null))) return null;
        return { type: 'table', title, columns, rows: rows as AssistantScalar[][] };
    }
    if (raw.type === 'chart') {
        if (!['line', 'bar', 'pie', 'area'].includes(String(raw.chart_type)) || !Array.isArray(raw.labels) || raw.labels.length === 0 || raw.labels.length > MAX_ROWS || !Array.isArray(raw.series) || raw.series.length === 0 || raw.series.length > 8) return null;
        const labels = raw.labels.map((v) => text(v, 80));
        const series = raw.series.map(obj).map((s) => s && text(s.name, 80) && Array.isArray(s.values) && s.values.length === labels.length && s.values.every((v) => number(v) !== null) ? { name: text(s.name, 80), values: s.values as number[] } : null);
        if (labels.some((v) => !v) || series.some((v) => !v)) return null;
        return { type: 'chart', title, chart_type: raw.chart_type as 'line' | 'bar' | 'pie' | 'area', labels, series: series as Array<{ name: string; values: number[] }> };
    }
    if (raw.type === 'stat' || raw.type === 'list') { const items = pairItems(raw.items); return items ? { type: raw.type, title, items } : null; }
    if (raw.type === 'alert' && ['info', 'success', 'warning', 'error'].includes(String(raw.level)) && text(raw.message)) return { type: 'alert', level: raw.level as 'info' | 'success' | 'warning' | 'error', title, message: text(raw.message) };
    return null;
}

/** Positive passive-only boundary, applied again to every customer response/history. */
export function projectPassiveBlocks(value: unknown): PassiveAssistantBlock[] { return Array.isArray(value) ? value.slice(0, 8).map(projectPassiveBlock).filter((entry): entry is PassiveAssistantBlock => entry !== null) : []; }
