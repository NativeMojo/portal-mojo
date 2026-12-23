import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, VIEWER, api, at, buttons, click, dialog, forget, list, main, money, open, openRow, opened, rows, sent, wait } from './harness.mjs';

const TAB = '/payments?billing_tab=payouts';
const facts = (label) => [...dialog().querySelectorAll('.detail-section > *')].find((found) => found.textContent.startsWith(label))?.textContent.slice(label.length);
const show = async (amount) => { await open(TAB, VIEWER); await openRow(amount); await opened('Number at the provider'); };

export default {
    'the payouts, and the ones that somebody must check': async () => {
        await open(TAB, VIEWER);
        await wait(() => rows().length === 5, 'every payout');
        assert.match(rows()[0].textContent, /\$629\.60.*Northwind.*On its way.*Not known yet/);
        await click('To check', main());
        await wait(() => rows().length === 2, 'two to check');
        assert(rows()[0].textContent.includes('Does not add up') && rows()[1].textContent.includes('Not listed'));
    },
    'what is in one, whose it is, and the fees that accounting books': async () => {
        const [row] = (await list('payout')).filter((found) => found.amount === 8_625), found = await api(`/api/billing/payout/${row.id}`);
        // What the books of that day say.
        const csv = (await api('/api/billing/accounting/export', { params: { issuer: 'northwind', mode: 'live', starts_on: row.arrives_on, ends_on: row.arrives_on } })).content;
        const [head, ...lines] = csv.replace('\uFEFF', '').trim().split('\r\n').map((line) => line.split(',')), column = (name) => head.indexOf(name);
        const fees = lines.filter((line) => line[column('kind')] === 'payout' && line[column('line_kind')] === 'fee');
        assert.equal(fees.length, 1);
        await show('$86.25');
        assert.equal(facts('Fees'), `$${(-fees[0][column('amount')]).toFixed(2)}`);
        forget();
        await click('What is in it');
        await wait(() => rows(dialog()).length === found.items.length && !dialog().textContent.includes('…'), 'its rows with names');
        const asked = sent('GET', '/api/billing/payment');
        assert.deepEqual(asked.map(({ params }) => [...new Set(String(params.id__in).split(','))].length), [3], 'the payments of the page, once');
        for (const item of found.items) assert(rows(dialog()).some((entry) => entry.textContent.includes(money(item.gross_amount, 'USD')) && entry.textContent.endsWith(money(item.net_amount, 'USD'))));
        await click(rows(dialog()).find((entry) => entry.textContent.startsWith('Dispute or return')));
        await opened('taken back');
    },
    'no fees while nobody knows what is in it': async () => {
        for (const [amount, text] of [['$629.60', 'The provider lists what is in it about a day later.'], ['$210.00', "Book it by hand from the provider's report."]]) {
            await show(amount);
            assert(dialog().textContent.includes(text));
            assert.deepEqual([facts('Fees'), buttons('What is in it').length], [undefined, 0]);
        }
        await show('$480.00');
        assert(dialog().textContent.includes('Does not add up') && facts('Fees') === '$5.00');
    },
    'one business sees none of them': async () => {
        for (const user of [MEMBER, OPERATOR]) {
            await open(TAB, user, BUSINESS);
            await wait(() => rows().length, 'its payments');
            assert.deepEqual([...main().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent.trim()), ['Received', 'Online tries', 'Refunds', 'Disputes and returns']);
            assert.equal(sent('GET', '/api/billing/payout').length, 0, at());
        }
    },
};
