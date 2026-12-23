// The lines of a new bill as a person types them: what, how many, at what price.
import { useRef } from 'react';
import { AmountInput } from '../../billing';
import { CATEGORY_HELP } from './tax';

export interface LineDraft {
    key: number;
    description: string;
    /** As typed. */
    quantity: string;
    unit_amount: number | null;
    /** What is wrong with the typed price. */
    error: string | null;
    accounting_code: string;
    tax_category: string;
}

let next = 0;
export const newLine = (): LineDraft => ({ key: ++next, description: '', quantity: '1', unit_amount: null, error: null, accounting_code: '', tax_category: '' });

/** Above zero with at most four decimals, or null. */
export const readQuantity = (text: string): number | null =>
    /^(\d+(\.\d{0,4})?|\.\d{1,4})$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null;

const untouched = (line: LineDraft) => !line.description.trim() && !line.accounting_code.trim() && !line.tax_category.trim() && line.unit_amount == null && !line.error;
const incomplete = (line: LineDraft) => !line.description.trim() || line.unit_amount == null || readQuantity(line.quantity) == null;

/** The lines as the server takes them, or null while one is not finished. Rows nobody typed in are left out. */
export function linesBody(lines: LineDraft[]): { description: string; quantity: number; unit_amount: number; accounting_code?: string; tax_category?: string }[] | null {
    const typed = lines.filter((line) => !untouched(line));
    if (typed.some(incomplete)) return null;
    return typed.map((line) => ({
        description: line.description.trim(), quantity: readQuantity(line.quantity)!, unit_amount: line.unit_amount!,
        ...(line.accounting_code.trim() && { accounting_code: line.accounting_code.trim() }),
        ...(line.tax_category.trim() && { tax_category: line.tax_category.trim() }),
    }));
}

export function LineEditor({ lines, currency, onChange, fixed }: {
    lines: LineDraft[];
    currency: string;
    onChange: (lines: LineDraft[]) => void;
    /** Exactly these rows: no adding or removing. */
    fixed?: boolean;
}) {
    const box = useRef<HTMLDivElement>(null);
    const change = (key: number, patch: Partial<LineDraft>) => onChange(lines.map((line) => line.key === key ? { ...line, ...patch } : line));
    const add = () => {
        onChange([...lines, newLine()]);
        // The new row is there after this click is done.
        setTimeout(() => box.current?.querySelector<HTMLInputElement>('.billing-admin-line:last-of-type input')?.focus());
    };
    return (
        <div className="billing-admin-lines" ref={box}>
            <div className="billing-admin-line billing-admin-line-head" aria-hidden="true"><span>Description</span><span>Quantity</span><span>Price ({currency})</span></div>
            {lines.map((line, index) => (
                <div className="billing-admin-line" key={line.key} role="group" aria-label={`Line ${index + 1}`}>
                    <div>
                        <input className="input" aria-label="Description" placeholder="What it is for" maxLength={500} value={line.description} onChange={(event) => change(line.key, { description: event.target.value })} />
                        <div className="billing-admin-line-codes">
                            <input className="input" aria-label="Accounting code" placeholder="Accounting code" title="If your books use one. Customers never see it" maxLength={64} value={line.accounting_code} onChange={(event) => change(line.key, { accounting_code: event.target.value })} />
                            <input className="input" aria-label="Tax category" placeholder="Tax category" title={CATEGORY_HELP} maxLength={64} value={line.tax_category} onChange={(event) => change(line.key, { tax_category: event.target.value })} />
                        </div>
                    </div>
                    <div data-label="Quantity">
                        <input
                            className={`input ${readQuantity(line.quantity) == null ? 'input-invalid' : ''}`} aria-label="Quantity" inputMode="decimal" autoComplete="off"
                            aria-invalid={readQuantity(line.quantity) == null || undefined} title="Above zero, with at most 4 decimals"
                            value={line.quantity} onChange={(event) => change(line.key, { quantity: event.target.value })}
                        />
                    </div>
                    <div data-label={`Price (${currency})`}><AmountInput aria-label={`Price in ${currency}`} currency={currency} value={line.unit_amount} onChange={(unit_amount, error) => change(line.key, { unit_amount, error })} /></div>
                    {!fixed && (
                        <button type="button" className="btn-icon" aria-label={`Remove line ${index + 1}`} title="Remove" onClick={() => onChange(lines.length > 1 ? lines.filter((found) => found !== line) : [newLine()])}>
                            <i className="bi bi-x-lg" aria-hidden="true" />
                        </button>
                    )}
                </div>
            ))}
            <p className="field-help">Tax category: {CATEGORY_HELP[0]!.toLowerCase() + CATEGORY_HELP.slice(1)}</p>
            {!fixed && <button type="button" className="btn btn-compact" onClick={add}><i className="bi bi-plus-lg" aria-hidden="true" /> Add line</button>}
        </div>
    );
}
