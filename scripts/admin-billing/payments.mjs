import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, api, buttons, choose, click, clickTwice, closed, create, dialog, escape, forget, hold, input, list, main, menu, menuItems, money, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

const customer = async (name = 'Acme Corp') => (await list('account')).find((row) => row.name === name && row.currency === 'USD' && row.mode === 'live');
const today = () => new Date().toISOString().slice(0, 10);
let count = 0;
/** A payment that the pages did not make. */
const paid = async (amount, more = {}) => { const { id, revision } = await customer(); return create('payment', { account: id, expected_revision: revision, amount, method_kind: 'check', received_on: today(), reference: `PAY-${++count}`, ...more }); };
const issued = async (amount) => write('invoice', await create('invoice', { account: (await customer()).id, lines: [{ description: 'Work', quantity: 1, unit_amount: amount }] }), 'issue');
const now = ({ id }) => api(`/api/billing/payment/${id}`);
/** Its record, from the list. */
const show = async (payment, user = OPERATOR, business) => { await open(`/payments?search=${payment.reference}`, user, business); await openRow(payment.reference); await opened(payment.reference); forget(); };

export default {
    'recording a payment asks for a customer by name, and a double click makes one': async () => {
        await open('/payments', OPERATOR);
        await click('Record a payment');
        await opened('Record a payment');
        await choose('Customer', 'Acme Corp · USD');
        const before = await customer();
        await wait(() => input('Reference'), 'the form of this customer');
        for (const label of dialog().querySelectorAll('label')) assert.doesNotMatch(label.textContent, /\bIDs?\b/);
        await type('Amount (USD)', '45');
        await type('Reference', 'Check 4501');
        await wait(() => !buttons('Record payment')[0].disabled, 'the customer is read');
        const release = hold();
        await clickTwice('Record payment');
        assert(buttons('Cancel')[0].disabled && buttons('Working…')[0].disabled, 'the buttons are off while it is written');
        await escape();
        assert(dialog(), 'and Escape does not close the form');
        release();
        await said('Payment recorded');
        await closed();
        const made = sent('POST', '/api/billing/payment');
        assert.equal(made.length, 1);
        assert.deepEqual([made[0].body.account, made[0].body.amount], [before.id, 4500]);
        assert(!('group' in made[0].body), 'global Admin names no business');
        await wait(() => rows().some((row) => row.textContent.includes('Check 4501')), 'the list shows it');
    },
    'credit that was given is not money received, and can be taken back': async () => {
        await open('/payments', OPERATOR);
        await click('Give credit');
        await opened('Give credit');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => dialog().textContent.includes('Reason'), 'the form');
        await type('Amount (USD)', '7');
        assert(buttons('Give credit')[0].disabled, 'credit needs a reason');
        await type('Reason', 'Late delivery');
        await wait(() => !buttons('Give credit')[0].disabled, 'the customer is read');
        await click('Give credit', dialog());
        await said('Credit given');
        assert.equal(sent('POST', '/api/billing/payment')[0].body.method_kind, 'goodwill');
        await click('Credit given');
        await wait(() => rows().length && rows().every((row) => row.textContent.includes('Given')), 'only credit');
        await click('Money received');
        await wait(() => rows().length && rows().every((row) => !row.textContent.includes('Given')), 'only money');
        const [credit] = await list('payment', { method_kind: 'goodwill', sort: '-created' });
        await click('Credit given');
        await openRow('$7.00');
        await opened('It is not money received.');
        await menu('Take credit back');
        await type('Reason', 'By mistake');
        await click('Take credit back', dialog());
        await opened('no longer counts as credit');
        await click('Take credit back');
        await said('Credit taken back');
        assert.equal((await now(credit)).state, 'returned');
    },
    'a returned payment opens the bill it paid, after one question': async () => {
        const bill = await issued(5000), payment = await paid(5000, { invoices: [{ invoice: bill.id }] });
        await show(payment);
        await click('What it paid');
        await wait(() => dialog().textContent.includes(bill.number), 'the bill by its number');
        assert.equal(sent('GET', '/api/billing/invoice').length, 1, 'one request for the numbers');
        await menu('Return payment');
        await opened('did not arrive after all');
        assert(buttons('Return payment')[0].disabled, 'it needs a reason');
        await type('Reason', 'Bounced');
        await click('Return payment');
        await opened('is owed again');
        assert.equal(sent('POST', /./).length, 0, 'nothing is sent before the answer');
        await click('Return payment');
        await said('Payment returned');
        const [{ body }] = sent('POST', /\/payment\/\d+$/);
        assert.deepEqual([body.return_payment.reason, body.return_payment.expected_revision, 'group' in body], ['Bounced', payment.revision, false]);
        assert.equal((await api(`/api/billing/invoice/${bill.id}`)).balance_amount, 5000);
        await wait(() => dialog().textContent.includes('taken back'), 'the record shows it');
        assert(!(await menuItems()).includes('Return payment'), 'only once');
    },
    'a return above the limit waits for another person': async () => {
        const waiting = async () => (await list('approval', { state: 'waiting', kind: 'payment_return' })).length;
        const payment = await paid(450_000), before = await waiting(), issuer = (await list('issuer')).find((row) => row.slug === 'northwind');
        // The limit went down after the payment.
        const full = await api(`/api/billing/issuer/${issuer.id}`), limit = full.second_approval_amount;
        await open('/payments', SUPERUSER);
        await api(`/api/billing/issuer/${issuer.id}`, { method: 'POST', body: { second_approval_amount: 400_000, expected_revision: full.revision } });
        await show(payment);
        await menu('Return payment');
        await type('Reason', 'Bounced');
        await click('Return payment', dialog());
        await opened('is owed again');
        await click('Return payment');
        await said('Someone else must approve this first. Nothing has changed yet.');
        await closed(1);
        assert.deepEqual([(await now(payment)).state, await waiting()], ['cleared', before + 1]);
        // Put the limit back: raising it takes two people.
        await open('/payments', SUPERUSER);
        const lowered = await api(`/api/billing/issuer/${issuer.id}`);
        await api(`/api/billing/issuer/${issuer.id}`, { method: 'POST', body: { second_approval_amount: limit, expected_revision: lowered.revision } }).catch(() => {});
        const [raise] = await list('approval', { state: 'waiting', kind: 'limit_change' });
        await open('/payments', OPERATOR);
        assert.equal((await write('approval', raise, 'approve')).status, 'approved');
    },
    'a payment that came through the provider is not returned here': async () => {
        await open('/payments', OPERATOR);
        const online = (await list('payment', { state: 'cleared' })).find((row) => row.attempt_id != null);
        await open(`/payments?method_kind=${online.method_kind}`, OPERATOR);
        await openRow(money(online.amount, online.currency));
        await opened('It came through the payment provider');
        assert.deepEqual(await menuItems(), []);
    },
    'the online tries say what happened and what a person has to do': async () => {
        await open('/payments?billing_tab=online&status=held', OPERATOR);
        await wait(() => rows().length === 1, 'the one that needs a person');
        await click(rows()[0]);
        await opened('Settle it at the provider');
        assert.deepEqual(await menuItems(), [], 'nothing here can settle it');
        assert(!/undefined|Invoice \d+$/.test(dialog().textContent));
        await click('Received', main());
        await wait(() => main().textContent.includes('How it was paid'), 'the payments');
    },
    'nobody sees a button without its permission': async () => {
        const payment = await paid(1200);
        await show(payment, VIEWER);
        assert.deepEqual(await menuItems(), []);
        assert.equal(buttons('Record a payment', main()).length + buttons('Give credit', main()).length, 0);
        const member = async (permissions) => { await open('/payments', SUPERUSER); await api('/api/group/member/193', { method: 'POST', body: { permissions } }); };
        await member({ manage_billing: 0, record_payments: 1 });
        try {
            await show(payment, MEMBER, BUSINESS);
            assert.deepEqual(await menuItems(), ['Return payment']);
            assert.equal(buttons('History').length, 0, 'the history needs a permission of its own');
            await click('Record a payment', main());
            await choose('Customer', 'Acme Corp · USD');
            await wait(() => dialog().textContent.includes('Reference'), 'the form');
            await type('Amount (USD)', '1');
            await wait(() => !buttons('Record payment')[0].disabled, 'the customer is read');
            await click('Record payment');
            await said('Payment recorded');
            assert.equal(sent('POST', '/api/billing/payment')[0].body.group, BUSINESS, 'made in this business');
            for (const call of sent('GET', /./).filter((found) => !/\/\d+$/.test(found.path))) assert.equal(Number(call.params.group), BUSINESS, call.path);
        } finally { await member({ manage_billing: 1, record_payments: 0 }); }
    },
};
