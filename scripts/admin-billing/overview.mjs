import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, VIEWER, answer, at, click, day, list, main, money, open, rows, sent, wait } from './harness.mjs';

const card = (label) => [...main().querySelectorAll('.billing-admin-cards > *')].find((found) => found.textContent.startsWith(label));
const shown = async (label) => { const found = await wait(() => card(label)?.querySelector('a') && card(label), `the figure "${label}"`); return [...found.querySelectorAll('a')].map((link) => link.textContent).sort(); };
/** One sum for each currency, as text. */
const sums = (rows, field, currency = (row) => row.currency) => {
    const totals = {};
    for (const row of rows) totals[currency(row)] = (totals[currency(row)] ?? 0) + row[field];
    return Object.entries(totals).map(([code, amount]) => money(amount, code)).sort();
};

export default {
    'every figure is the sum of the records it links to, for each currency, without test money or given credit': async () => {
        await open('', OPERATOR);
        const counts = await wait(() => sent('GET', '/api/billing/invoice').find(({ params }) => params._mode === 'count'), 'the bills are counted');
        assert.equal(counts.params.mode, 'live', 'no test bill is counted: the examples have none that is late, failed, held or a draft');
        const invoices = await list('invoice'), payments = await list('payment'), accounts = await list('account');
        const issued = invoices.filter((row) => row.state === 'issued' && row.balance_amount > 0), owed = issued.filter((row) => row.mode === 'live');
        const late = owed.filter((row) => row.due_on < day());
        assert(new Set(owed.map((row) => row.currency)).size > 1 && issued.length > owed.length, 'the examples have two currencies and test bills');
        const recent = payments.filter((row) => row.state === 'cleared' && row.received_on >= day(-30)), live = (row) => accounts.find((account) => account.id === row.account.id).mode === 'live';
        const received = recent.filter((row) => row.method_kind !== 'goodwill' && live(row));
        assert(recent.some((row) => row.method_kind === 'goodwill') && recent.some((row) => !live(row)), 'the examples have given credit and test payments');
        assert.deepEqual(await shown('Owed'), sums(owed, 'balance_amount'));
        assert.deepEqual(await shown('Overdue'), sums(late, 'balance_amount'));
        assert.deepEqual(await shown('Received in 30 days'), sums(received, 'amount'));
        assert.deepEqual(await shown('Overdue bills'), [String(late.length)]);
        assert.deepEqual(await shown('Drafts'), [String(invoices.filter((row) => row.mode === 'live' && row.state === 'draft').length)]);
        for (const [label, autopay_state] of [['Charge failed', 'failed'], ["Waiting for the customer's OK", 'held']]) assert.deepEqual(await shown(label), [String(owed.filter((row) => row.autopay_state === autopay_state).length)], label);
        assert(owed.some((row) => row.autopay_state === 'failed') && owed.some((row) => row.autopay_state === 'held'), 'the examples have both');
        assert.deepEqual(await shown('Emails to check'), [String((await list('notice', { sent_at__isnull: true })).length)]);
        assert.deepEqual([await shown('Approvals waiting'), await shown('Payments that need a person'), await shown('Webhooks that need a person')], [['1'], ['1'], ['1']]);
        for (const label of ['Emails to check', 'Approvals waiting', 'Payments that need a person', 'Webhooks that need a person']) assert(card(label).textContent.includes('Also of test accounts'), `${label} says what it counts`);

        for (const [label, tab] of [['Charge failed', 'failed'], ["Waiting for the customer's OK", 'asking'], ['Emails to check', 'emails']]) assert.match(card(label).querySelector('a').getAttribute('href'), new RegExp(`/billing/follow-up\\?.*billing_tab=${tab}`));

        const disputes = (await list('dispute')).filter((row) => row.account.mode === 'live'), answer = disputes.filter((row) => row.status === 'open');
        assert.deepEqual([...sent('GET', '/api/billing/dispute').map(({ params }) => params.account__mode), ...sent('GET', '/api/billing/account').map(({ params }) => params.mode)], ['live', 'live', 'live'], 'none of a test account: the examples have no such dispute, return or transfer');
        assert.deepEqual(await shown('Disputes to answer'), [String(answer.length)]);
        assert.deepEqual(await shown('Returns without a payment'), [String(disputes.filter((row) => row.payment_id == null).length)]);
        assert.deepEqual(await shown('Customers with money that pays no bill'), [String(accounts.filter((row) => row.mode === 'live' && row.unplaced_amount).length)]);
        assert(card('Received in 30 days').textContent.includes('Before refunds'));
        assert.deepEqual(await shown('Bills that wait for tax'), [String(invoices.filter((row) => row.mode === 'live' && row.state === 'draft' && ['waiting', 'held'].includes(row.tax_status)).length)]);
        assert.deepEqual(await shown('Tax records that failed'), [String((await list('tax_record', { status: 'failed' })).length)]);
        assert(!card('Payment providers without an answer'), 'each of them answered today');

        const usd = owed.filter((row) => row.currency === 'USD');
        await click(card('Owed').querySelector('a[href*="currency=USD"]'));
        assert(at().startsWith('/billing/invoices?'));
        await wait(() => rows().length === Math.min(10, usd.length) && main().textContent.includes(`of ${usd.length}`), 'the figure opens the list of exactly these bills');
    },
    'what is rare opens its own list, and is not there without any': async () => {
        for (const [label, preset, row] of [['Disputes to answer', 'To answer', 'To answer'], ['Returns without a payment', 'Which payment?', 'Globex'], ['Customers with money that pays no bill', 'Money without a bill', 'Showcase Operator'], ['Bills that wait for tax', null, 'Engineering'], ['Tax records that failed', 'Failed', 'Failed']]) {
            await open('', OPERATOR);
            const [number] = await shown(label);
            await click(card(label).querySelector('a'));
            await wait(() => rows().length === Number(number) && (preset ? rows().every((found) => found.textContent.includes(row)) : rows().some((found) => found.textContent.includes(row))), `the list of "${label}"`);
            assert.equal(main().querySelector('[aria-pressed="true"]')?.textContent ?? null, preset);
        }
        const release = answer('/api/billing/provider', (reply) => ({ ...reply, count: 1 }));
        await open('', OPERATOR);
        assert.deepEqual(await shown('Payment providers without an answer'), ['1']);
        release();
        const { params } = sent('GET', '/api/billing/provider')[0], days = (Date.now() / 1000 - params.checked_through__lt) / 86_400;
        assert(params.is_active && days > 1.99 && days < 2.01, 'two days without an answer');
        await click(card('Payment providers without an answer').querySelector('a'));
        await wait(() => sent('GET', '/api/billing/provider').some((call) => Number(call.params.checked_through__lt) === params.checked_through__lt && !call.params._mode), 'the list of these providers');
        assert.equal(main().querySelector('[aria-pressed="true"]').textContent, 'No answer');
        // One business has none of them.
        await open('', MEMBER, BUSINESS);
        await shown('Owed');
        await wait(() => sent('GET', '/api/billing/dispute').length === 2 && sent('GET', '/api/billing/account').length === 1, 'they are counted');
        for (const label of ['Disputes to answer', 'Returns without a payment', 'Customers with money that pays no bill', 'Tax records that failed']) assert(!card(label), label);
        assert.equal(sent('GET', '/api/billing/tax_record').length + sent('GET', '/api/billing/provider').length, 0, 'these are of the whole company');
    },
    'each figure is asked for once': async () => {
        await open('', VIEWER);
        await shown('Owed');
        await shown('Webhooks that need a person');
        const asked = sent('GET', /./).map((call) => JSON.stringify([call.path, call.params]));
        assert.equal(new Set(asked).size, asked.length, 'no request is repeated');
    },
};
