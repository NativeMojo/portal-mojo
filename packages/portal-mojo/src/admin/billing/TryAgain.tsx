// "Try again", for the actions that take no request ID: a document of the books, a tax record, and the tax of a draft.
import { useQueryClient } from '@tanstack/react-query';
import { invalidateBilling, type BillingModel } from '../../billing';
import { toast } from '../../ui';

/** `said`: what to say when it worked. */
export function TryAgain<Row extends { id: number }, Full extends { id: number }>({ model, action = 'retry', id, said }: { model: BillingModel<Row, Full>; action?: string; id: number; said: (row: Full) => string }) {
    const qc = useQueryClient(), { mutateAsync, isPending } = model.useAction(action);
    const go = async () => {
        try {
            toast.success(said((await mutateAsync({ id, payload: true })).row!));
        } catch (error) {
            toast.error((error as Error).message);
        }
        // Also after a refusal: a draft then says what is wrong with it.
        void invalidateBilling(qc);
    };
    return <button type="button" className="btn btn-compact" disabled={isPending} onClick={(event) => { event.stopPropagation(); void go(); }}>Try again</button>;
}
