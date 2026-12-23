import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, answer, api, buttons, choose, click, clickTwice, closed, create, day, dialog, forget, input, list, main, menu, menuItems, open, openRow, opened, pickDay, rows, said, sent, type, wait, write } from './harness.mjs';

const row = (text) => rows().find((found) => found.textContent.includes(text));
const facts = () => Object.fromEntries([...dialog().querySelectorAll('.flat-row')].map((found) => [found.querySelector('.flat-label').textContent, found.querySelector('.flat-value').textContent]));
const labels = () => [...dialog().querySelectorAll('.field-label, .check-row')].map((found) => found.textContent.replace('*', '').trim());
const customer = async (name = 'Acme Corp') => (await list('account')).find((found) => found.name === name && found.currency === 'USD' && found.mode === 'live');
const named = async (reference) => (await list('subscription')).find((found) => found.reference === reference);
/** The actions of one record: the name and what was sent, without the key and the version. */
const actions = (path = 'subscription') => sent('POST', new RegExp(`/${path}/\\d+$`)).map(({ body }) => {
    const [[action, { idempotency_key: key, expected_revision: revision, ...values }]] = Object.entries(body);
    assert(key && revision, 'an action has its own key and the version that was seen');
    return { action, values };
});
/** A day as the pages write it. */
const shown = (text) => text.replace(/(\d+)-(\d+)-(\d+)/, '$2/$3/$1');
/** Ends one from its record: with a last day, or without. */
const end = async (last, effect) => {
    await menu('End subscription');
    await opened('No money goes back');
    await type('Reason', 'They asked');
    if (last) await pickDay('Last day', last);
    await click('End subscription', dialog());
    await opened(effect);
    await click('End subscription', dialog());
    await closed(1);
};

export default {
    'the list has every state, and none of them is guessed': async () => {
        await open('/subscriptions', OPERATOR);
        await wait(() => row('Kiosk K-1042'), 'the subscriptions');
        assert.match(row('Kiosk K-1042').textContent, /Basic.*Acme Corp.*Bill overdue.*\$99\.00 a month/);
        assert.match(row('Head office').textContent, /Pro × 2/);
        const { ends_on } = await named('Kiosk K-2001');
        assert.match(row('Kiosk K-2001').textContent, new RegExp(`\\$69\\.00 a month.*${shown(day(39))}`), `it ends on ${ends_on}, the first day without it`);
        for (const [preset, state] of [['Waiting', 'pending'], ['Active', 'active'], ['Ended', 'ended']]) {
            forget();
            await click(preset, main());
            const call = await wait(() => sent('GET', '/api/billing/subscription')[0], preset);
            assert.deepEqual([call.params.state, 'status' in call.params], [state, false]);
            const expected = (await list('subscription', { state })).length;
            await wait(() => rows().length === expected, `${expected} rows under ${preset}`);
        }
    },
    'one is started with an agreed price, changed, ended and let go on': async () => {
        await open('/subscriptions', OPERATOR);
        await click('New subscription');
        await opened('Its bills make themselves');
        assert(!labels().includes('Plan'), 'the plans depend on the customer');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => labels().includes('Plan'), 'the form of this customer');
        assert(buttons('Add subscription')[0].disabled, 'a plan is missing');
        await choose('Plan', '$149.00 a month');
        await type('Quantity', '0');
        assert(buttons('Add subscription')[0].disabled, 'one at least');
        await type('Quantity', '3');
        await pickDay('First day', day(20));
        await type('Agreed price of one (USD)', '120.50');
        await type('Reference', 'Kiosk K-9000');
        await clickTwice('Add subscription');
        await said('Subscription added');
        const made = sent('POST', '/api/billing/subscription');
        assert.equal(made.length, 1, 'two quick clicks start one');
        const { idempotency_key: key, ...body } = made[0].body;
        assert(key);
        assert.deepEqual(body, { account: (await customer()).id, plan: 'pro', quantity: 3, starts_on: day(20), custom_unit_amount: 12_050, reference: 'Kiosk K-9000' });
        await opened(`It starts on ${shown(day(20))}`);
        assert.deepEqual([facts()['Price of one'], facts().Quantity], ['$120.50 a month agreed', '3']);
        assert.deepEqual(await menuItems(), ['Edit', 'End subscription'], 'there is no end to take back');

        forget();
        await menu('Edit');
        await opened('Bills and drafts that exist stay as they are.');
        assert(buttons('Save')[0].disabled);
        await type('Agreed price of one (USD)', '');
        await click('Save');
        await said('Saved');
        await closed(1);
        const [{ body: { expected_revision: revision, ...changes } }] = sent('POST', /\/subscription\/\d+$/);
        assert(revision);
        assert.deepEqual(changes, { custom_unit_amount: null }, 'only what was changed: the price of the plan again');
        await wait(() => facts()['Price of one'] === '$149.00 a month', 'the price of the plan');

        // The server takes the first day without it.
        forget();
        await end(day(35), `Its last day is ${shown(day(35))}.`);
        assert.deepEqual(actions(), [{ action: 'cancel', values: { reason: 'They asked', ends_on: day(36) } }]);
        await wait(() => facts()['Last day'] === shown(day(35)), 'the last day that was chosen');
        await menu('Let it go on');
        await opened('until someone ends it');
        assert(buttons('Let it go on')[0].disabled, 'it has a reason');
        await type('Reason', 'They stay');
        await click('Let it go on', dialog());
        await said('It goes on');
        await closed(1);
        assert.deepEqual(actions()[1], { action: 'undo_cancel', values: { reason: 'They stay' } });
        await wait(() => !('Last day' in facts()), 'it has no end');

        // Nothing ran and nothing was billed, so it is over at once.
        await end(null, 'It ends at once.');
        await wait(() => facts()['Last day'] === 'None, it never ran', 'no last day before its first');
        assert.deepEqual(await menuItems(), [], 'what ended stays ended');
        assert.equal((await named('Kiosk K-9000')).state, 'ended');
    },
    'one that runs ends where it is billed until, or on the day that was chosen': async () => {
        await open('/subscriptions', OPERATOR);
        const { id, revision } = await customer(), made = await create('subscription', { account: id, plan: 'basic', pay_first: true, reference: 'Kiosk K-9001' });
        const [bill] = await list('invoice', { uuid: made.pay_invoice });
        await create('payment', { account: id, expected_revision: revision, amount: bill.balance_amount, method_kind: 'bank', received_on: day(), invoices: [{ invoice: bill.id }] });
        const paid = await named('Kiosk K-9001');
        assert.equal(paid.state, 'active');
        await open('/subscriptions?search=K-9001', OPERATOR);
        await openRow('Kiosk K-9001');
        await opened('The next bill is on');
        const before = facts()['Billed until'];
        await menu('End subscription');
        await opened(`Empty is ${before}.`);
        await click('Cancel');
        forget();
        await end(null, `Its last day is ${before}.`);
        assert.deepEqual(actions(), [{ action: 'cancel', values: { reason: 'They asked' } }], 'the server knows until when it is billed');
        await wait(() => facts()['Last day'] === before, 'the last day that is billed');
        assert.equal((await named('Kiosk K-9001')).ends_on, paid.period_end);
        await end(day(), 'Its last day is');
        await wait(() => facts()['Last day'] === shown(day()), 'an end can come sooner');
        await menu('End subscription');
        await opened(`Empty is ${shown(day())}.`);
    },
    'one that starts when it is paid shows its first bill, and is ended with it': async () => {
        await open('/subscriptions', OPERATOR);
        await click('New subscription');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => labels().includes('Plan'), 'the form of this customer');
        await choose('Plan', 'Basic');
        assert(labels().includes('First day'));
        await click(input('Starts when paid'));
        assert(!labels().includes('First day'), 'it starts today');
        await type('Reference', 'Kiosk K-9002');
        await click('Add subscription');
        await opened('It starts when its first bill is paid');
        const { body } = sent('POST', '/api/billing/subscription')[0];
        assert.deepEqual([body.pay_first, 'starts_on' in body], [true, false]);
        const bill = await wait(() => buttons(facts()['First bill']?.split(' ')[0])[0], 'its first bill');
        assert(sent('GET', '/api/billing/invoice').some(({ params }) => params.uuid), 'found by its uuid');
        const number = bill.textContent;
        await click(bill);
        await opened('Record payment');
        assert(dialog().textContent.includes(number));
        await click(dialog().querySelector('[aria-label="Close"], [title="Close"]'));
        await closed(1);
        await menu('End subscription');
        await opened('never paid its first bill');
        assert(!labels().includes('Last day'), 'there is no day to choose');
        await type('Reason', 'Changed their mind');
        await click('End subscription', dialog());
        await opened('Its first bill is voided.');
        await click('End subscription', dialog());
        await said('Subscription ended');
        assert.equal((await list('invoice', { search: number }))[0].state, 'void');
    },
    'one whose first bill was voided never starts, and can only end at once': async () => {
        const { id } = await create('subscription', { account: (await customer()).id, plan: 'basic', pay_first: true, reference: 'Kiosk K-9003' });
        const undo = answer(`/api/billing/subscription/${id}`, (found) => ({ ...found, pay_invoice: null }));
        try {
            await open('/subscriptions?search=K-9003', OPERATOR);
            await openRow('Kiosk K-9003');
            await opened('It has not started: its first bill was voided');
            await menu('End subscription');
            await opened('never paid its first bill. It ends at once.');
            assert(!labels().includes('Last day'), 'the server takes no day');
            await type('Reason', 'Wrong plan');
            await click('End subscription', dialog());
            const { textContent: warning } = await opened('It cannot go on after this.');
            assert(warning.includes('It ends at once.') && !/voided/.test(warning), 'no bill is left to void');
            await click('End subscription', dialog());
            await said('Subscription ended');
            await closed(1);
            assert.deepEqual(actions(), [{ action: 'cancel', values: { reason: 'Wrong plan' } }]);
        } finally { undo(); }
    },
    'another customer starts the form again': async () => {
        await open('/subscriptions', OPERATOR);
        await click('New subscription');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => labels().includes('Plan'), 'the form of this customer');
        await choose('Plan', 'Pro');
        await type('Agreed price of one (USD)', '120.50');
        assert(!buttons('Add subscription')[0].disabled);
        await choose('Customer', 'Acme Corp Japan · JPY');
        await wait(() => labels().includes('Agreed price of one (JPY)'), 'the form in yen');
        assert.equal(input('Agreed price of one (JPY)').value, '', 'dollars are not yen');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => labels().includes('Agreed price of one (USD)'), 'the form in dollars');
        await wait(() => !input('Plan').disabled, 'the plans of this customer');
        assert.deepEqual([input('Agreed price of one (USD)').value, buttons('Add subscription')[0].disabled], ['', true], 'the plan is chosen again');
    },
    'a discount for one subscription is a percentage of it alone': async () => {
        await open('/subscriptions?search=K-2002', OPERATOR);
        await openRow('Kiosk K-2002');
        await click('Discounts', dialog());
        await click('New discount');
        await opened('Only for Basic: Kiosk K-2002');
        assert(!labels().some((label) => ['Applies to', 'Type'].includes(label) || label.includes('next bill')));
        await type('Name', 'Two kiosks');
        await type('Percent', '10');
        await type('Reason', 'Agreed by phone');
        await click('Add discount');
        await said('Someone else must approve this first. Nothing has changed yet.');
        const { account, idempotency_key: key, ...body } = sent('POST', '/api/billing/discount')[0].body, { id } = await named('Kiosk K-2002');
        assert(account && key);
        assert.deepEqual(body, { name: 'Two kiosks', percent_bps: 1000, reason: 'Agreed by phone', subscription: id });
        const waiting = (await list('approval', { state: 'waiting' })).find((found) => found.kind === 'discount');
        await open('/approvals?kind=discount', SUPERUSER);
        await openRow('Agreed by phone');
        await opened('Applies toBasic: Kiosk K-2002');
        await write('approval', waiting, 'approve');
        await open('/plans?billing_tab=discounts', OPERATOR);
        await wait(() => row('Two kiosks'), 'it is given');
        assert.match(row('Two kiosks').textContent, /10%.*One subscription/);
        await openRow('Two kiosks');
        await opened('Applies toBasic: Kiosk K-2002');
        const [discount] = (await list('discount')).filter((found) => found.name === 'Two kiosks');
        await write('discount', discount, 'end', { reason: 'A check' });
    },
    'the void bill of a plan is billed again as a new draft': async () => {
        const { id } = await named('Kiosk K-2002');
        const [bill] = (await Promise.all((await list('invoice', { state: 'void' })).map((found) => api(`/api/billing/invoice/${found.id}`)))).filter((found) => found.lines.some((line) => line.subscription_id === id));
        await open(`/invoices?search=${bill.number}`, OPERATOR);
        await openRow(bill.number);
        await opened('nobody owes it');
        const [line] = bill.lines, last = new Date(Date.parse(line.period_end) - 86_400_000).toISOString().slice(0, 10);
        assert(dialog().textContent.includes(`${shown(line.period_start)} to ${shown(last)}`), 'the days that it bills');
        await menu('Bill it again');
        await opened(`Bill ${bill.number} again`);
        await click('Make new draft');
        await said('Draft created');
        await opened('After a change, someone has to issue this bill.');
        assert.deepEqual(actions('invoice'), [{ action: 'rebill', values: {} }]);
        const [draft] = await list('invoice', { state: 'draft', sort: '-id' });
        assert.deepEqual([draft.recurring_on, draft.account.name, draft.number], [bill.recurring_on, 'Acme Corp Engineering', null]);
        await wait(() => dialog().textContent.includes('Draft invoice') && facts()['Billing date'] === shown(bill.recurring_on), 'the new draft is open, not the void bill');
        // A void bill that no plan made cannot be billed again.
        const typed = (await list('invoice', { state: 'void' })).find((found) => !found.recurring_on && found.number);
        await open(`/invoices?search=${typed.number}`, OPERATOR);
        await openRow(typed.number);
        await opened('nobody owes it');
        assert(!(await menuItems()).includes('Bill it again'));
    },
    'automatic payment can be stopped here, and not turned on': async () => {
        await open('/invoices?autopay_state=held', OPERATOR);
        await wait(() => rows().length === 1, 'the bill that waits for the customer');
        await click(rows()[0]);
        await opened("Too large to charge without the customer's OK");
        assert.equal(buttons('Approve').length, 0, 'only the customer can say yes');
        await open('/accounts', OPERATOR);
        await openRow('Acme Corp accounts@acme');
        await opened('up to $200.00 each');
        await menu('Stop automatic payment');
        await opened('Only they can turn it on again.');
        assert(buttons('Stop it')[0].disabled, 'it has a reason');
        await type('Reason', 'Asked by phone');
        await clickTwice('Stop it');
        await said('Automatic payment stopped');
        await closed(1);
        assert.deepEqual(actions('account'), [{ action: 'stop_autopay', values: { reason: 'Asked by phone' } }]);
        await wait(() => facts()['Automatic payment'] === 'Off. Only the customer can turn it on.', 'it is off');
        assert(!(await menuItems()).some((item) => /automatic/i.test(item)));
        await click('Subscriptions', dialog());
        await wait(() => rows(dialog()).some((found) => found.textContent.includes('Head office')), 'what this customer has');
        assert(!rows(dialog()).some((found) => found.textContent.includes('Kiosk K-2001')), 'and no one else');
    },
    'who may only look has no buttons, and a business starts its own': async () => {
        await open('/subscriptions', VIEWER);
        await openRow('Head office');
        await wait(() => dialog()?.querySelector('.detail-section'), 'the record');
        assert.deepEqual([await menuItems(), buttons('New subscription', main()).length], [[], 0]);
        await open('/subscriptions', MEMBER, BUSINESS);
        await click('New subscription');
        await choose('Customer', 'Acme Corp · USD');
        await wait(() => labels().includes('Plan'), 'the form of this customer');
        await choose('Plan', 'Basic');
        await pickDay('First day', day(3));
        await click('Add subscription');
        await said('Subscription added');
        assert.equal(sent('POST', '/api/billing/subscription')[0].body.group, BUSINESS);
        await opened('It starts on');
        await end(null, 'It ends at once.');
        assert(!('group' in sent('POST', /\/subscription\/\d+$/)[0].body));
        for (const { path, params } of sent('GET', /./).filter((call) => !/\/\d+$/.test(call.path) && call.path !== '/api/billing/options')) assert.equal(Number(params.group), BUSINESS, path);
    },
};
