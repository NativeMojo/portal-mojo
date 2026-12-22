import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, api, buttons, choose, click, clickTwice, closed, create, dialog, forget, input, list, main, menu, menuItems, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

const customer = async () => (await list('account')).find((found) => found.name === 'Acme Corp' && found.currency === 'USD' && found.mode === 'live');
/** That many days from today, where this runs. */
const day = (days) => { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days)).toISOString().slice(0, 10); };
const pickDay = async (label, date) => {
    const trigger = [...dialog().querySelectorAll('label')].find((found) => found.textContent.trim() === label).control;
    await click(trigger);
    const found = () => document.querySelector(`[data-ymd="${date}"]`);
    await wait(() => document.querySelector('[data-ymd]'), 'the calendar');
    for (let months = 0; !found() && months < 3; months += 1) await click(document.querySelector('.mojo-calendar-nav-btn[aria-label="Next"]'));
    await click(await wait(found, `${date} in the calendar`));
};
const labels = () => [...dialog().querySelectorAll('.field-label')].map((found) => found.textContent.replace('*', '').trim());
const row = (text) => rows().find((found) => found.textContent.includes(text));
const actions = (path) => sent('POST', new RegExp(`/${path}/\\d+$`)).map(({ body }) => {
    const [[action, { idempotency_key: key, expected_revision: revision, ...values }]] = Object.entries(body);
    assert(key && revision, 'an action has its own key and the version that was seen');
    return { action, values };
});
/** The body of an edit, without the version. */
const edits = (path) => sent('POST', new RegExp(`/${path}/\\d+$`)).map(({ body: { expected_revision: revision, ...changes } }) => { assert(revision); return changes; });

export default {
    'a discount is given, ends later, and then at once': async () => {
        await open('/plans', OPERATOR);
        await wait(() => row('Partner'), 'the discounts');
        assert.equal(rows().length, 2);
        assert.match(row('Partner').textContent, /Acme Corp Engineering.*5%/);
        await click('New discount');
        await opened('New discount');
        await choose('Customer', 'Acme Corp · USD');
        await type('Name', 'Loyal');
        await choose('Type', 'Amount');
        await type('Amount (USD)', '12.50');
        assert(buttons('Add discount')[0].disabled, 'a discount has a reason');
        await type('Reason', 'Five years');
        await clickTwice('Add discount');
        await said('Discount added');
        const made = sent('POST', '/api/billing/discount');
        assert.equal(made.length, 1, 'two quick clicks give one discount');
        const { idempotency_key: key, ...body } = made[0].body;
        assert(key);
        assert.deepEqual(body, { account: (await customer()).id, name: 'Loyal', reason: 'Five years', fixed_amount: 1250 });

        await openRow('Loyal');
        await opened('Five years');
        await menu('End discount');
        await opened('End Loyal');
        await type('Reason', 'Moved to a plan');
        await pickDay('Last day', day(9));
        await click('End discount', dialog());
        await said('The last day is set');
        await closed(1);
        assert.deepEqual(await menuItems(), ['End discount'], 'it can still end sooner');
        await menu('End discount');
        await opened('End Loyal');
        await type('Reason', 'Now');
        await click('End discount', dialog());
        await said('Discount ended');
        await closed(1);
        assert.deepEqual(actions('discount'), [{ action: 'end', values: { reason: 'Moved to a plan', ends_on: day(9) } }, { action: 'end', values: { reason: 'Now' } }]);
        await wait(() => dialog().textContent.includes('Ended'), 'it has ended');
        assert.deepEqual(await menuItems(), []);
    },
    'a percentage waits for another person, and a next-bill discount says so': async () => {
        await open('/plans', OPERATOR);
        await click('New discount');
        await choose('Customer', 'Acme Corp · USD');
        await type('Name', 'Quarter');
        await type('Percent', '25');
        await type('Reason', 'Deal');
        await pickDay('Last day', day(30));
        await click(input('Only for the next bill that includes waiting charges'));
        await click('Add discount');
        await said('Someone else must approve this first. Nothing has changed yet.');
        await closed();
        const [{ body }] = sent('POST', '/api/billing/discount');
        assert.deepEqual([body.percent_bps, body.ends_on, body.next_invoice_only], [2500, day(30), true]);
        assert(!(await list('discount')).some((found) => found.name === 'Quarter'), 'nothing is given yet');
        const waiting = (await list('approval', { state: 'waiting' })).find((found) => found.kind === 'discount');
        await open('/plans', SUPERUSER);
        await write('approval', waiting, 'approve');
        await open('/plans', OPERATOR);
        await wait(() => row('Quarter'), 'it is given');
        assert.match(row('Quarter').textContent, /25%.*Next bill only.*Active/);
    },
    'a charge waits for the next bill, and can be removed or billed': async () => {
        await open('/plans?billing_tab=charges', OPERATOR);
        await wait(() => row('Extra visit'), 'the charges');
        for (const { params } of sent('GET', '/api/billing/pending_item')) assert.deepEqual([String(params.is_active), String(params.line__isnull)], ['true', 'true']);
        for (const [name, price] of [['Parking', '12'], ['Repair', '80.25']]) {
            await click('Add charge');
            await opened('Add a charge');
            await choose('Customer', 'Acme Corp · USD');
            await type('Description', name);
            await type(dialog().querySelector('[aria-label="Quantity"]'), '2');
            await type(dialog().querySelector('[aria-label^="Price in"]'), price);
            await type('Reason', 'On site');
            await clickTwice('Add charge');
            await closed();
            await wait(() => row(name), 'it waits');
        }
        const { id } = await customer(), made = sent('POST', '/api/billing/pending_item').map(({ body: { idempotency_key: key, ...body } }) => { assert(key); return body; });
        assert.deepEqual(made.map(({ account, description, quantity, unit_amount: price, reason }) => [account, description, quantity, price, reason]), [[id, 'Parking', 2, 1200, 'On site'], [id, 'Repair', 2, 8025, 'On site']]);
        await openRow('Parking');
        await opened('On site');
        await menu('Remove charge');
        await opened('will not be billed for 2 × $12.00');
        await type('Reason', 'Free this time');
        await click('Remove charge', dialog());
        await said('Charge removed');
        await closed(1);
        assert.deepEqual(actions('pending_item'), [{ action: 'remove', values: { reason: 'Free this time' } }]);
        assert.deepEqual(await menuItems(), [], 'it is over');
        await open('/plans?billing_tab=charges', OPERATOR);
        await wait(() => row('Repair'), 'the other one');
        assert(!row('Parking'));
        await openRow('Repair');
        await opened('On site');
        await menu('Bill what waits');
        await opened('New invoice');
        await wait(() => !buttons('Create draft')[0].disabled && dialog().textContent.includes('$160.50'), 'the price of what waits');
        await click('Create draft');
        await opened('Draft invoice');
        assert.equal((await list('pending_item', { is_active: true, line__isnull: true })).filter((found) => found.account.id === id).length, 0);
    },
    'a shipping option is added, changed and switched off': async () => {
        await open('/shipping', OPERATOR);
        await wait(() => row('Ground'), 'the options');
        assert.match(row('Freight').textContent, /Set on each bill.*1 to 2 days.*US/);
        await click('New shipping option');
        await opened('New shipping option');
        await choose('Company', 'Northwind');
        await wait(() => labels().includes('Amount (USD)'), 'its currency');
        assert(!labels().includes('For each item (USD)'), 'one price has no price for each');
        await type('Name', 'By weight, 2 days');
        assert.equal(input('Short name').value, 'by-weight-2-days');
        await choose('Price', 'By weight');
        assert(labels().includes('For each unit of weight (USD)'));
        await choose('Price', 'By number of items');
        await type('Always (USD)', '5');
        assert(buttons('Add shipping option')[0].disabled);
        await type('For each item (USD)', '1.25');
        await type('Ships to', 'us, ca-on');
        await type('Days at most', '2');
        await click('Add shipping option');
        await said('Shipping option added');
        await closed();
        const [{ body }] = sent('POST', '/api/billing/shipping_option');
        assert.deepEqual(body, {
            issuer: 'northwind', currency: 'USD', name: 'By weight, 2 days', slug: 'by-weight-2-days', description: '', speed: 'standard', rule: 'quantity',
            amount: 500, unit_amount: 125, free_over_amount: null, min_days: null, max_days: 2, regions: ['US', 'CA-ON'],
        });
        await wait(() => row('By weight')?.textContent.includes('$5.00 + $1.25 for each item'), 'it is in the list');
        await openRow('By weight');
        await opened('US, CA-ON');
        await menu('Edit');
        await opened('Edit By weight');
        assert(buttons('Save')[0].disabled, 'nothing changed yet');
        await type('Name', 'Fast');
        await choose('Price', 'Set on each bill');
        assert(!labels().some((label) => /^(Amount|Always|For each)/.test(label)), 'no price of its own');
        await type('Free from (USD)', '100');
        // Someone else changes another field while this one is open.
        const saved = (await list('shipping_option')).find((found) => found.name.startsWith('By weight'));
        await api(`/api/billing/shipping_option/${saved.id}`, { method: 'POST', body: { expected_revision: saved.revision, max_days: 4 } });
        await click('Save');
        await said('This changed since you opened it.');
        await wait(() => document.querySelector('dialog').textContent.includes('Up to 4 days'), 'the record as it is now');
        await click('Save');
        await said('Saved');
        await closed(1);
        assert.deepEqual(edits('shipping_option').at(-1), { name: 'Fast', rule: 'quoted', amount: 0, unit_amount: 0, free_over_amount: 10_000 }, 'only what was changed');
        assert.equal((await api(`/api/billing/shipping_option/${saved.id}`)).max_days, 4, 'the change of someone else stays');
        forget();
        await menu('Switch off');
        await opened('Switch off Fast?');
        await click('Switch off');
        await said('Switched off');
        assert.deepEqual(edits('shipping_option'), [{ is_active: false }]);
        await wait(() => dialog().textContent.includes('Off'), 'it is off');
        assert.deepEqual(await menuItems(), ['Edit', 'Switch on']);
    },
    'who may only look has no buttons, and a business only its own': async () => {
        for (const [page, name] of [['/plans', 'New discount'], ['/plans?billing_tab=charges', 'Add charge'], ['/shipping', 'New shipping option']]) {
            await open(page, VIEWER);
            await wait(() => rows().length, 'the list');
            assert.equal(buttons(name, main()).length, 0);
            await click(rows()[0]);
            await wait(() => dialog()?.querySelector('.detail-section'), 'the record');
            assert.deepEqual(await menuItems(), []);
        }
        await open('/plans', MEMBER, BUSINESS);
        await wait(() => rows().length || /No .*found|Nothing/i.test(main().textContent), 'the list');
        await click('New discount');
        await choose('Customer', 'Acme Corp · USD');
        await type('Name', 'Ours');
        await choose('Type', 'Amount');
        await type('Amount (USD)', '1');
        await type('Reason', 'Small');
        await click('Add discount');
        await said('Discount added');
        assert.equal(sent('POST', '/api/billing/discount')[0].body.group, BUSINESS);
        await openRow('Ours');
        await opened('Small');
        await menu('End discount');
        await opened('End Ours');
        await type('Reason', 'Over');
        await click('End discount', dialog());
        await said('Discount ended');
        assert(!('group' in sent('POST', /\/discount\/\d+$/)[0].body));
        for (const { path, params } of sent('GET', /./).filter((call) => !/\/\d+$/.test(call.path))) assert.equal(Number(params.group), BUSINESS, path);
    },
};
