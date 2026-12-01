import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MojoError } from '../client/client';
import type { RecordFeedAdapter, FileReference, RecordFeedItem, RecordFeedPage } from '../client/record-feed';
import type { StartFileUploadOptions } from '../client/upload';
import { AttachmentQueue, type AttachmentQueueState } from './AttachmentQueue';
import { FeedFrame, ControlledRecordFeed, type RecordFeedCommonProps, type ControlledRecordFeedProps } from './RecordFeedControlled';
export type { ControlledRecordFeedProps } from './RecordFeedControlled';

export interface AdapterRecordFeedProps extends RecordFeedCommonProps {
    adapter: RecordFeedAdapter;
    items?: never;
    onSend?: never;
    isSending?: never;
    error?: never;
    attachmentUpload?: {
        destination: StartFileUploadOptions;
        expectedGroupId: number | null;
    };
}

export type RecordFeedProps = AdapterRecordFeedProps | ControlledRecordFeedProps;

interface MutationContext {
    snapshot: RecordFeedPage | undefined;
    tempId: string;
    startedAt: number;
}

interface SendVariables {
    text: string;
    attachment?: FileReference;
}

function AdapterFeed(props: AdapterRecordFeedProps) {
    const { adapter } = props;
    const queryClient = useQueryClient();
    const [draft, setDraft] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const ownSendRef = useRef(false);
    // The unsanitized restoration draft stays component-local. It never enters
    // MutationCache or Query cache for sensitive adapters.
    const restoreDraftRef = useRef('');
    const [attachmentState, setAttachmentState] = useState<AttachmentQueueState>({ files: [], busy: false });
    const [attachmentReset, setAttachmentReset] = useState(0);
    const [uncertain, setUncertain] = useState<{ text: string; attachmentId: number | null } | null>(null);
    const adapterScope = JSON.stringify(adapter.queryKey);
    useEffect(() => {
        setDraft('');
        restoreDraftRef.current = '';
        setAttachmentState({ files: [], busy: false });
        setUncertain(null);
    }, [adapterScope]);
    useEffect(() => {
        if (props.showInput !== false && !props.disabled) return;
        setDraft('');
        restoreDraftRef.current = '';
        setAttachmentState({ files: [], busy: false });
        setUncertain(null);
    }, [props.disabled, props.showInput]);
    const query = useQuery({
        queryKey: adapter.queryKey,
        queryFn: () => adapter.fetch(),
    });
    const author = props.currentUser ?? {
        id: props.currentUserId ?? null,
        name: 'You',
    };

    const mutation = useMutation<RecordFeedItem, Error, SendVariables, MutationContext>({
        mutationFn: ({ text, attachment }) => adapter.addNote({ text, attachment }),
        onMutate: async ({ text, attachment }) => {
            await queryClient.cancelQueries({ queryKey: adapter.queryKey, exact: true });
            const snapshot = queryClient.getQueryData<RecordFeedPage>(adapter.queryKey);
            const tempId = `record-feed-temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            const startedAt = Math.floor(Date.now() / 1000);
            const temporary: RecordFeedItem = {
                id: tempId,
                kind: 'comment',
                created: Math.floor(Date.now() / 1000),
                content: text,
                author,
                metadata: {},
                raw: {},
                attachment: attachment ?? null,
                pending: true,
            };
            queryClient.setQueryData<RecordFeedPage>(adapter.queryKey, (current) => ({
                items: [...(current?.items ?? []), temporary],
                count: (current?.count ?? 0) + 1,
                hasEarlier: current?.hasEarlier ?? false,
            }));
            return { snapshot, tempId, startedAt };
        },
        onSuccess: (saved, _variables, context) => {
            queryClient.setQueryData<RecordFeedPage>(adapter.queryKey, (current) => {
                if (!current) return { items: [saved], count: 1, hasEarlier: false };
                const found = current.items.some((item) => item.id === context.tempId);
                return {
                    ...current,
                    items: found
                        ? current.items.map((item) => item.id === context.tempId ? saved : item)
                        : [...current.items, saved],
                };
            });
            requestAnimationFrame(() => textareaRef.current?.focus());
            setAttachmentReset((value) => value + 1);
            setUncertain(null);
        },
        onError: async (error, variables, context) => {
            if (context?.snapshot) {
                queryClient.setQueryData(adapter.queryKey, context.snapshot);
            } else {
                queryClient.removeQueries({ queryKey: adapter.queryKey, exact: true });
            }
            setDraft(restoreDraftRef.current);
            requestAnimationFrame(() => textareaRef.current?.focus());
            const ambiguous = !(error instanceof MojoError) || error.status <= 0 || error.status >= 500;
            if (!ambiguous || !context) return;
            const pending = { text: variables.text, attachmentId: variables.attachment?.id ?? null };
            setUncertain(pending);
            try {
                const page = await adapter.fetch();
                queryClient.setQueryData(adapter.queryKey, page);
                const previousIds = new Set(context.snapshot?.items.map((item) => item.id) ?? []);
                const saved = page.items.find((item) => !previousIds.has(item.id)
                    && wireTimestamp(item.created) >= context.startedAt - 1
                    && item.content === variables.text
                    && (item.attachment?.id ?? null) === pending.attachmentId);
                if (saved) {
                    setDraft('');
                    setAttachmentReset((value) => value + 1);
                }
                setUncertain(null);
            } catch {
                // Keep the uncertain state and attachment candidate. Changing
                // the draft/attachment is the explicit escape from blind replay.
            }
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: adapter.queryKey, exact: true });
        },
    });

    const changeDraft = (value: string) => {
        if (mutation.error) mutation.reset();
        if (uncertain && value !== restoreDraftRef.current) setUncertain(null);
        setDraft(value);
    };
    const submit = (text: string, originalDraft: string) => {
        if (mutation.isPending) return;
        ownSendRef.current = true;
        restoreDraftRef.current = originalDraft;
        setDraft('');
        mutation.mutate({
            text: adapter.sanitizeDraft ? adapter.sanitizeDraft(text) : text,
            attachment: attachmentState.files[0],
        });
    };

    const attachmentUpload = props.attachmentUpload;
    useEffect(() => {
        if (!uncertain) return;
        if ((attachmentState.files[0]?.id ?? null) !== uncertain.attachmentId) setUncertain(null);
    }, [attachmentState.files, uncertain]);
    const attachment = attachmentUpload && props.showInput !== false ? (
        <AttachmentQueue
            key={`${adapter.kind}:${adapter.parentId}:${adapter.groupId ?? 'global'}:${attachmentUpload.destination.fileManagerId ?? 'default'}:${attachmentUpload.destination.groupId ?? 'global'}:${attachmentUpload.destination.use ?? ''}`}
            consumerKey={`record:${adapter.kind}:${adapter.parentId}:${adapter.groupId ?? 'global'}:${attachmentUpload.destination.fileManagerId ?? 'default'}:${attachmentUpload.destination.groupId ?? 'global'}:${attachmentUpload.destination.use ?? ''}`}
            capacity={1}
            destination={attachmentUpload.destination}
            expectedGroupId={attachmentUpload.expectedGroupId}
            disabled={Boolean(props.disabled) || mutation.isPending}
            resetKey={attachmentReset}
            onChange={setAttachmentState}
        />
    ) : null;

    return (
        <FeedFrame
            {...props}
            items={query.data?.items ?? []}
            loading={query.isPending}
            loadError={query.error}
            onRetry={() => { void query.refetch(); }}
            hasEarlier={query.data?.hasEarlier}
            mutationError={uncertain
                ? 'Delivery could not be confirmed. Refresh the activity, or change the draft or attachment before sending again.'
                : mutation.error?.message}
            sending={mutation.isPending}
            draft={draft}
            setDraft={changeDraft}
            onSubmit={submit}
            textareaRef={textareaRef}
            ownSendRef={ownSendRef}
            composerAddon={attachment}
            submitBlocked={attachmentState.busy || Boolean(uncertain)}
        />
    );
}

function wireTimestamp(value: number | string): number {
    if (typeof value === 'number') return value < 1e12 ? value : Math.floor(value / 1000);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

/**
 * Record-scoped activity/comment feed. Adapter mode owns Query + exact
 * optimistic cache behavior; controlled mode is ready for streaming owners.
 */
export function RecordFeed(props: RecordFeedProps) {
    return 'adapter' in props && props.adapter
        // A record/group switch is a new composer and scroll context, not
        // just a new Query. Remounting on the structural key prevents draft,
        // mutation/error, and bottom-pin refs from crossing records.
        ? <AdapterFeed key={JSON.stringify(props.adapter.queryKey)} {...props} />
        : <ControlledRecordFeed {...props as ControlledRecordFeedProps} />;
}
