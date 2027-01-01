import assert from 'node:assert/strict';
import { OPERATOR, VIEWER, answer, buttons, choose, click, clickTwice, closed, create, dialog, forget, hold, list, main, open, openRow, opened, rows, said, sent, server, wait, write } from './harness.mjs';

const { date } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/format.ts');

const byName = async (path, name) => (await list(path, { search: name })).find((row) => row.name === name || row.number === name);
/** The chosen bill is read before it can be paid. */
const payable = () => wait(() => buttons('Pay this bill')[0] && !buttons('Pay this bill')[0].disabled, 'the bill is here');
/** The Payments of a bill. */
const payments = async (number, user = OPERATOR) => { await open(`/invoices?search=${number}`, user); await openRow(number); await opened('Details'); await click('Payments'); };
const says = (text) => wait(() => dialog().textContent.includes(text), `the record must say "${text}"`);

export default {
    'a try that waits for a bank transfer says so, until when and what is missing': async () => {
        await open('/payments?billing_tab=online&status=action_required', VIEWER);
        await openRow('Waits for a bank transfer');
        await opened('A bank transfer is expected until');
        assert.match(dialog().textContent, /Still missing\$334\.05/);
        assert(!dialog().textContent.includes('30 minutes'));
        // On its bill too, as if nothing had arrived.
        const { id } = await byName('invoice', 'INV-00021'), release = answer('/api/billing/attempt', (found) => found.map((row) => ({ ...row, transfer: { ...row.transfer, missing_amount: row.amount } })));
        await payments('INV-00021');
        const [{ transfer }] = await list('attempt', { invoice: id, status: 'action_required' });
        await says(`A bank transfer is expected until ${date(transfer.waits_until)}`);
        await says('Still missing: $1,234.05.');
        assert.equal(buttons('Use what arrived').length, 0);
        release();
    },
    'a part of a transfer arrived, and staff use it': async () => {
        // The button waits for this answer, for whoever may use it.
        let returns = false;
        const release = answer('/api/billing/dispute', (found) => { returns = true; return found; });
        await payments('INV-00021', VIEWER);
        await says('$900.00 arrived, $334.05 is missing');
        await says('The customer can send the rest until');
        await wait(() => returns, 'the returns are read');
        // Coming back shows what is known by now.
        await click('Invoice');
        await click('Payments');
        await says('$900.00 arrived, $334.05 is missing');
        assert.equal(buttons('Use what arrived').length, 0);
        release();
        await payments('INV-00021');
        await click('Use what arrived');
        await opened('What it does not cover stays owed.');
        const bill = await byName('invoice', 'INV-00021');
        assert(dialog().textContent.includes('INV-00021, $1,234.05 owed'));
        forget();
        await payable();
        await click('Pay this bill');
        await said('The bank transfer is used');
        await closed(1);
        const { idempotency_key: key, ...values } = sent('POST', `/api/billing/invoice/${bill.id}`)[0].body.use_transfer;
        assert(key);
        assert.deepEqual(values, { expected_revision: bill.revision });
        await wait(() => dialog().textContent.includes('$900.00 payment') && !dialog().textContent.includes('is missing'), 'the bill has the payment');
        assert.equal((await byName('invoice', 'INV-00021')).balance_amount, 33_405);
    },
    'money that pays no bill: found in Accounts, used for a bill, and then for a new one': async () => {
        await payments('INV-00027');
        await says('$100.00 arrived by bank transfer and pays no bill');
        await click('Use it for a bill');
        await opened('INV-00027, $24.00 owed');
        await open('/accounts', OPERATOR);
        await click('Money without a bill', main());
        await wait(() => rows().length === 1, 'the only customer with such money');
        assert.match(rows()[0].textContent, /Showcase Operator.*\$100\.00 pays no bill/);
        await click(rows()[0]);
        await opened('$100.00 arrived by bank transfer and pays no bill');
        await says("send it back on the provider's site within 75 days");
        await click('Use it for a bill');
        await opened('Use the bank transfer');
        assert(buttons('Pay this bill')[0].disabled, 'no bill is chosen yet');
        await choose('Bill', 'INV-00027');
        await payable();
        await click('Pay this bill');
        await said('The bank transfer is used');
        await closed(1);
        await says('$76.00 arrived by bank transfer and pays no bill');
        // One bill is left, so there is nothing to choose.
        await click('Use it for a bill');
        await opened('INV-00011, $49.00 owed');
        await payable();
        await click('Pay this bill');
        await closed(1);
        await says('$27.00 arrived by bank transfer and pays no bill');
        assert.deepEqual([(await byName('invoice', 'INV-00027')).status, (await byName('invoice', 'INV-00011')).status], ['paid', 'paid']);
        await click('New invoice');
        await opened('Showcase Operator');
    },
    'the bill on screen is paid, also when it was chosen a moment ago': async () => {
        await open('/invoices', OPERATOR);
        const { account } = await byName('invoice', 'INV-00027'), bills = [];
        for (const reference of ['FIRST', 'SECOND']) bills.push(await write('invoice', await create('invoice', { account: account.id, lines: [{ description: 'Cable', quantity: 1, unit_amount: 1_000 }], reference }), 'issue'));
        const [first, second] = bills;
        await open('/accounts', OPERATOR);
        await click('Money without a bill', main());
        await click(await wait(() => rows().length === 1 && rows()[0], 'the only customer with such money'));
        await click('Use it for a bill');
        await opened('Use the bank transfer');
        await choose('Bill', first.number);
        await payable();
        forget();
        // The answer for the second one takes a while.
        const release = hold();
        await choose('Bill', second.number);
        await wait(() => sent('GET', '/api/billing/invoice').some((call) => call.params.id === second.id), 'it is read');
        await clickTwice('Pay this bill');
        assert.deepEqual(sent('POST', /./).map((call) => call.path), [], 'nothing is paid before the chosen bill is here');
        assert(buttons('Pay this bill')[0].disabled);
        release();
        await payable();
        await click('Pay this bill');
        await said('The bank transfer is used');
        await closed(1);
        assert.deepEqual(sent('POST', /./).map(({ path, body }) => [path, body.use_transfer.expected_revision]), [[`/api/billing/invoice/${second.id}`, second.revision]]);
        assert.deepEqual([(await byName('invoice', first.number)).status, (await byName('invoice', second.number)).status], ['open', 'paid']);
    },
    'none is used before a returned transfer has its payment': async () => {
        const globex = await byName('account', 'Globex'), release = answer(`/api/billing/account/${globex.id}`, (row) => ({ ...row, unplaced_amount: 5_000 }));
        await open('/accounts?search=Globex', OPERATOR);
        await openRow('Globex');
        await opened('The bank took a transfer of this customer back.');
        assert.equal(buttons('Use it for a bill').length, 0);
        await click('Which payment was this?');
        await opened('Choose the payment');
        release();
    },
};
