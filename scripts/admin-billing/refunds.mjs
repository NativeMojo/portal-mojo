import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, answer, api, buttons, click, closed, dialog, forget, input, list, main, member, menu, menuItems, money, open, openRow, opened, rows, said, sent, type, wait, withLimit, write } from './harness.mjs';

const now = ({ id }) => api(`/api/billing/payment/${id}`);
/** The online payment that is, or was, on this bill, or the one that came before any bill. */
async function paidFor(description) {
    const bills = await Promise.all((await list('invoice', { state: 'issued' })).map(({ id }) => api(`/api/billing/invoice/${id}`)));
    const bill = bills.find((row) => row.lines.some((line) => line.description === description));
    return now({ id: bill.allocations[0].payment_id });
}
const credit = async () => (await list('payment', { method_kind: 'card' })).find((row) => row.amount === 40_000 && row.account.name === 'Acme Corp');
const show = async (payment, user = OPERATOR, business) => {
    await open(`/payments?search=${payment.provider_ref || payment.reference}`, user, business);
    await openRow(payment.account.name);
    await opened('How it was paid');
    forget();
};
const says = (text) => wait(() => dialog().textContent.includes(text), `the record must say "${text}"`);
const refund = async (amount) => {
    await click('Refund');
    await opened('It goes back the way it came.');
    if (amount) await type('Amount (USD)', amount);
    await type('Reason', 'Sent back');
    await click('Send money back');
    await opened('Nobody can stop it after this.');
    await click('Send money back');
};

export default {
    'what is left of an online payment goes back, and no more': async () => {
        await open('/payments', OPERATOR);
        const payment = await credit();
        // Another part may have used some of it.
        const left = (await now(payment)).unused_amount;
        assert(left > 25_000);
        await show(payment);
        await says(`$400.00, $100.00 sent back, ${money(left, 'USD')} not used yet`);
        await click('Refund');
        await opened(`At most ${money(left, 'USD')}`);
        assert.equal(input('Amount (USD)').value, (left / 100).toFixed(2), 'it starts with the most');
        await type('Reason', 'Sent back');
        await type('Amount (USD)', ((left + 1) / 100).toFixed(2));
        assert(buttons('Send money back')[0].disabled, 'more than what is left');
        await click('Cancel');
        const release = answer(`/api/billing/payment/${payment.id}`, (row) => ({ ...row, account: { ...row.account, credit_amount: 8000 } }));
        await show(payment);
        await click('Refund');
        await opened('At most $80.00');
        assert.equal(input('Amount (USD)').value, '80.00', 'the rest is on other bills already');
        release();

        await show(payment);
        await refund('50');
        await said('The money is on its way back');
        const [{ body }, ...more] = sent('POST', /./);
        assert.deepEqual([more.length, body.refund.amount, body.refund.reason, body.refund.expected_revision], [0, 5000, 'Sent back', payment.revision]);
        await says(`$400.00, $150.00 sent back, ${money(left - 5000, 'USD')} not used yet`);
        await click('Money back');
        await wait(() => buttons('Open refund').length === 2, 'both refunds');
        await click(buttons('Open refund').at(-1));
        await opened('back to the customer');
        await wait(() => rows().some((row) => row.textContent.includes('$150.00 sent back')), 'the list says it too');
    },
    'from the approval limit a second person decides': async () => {
        await open('/payments', OPERATOR);
        const payment = await credit(), left = (await now(payment)).unused_amount;
        await withLimit(20_000, async () => {
            await show(payment, SUPERUSER);
            await refund();
            await said('Someone else must approve this first. Nothing has changed yet.');
            assert.equal((await now(payment)).refunded_amount, 15_000);
            await open('/approvals?kind=refund', OPERATOR);
            await openRow('Refund a payment');
            await opened(`Refund a payment, ${money(left, 'USD')}`);
            await click('Approve');
            await opened('It is done as soon as you approve.');
            await click('Approve');
            await said('Approved and done');
        });
        assert.deepEqual([(await now(payment)).refunded_amount, (await now(payment)).unused_amount], [15_000 + left, 0]);
    },
    'a payment of which everything went back needs nothing more': async () => {
        await open('/payments', OPERATOR);
        await show(await paidFor('Spare camera'));
        await says('$493.62, sent back');
        assert.equal(buttons('Refund').length, 0);
        assert(!dialog().textContent.includes('Someone who makes bills') && !dialog().textContent.includes('Nothing is left'), 'and it needs no reason');
    },
    'without a Refund button the record says why, to whoever may refund': async () => {
        for (const [description, headline, why] of [
            ['Door sensors', 'taken back', ''],
            ['Cable set', 'all of it used', 'Nothing is left to send back. First make a credit note on the bill.'],
            ['Turnstile', '$100.00 not used yet', 'The bank can still take this back until'],
        ]) {
            await open('/payments', OPERATOR);
            const payment = await paidFor(description);
            await show(payment);
            await says(headline);
            await says(why);
            assert.equal(buttons('Refund').length, 0, description);
            assert.deepEqual(await menuItems(), []);
            await show(payment, VIEWER);
            assert(!why || !dialog().textContent.includes(why), 'nobody else asked');
        }
        await open('/payments', OPERATOR);
        const payment = await paidFor('Cable set');
        // The bank took a part of it, and the rest is credit.
        const release = answer(`/api/billing/payment/${payment.id}`, (row) => ({ ...row, unused_amount: 5000, disputes: row.disputes.map((found) => ({ ...found, taken_amount: 4770 })) }));
        await show(payment);
        await says('The bank has money of this payment. Wait for its decision.');
        assert.equal(buttons('Refund').length, 0);
        release();
        await open('/payments', OPERATOR);
        const late = await paidFor('Turnstile'), over = answer(`/api/billing/payment/${late.id}`, (row) => ({ ...row, hold_until: Math.floor(Date.now() / 1000) - 60 }));
        await show(late);
        await wait(() => buttons('Refund').length === 1, 'it can be refunded once the bank can no longer take it back');
        assert(!dialog().textContent.includes('The bank can still take this back'));
        over();
    },
    'money that was recorded by hand and sent back is returned here, or it stays credit': async () => {
        await open('/payments', OPERATOR);
        const [check] = await list('payment', { reference: 'Check 2210' });
        for (const unused_amount of [0, 5000]) {
            const release = answer(`/api/billing/payment/${check.id}`, (row) => ({ ...row, unused_amount }));
            await show(check);
            await says(unused_amount ? '$50.00 not used yet' : 'all of it used');
            assert.equal(dialog().textContent.includes('Recorded by hand. If you send this money back, choose Return payment, or the customer can still spend it. If you keep a part, record that part again.'), unused_amount > 0);
            release();
        }
        await menu('Return payment');
        await opened('as when a check bounced, or you sent it back.');
    },
    'more went back than was left': async () => {
        await open('/payments', OPERATOR);
        await show(await paidFor('Lanyards'));
        await says('$120.00, $20.00 sent back, the rest is used');
        await says('$20.00 more was sent back than was left');
        await says('Make a credit note on its bill that comes to $20.00 with its tax.');
        assert(!dialog().textContent.includes('Nothing is left') && !buttons('Refund').length, 'only this credit note is needed');
    },
    'the refunds say what became of the money': async () => {
        await open('/payments?billing_tab=refunds', OPERATOR);
        await click('Waits for the customer', main());
        await wait(() => rows().length === 1, 'the one that waits');
        await click(rows()[0]);
        await opened('It waits up to 45 days.');
        await click('Close');
        await click('Failed', main());
        await wait(() => rows().length === 1 && rows()[0].textContent.includes('Failed'), 'the one that failed');
        await click(rows()[0]);
        await opened("went back to the customer's credit");
        await click('Open payment');
        await opened('How it was paid');
        await says('sent back');
    },
    'someone who may only refund reads nothing else, and is told who can help': async () => {
        await open('/payments', OPERATOR);
        const [byHand] = await list('payment', { reference: 'Check 2210' });
        const online = await credit(), bill = await write('invoice', await api('/api/billing/invoice', { method: 'POST', body: { idempotency_key: crypto.randomUUID(), account: online.account.id, lines: [{ description: 'Work', quantity: 1, unit_amount: 1000 }] } }), 'issue');
        await member({ manage_billing: 0, refund_payments: 1 });
        try {
            await open('/payments', MEMBER, BUSINESS);
            await wait(() => rows().length, 'the payments');
            assert.deepEqual([...main().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent), ['Received', 'Refunds', 'Disputes and returns']);
            assert.equal(buttons('Record a payment', main()).length, 0);
            for (const [unused_amount, words] of [
                [0, 'It is used on a bill. Someone who makes bills must first make a credit note.'],
                [5000, 'This was recorded by hand. Send the money back yourself, then ask someone who records payments to return it here. Until then the customer can spend it as credit.'],
            ]) {
                const release = answer(`/api/billing/payment/${byHand.id}`, (row) => ({ ...row, unused_amount }));
                await show(byHand, MEMBER, BUSINESS);
                await says(words);
                release();
            }
            assert.equal(dialog().querySelectorAll('.billing-admin-link').length, 0, 'the customer is only a name');
            assert.equal(buttons('What it paid').length + buttons('History').length, 0);
            const release = answer(`/api/billing/payment/${online.id}`, (row) => ({ ...row, refunded_amount: 0, unused_amount: 0 }));
            await show(online, MEMBER, BUSINESS);
            await says('It is used on a bill. Someone who makes bills must first make a credit note.');
            release();
            await click('Money back');
            await click(buttons('Open refund')[0]);
            await opened('back to the customer');
            for (const { path } of sent('GET', /./)) assert.match(path, /\/(payment|refund|dispute)(\/|$)/, 'nothing that the server would refuse');
        } finally {
            await member({ manage_billing: 1, refund_payments: 0 });
            await write('invoice', bill, 'void', { reason: 'A check' });
        }
    },
    'a credit note on a paid bill says how to send the money back': async () => {
        const words = 'To send it back, open the payment.';
        await open('/invoices?search=INV-00007', OPERATOR);
        const payment = await paidFor('Badge readers'), bill = await api(`/api/billing/invoice/${payment.allocations[0].invoice_id}`);
        for (const [number, paid] of [[bill.number, true], ['INV-00007', (await list('invoice', { number: 'INV-00007' }))[0].paid_amount > 0]]) {
            await open(`/invoices?search=${number}`, OPERATOR);
            await openRow(number);
            await wait(() => dialog()?.querySelector('[aria-haspopup="menu"]'), 'the bill');
            await menu('Credit note');
            await opened(`Credit ${number}`);
            assert.equal(dialog().textContent.includes(words), paid, number);
        }
    },
};
