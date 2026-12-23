// The saved payment methods, and automatic payment, which charges the default one.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useHref } from 'react-router-dom';
import * as fmt from '../../ui/format';
import { modal } from '../../ui/modal';
import { toast } from '../../ui/toast';
import { Badge } from '../../ui/ui';
import { useMyAutopay, useMyBillingAction, useMyMethods } from '../hooks';
import { money } from '../money';
import { invalidateBilling } from '../request';
import type { MyAccount, MyAutopay, MyPaymentMethod } from '../types';
import { openAutopay } from './dialogs';
import { Fact, Pending, methodName, sayError, usable, type PageProps } from './parts';

export function Methods({ account, base }: PageProps) {
    const methods = useMyMethods(account.uuid), autopay = useMyAutopay(account.uuid);
    if (!methods.data || !autopay.data) return <Pending query={methods.error ? methods : autopay} />;
    return (
        <div className="bill-stack">
            <Saved account={account} base={base} methods={methods.data.rows} canSave={methods.data.can_save} charged={autopay.data.enabled ? autopay.data.method : null} />
            <Autopay account={account} autopay={autopay.data} methods={methods.data.rows} />
        </div>
    );
}

/** Back from the provider's page: read its methods once, then show them. */
export function MethodAdded({ account, base }: PageProps) {
    const qc = useQueryClient(), read = useMyMethods(account.uuid, { refresh: true });
    // On the way out, or this one would be asked twice.
    useEffect(() => () => { void invalidateBilling(qc); }, [qc]);
    return read.isSuccess && read.isFetchedAfterMount ? <Navigate to={`${base}/methods`} replace /> : <Pending query={read} />;
}

function Saved({ account, base, methods, canSave, charged }: PageProps & { methods: MyPaymentMethod[]; canSave: boolean; charged: MyPaymentMethod | null }) {
    const returnUrl = new URL(useHref(`${base}/methods/added`), window.location.href).href;
    const save = useMyBillingAction('save_method'), makeDefault = useMyBillingAction('default_method'), remove = useMyBillingAction('remove_method');
    const busy = save.isPending || makeDefault.isPending || remove.isPending;

    const add = async () => {
        try {
            const { result } = await save.mutateAsync({ values: { account: account.uuid, return_url: returnUrl } });
            window.location.assign(result!.redirect_url as string);
        } catch (error) { sayError(error); }
    };
    const takeAway = async (method: MyPaymentMethod) => {
        const sure = await modal.confirm({
            title: `Remove ${methodName(method)}?`, confirmText: 'Remove', danger: true,
            message: charged?.uuid === method.uuid ? 'Automatic payment charges this one. Without it there is nothing to charge.' : 'It can no longer be used to pay.',
        });
        if (sure) remove.mutate({ uuid: method.uuid }, { onError: sayError });
    };
    return (
        <section className="panel panel-pad" aria-label="Payment methods">
            <header className="bill-head">
                <h3 className="panel-title">Payment methods</h3>
                {account.can.pay && canSave && <button type="button" className="btn btn-compact bill-end" disabled={busy} onClick={() => void add()}><i className="bi bi-plus-lg" aria-hidden="true" /> Add</button>}
            </header>
            {!methods.length && <p className="dim">There is no saved payment method.</p>}
            {methods.map((method) => (
                <div key={method.uuid} className="bill-item" role="group" aria-label={methodName(method)}>
                    <span>
                        <i className={`bi ${method.kind === 'bank' ? 'bi-bank' : 'bi-credit-card'}`} aria-hidden="true" /> {methodName(method)}
                        {method.exp_month && method.exp_year && <small>Expires {String(method.exp_month).padStart(2, '0')}/{method.exp_year}</small>}
                    </span>
                    {method.is_default && <Badge tone="info">Default</Badge>}
                    {method.needs_action && <Badge tone="warning">Needs attention</Badge>}
                    {account.can.pay && (
                        <span className="bill-actions bill-end">
                            {!method.is_default && !method.needs_action && <button type="button" className="btn btn-compact" disabled={busy} onClick={() => makeDefault.mutate({ uuid: method.uuid }, { onError: sayError })}>Make default</button>}
                            <button type="button" className="btn btn-compact" disabled={busy} onClick={() => void takeAway(method)}>Remove</button>
                        </span>
                    )}
                </div>
            ))}
        </section>
    );
}

function Autopay({ account, autopay, methods }: { account: MyAccount; autopay: MyAutopay; methods: MyPaymentMethod[] }) {
    const stop = useMyBillingAction('autopay'), { enabled, method } = autopay;
    const charged = method && !method.needs_action ? method : null, missing = usable(methods).length ? 'Choose a default payment method' : 'Add a payment method';

    const change = async () => {
        if (await openAutopay(account)) toast.success(enabled ? 'The limit was changed.' : 'Automatic payment is on.');
    };
    const turnOff = async () => {
        const sure = await modal.confirm({ title: 'Turn off automatic payment?', message: 'Nothing is charged by itself any more. You pay each bill yourself.', confirmText: 'Turn off' });
        if (sure) stop.mutate({ values: { account: account.uuid, enabled: false } }, { onError: sayError });
    };
    return (
        <section className="panel panel-pad bill-stack" aria-label="Automatic payment">
            <header className="bill-head"><h3 className="panel-title">Automatic payment</h3><Badge tone={enabled ? 'success' : 'muted'}>{enabled ? 'On' : 'Off'}</Badge></header>
            {enabled ? (
                <>
                    {!charged && <p className="bill-banner bill-banner-warning">There is nothing to charge. {missing}.</p>}
                    <dl className="bill-facts">
                        <Fact label="Payment method">{charged && methodName(charged)}</Fact>
                        <Fact label="Limit">{autopay.max_amount == null ? 'No limit' : money(autopay.max_amount, account.currency)}</Fact>
                    </dl>
                    <p>For plan bills due from {fmt.date(autopay.starts_on)}. Your credit is used first, then the payment method.</p>
                </>
            ) : <p>It pays the bills of your plans when they are due, and never other bills. Your credit is used first, then your default payment method.</p>}
            {account.can.pay && (
                <div className="bill-actions">
                    <button type="button" className={enabled ? 'btn' : 'btn btn-primary'} disabled={!charged} onClick={() => void change()}>{enabled ? 'Change limit' : 'Turn on'}</button>
                    {enabled && <button type="button" className="btn" disabled={stop.isPending} onClick={() => void turnOff()}>Turn off</button>}
                    {!enabled && !charged && <span className="dim">{missing} first</span>}
                </div>
            )}
        </section>
    );
}
