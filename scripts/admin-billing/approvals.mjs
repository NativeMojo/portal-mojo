import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, api, buttons, click, clickTwice, closed, create, dialog, forget, list, main, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

const customer = async () => (await list('account')).find((row) => row.name === 'Acme Corp' && row.currency === 'USD' && row.mode === 'live');
const today = () => new Date().toISOString().slice(0, 10);
const now = ({ id }) => api(`/api/billing/approval/${id}`);
const issued = async (amount) => write('invoice', await create('invoice', { account: (await customer()).id, lines: [{ description: 'Work', quantity: 1, unit_amount: amount }] }), 'issue');
let count = 0;
/** A payment above the limit, asked for by this person. */
async function asked(user, amount = 600_000, more = {}) {
    await open('/approvals', user);
    const { id, revision } = await customer(), reference = `Wire ${++count}`;
    await create('payment', { account: id, expected_revision: revision, amount, method_kind: 'bank', received_on: today(), reference, reason: `Reason ${count}`, ...more });
    const waiting = await list('approval', { state: 'waiting', sort: '-created' });
    return (await Promise.all(waiting.map(now))).find((row) => row.values.reference === reference);
}
const show = async (approval, user = OPERATOR, business) => { await open('/approvals', user, business); await openRow(approval.reason); await opened(approval.values.reference); forget(); };
const member = async (permissions) => { await open('/approvals', SUPERUSER); await api('/api/group/member/193', { method: 'POST', body: { permissions } }); };

export default {
    'the list starts with what still waits, and approving does it once': async () => {
        const approval = await asked(SUPERUSER);
        await open('/approvals', OPERATOR);
        await wait(() => rows().length, 'the list');
        const [first] = sent('GET', '/api/billing/approval');
        assert.equal(first.params.state, 'waiting');
        assert(Math.abs(Number(first.params.expires_at__gt) - Date.now() / 1000) < 60, 'without what nobody decided in time');
        assert(rows().every((row) => row.textContent.includes('Waiting')));
        await openRow(approval.reason);
        await opened('Record a payment, $6,000.00');
        for (const text of ['Acme Corp', approval.reason, approval.values.reference, 'Nothing has happened yet.']) assert(dialog().textContent.includes(text), text);
        forget();
        await click('Approve');
        await opened('It is done as soon as you approve.');
        await clickTwice('Approve');
        await said('Approved and done');
        const [{ body }, ...more] = sent('POST', /\/approval\/\d+$/);
        assert.deepEqual([more.length, body.approve.expected_revision, 'group' in body], [0, approval.revision, false]);
        await wait(() => dialog().textContent.includes('Decided by') && !buttons('Approve').length, 'the record shows the decision');
        await click('Open the payment');
        await opened('How it was paid');
    },
    'one of a test account says so, in the list and on the record': async () => {
        await open('/approvals', SUPERUSER);
        const { id, revision } = (await list('account')).find((row) => row.mode === 'test');
        await create('payment', { account: id, expected_revision: revision, amount: 600_000, method_kind: 'bank', received_on: today(), reason: 'Only a try' });
        await open('/approvals', OPERATOR);
        await openRow('Only a try');
        await opened('Nothing has happened yet.');
        for (const place of [main(), dialog()]) assert([...place.querySelectorAll('span')].some((found) => found.textContent.trim() === 'Test'));
        await click('Reject');
        await type('Reason', 'Only a try');
        await click('Reject');
        await said('Rejected');
    },
    'nobody approves their own request, but can take it back': async () => {
        const approval = await asked(OPERATOR);
        await show(approval);
        assert(dialog().textContent.includes('someone else has to approve it'));
        assert.equal(buttons('Approve').length + buttons('Reject').length, 0);
        await click('Take it back');
        await opened('Take this back');
        assert(buttons('Take it back')[0].disabled, 'it needs a reason');
        await type('Reason', 'Wrong customer');
        await click('Take it back');
        await said('Taken back');
        await closed(1);
        assert.deepEqual([(await now(approval)).status, (await now(approval)).decision_reason], ['rejected', 'Wrong customer']);
        await wait(() => dialog().textContent.includes('Wrong customer'), 'why, on the record');
    },
    'what was approved but could not be done says why': async () => {
        await open('/approvals', SUPERUSER);
        const bill = await issued(700_000), approval = await asked(SUPERUSER, 600_000, { invoices: [{ invoice: bill.id, amount: 600_000 }] });
        await show(approval);
        await opened(`${bill.number}: $6,000.00`);
        // Someone pays a part of the bill in the meantime.
        const { id, revision } = await customer();
        await create('payment', { account: id, expected_revision: revision, amount: 200_000, method_kind: 'cash', received_on: today(), invoices: [{ invoice: bill.id }] });
        await click('Approve');
        await opened('It is done as soon as you approve.');
        await click('Approve');
        await said('It could not be done: More than the invoice owes');
        await wait(() => buttons('Approve')[0].disabled, 'it is over');
        await click('Cancel');
        await opened('It was approved, but could not be done: More than the invoice owes');
        assert.equal((await now(approval)).status, 'failed');
        assert.equal((await api(`/api/billing/invoice/${bill.id}`)).balance_amount, 500_000, 'nothing was changed');
        await click('Failed', main());
        await wait(() => rows().some((row) => row.textContent.includes(approval.reason)), 'it has a list of its own');
    },
    'whoever wrote a draft cannot approve its issue, and reads why': async () => {
        await open('/approvals', OPERATOR);
        const draft = await create('invoice', { account: (await customer()).id, lines: [{ description: 'Extra work', quantity: 1, unit_amount: 900_000 }], discounts: [{ name: 'Goodwill', fixed_amount: 600_000, reason: 'Late' }] });
        await open('/approvals', SUPERUSER);
        await write('invoice', draft, 'issue');
        const approval = (await list('approval', { state: 'waiting', kind: 'invoice_issue' })).find((row) => row.invoice_id === draft.id);
        assert(approval, 'issuing it waits');
        await open('/approvals?kind=invoice_issue', OPERATOR);
        await openRow('Issue an invoice');
        await opened('That is not its total.');
        await click('Approve');
        await opened('It is done as soon as you approve.');
        await click('Approve');
        await said('Someone who was not part of this must approve it');
        assert.equal((await now(approval)).status, 'waiting');
        await write('approval', approval, 'reject', { reason: 'Checked' });
    },
    'someone who may only approve sees all that the request holds, and opens nothing else': async () => {
        await open('/approvals', SUPERUSER);
        const bill = await issued(610_000), approval = await asked(SUPERUSER, 610_000, { invoices: [{ invoice: bill.id }] });
        await member({ manage_billing: 0, approve_money: 1 });
        try {
            await show(approval, MEMBER, BUSINESS);
            assert(dialog().textContent.includes('Acme Corp'), 'the customer');
            assert(dialog().textContent.includes(`Invoice ${bill.id}`), 'the bill, which they may not open');
            assert.equal(dialog().querySelectorAll('.billing-admin-link').length, 0);
            assert.deepEqual(sent('GET', /./).map((call) => call.path).filter((path) => !path.includes('/approval')), [], 'nothing that the server would refuse');
            await click('Approve');
            await opened('It is done as soon as you approve.');
            await click('Approve');
            await said('Approved and done');
            assert.equal((await now(approval)).status, 'approved');
        } finally { await member({ manage_billing: 1, approve_money: 0 }); }
    },
    'without the permission there is nothing to decide with': async () => {
        const approval = await asked(SUPERUSER);
        await show(approval, VIEWER);
        assert.equal(buttons('Approve').length + buttons('Reject').length, 0);
        await open('/approvals', OPERATOR);
        await write('approval', approval, 'reject', { reason: 'Checked' });
    },
    'a request that somebody else decided first is not decided again': async () => {
        const approval = await asked(SUPERUSER);
        await show(approval);
        await click('Approve');
        await opened('It is done as soon as you approve.');
        await write('approval', approval, 'reject', { reason: 'Not ours' });
        await click('Approve');
        await said('This request is rejected');
        await wait(() => buttons('Approve')[0].disabled, 'it is over');
        await click('Cancel');
        await opened('Not ours');
        assert.equal((await list('payment', { reference: approval.values.reference })).length, 0);
    },
    'a higher limit is shown as money, and rejecting needs a reason': async () => {
        await open('/approvals', SUPERUSER);
        const issuer = (await list('issuer')).find((row) => row.slug === 'northwind'), { revision } = await api(`/api/billing/issuer/${issuer.id}`);
        await api(`/api/billing/issuer/${issuer.id}`, { method: 'POST', body: { second_approval_amount: 800_000, expected_revision: revision } }).catch(() => {});
        await open('/approvals?kind=limit_change', OPERATOR);
        await openRow('Raise the approval limit');
        await opened('Northwind Services LLC');
        await wait(() => ['$5,000.00', '$8,000.00'].every((text) => dialog().textContent.includes(text)), 'both limits');
        await click('Reject');
        await opened('It is not done, and has to be asked for again.');
        assert(buttons('Reject')[0].disabled);
        await type('Reason', 'Too high');
        await click('Reject');
        await said('Rejected');
        assert.equal((await api(`/api/billing/issuer/${issuer.id}`)).second_approval_amount, 500_000);
    },
};
