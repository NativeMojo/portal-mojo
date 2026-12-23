import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, VIEWER, buttons, choose, click, clickTwice, closed, day, dialog, forget, input, list, main, menu, menuItems, open, openRow, opened, pickDay, rows, said, sent, type, wait } from './harness.mjs';

const row = (text) => rows().find((found) => found.textContent.includes(text));
const facts = () => Object.fromEntries([...dialog().querySelectorAll('.flat-row')].map((found) => [found.querySelector('.flat-label').textContent, found.querySelector('.flat-value').textContent]));
/** The bodies of the writes to one plan. */
const writes = () => sent('POST', /\/plan\/\d+$/).map(({ body }) => body);

export default {
    'a plan is added, then its price, and an old price stays listed': async () => {
        await open('/plans', OPERATOR);
        await wait(() => row('Basic'), 'the plans');
        assert.match(row('Basic').textContent, /\$99\.00 a month.*Every month.*Northwind.*On/);
        await click('New plan');
        await opened('Its price comes next.');
        await choose('Company', 'Northwind');
        await type('Name', 'Fleet, 10 kiosks');
        assert.equal(input('Short name').value, 'fleet-10-kiosks');
        await choose('Billed', 'On the 1st of each month');
        await clickTwice('Add plan');
        await said('Plan added');
        assert.deepEqual(sent('POST', '/api/billing/plan').map(({ body }) => body), [{ issuer: 'northwind', name: 'Fleet, 10 kiosks', slug: 'fleet-10-kiosks', description: '', accounting_code: '', tax_category: '', interval: 'month', calendar_month: true }], 'two quick clicks add one plan');

        await opened('Nobody can start this plan today');
        await click('Add price');
        await opened('New price for Fleet, 10 kiosks');
        await wait(() => input('Currency').value === 'USD', 'the currency of the company');
        assert(buttons('Add price')[0].disabled, 'a price is missing');
        await type('Price for each month (USD)', '450');
        await clickTwice('Add price');
        await said('Price added');
        await closed(1);
        await wait(() => facts()['Price today'] === '$450.00 a month', 'what it costs today');
        await menu('Add price');
        await opened('New price for Fleet, 10 kiosks');
        await wait(() => input('Currency').value === 'USD', 'the currency of the company');
        await type('Price for each month (USD)', '500');
        assert(buttons('Add price')[0].disabled, 'its first day is a choice');
        await pickDay('First day *', day(40));
        await click('Add price');
        await closed(1);
        await wait(() => dialog().textContent.includes('$500.00 a month Later'), 'the new price, for later');
        assert(dialog().textContent.includes('$450.00 a month Now'), 'the old one is still there');
        assert.equal(facts()['Price today'], '$450.00 a month');
        assert.deepEqual(writes().map(({ add_price: { idempotency_key: key, expected_revision: revision, ...values } }) => { assert(key && revision); return values; }), [
            { currency: 'USD', unit_amount: 45_000, starts_on: day() }, { currency: 'USD', unit_amount: 50_000, starts_on: day(40) },
        ]);

        forget();
        await menu('Edit');
        await opened('How often it is billed cannot be changed.');
        assert(![...dialog().querySelectorAll('label')].some((label) => label.textContent.includes('Billed')));
        await type('Name', 'Fleet');
        await click('Save');
        await said('Saved');
        await closed(1);
        await menu('Switch off');
        await opened('Customers who have it keep it.');
        await click('Switch off');
        await said('Switched off');
        assert.deepEqual(writes().map(({ expected_revision: revision, ...changes }) => { assert(revision); return changes; }), [{ name: 'Fleet' }, { is_active: false }], 'only what was changed');
        const saved = (await list('plan')).find((found) => found.name === 'Fleet');
        assert.deepEqual([saved.slug, saved.is_active], ['fleet-10-kiosks', false]);
    },
    'plans are for whoever sees every business': async () => {
        await open('/plans', VIEWER);
        await openRow('Basic');
        await wait(() => dialog()?.querySelector('.detail-section'), 'the plan');
        assert.deepEqual(await menuItems(), []);
        assert.equal(buttons('New plan', main()).length, 0);
        for (const user of [MEMBER, OPERATOR]) {
            await open('/plans', user, BUSINESS);
            await wait(() => buttons('Discounts', main()).length && sent('GET', '/api/billing/discount').length, 'the other tabs');
            assert.equal(buttons('Plans', main()).length, 0, 'not in the portal of one business');
            assert.equal(sent('GET', '/api/billing/plan').length, 0);
        }
    },
};
