// The form around every billing write: one request for each click, the server's
// sentence when it refuses, and closed on an answer.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { billingErrorCode, type BillingOutcome } from '../../billing';
import type { GroupContextValue } from '../../client/runtime';
import { confirmGuardrail, toast, type Guardrail, type ModalSize } from '../../ui';
import { openBilling } from './scope';

export interface FormDialog<Row = unknown> {
    /** The record, or null when nothing was made. */
    close: (row: Row | null) => void;
    /** While true, Escape does not close the dialog. */
    setBusy: (busy: boolean) => void;
}

/** Opens a form. Answers with the record it made or changed, or null. */
export function openBillingForm<Row>(context: GroupContextValue | null, render: (dialog: FormDialog<Row>) => ReactNode, size: ModalSize = 'md'): Promise<Row | null> {
    let busy = false;
    return openBilling<Row>(context, (close) => render({ close, setBusy: (value) => { busy = value; } }), { size, canDismiss: () => !busy });
}

/** The words for an approval that will not come. Asking again takes a new click. */
const OVER: Record<string, string> = {
    approved: 'This was already approved.',
    rejected: 'Someone rejected this. Click again to ask once more.',
    failed: 'This was approved but could not be done. Click again to ask once more.',
    expired: 'Nobody approved this in time. Click again to ask once more.',
};

/** The answer of a model's own `useSave`, which gives the record alone. */
export const made = <Row,>(row: Row): BillingOutcome<Row> => ({ row, approval: null, result: null });

export interface WriteFormProps<Row> {
    dialog: FormDialog<Row>;
    title: string;
    intro?: ReactNode;
    submitText: string;
    danger?: boolean;
    /** Off when something is missing or an amount cannot be read. */
    ready?: boolean;
    /** Asked before the write. */
    guard?: Guardrail;
    write: () => Promise<BillingOutcome<Row>>;
    /** Said when it is done. */
    done: string;
    children?: ReactNode;
}

export function WriteForm<Row>({ dialog, title, intro, submitText, danger, ready = true, guard, write, done, children }: WriteFormProps<Row>) {
    const running = useRef(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const alert = useRef<HTMLDivElement>(null);
    // The button stays at the bottom of a long form, and the sentence is at its top.
    useEffect(() => { if (error) alert.current?.scrollIntoView({ block: 'center' }); }, [error]);
    const working = (value: boolean) => { setBusy(value); dialog.setBusy(value); };

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        // A second click can come before the button is off.
        if (running.current || !ready) return;
        running.current = true;
        try {
            if (guard && !(await confirmGuardrail(guard))) return;
            setError('');
            working(true);
            const { row, approval } = await write();
            if (approval && approval.status !== 'waiting') return setError(OVER[approval.status] ?? done);
            if (approval) toast.info('Someone else must approve this first. Nothing has changed yet.');
            else toast.success(done);
            dialog.close(row);
        } catch (reason) {
            setError(billingErrorCode(reason) === 'record_changed'
                ? 'This changed since you opened it. What you see now is up to date. Look at it, then click again.'
                : reason instanceof Error ? reason.message : 'This did not work. Try again.');
        } finally {
            running.current = false;
            working(false);
        }
    };

    return (
        <form className="modal-pad billing-admin-form" onSubmit={(event) => void submit(event)} noValidate>
            <h2 className="modal-title">{title}</h2>
            {intro && <div className="modal-message">{intro}</div>}
            {error && <div ref={alert} className="form-alert" role="alert">{error}</div>}
            {children}
            <div className="modal-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => dialog.close(null)}>Cancel</button>
                <button type="submit" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !ready}>{busy ? 'Working…' : submitText}</button>
            </div>
        </form>
    );
}
