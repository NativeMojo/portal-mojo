import assert from 'node:assert/strict';
import { MEMBER, BUSINESS, OPERATOR, SUPERUSER, VIEWER, api, buttons, choose, click, clickTwice, closed, create, dialog, forget, input, list, main, menu, menuItems, money, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

const totals = (within = dialog()) => Object.fromEntries([...within.querySelectorAll('.billing-admin-totals > div')].map((row) => [row.querySelector('dt').textContent, row.querySelector('dd').textContent]));
const lines = (within = dialog()) => [...within.querySelectorAll('.billing-admin-table tbody tr')].map((row) => [...row.querySelectorAll('td')].slice(0, 4).map((cell) => cell.textContent));
const line = (index) => [...dialog().querySelectorAll('.billing-admin-line[role="group"]')][index];
const fillLine = async (index, description, quantity, price) => {
    await type(input('Description', line(index)), description);
    await type(input('Quantity', line(index)), quantity);
    await type(line(index).querySelector('[aria-label^="Price in"]'), price);
};
const customer = async () => { const row = (await list('account')).find((found) => found.name === 'Acme Corp' && found.currency === 'USD' && found.mode === 'live'); return api(`/api/billing/account/${row.id}`); };
let count = 0;
/** A new bill of the main customer, made past the pages. */
const draft = async (amount = 10_000) => create('invoice', { account: (await customer()).id, lines: [{ description: `Work ${++count}`, quantity: 1, unit_amount: amount }], reference: `CHECK-${count}` });
const issued = async (amount) => write('invoice', await draft(amount), 'issue');
/** The bill as the server has it. */
const now = ({ id }) => api(`/api/billing/invoice/${id}`);
/** Its record, from the list. */
const show = async (bill) => { await open(`/invoices?search=${bill.reference}`, OPERATOR); await openRow(bill.number ?? 'Draft'); await opened(bill.reference); forget(); };
/** Nobody has to know a record's number in the database. */
const asksForNoId = () => { for (const label of dialog().querySelectorAll('label, [placeholder]')) assert.doesNotMatch(`${label.textContent} ${label.getAttribute('placeholder') ?? ''}`, /\bIDs?\b|\bkey\b/i); };

export default {
    'the preview, the draft and the issued bill have the same lines and totals': async () => {
        await open('/invoices', OPERATOR);
        await wait(() => rows().length === 10, 'the list');
        await click('New invoice');
        await opened('New invoice');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => line(0), 'the form of this customer');
        assert.equal(sent('POST', /./).length, 0, 'nothing is asked before there is a line');
        assert(buttons('Create draft')[0].disabled);
        await fillLine(0, 'Hours', '2.5', '33.33');
        await click('Add line');
        await fillLine(1, 'Part', '3', '10');
        await click('Add discount');
        await type('Name', 'Welcome');
        await choose('Type', 'Amount');
        await type('Amount (USD)', '5');
        await type('Reason', 'New customer');
        asksForNoId();
        // 2.5 x 33.33 is 83.325 and halves round up.
        await wait(() => totals().Total === '$108.33' && !buttons('Create draft')[0].disabled, 'the server\'s price');
        const preview = { totals: totals(), lines: lines() };
        assert.deepEqual([preview.totals.Subtotal, preview.totals.Discount], ['$113.33', '−$5.00']);
        const asked = sent('POST', '/api/billing/preview').at(-1);
        assert(!('group' in asked.body), 'a preview names the account, not a business');

        // Another price is not made before it is shown.
        await type(line(1).querySelector('[aria-label^="Price in"]'), '11');
        assert(buttons('Create draft')[0].disabled, 'off until the new price is shown');
        await type(line(1).querySelector('[aria-label^="Price in"]'), '10');
        await wait(() => !buttons('Create draft')[0].disabled && totals().Total === '$108.33', 'the price again');
        await clickTwice('Create draft');
        await opened('Draft invoice');
        const made = sent('POST', '/api/billing/invoice');
        assert.equal(made.length, 1, 'two quick clicks make one draft');
        const { idempotency_key: key, ...body } = made[0].body;
        assert(key);
        assert.deepEqual(body, asked.body, 'the draft is made from what was priced');
        assert.deepEqual({ totals: totals(), lines: lines() }, preview, 'the draft has the price of the preview');

        await click('Issue invoice');
        await opened('will owe $108.33');
        await click('Issue invoice');
        await opened('Its lines and amounts can never be changed after this.');
        await click('Issue invoice');
        await said('Invoice issued');
        await closed(1);
        await wait(() => totals()['Still owed'] === '$108.33', 'the bill is owed');
        assert.deepEqual([lines(), totals().Total], [preview.lines, '$108.33']);
        const [bill] = await list('invoice', { sort: '-created' });
        assert.deepEqual([bill.state, bill.total_amount, bill.balance_amount], ['issued', 10_833, 10_833]);
        assert(!('group' in sent('POST', /\/invoice\/\d+$/)[0].body), 'an action names the record');
    },
    'a payment that needs another person reads as waiting and changes nothing': async () => {
        const bill = await issued(600_000);
        await show(bill);
        await click('Record payment');
        await opened('Record a payment');
        await wait(() => !buttons('Record payment')[0].disabled, 'the customer is read');
        await type('Reference', 'Wire 99');
        await click('Record payment');
        await said('Someone else must approve this first. Nothing has changed yet.');
        await closed(1);
        assert.equal((await now(bill)).balance_amount, 600_000);
        const waiting = (await Promise.all((await list('approval', { state: 'waiting' })).map((row) => api(`/api/billing/approval/${row.id}`)))).find((row) => row.values.reference === 'Wire 99');
        await open('/invoices', SUPERUSER);
        assert.equal((await write('approval', waiting, 'approve')).status, 'approved');
        assert.equal((await now(bill)).status, 'paid', 'it happens when the other person approves');
    },
    'a double click records one payment, and the rest becomes credit': async () => {
        const bill = await issued(5000), before = (await customer()).credit_amount;
        await show(bill);
        await click('Record payment');
        await opened('Record a payment');
        asksForNoId();
        await wait(() => !buttons('Record payment')[0].disabled, 'the customer is read');
        await type('Amount (USD)', '60');
        await type('Reference', 'Check 12');
        await clickTwice('Record payment');
        await said('Payment recorded');
        const made = sent('POST', '/api/billing/payment');
        assert.equal(made.length, 1);
        assert.deepEqual([made[0].body.amount, made[0].body.method_kind, made[0].body.invoices], [6000, 'bank', [{ invoice: bill.id }]]);
        await wait(() => dialog().textContent.includes('nothing more to pay'), 'the record shows that it is paid');
        assert.equal((await now(bill)).status, 'paid');
        assert.equal((await customer()).credit_amount, before + 1000);
        await click('Payments', dialog());
        await wait(() => dialog().textContent.includes('$50.00'), 'the payment is on the bill');
    },
    'a record that changed is shown again before anything is done': async () => {
        const bill = await issued(8000);
        await show(bill);
        await menu('Write off');
        await opened('still owes $80.00');
        await type('Reason', 'Will not come');
        await write('invoice', bill, 'credit', { lines: [{ line: bill.lines[0].id, amount: 3000 }], reason: 'Some of it' });
        await click('Write off', dialog());
        await opened('The $80.00 still owed');
        await click('Write off');
        await said('This changed since you opened it.');
        assert.equal((await now(bill)).written_off_amount, 0, 'nothing was written off');
        await opened('still owes $50.00');
        await click('Write off', dialog());
        await opened('The $50.00 still owed');
        await click('Write off');
        await said('The rest was written off');
        assert.equal((await now(bill)).written_off_amount, 5000);
    },
    'the lines, discounts, shipping and words of a draft': async () => {
        const bill = await draft(2500);
        await show(bill);
        await click('Add line');
        await opened('Add a line');
        await fillLine(0, 'Setup', '2', '5');
        await type('Reason', 'Forgotten');
        await click('Add line', dialog());
        await closed(1);
        await wait(() => totals().Total === '$35.00', 'the new line');
        await click('Remove Setup');
        await opened('Take off Setup?');
        await click('Take off');
        await closed(1);
        await wait(() => totals().Total === '$25.00', 'without the line');
        await click('Add discount');
        await type('Name', 'Small');
        await choose('Type', 'Amount');
        await type('Amount (USD)', '1');
        await type('Reason', 'Late');
        await click('Add discount', dialog());
        await closed(1);
        await wait(() => totals().Total === '$24.00', 'the discount');
        await click('Remove Small');
        await opened('Take off Small?');
        await click('Take off');
        await closed(1);
        await click('Add shipping');
        await opened('Shipping of this draft');
        asksForNoId();
        const [option] = (await list('shipping_option')).filter((row) => row.is_active && row.currency === 'USD' && row.amount > 0);
        await choose('Shipping', option.name);
        await click('Set shipping');
        await closed(1);
        await wait(() => totals().Shipping === money(option.amount, 'USD'), 'the shipping');
        await click('Change shipping');
        await opened('Shipping of this draft');
        await choose('Shipping', 'No shipping');
        await click('Take shipping off');
        await closed(1);
        await wait(() => totals().Total === '$25.00', 'without shipping');
        await menu('Edit details');
        await opened('Internal notes');
        assert(buttons('Save')[0].disabled, 'nothing changed yet');
        await type('Internal notes', 'Ask Kim');
        // Someone else changes another field while this one is open.
        await api(`/api/billing/invoice/${bill.id}`, { method: 'POST', body: { expected_revision: (await now(bill)).revision, reference: 'THEIRS' } });
        await click('Save');
        await said('This changed since you opened it.');
        await wait(() => input('Reference').value === 'THEIRS', 'the change of someone else');
        await click('Save');
        await said('Saved');
        assert.deepEqual([(await now(bill)).internal_notes, (await now(bill)).reference], ['Ask Kim', 'THEIRS']);
        await menu('Void');
        await opened('Nobody owes a void bill.');
        await type('Reason', 'Not needed');
        await click('Void invoice');
        await opened('This draft can no longer be issued.');
        await click('Void invoice');
        await said('Invoice voided');
        assert.equal((await now(bill)).state, 'void');
    },
    'the totals of a bill add up': async () => {
        await open('/invoices', OPERATOR);
        const bills = (await list('invoice')).filter((row) => row.state === 'issued' && row.currency === 'USD');
        for (const part of ['tax_amount', 'discount_amount', 'credited_amount', 'written_off_amount']) {
            const bill = bills.find((row) => row[part] > 0) ?? assert.fail(`the examples need a bill with ${part}`);
            await open(`/invoices?search=${bill.number}`, OPERATOR);
            await openRow(bill.number);
            await wait(() => dialog()?.querySelector('.billing-admin-totals'), 'the bill');
            const read = Object.fromEntries(Object.entries(totals()).map(([label, text]) => [label, Number(text.replace(/[^\d.]/g, '')) * (text.startsWith('−') ? -1 : 1)]));
            const add = (...labels) => labels.reduce((sum, label) => sum + (read[label] ?? 0), 0).toFixed(2);
            // `Sales tax 8.25%`: a row for each tax.
            assert.equal(add('Subtotal', 'Discount', 'Shipping', ...Object.keys(read).filter((label) => label.endsWith('%'))), read.Total.toFixed(2), `${bill.number}, ${part}`);
            assert.equal(add('Total', 'Credited', 'Paid', 'Written off'), read['Still owed'].toFixed(2), `${bill.number}, ${part}`);
        }
    },
    'credit is used and a part of a line is credited': async () => {
        const bill = await issued(4000), before = (await customer()).credit_amount;
        assert(before > 1000);
        await show(bill);
        await menu('Use credit');
        await opened('Use credit on');
        await type('Amount (USD)', '10');
        await click('Use credit', dialog());
        await said('Credit used');
        await closed(1);
        assert.deepEqual([(await now(bill)).balance_amount, (await customer()).credit_amount], [3000, before - 1000]);
        await menu('Credit note');
        await opened('What Acme Corp still owes goes down first.');
        const [, some] = dialog().querySelectorAll('input[type="radio"]');
        await click(some);
        assert(buttons('Make credit note')[0].disabled);
        await click(dialog().querySelector('input[type="checkbox"]'));
        await type(dialog().querySelector('[aria-label^="Amount for"]'), '12.34');
        await type('Reason', 'Broken');
        await click('Make credit note');
        await said('Credit note made');
        const { reason, lines: credited } = sent('POST', /\/invoice\/\d+$/).at(-1).body.credit;
        assert.deepEqual([reason, credited], ['Broken', [{ line: bill.lines[0].id, amount: 1234 }]]);
        assert.equal((await now(bill)).balance_amount, 3000 - 1234);
        await wait(() => buttons('Credit notes').length, 'the credit notes');
        await click('Credit notes');
        await wait(() => dialog().textContent.includes('$12.34'), 'the credit note is on the bill');
    },
    'nobody sees a button for what they may not do': async () => {
        const [bill, unpaid] = [await draft(), await issued(700)];
        for (const [user, business, can] of [[VIEWER, null, []], [MEMBER, BUSINESS, ['record']]]) {
            // The member may only record payments here.
            if (business) {
                await open('/invoices', SUPERUSER);
                await api('/api/group/member/193', { method: 'POST', body: { permissions: { manage_billing: false, record_payments: true } } });
            }
            await open(`/invoices?search=${bill.reference}`, user, business);
            await openRow('Draft');
            await opened(bill.reference);
            assert.equal(buttons('New invoice', main()).length, 0);
            for (const text of ['Issue invoice', 'Add line', 'Add discount', 'Add shipping', `Remove ${bill.lines[0].description}`]) assert.equal(buttons(text).length, 0, `${user} must not see ${text}`);
            assert.deepEqual(await menuItems(), []);
            await open(`/invoices?search=${unpaid.reference}`, user, business);
            await openRow(unpaid.number);
            await opened(unpaid.reference);
            assert.deepEqual([await menuItems(), buttons('Record payment').length], [[], can.length]);
        }
        await open('/invoices', SUPERUSER);
        await api('/api/group/member/193', { method: 'POST', body: { permissions: { manage_billing: true, record_payments: false } } });
    },
};
