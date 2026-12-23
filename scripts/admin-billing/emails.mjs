import assert from 'node:assert/strict';
import { OPERATOR, VIEWER, api, buttons, click, clickTwice, closed, create, dialog, forget, list, menu, menuItems, open, openRow, opened, rows, said, sent, wait, write } from './harness.mjs';

const LINKS = ['Send again', 'Make a pay link', 'Stop its links'];
let bill = null;
/** One issued bill for all of these. */
const issued = async () => {
    const { id } = (await list('account')).find((row) => row.name === 'Acme Corp' && row.currency === 'USD' && row.mode === 'live');
    return bill ??= await write('invoice', await create('invoice', { account: id, lines: [{ description: 'Emails', quantity: 1, unit_amount: 2500, accounting_code: '4000' }] }), 'issue');
};
const show = async (user = OPERATOR) => { await open(`/invoices?search=${bill.number}`, user); await openRow(bill.number); await opened(bill.number); forget(); };
/** The emails in the record on top, which also has its lines. */
const emails = () => rows(dialog()).filter((row) => row.textContent.includes('@'));
const values = (action) => {
    const [{ body: { [action]: { idempotency_key: key, expected_revision: revision, ...more } } }, ...others] = sent('POST', `/api/billing/invoice/${bill.id}`);
    assert(key && revision && !others.length, `one ${action}`);
    return more;
};

export default {
    'a bill is sent again, and its emails are on it': async () => {
        await open('/invoices', OPERATOR);
        await issued();
        await show();
        await click('Emails');
        await wait(() => sent('GET', '/api/billing/notice').length, 'its emails');
        assert.equal(Number(sent('GET', '/api/billing/notice')[0].params.invoice), bill.id);
        const before = (await list('notice', { invoice: bill.id })).length;
        await menu('Send again');
        await opened('at every address of their account');
        await click('Send again');
        await said('The email is on its way');
        await closed(1);
        assert.deepEqual(values('send'), {});
        const now = await list('notice', { invoice: bill.id });
        assert(now.length > before);
        await wait(() => emails().length === now.length && emails().every((row) => row.textContent.includes('Sent')), 'the new one is in the list');
    },
    'a pay link is shown once, with its last day': async () => {
        await show();
        await menu('Make a pay link');
        await opened('without signing in');
        await clickTwice('Make link');
        await opened('It cannot be shown again');
        assert.deepEqual(values('create_link'), {});
        const shown = dialog().querySelector('[aria-label="Pay link"]').textContent;
        assert.match(shown, /^https:\/\/.+#.+/);
        assert.match(dialog().textContent, /It works until \S*20\d\d\./);
        assert.equal(buttons('Copy to clipboard').length, 1);
        await click('Close');
        await closed(1);
        assert(!document.body.innerHTML.includes(shown.split('#')[1]), 'nothing on the page keeps it');
    },
    'its links are stopped after a warning about the emails': async () => {
        await show();
        await menu('Stop its links');
        await opened('Every link to this bill of Acme Corp');
        await click('Stop links');
        await opened('The links in emails that were sent stop too');
        assert.equal(sent('POST', /./).length, 0, 'not before the second yes');
        await click('Stop links');
        await said('The links no longer work');
        assert.deepEqual(values('revoke_links'), {});
    },
    'only an issued bill has links, and only for who manages billing': async () => {
        await show();
        assert.deepEqual((await menuItems()).filter((item) => LINKS.includes(item)), LINKS);
        await show(VIEWER);
        assert.deepEqual(await menuItems(), []);
        await click('Emails');
        await wait(() => emails().length, 'who sees the bill sees its emails');
        await show();
        await write('invoice', await api(`/api/billing/invoice/${bill.id}`), 'void', { reason: 'A check' });
        await show();
        assert.deepEqual((await menuItems()).filter((item) => LINKS.includes(item)), []);
        const draft = (await list('invoice', { state: 'draft' }))[0];
        await open('/invoices?state=draft', OPERATOR);
        await openRow(draft.account.name);
        await opened('Draft invoice');
        assert.deepEqual((await menuItems()).filter((item) => LINKS.includes(item)), []);
        assert.equal(buttons('Emails').length, 0);
    },
    'an online try says who started it': async () => {
        await open('/payments?billing_tab=online', OPERATOR);
        const tries = await list('attempt');
        assert(tries.some((row) => row.source === 'autopay') && tries.some((row) => !row.source));
        await wait(() => rows().length, 'the tries');
        await wait(() => rows().some((row) => row.textContent.includes('Automatic payment')) && rows().some((row) => row.textContent.includes('The customer')), 'who started them');
        await openRow('Automatic payment');
        await wait(() => dialog()?.textContent.includes('Started byAutomatic payment'), 'the record says it too');
    },
};
