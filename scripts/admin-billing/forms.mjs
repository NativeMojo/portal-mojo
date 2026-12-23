import assert from 'node:assert/strict';
import { OPERATOR, api, buttons, choose, click, create, day, dialog, escape, input, list, menu, open, openRow, opened, pickDay, rows, said, sent, type, wait, write } from './harness.mjs';

const customer = async () => { const row = (await list('account')).find((found) => found.name === 'Acme Corp' && found.currency === 'USD' && found.mode === 'live'); return api(`/api/billing/account/${row.id}`); };
const CUSTOMER = () => choose('Customer', 'Acme Corp · USD');
/** A record from the list, and then a form from its menu. */
const from = (row, entry) => async () => { await openRow(row); await wait(() => dialog()?.querySelector('[aria-haspopup="menu"]'), `the record of ${row}`); await menu(entry); };
/** Every form, by the page it opens from: its title, how it opens, and a field that shows it is complete. */
const FORMS = [
    ['/invoices', 'New invoice', async () => { await click('New invoice'); await CUSTOMER(); }, 'Due on'],
    ['/invoices?state=draft', 'Issue this invoice', async () => { await openRow('$598.20'); await click('Issue invoice'); }, 'Due on'],
    ['/invoices?state=draft', 'Add a line', async () => { await openRow('$598.20'); await click('Add line'); }, 'Reason'],
    ['/invoices?state=draft', 'Discount this draft', async () => { await openRow('$598.20'); await click('Add discount'); }, 'Percent'],
    ['/invoices?state=draft', 'Shipping of this draft', async () => { await openRow('$598.20'); await click('Change shipping'); }, 'Shipping'],
    ['/invoices?state=draft', 'Edit details', from('$598.20', 'Edit details'), 'Internal notes'],
    ['/invoices?search=INV-00007', 'Record a payment', async () => { await openRow('INV-00007'); await click('Record payment'); }, 'Received on'],
    ['/invoices?search=INV-00007', 'Use credit on INV-00007', from('INV-00007', 'Use credit'), 'Amount (USD)'],
    ['/invoices?search=INV-00007', 'Credit INV-00007', from('INV-00007', 'Credit note'), 'Note to the customer'],
    ['/invoices?search=INV-00007', 'Write off INV-00007', from('INV-00007', 'Write off'), 'Reason'],
    ['/invoices?search=INV-00007', 'Void INV-00007', from('INV-00007', 'Void'), 'Reason'],
    ['/accounts', 'New account', () => click('New account'), 'Country'],
    ['/accounts', 'Edit Acme Corp', from('Acme Corp accounts@acme', 'Edit'), 'Country'],
    ['/accounts', 'Stop automatic payment', from('Acme Corp accounts@acme', 'Stop automatic payment'), 'Reason'],
    ['/accounts', 'Confirm tax number', from('Acme Corp Japan', 'Confirm tax number'), 'Reason'],
    ['/accounts', 'Add exemption', async () => { await openRow('Acme Corp accounts@acme'); await click(await wait(() => buttons('Tax exemptions')[0], 'the record')); await click('Add exemption'); }, 'Certificate number'],
    ['/accounts', 'Use the bank transfer', async () => { await openRow('Showcase Operator'); await click('Use it for a bill'); }, 'Bill'],
    ['/payments', 'Record a payment', async () => { await click('Record a payment'); await CUSTOMER(); }, 'Received on'],
    ['/payments', 'Give credit', async () => { await click('Give credit'); await CUSTOMER(); }, 'Reason'],
    ['/payments?search=88120', 'Return payment', from('$300.00', 'Return payment'), 'Reason'],
    ['/payments?method_kind=card&search=Acme%20Corp', 'Refund', async () => { await openRow('$400.00'); await click('Refund'); }, 'Amount (USD)'],
    ['/payments?billing_tab=disputes&payment__isnull=true', 'Choose the payment', async () => { await openRow('Globex'); await click('Choose the payment'); }, 'Payment'],
    ['/approvals', 'Reject this', async () => { await openRow('Waiting'); await click('Reject'); }, 'Reason'],
    ['/subscriptions', 'New subscription', async () => { await click('New subscription'); await CUSTOMER(); }, 'Agreed price'],
    ['/subscriptions', 'Edit Kiosk: Kiosk K-2001', from('Kiosk K-2001', 'Edit'), 'Agreed price'],
    ['/subscriptions', 'End Kiosk: Kiosk K-2001', from('Kiosk K-2001', 'End subscription'), 'Last day'],
    ['/subscriptions', 'Let Kiosk: Kiosk K-2001 go on', from('Kiosk K-2001', 'Let it go on'), 'Reason'],
    ['/subscriptions', 'New discount', async () => { await openRow('Kiosk K-2001'); await click('Discounts'); await click('New discount'); }, 'Percent'],
    ['/plans', 'New plan', () => click('New plan'), 'Billed'],
    ['/plans', 'Edit Basic', from('Basic', 'Edit'), 'Description'],
    ['/plans', 'New price for Basic', from('Basic', 'Add price'), 'Price for each month (USD)'],
    ['/plans?billing_tab=discounts', 'New discount', async () => { await click('New discount'); await CUSTOMER(); }, 'Last day'],
    ['/plans?billing_tab=discounts', 'End Partner', from('Partner', 'End discount'), 'Last day'],
    ['/plans?billing_tab=charges', 'Add a charge', async () => { await click('Add charge'); await CUSTOMER(); }, 'Reason'],
    ['/plans?billing_tab=charges', 'Remove Extra visit', from('Extra visit', 'Remove charge'), 'Reason'],
    ['/shipping', 'New shipping option', async () => { await click('New shipping option'); await choose('Company', 'Northwind'); }, 'Ships to'],
    ['/shipping', 'Edit Ground', from('Ground', 'Edit'), 'Ships to'],
    ['/accounting', 'New connection', () => click('New connection'), 'First day'],
    ['/accounting', 'Change the first day', from('Northwind', 'Change first day'), 'First day'],
    ['/setup', 'New company', () => click('New company'), 'Country'],
    ['/setup', 'Edit Northwind', from('Northwind', 'Edit'), 'Country'],
    ['/setup', 'Approval limit', from('Northwind', 'Approval limit'), 'From (USD)'],
    ['/setup', 'Online payments', from('Northwind', 'Online payments'), 'Cards, up to (USD)'],
    ['/setup', 'Tax', from('Northwind', 'Tax'), 'Usual tax category'],
    ['/setup?billing_tab=providers', 'New provider', () => click('New provider'), 'Company'],
    ['/setup?billing_tab=providers', 'Change keys', from('Northwind', 'Change keys'), 'Signing secret'],
    ['/follow-up?billing_tab=exemptions', 'Edit the exemption in US-TX', from('US-TX', 'Edit'), 'Last day'],
];
const total = () => [...dialog().querySelectorAll('.billing-admin-totals > div')].map((row) => row.textContent).join(' ');

export default {
    'no form asks for a number that only the database has': async () => {
        let page = null;
        for (const [path, title, show, field] of FORMS) {
            if (path !== page) await open(page = path, OPERATOR);
            await show();
            await opened(title);
            await wait(() => [...dialog().querySelectorAll('label')].some((label) => label.textContent.includes(field)), `"${title}" with "${field}"`);
            const words = [...dialog().querySelectorAll('label, legend, .field-help, input, textarea')].flatMap((found) => [found.tagName === 'TEXTAREA' ? '' : found.textContent, found.getAttribute('aria-label') ?? '', found.getAttribute('placeholder') ?? '']);
            for (const text of words) assert.doesNotMatch(text, /\bids?\b|\buuid\b/i, `"${title}"`);
            for (let left = 5; dialog() && left; left -= 1) await escape();
        }
    },
    'a payment goes over several bills, in the order they were chosen': async () => {
        const account = await customer(), bills = [];
        for (const amount of [3000, 4000]) {
            const draft = await create('invoice', { account: account.id, lines: [{ description: 'Split', quantity: 1, unit_amount: amount }] });
            bills.push(await write('invoice', draft, 'issue'));
        }
        await open('/payments', OPERATOR);
        await click('Record a payment');
        await CUSTOMER();
        const box = (bill) => [...dialog().querySelectorAll('.check-row')].find((found) => found.textContent.includes(bill.number));
        await wait(() => box(bills[0]), 'the open bills');
        for (const bill of [bills[1], bills[0]]) await click(box(bill).querySelector('input'));
        assert.match(box(bills[1]).textContent, /^1\. /);
        assert.match(box(bills[0]).textContent, /^2\. /);
        await type('Amount (USD)', '55');
        await wait(() => !buttons('Record payment')[0].disabled, 'the customer is read');
        await click('Record payment');
        await said('Payment recorded');
        const [{ body }] = sent('POST', '/api/billing/payment');
        assert.deepEqual(body.invoices, [{ invoice: bills[1].id }, { invoice: bills[0].id }]);
        const left = await Promise.all(bills.map(async ({ id }) => (await api(`/api/billing/invoice/${id}`)).balance_amount));
        assert.deepEqual(left, [1500, 0], 'the first one chosen is paid first');

        const [payment] = await list('payment', { sort: '-created' });
        await write('payment', payment, 'return_payment', { reason: 'A check' });
        for (const { id } of bills) await write('invoice', await api(`/api/billing/invoice/${id}`), 'void', { reason: 'A check' });
    },
    'shipping by weight and at a price of its own, to another address, due on a chosen day': async () => {
        await create('shipping_option', { issuer: 'northwind', slug: 'pallet', name: 'Pallet', speed: 'standard', currency: 'USD', rule: 'weight', amount: 2000, unit_amount: 100 });
        await open('/invoices', OPERATOR);
        await click('New invoice');
        await CUSTOMER();
        await type(input('Description'), 'Rack');
        await type(dialog().querySelector('[aria-label^="Price in"]'), '100');
        await choose('Shipping', 'Pallet');
        await wait(() => input('Weight'), 'the weight');
        assert(buttons('Create draft')[0].disabled, 'the weight is missing');
        await type('Weight', '12.5');
        await click(input('Ship to another address than the customer\'s own'));
        for (const [label, text] of [['Address', '1 Depot Road'], ['City', 'Reno'], ['State or region', 'NV'], ['Postal code', '89501'], ['Country', 'US']]) await type(label, text);
        await wait(() => !buttons('Create draft')[0].disabled, 'the price');
        const asked = () => sent('POST', '/api/billing/preview').at(-1).body;
        assert.deepEqual(asked().shipping, { option: 'pallet', weight: 12.5 });

        await choose('Shipping', 'Freight');
        await wait(() => [...dialog().querySelectorAll('label')].some((label) => label.textContent.includes('Shipping price')), 'the price of this shipping');
        await type('Shipping price (USD)', '80');
        await wait(() => !buttons('Create draft')[0].disabled && total().includes('Total$180.00'), 'the price with shipping');
        await click('Create draft');
        await opened('Draft invoice');
        await wait(() => dialog().textContent.includes('1 Depot Road'), 'the address of this bill');
        const [{ body }] = sent('POST', '/api/billing/invoice');
        assert.deepEqual(body.shipping, { option: 'freight', amount: 8000 });
        assert.deepEqual([body.ship_to.city, body.ship_to.region, body.ship_to.country], ['Reno', 'NV', 'US']);

        await click('Issue invoice');
        await opened('will owe $180.00');
        await pickDay('Due on', day(9));
        await click('Issue invoice');
        await opened('Its lines and amounts can never be changed after this.');
        await click('Issue invoice');
        await said('Invoice issued');
        const [bill] = await list('invoice', { sort: '-created' });
        assert.deepEqual([bill.total_amount, bill.due_on], [18_000, day(9)]);
        await write('invoice', bill, 'void', { reason: 'A check' });
        const pallet = (await list('shipping_option')).find((found) => found.slug === 'pallet');
        await api(`/api/billing/shipping_option/${pallet.id}`, { method: 'POST', body: { expected_revision: pallet.revision, is_active: false } });
    },
};
