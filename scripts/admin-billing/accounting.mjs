import assert from 'node:assert/strict';
import { MEMBER, OPERATOR, SUPERUSER, VIEWER, answer, api, at, buttons, choose, click, client, closed, day, dialog, forget, go, input, list, main, menu, menuItems, money, open, openRow, opened, pickDay, rows, said, sent, type, wait, write } from './harness.mjs';

const TABS = ['Connection', 'Documents', 'Missing codes', 'Spreadsheet', 'Tax records'];
const tabs = () => [...main().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent.trim());
const table = (title) => [...main().querySelectorAll('.panel')].find((panel) => panel.textContent.startsWith(title));
const posts = (path) => sent('POST', new RegExp(`/${path}(/\\d+)?$`)).map(({ body }) => body);
/** What the viewer may do everywhere. */
const permit = async (permissions) => { await open('/accounting', SUPERUSER); const [{ id }] = await api('/api/user', { params: { search: VIEWER } }); await api(`/api/user/${id}`, { method: 'POST', body: { permissions } }); };
const lastMonth = () => { const now = new Date(); return [1, 0].map((left) => new Date(Date.UTC(now.getFullYear(), now.getMonth() - left, left)).toISOString().slice(0, 10)); };

export default {
    'five tabs, and only the connections for who just sets billing up': async () => {
        await open('/accounting', OPERATOR);
        await wait(() => rows().length === 1, 'the connection');
        assert.deepEqual(tabs(), TABS);
        assert.match(rows()[0].textContent, /Trial accounting.*Northwind.*Test.*On/);
        await open('/accounting', VIEWER);
        await wait(() => rows().length === 1, 'the connection');
        assert.deepEqual(tabs(), TABS);
        assert.equal(buttons('New connection').length, 0);
        await click(rows()[0]);
        await opened('Not there yet');
        assert.deepEqual(await menuItems(), []);
        await permit({ view_billing: 0, configure_billing: 1 });
        try {
            await open('/accounting', VIEWER);
            await wait(() => rows().length === 1, 'the connection');
            assert.deepEqual(tabs(), ['Connection']);
            assert.equal(buttons('New connection').length, 1);
        } finally {
            await permit({ view_billing: 1, configure_billing: 0 });
        }
        await open('/accounting', MEMBER);
        await wait(() => main().textContent.includes('Access denied'), 'a member of one business does not get in');
    },
    'a connection is added, starts on another day and is switched off': async () => {
        await open('/accounting', OPERATOR);
        await click('New connection');
        await opened('New connection');
        assert(buttons('Add connection')[0].disabled, 'it is for one company');
        await choose('Company', 'Sakura');
        await click('Add connection');
        await said('Connection added');
        await closed();
        assert.deepEqual(posts('accounting'), [{ issuer: 'sakura', kind: 'fake', mode: 'test', starts_on: day() }]);
        await openRow('Sakura');
        await opened('Not there yet');
        await menu('Change first day');
        await opened('An earlier day sends the older ones too.');
        assert(buttons('Save')[0].disabled);
        await pickDay('First day *', day(20));
        await click('Save');
        await said('First day changed');
        await closed(1);
        await menu('Switch off');
        await opened('It sends nothing more.');
        await click('Switch off');
        await said('Switched off');
        assert.deepEqual(posts('accounting').slice(1).map(({ expected_revision: revision, ...changes }) => { assert(revision); return changes; }), [{ starts_on: day(20) }, { is_active: false }]);
        await wait(() => dialog().textContent.includes('Off'), 'the record shows it');
    },
    'a document that failed says why and goes out again': async () => {
        await open('/accounting', OPERATOR);
        await openRow('Northwind');
        await opened('Failed1, see Documents');
        await go('/accounting?billing_tab=documents');
        await wait(() => rows().length === 3, 'what was sent');
        await click('No known result', main());
        await wait(() => rows().length === 1 && rows()[0].textContent.includes('No known result'), 'one without a result');
        assert.equal(buttons('Try again', main()).length, 0, 'billing tries that one by itself');
        await click('Failed', main());
        await wait(() => rows().length === 1 && rows()[0].textContent.includes('This customer is closed in the accounting system'), 'the one that failed');
        const [failed] = await list('accounting_link', { status: 'failed' });
        assert(rows()[0].textContent.includes(failed.event.account.name));
        await open('/accounting?billing_tab=documents&status=failed', VIEWER);
        await wait(() => rows().length === 1, 'it is there to read');
        assert.equal(buttons('Try again', main()).length, 0);
        await open('/accounting?billing_tab=documents&status=failed', OPERATOR);
        await click('Try again', main());
        await said('It goes out again');
        assert.deepEqual(posts('accounting_link'), [{ retry: true }]);
        assert.equal(dialog() === null, true, 'the button does not open the bill');
        await wait(() => !rows().length, 'it waits for its answer');
        await go('/accounting?billing_tab=documents');
        await click(await wait(() => rows().find((row) => row.textContent.includes('Invoice')), 'the bills'));
        await wait(() => dialog()?.querySelector('.detail-section'), 'the bill opens');
    },
    'what has no code: lines, plans and shipping, and a code is filled in': async () => {
        const [company] = (await list('issuer')).filter((row) => row.slug === 'northwind');
        await open('/accounting?billing_tab=codes', OPERATOR);
        await wait(() => table('Plans without a code')?.textContent.includes('Pro, yearly'), 'the plan without one');
        await wait(() => rows(table('Shipping options without a code')).length, 'the shipping without one');
        const asked = sent('GET', '/api/billing/accounting/missing').at(-1).params;
        assert.deepEqual([asked.issuer, asked.mode], ['northwind', 'live']);
        for (const path of ['plan', 'shipping_option']) {
            const { params } = sent('GET', `/api/billing/${path}`).at(-1);
            assert.deepEqual([Number(params.issuer), String(params.is_active), params.accounting_code__in], [company.id, 'true', ',']);
        }
        const lines = await wait(() => rows(table('Issued lines')).length && rows(table('Issued lines')), 'the lines without one');
        const missing = await client.mojoCall('/api/billing/accounting/missing', { params: { issuer: 'northwind', mode: 'live', size: 100 } });
        assert.equal(lines.length, Math.min(10, missing.count));
        assert(lines.every((row, index) => row.textContent.includes(missing.data[index].number)), 'the oldest first');
        await click(lines[0]);
        await opened(missing.data[0].number);
        assert(!(await menuItems()).some((item) => /code/i.test(item)), 'an issued line keeps what it has');

        await open('/accounting?billing_tab=codes', OPERATOR);
        await wait(() => table('Plans without a code')?.textContent.includes('Pro, yearly'), 'the plan');
        await click(rows(table('Plans without a code')).find((row) => row.textContent.includes('Pro, yearly')));
        await opened('Pro, yearly');
        await menu('Edit');
        await opened('Edit Pro, yearly');
        await type('Accounting code', '4300-YEAR');
        forget();
        await click('Save');
        await said('Saved');
        await closed(1);
        assert.equal(posts('plan')[0].accounting_code, '4300-YEAR');
        assert(dialog().textContent.includes('Accounting code4300-YEAR'));
        await wait(() => !table('Plans without a code').textContent.includes('Pro, yearly'), 'it is off the list');
    },
    'the spreadsheet: what it adds up to, then the file': async () => {
        await open('/accounting?billing_tab=spreadsheet', OPERATOR);
        const [starts_on, ends_on] = lastMonth(), books = { issuer: 'northwind', mode: 'live', starts_on, ends_on };
        const totals = await api('/api/billing/accounting/summary', { params: books });
        assert(totals.length > 1);
        await wait(() => rows().length === totals.length, 'the totals of last month');
        assert.deepEqual(sent('GET', '/api/billing/accounting/summary')[0].params, books);
        for (const [index, row] of totals.entries()) assert(rows()[index].textContent.endsWith(`${row.count}${money(row.total_amount, row.currency)}`));
        assert.equal(sent('GET', '/api/billing/accounting/export').length, 0, 'the totals come first');
        assert(main().textContent.includes('A payout is money to your bank and changes nothing that customers owe.'));

        // jsdom saves no files.
        const { createObjectURL } = URL, { click: follow } = window.HTMLAnchorElement.prototype, files = [];
        URL.createObjectURL = (blob) => { files.push({ blob }); return 'blob:x'; };
        window.HTMLAnchorElement.prototype.click = function save() { files.at(-1).name = this.download; };
        try {
            await click('Download');
            await wait(() => files[0]?.name, 'the file');
        } finally {
            URL.createObjectURL = createObjectURL;
            window.HTMLAnchorElement.prototype.click = follow;
        }
        assert.deepEqual(sent('GET', '/api/billing/accounting/export').map(({ params }) => params), [books]);
        assert.equal(files[0].name, `accounting-northwind-live-${starts_on}-${ends_on}.csv`);
        assert.match(await files[0].blob.text(), /^mode,kind,reference/);

        await choose(input('Accounts', main()), 'Test accounts');
        await wait(() => sent('GET', '/api/billing/accounting/summary').at(-1).params.mode === 'test', 'the test accounts');
        await choose(input('Company', main()), 'Sakura');
        await wait(() => main().textContent.includes('Nothing was entered on these days.'), 'a company without documents');
        assert.equal(buttons('Download', main()).length, 0);
        assert(!at().includes('issuer='));
    },
    'every kind of document has plain words': async () => {
        const kinds = ['invoice', 'void', 'credit_note', 'payment', 'payment_return', 'payment_return_reversed', 'refund', 'refund_failed', 'goodwill', 'goodwill_return', 'payout'];
        let release = answer('/api/billing/accounting/summary', () => kinds.map((kind) => ({ kind, currency: 'USD', count: 1, total_amount: 100 })));
        await open('/accounting?billing_tab=spreadsheet', OPERATOR);
        await wait(() => rows().length === kinds.length, 'all of them');
        assert.deepEqual(rows().map((row) => row.children[0].textContent), ['Invoices', 'Voided invoices', 'Credit notes', 'Payments', 'Returned payments', 'Disputes won', 'Refunds', 'Failed refunds', 'Goodwill credit', 'Goodwill taken back', 'Payouts']);
        release();
        const more = { 'payment.return_reversed': 'Dispute won', 'refund.started': 'Refund', 'refund.failed': 'Failed refund', 'payout.paid': 'Payout' };
        release = answer('/api/billing/accounting_link', ([link]) => Object.keys(more).map((kind, id) => ({ ...link, id, event: { ...link.event, kind, ...(kind === 'payout.paid' ? { account: null, invoice: null, payment: null } : {}) } })));
        await open('/accounting?billing_tab=documents', OPERATOR);
        await wait(() => rows().length === 4, 'the four new ones');
        // This connection is for tests. A customer says so by itself, and a payout has none.
        await wait(() => rows()[3].textContent.includes('Test'), 'the mark of a test');
        assert.deepEqual(rows().map((row) => row.children[0].textContent.trim()), [...Object.values(more).slice(0, 3), 'Payout Test']);
        release();
    },
    'a code on a line is sent when someone typed one, and staff see it': async () => {
        await open('/plans?billing_tab=charges', OPERATOR);
        for (const code of ['', '4000-VISIT']) {
            await click('Add charge');
            await choose('Customer', 'Acme Corp · USD');
            await wait(() => input('Description'), 'the charge');
            await type('Description', `A visit ${code}`.trim());
            await type(dialog().querySelector('[aria-label^="Price in"]'), '10');
            await type('Accounting code', code);
            await type('Reason', 'A check');
            await click('Add charge');
            await said('Charge added');
            await closed();
        }
        assert.deepEqual(posts('pending_item').map((body) => body.accounting_code), [undefined, '4000-VISIT']);
        await openRow('4000-VISIT');
        await opened('Accounting code4000-VISIT');
        for (const row of await list('pending_item', { is_active: true })) if (row.reason === 'A check') await write('pending_item', row, 'remove', { reason: 'A check' });
    },
};
