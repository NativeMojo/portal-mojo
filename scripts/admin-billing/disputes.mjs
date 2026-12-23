import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, VIEWER, answer, api, buttons, choose, click, closed, dialog, forget, list, main, member, open, opened, openRow, rows, said, sent, wait } from './harness.mjs';

const TAB = '/payments?billing_tab=disputes';
const says = (text) => wait(() => dialog().textContent.includes(text), `the record must say "${text}"`);
/** Its record, from the list. */
const show = async (amount, status, user = OPERATOR, business) => { await open(`${TAB}&status=${status}`, user, business); await openRow(amount); await opened('Number at the provider'); forget(); };

export default {
    'what must be answered comes first, by its last day': async () => {
        await open(TAB, OPERATOR);
        await click('To answer', main());
        await wait(() => rows().length === 3 && rows().every((row) => row.textContent.includes('To answer')), 'the open ones');
        const due = (await list('dispute', { status: 'open', sort: 'due_at' })).map((row) => row.account.name);
        await wait(() => sent('GET', '/api/billing/dispute').at(-1).params.sort === 'due_at' && rows().every((row, index) => row.children[1].textContent.trim() === due[index]), 'the soonest first');
        await click('Which payment?', main());
        await wait(() => rows().length === 1 && rows()[0].textContent.includes('$600.00'), 'the return that nobody knows the payment of');
        await click('All', main());
        await wait(() => rows().length > 3 && sent('GET', '/api/billing/dispute').at(-1).params.sort === '-opened_at', 'the newest first');
        await open(`${TAB}&sort=amount`, OPERATOR);
        await wait(() => rows().length > 3, 'the list of a link');
        assert(sent('GET', '/api/billing/dispute').every(({ params }) => params.sort === 'amount'), 'in the order of the link');
    },
    'each says what it means and what to do': async () => {
        for (const [amount, status, ...texts] of [
            ['$267.38', 'open', "on the provider's site", 'The bank holds $267.38. Until it is decided, the bill is owed again. Without an answer the money is lost.', 'Fraudulent'],
            ['$97.70', 'open', "on the provider's site", 'The bank only asks. No money is gone yet.', 'Product not received'],
            ['$50.00', 'won', 'Decided for you', 'The money is back.'],
            ['$800.00', 'lost', 'Decided for the customer', 'The bill is owed again.'],
            ['$300.00', 'lost', 'The bank took a payment back', 'Nobody can contest it. The bill is owed again.'],
        ]) {
            await show(amount, status);
            for (const text of texts) await says(text);
            assert.equal(buttons('Choose the payment').length, 0);
        }
        await click([...dialog().querySelectorAll('.billing-admin-link')].at(-1));
        await opened('How it was paid');
        await click('Money back');
        await click(await wait(() => buttons('Open dispute')[0], 'the payment has the return'));
        await opened('Nobody can contest it.');
    },
    'a returned transfer is taken from the payment that a person chooses, and the rest asks again': async () => {
        await show('$600.00', 'lost', VIEWER);
        await says('Someone who records payments must choose.');
        assert.equal(buttons('Choose the payment').length, 0);
        await show('$600.00', 'lost');
        await says('Until you choose, transfers of this customer cannot be used or refunded.');
        await click('Choose the payment');
        await opened('you choose again for the rest');
        const asked = await wait(() => sent('GET', '/api/billing/payment')[0], 'the payments of this customer');
        assert.deepEqual([asked.params.method_kind, asked.params.state, String(asked.params.attempt__isnull)], ['bank', 'cleared', 'false']);
        const [first] = await list('dispute', { payment__isnull: true }), [payment] = (await list('payment', { account: first.account.id, method_kind: 'bank' })).filter((row) => row.amount === 50_000);
        assert(buttons('Take it from this payment')[0].disabled, 'nothing is chosen yet');
        await choose('Payment', payment.provider_ref);
        await click('Take it from this payment');
        await opened('Its bills are owed again.');
        await click('Take it from this payment');
        await said('Payment chosen');
        await closed(1);
        const [{ body }] = sent('POST', /\/dispute\/\d+$/);
        assert.deepEqual([body.set_payment.payment, body.set_payment.expected_revision], [payment.id, first.revision]);
        await says('Nobody can contest it. The bill is owed again.');
        const after = await api(`/api/billing/payment/${payment.id}`);
        assert.deepEqual([after.state, (await api(`/api/billing/invoice/${after.allocations[0].invoice_id}`)).balance_amount], ['returned', 50_000]);
        const [rest, ...more] = await list('dispute', { payment__isnull: true });
        assert.deepEqual([rest.amount, rest.provider_ref, more.length], [10_000, first.provider_ref, 0]);
        await wait(() => rows().some((row) => row.textContent.includes('$100.00') && row.textContent.includes('Which payment?')), 'the rest is in the list');
    },
    'a customer without such a payment says so': async () => {
        const release = answer('/api/billing/payment', () => []);
        await show('$100.00', 'lost');
        await click('Choose the payment');
        await opened('This customer has no such payment. Look it up at the provider.');
        assert(buttons('Take it from this payment')[0].disabled);
        release();
    },
    'someone who may only refund sees them too, and chooses nothing': async () => {
        await member({ manage_billing: 0, refund_payments: 1 });
        try {
            await show('$50.00', 'won', MEMBER, BUSINESS);
            await says('The money is back.');
            assert.equal(dialog().querySelectorAll('.billing-admin-link').length, 1, 'only the payment opens');
        } finally { await member({ manage_billing: 1, refund_payments: 0 }); }
    },
};
