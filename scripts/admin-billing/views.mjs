import assert from 'node:assert/strict';
import { MEMBER, BUSINESS, OPERATOR, VIEWER, api, answer, buttons, choose, click, closed, create, dialog, forget, hold, list, member, menu, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

let count = 0;
/** A new issued bill, which nobody has opened. */
const issued = async () => {
    await open('/invoices', OPERATOR);
    const { id } = (await list('account')).find((row) => row.name === 'Acme Corp' && row.currency === 'USD' && row.mode === 'live');
    return write('invoice', await create('invoice', { account: id, lines: [{ description: 'Views', quantity: 1, unit_amount: 2500 }], reference: `VIEWS-${++count}` }), 'issue');
};
const show = async (bill, user = OPERATOR, business = null) => { await open(`/invoices?search=${bill.number}`, user, business); await openRow(bill.number); await opened(bill.reference); };
const views = (bill) => list('invoice_view', { invoice: bill.id });
const reads = (bill) => sent('GET', `/api/billing/invoice/${bill.id}`).map((call) => call.params.refresh ?? 0);
const table = () => dialog().querySelector('.billing-admin-views');
const cells = () => rows(table() ?? document.createElement('div')).map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
const comeBack = () => window.dispatchEvent(new Event('visibilitychange'));

export default {
    'opening a bill is one view, and what its page reads later is none': async () => {
        const bill = await issued();
        await show(bill);
        assert.deepEqual(reads(bill), [0], 'someone opens it: nothing is said');
        assert.equal((await views(bill)).length, 1);
        // The window comes back.
        comeBack();
        await wait(() => reads(bill).length === 2, 'the page reads it again');
        // A form on top of it, and what it does.
        await menu('Write off');
        await opened('still owes $25.00');
        await type('Reason', 'Will not come');
        await click('Write off', dialog());
        await opened('The $25.00 still owed');
        await click('Write off');
        await said('The rest was written off');
        await closed(1);
        await wait(() => dialog().textContent.includes('nothing more to pay'), 'the page is current');
        assert(reads(bill).length > 2 && reads(bill).slice(1).every((mark) => mark === 1), `only the first read is a view: ${reads(bill)}`);
        assert.equal((await views(bill)).length, 1);
    },
    'opening it again is another view, also a moment later': async () => {
        const bill = await issued();
        await show(bill);
        await click('Close', dialog());
        await closed(0);
        await openRow(bill.number);
        await opened(bill.reference);
        await wait(() => reads(bill).length === 2, 'it is read again');
        assert.deepEqual(reads(bill), [0, 0]);
        assert.equal((await views(bill)).length, 2);
    },
    'a page that only names a bill does not open it': async () => {
        await open('/payments?billing_tab=online', OPERATOR);
        const [attempt] = await list('attempt'), newest = async () => (await list('invoice_view', { sort: '-id', size: 1 }))[0].id, before = await newest();
        await open(`/payments?billing_tab=online&search=${attempt.uuid}`, OPERATOR);
        await click(await wait(() => rows()[0], 'the online try'));
        await opened(attempt.invoice_number);
        assert.equal(sent('GET', /\/invoice\/\d+$/).length, 0, 'the number comes from the list');
        assert.equal(await newest(), before);
    },
    'the list says when, who, how and from where, newest first': async () => {
        await open('/invoices', OPERATOR);
        const seen = (await list('invoice_view', { way: 'link' })).find((row) => row.recipient), bill = await api(`/api/billing/invoice/${seen.invoice_id}`, { params: { refresh: 1 } });
        await open(`/invoices?search=${bill.number}`, OPERATOR);
        await openRow(bill.number);
        await wait(() => buttons('Views').length, 'the section');
        const sections = [...dialog().querySelectorAll('nav button, [role="tab"], .detail-nav button')].map((found) => found.textContent.trim());
        assert.equal(sections[sections.indexOf('Emails') + 1], 'Views', `after Emails: ${sections}`);
        await click('Views');
        await wait(() => cells().length > 0, 'the list');
        assert.deepEqual([...table().querySelectorAll('thead th')].map((head) => head.textContent.trim()), ['When', 'Who', 'How', 'From']);
        assert.equal(cells()[0][2], 'Staff', 'whoever opened it now is on top');
        const asked = sent('GET', '/api/billing/invoice_view')[0].params;
        assert.deepEqual([asked.invoice, asked.sort], [bill.id, '-created']);
        // Other checks open this bill too, so look at one way at a time.
        const only = async (how, way) => {
            await click('Filter', dialog());
            await click(await wait(() => [...table().querySelectorAll('.filter-menu-item')].find((entry) => entry.textContent.trim() === 'How'), 'the filter'));
            await choose(await wait(() => dialog().querySelector('form [role="combobox"], form [aria-haspopup="listbox"], form select, form input'), 'its choices'), how);
            await click('Apply', dialog());
            await wait(() => cells().length && cells().every((row) => row[2] === how), `only ${how}`);
            assert.equal(sent('GET', '/api/billing/invoice_view').at(-1).params.way, way);
            const found = cells().map(([, who, , from]) => [who, from]);
            await click('Clear all', dialog());
            await wait(() => !buttons('Clear all', dialog()).length && cells().length > found.length, 'all of them again');
            return found;
        };
        assert.deepEqual(await only('Link', 'link'), [['Link sent to pat@example.com', '192.0.2.44Safari on iPhone'], ['Passed-on link', '192.0.2.81Edge on Windows']]);
        // The mock's example customer is whoever first asks it.
        const [[person, from]] = await only('Signed in', 'customer');
        assert(person && !/link/i.test(person), person);
        assert.equal(from, '198.51.100.7Edge on Windows');
        assert.deepEqual(await only('Printed', 'print'), [[person, from]]);
    },
    'nobody has opened it yet, the list loads, and it could not be read': async () => {
        const bill = await issued();
        await show(bill);
        const again = answer('/api/billing/invoice_view', () => []);
        await click('Views');
        await wait(() => dialog().textContent.includes('Nobody has opened this invoice yet.'), 'the empty list');
        again();
        await show(bill);
        const release = hold();
        await click('Views');
        await wait(() => table()?.querySelector('.skel'), 'it loads');
        release();
        await wait(() => cells().length === 2, 'the list');
        await show(bill);
        const works = answer('/api/billing/invoice_view', () => { throw new Error('made up'); });
        await click('Views');
        await wait(() => dialog().textContent.includes("Could not load views"), 'it says that it could not be read');
        works();
        await click('Retry', dialog());
        await wait(() => cells().length > 0, 'the list after trying again');
    },
    'more than a page of them goes on to the next page': async () => {
        const bill = await issued();
        for (let n = 0; n < 27; n += 1) await api(`/api/billing/invoice/${bill.id}`);
        await show(bill);
        await click('Views');
        await wait(() => cells().length === 10, 'the first page');
        await click(await wait(() => table().querySelector('[title="Next page"], [aria-label="Next page"]'), 'the next page'));
        await wait(() => table().textContent.includes('Showing 11–20 of 28'), 'the next ones');
    },
    'only who may see billing sees it, and a draft has none': async () => {
        const bill = await issued();
        await show(bill, VIEWER);
        assert.equal(buttons('Views').length, 1);
        await member({ manage_billing: false, record_payments: true });
        try {
            await show(bill, MEMBER, BUSINESS);
            assert.equal(buttons('Views').length, 0, 'who only records payments does not');
        } finally { await member({ manage_billing: true, record_payments: false }); }
        await open('/invoices?state=draft', OPERATOR);
        await openRow('Draft');
        await opened('Draft invoice');
        assert.equal(buttons('Views').length, 0);
        forget();
    },
};
