import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, api, buttons, choose, click, clickTwice, closed, create, dialog, forget, input, list, main, menu, menuItems, open, opened, rows, said, scrolledTo, sent, type, wait } from './harness.mjs';

const customer = async (name = 'Acme Corp') => api(`/api/billing/account/${(await list('account')).find((row) => row.name === name && row.currency === 'USD' && row.mode === 'live').id}`);
/** Its record, from the list. */
const show = async (account, user = OPERATOR, business) => {
    await open(`/accounts?search=${encodeURIComponent(account.name)}`, user, business);
    await click(await wait(() => rows().find((row) => row.querySelectorAll('td')[0].textContent.trim() === account.name), account.name));
    await opened('Billed by');
    forget();
};
const facts = () => Object.fromEntries([...dialog().querySelectorAll('.flat-row')].map((row) => [row.querySelector('.flat-label').textContent, row.querySelector('.flat-value').textContent]));
const permit = async (email, permissions) => { await open('/accounts', SUPERUSER); const [found] = await api('/api/user', { params: { search: email } }); await api(`/api/user/${found.id}`, { method: 'POST', body: { permissions } }); };

export default {
    'a new account names a group and a company by name, and is made once': async () => {
        await open('/accounts', OPERATOR);
        await click('New account');
        await opened('An account is who pays');
        for (const label of dialog().querySelectorAll('label, [placeholder]')) assert.doesNotMatch(`${label.textContent} ${label.getAttribute('placeholder') ?? ''}`, /\bIDs?\b|\bslug\b|\bkey\b/i);
        assert(buttons('Create account')[0].disabled);
        await choose('Group', 'Acme Corp');
        assert.equal(input('Name on the bill').value, 'Acme Corp', 'a first suggestion');
        await choose('Company', 'Northwind');
        await type('Name on the bill', 'Acme Corp Europe');
        await type('Currency', 'eur');
        await type('Email', 'europe@acme.example');
        await type('More emails', 'a@acme.example\nb@acme.example');
        await type('Days to pay', '45');
        await clickTwice('Create account');
        await said('Account created');
        const made = sent('POST', '/api/billing/account');
        assert.equal(made.length, 1);
        assert.deepEqual(made[0].body, {
            name: 'Acme Corp Europe', email: 'europe@acme.example', extra_emails: ['a@acme.example', 'b@acme.example'], terms_days: 45, mode: 'live', group: BUSINESS, issuer: 'northwind', currency: 'EUR',
        });
        await opened('Billed by');
        await wait(() => facts().Owes === '€0.00', 'it owes nothing');
        // The same payer again.
        await click(dialog().querySelector('[aria-label="Close"], [title="Close"]'));
        await closed();
        await click('New account');
        await choose('Group', 'Acme Corp');
        await choose('Company', 'Northwind');
        await type('Currency', 'EUR');
        await click('Create account');
        await said('This payer already has an account');
        assert(scrolledTo() === dialog().querySelector('[role="alert"]'), 'the refusal is brought into view: the form is longer than the screen');
    },
    'a new account of a person': async () => {
        await open('/accounts', OPERATOR);
        await click('New account');
        await choose('Who pays', 'A person');
        await choose('Person', 'Maya Weber ·');
        await choose('Company', 'Northwind');
        await choose('Kind', 'Test');
        await click('Create account');
        await said('Account created');
        const [{ body }] = sent('POST', '/api/billing/account');
        assert.deepEqual([typeof body.user, 'group' in body, body.mode, 'currency' in body, body.name], ['number', false, 'test', false, 'Maya Weber']);
    },
    'in one business the new account is for that business': async () => {
        const issuer = async (is_active) => { await open('/accounts', SUPERUSER); const [found] = (await list('issuer')).filter((row) => row.slug === 'sakura'); const { revision } = await api(`/api/billing/issuer/${found.id}`); await api(`/api/billing/issuer/${found.id}`, { method: 'POST', body: { is_active, expected_revision: revision } }); };
        await open('/accounts', MEMBER, BUSINESS);
        await click('New account');
        await opened('someone who may see them all has to add it');
        assert.equal([...dialog().querySelectorAll('label')].filter((label) => /Group|Person|Company|Who pays/.test(label.textContent)).length, 0);
        assert.equal(input('Name on the bill').value, 'Acme Corp');
        await type('Currency', 'CAD');
        await click('Create account');
        await said('Name one active issuer');
        await issuer(false);
        try {
            await open('/accounts', MEMBER, BUSINESS);
            await click('New account');
            await type('Currency', 'CAD');
            await click('Create account');
            await said('Account created');
            assert.equal(sent('POST', '/api/billing/account')[0].body.group, BUSINESS);
        } finally { await issuer(true); }
    },
    'the record shows what is owed, how they pay, and what waits': async () => {
        await open('/accounts', OPERATOR);
        const account = await customer(), bills = await list('invoice', { account: account.id, state: 'issued' });
        await show(account);
        const owes = `$${(bills.reduce((total, row) => total + row.balance_amount, 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
        await wait(() => facts().Owes === owes, `it owes ${owes}, but says ${facts().Owes}`);
        assert.match(facts()['Pays with'], /^Visa ending 4242/);
        assert.equal(facts()['Order number'], 'PO-1042');
        assert.match(facts()['Automatic payment'], /^On for bills of subscriptions that are due from \d\d\/\d\d\/\d{4}, up to \$200\.00 each$/);
        for (const [section, endpoint] of [['Subscriptions', 'subscription'], ['Invoices', 'invoice'], ['Payments', 'payment'], ['Discounts', 'discount'], ['Tax exemptions', 'tax_exemption'], ['Waiting charges', 'pending_item'], ['History', 'event']]) {
            forget();
            await click(section, dialog());
            const call = await wait(() => sent('GET', `/api/billing/${endpoint}`).find((found) => !found.params._mode), section);
            assert.equal(call.params.account, account.id, `${section} of this customer only`);
        }
        const history = await wait(() => [...dialog().querySelectorAll('table')].find((table) => [...table.querySelectorAll('th')].at(-1)?.textContent.trim() === 'Who'), 'the history');
        assert.deepEqual([...history.querySelectorAll('.th-sort')].map((found) => found.textContent.trim()), ['When', 'What'], 'only what the server sorts by');
    },
    'charges that wait are billed now': async () => {
        await open('/accounts', OPERATOR);
        const account = await customer();
        await create('pending_item', { account: account.id, description: 'Weekend visit', quantity: 1, unit_amount: 9000, reason: 'Emergency' });
        await show(account);
        await wait(() => dialog().textContent.includes('1 charge is on no bill yet'), 'what waits');
        await click('Bill now');
        await opened('New invoice');
        await wait(() => dialog().textContent.includes('Weekend visit') && !buttons('Create draft')[0].disabled, 'the charge, priced');
        await click('Create draft');
        await opened('Draft invoice');
        assert.equal(sent('POST', '/api/billing/invoice')[0].body.include_pending, true);
        await click(dialog().querySelector('[aria-label="Close"], [title="Close"]'));
        await wait(() => !dialog().textContent.includes('on no bill yet'), 'nothing waits any more');
    },
    'an edit sends only what was changed, and shows what somebody else changed': async () => {
        await open('/accounts', OPERATOR);
        const account = await customer();
        await show(account);
        await menu('Edit');
        await opened(`Edit ${account.name}`);
        assert(buttons('Save')[0].disabled, 'nothing was changed');
        await type('Days to pay', '14');
        // Another window.
        await api(`/api/billing/account/${account.id}`, { method: 'POST', body: { po_number: 'PO-2000', expected_revision: account.revision } });
        await click('Save');
        await said('This changed since you opened it.');
        await wait(() => input('Order number').value === 'PO-2000', 'the new value');
        assert.equal(input('Days to pay').value, '14', 'what was typed stays');
        await click('Save');
        await said('Saved');
        const { expected_revision, ...body } = sent('POST', /\/account\/\d+$/).at(-1).body;
        assert.deepEqual(body, { terms_days: 14 });
        const after = await api(`/api/billing/account/${account.id}`);
        assert.deepEqual([after.terms_days, after.po_number], [14, 'PO-2000']);
        await wait(() => facts()['Days to pay'] === '14', 'the record shows it');
    },
    'nobody sees a button without its permission': async () => {
        await open('/accounts', OPERATOR);
        const account = await customer();
        await show(account, VIEWER);
        assert.deepEqual(await menuItems(), []);
        assert.equal(buttons('New account', main()).length + buttons('Bill now').length, 0);
        // May bill, but cannot look up who would pay.
        await permit(VIEWER, { view_billing: true, manage_billing: true });
        try {
            await open('/accounts', VIEWER);
            await wait(() => rows().length, 'the accounts');
            assert.equal(buttons('New account', main()).length, 0);
        } finally { await permit(VIEWER, { view_billing: true, manage_billing: false }); }
        await open('/accounts', SUPERUSER);
        await api('/api/group/member/193', { method: 'POST', body: { permissions: { manage_billing: 0, record_payments: 1 } } });
        try {
            await show(account, MEMBER, BUSINESS);
            assert.deepEqual(await menuItems(), ['Record a payment', 'Give credit']);
            for (const section of ['Discounts', 'Tax exemptions', 'Waiting charges', 'History']) assert.equal(buttons(section).length, 0, section);
            assert.equal(sent('GET', '/api/billing/pending_item').length, 0, 'nothing that the server would refuse');
        } finally {
            await open('/accounts', SUPERUSER);
            await api('/api/group/member/193', { method: 'POST', body: { permissions: { manage_billing: 1, record_payments: 0 } } });
        }
    },
};
