import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, answer, api, buttons, choose, click, clickTwice, closed, create, day, dialog, forget, input, list, main, member, menu, menuItems, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

const totals = () => Object.fromEntries([...dialog().querySelectorAll('.billing-admin-totals > div')].map((row) => [row.querySelector('dt').textContent, row.querySelector('dd').textContent]));
const facts = () => Object.fromEntries([...dialog().querySelectorAll('.flat-row')].map((row) => [row.querySelector('.flat-label').textContent, row.querySelector('.flat-value').textContent]));
const says = (text) => wait(() => dialog()?.textContent.includes(text), `the record must say "${text}"`);
const one = (path, id) => api(`/api/billing/${path}/${id}`);
const account = async (name) => one('account', (await list('account')).find((row) => row.name === name && row.currency === 'USD' && row.mode === 'live').id);
/** The bill of the examples that has this line. */
async function bill(line) {
    for (const row of await list('invoice')) {
        const found = await one('invoice', row.id);
        if (found.lines.some(({ description }) => description === line)) return found;
    }
    return assert.fail(`no bill for ${line}`);
}
/** A record from the list of drafts or bills. A draft has no number, so it is found by its total. */
async function show(row, user = OPERATOR, business) {
    await open(`/invoices?state=${row.state}&size=100`, user, business);
    await openRow(row.number ?? `$${(row.total_amount / 100).toFixed(2)}`);
    await says('Details');
    forget();
}
const changes = (path) => sent('POST', new RegExp(`/${path}/\\d+$`)).map(({ body: { expected_revision: seen, ...body } }) => { assert(seen); return body; });
const company = async () => one('issuer', (await list('issuer')).find((row) => row.slug === 'northwind').id);
const setCompany = async (values) => { await open('/setup', OPERATOR); const { id, revision } = await company(); return api(`/api/billing/issuer/${id}`, { method: 'POST', body: { ...values, expected_revision: revision } }); };
const TAX = ['tax_provider', 'tax_rates', 'default_tax_category', 'tax_ids', 'ships_from'];
const line = (index, name) => [...dialog().querySelectorAll(`[role="group"][aria-label^="${name}"]`)][index];

export default {
    'a bill names each tax, and says why a line has none': async () => {
        await open('/invoices', OPERATOR);
        const kit = await bill('Sensor kit'), door = await bill('Door controller'), seat = await bill('Second seat');
        await show(door);
        assert.deepEqual([totals()['Sales tax 8.25%'], totals().Total, 'Tax' in totals()], ['$41.25', '$541.25', false]);
        await show(kit);
        const cells = [...dialog().querySelectorAll('.billing-admin-table tbody tr')].map((row) => row.textContent);
        assert(cells.find((text) => text.startsWith('Training')).includes('No tax: this is not taxed'));
        assert(!cells.find((text) => text.startsWith('Sensor kit')).includes('No tax'));
        await click('Credit notes', dialog());
        const [note] = kit.credit_notes;
        await says(`$${(note.total_amount / 100).toFixed(2)}, with $${(note.tax_amount / 100).toFixed(2)} tax`);
        await menu('Credit note');
        await opened('Amounts are before tax. The tax is given back on top.');
        await show(seat);
        await says('No tax: the customer accounts for it');
        assert(!dialog().textContent.includes('not final'));

        // Every reason has words, and one that needs none has nothing.
        const reasons = { not_registered: 'no registration or rate there', not_supported: 'unknown place', no_tax_here: 'nobody pays it there', nontaxable: 'this is not taxed', product_exempt: 'this is not taxed', customer_exempt: 'the customer is exempt', reverse_charge: 'the customer accounts for it', zero_rated: 'the rate is zero', too_small: 'too small', no_amount: null };
        const release = answer(`/api/billing/invoice/${seat.id}`, (row) => ({ ...row, lines: Object.keys(reasons).map((zero_tax_reason, position) => ({ ...row.lines[0], id: position + 1, position, zero_tax_reason })) }));
        await show(seat);
        await wait(() => dialog().querySelectorAll('.billing-admin-table tbody tr').length === 10, 'a line for each');
        assert.deepEqual([...dialog().querySelectorAll('.billing-admin-table tbody tr')].map((row) => row.textContent.match(/No tax: (.*?)(?=\d)/)?.[1] ?? null), Object.values(reasons));
        release();
    },
    'a draft without its tax is not final, and cannot be issued while it is stuck': async () => {
        await open('/invoices', OPERATOR);
        const reasons = {
            no_answer: 'The tax service does not answer. Billing asks again by itself.', not_set_up: 'Someone must look at Setup.', address_incomplete: 'Use codes, such as US and TX.', address_unknown: 'Use codes, such as US and TX.',
            place_mismatch: 'The state and the postal code do not belong together.', tax_number_invalid: "The customer's tax number has the wrong form.", category_missing: 'A line has no tax category, or a wrong one.',
            category_unknown: 'A line has no tax category, or a wrong one.', refused: 'The tax service refused this bill.',
        };
        const draft = await bill('Tax service is down');
        for (const [tax_problem, text] of Object.entries(reasons)) {
            const waits = ['no_answer', 'not_set_up'].includes(tax_problem);
            const release = answer(`/api/billing/invoice/${draft.id}`, (row) => ({ ...row, tax_problem, tax_status: waits ? 'waiting' : 'held' }));
            await show(draft);
            await says(text);
            assert(dialog().textContent.includes('$730.00, not final') && dialog().textContent.includes(waits ? 'Waits for its tax' : 'The tax needs a correction'), tax_problem);
            const place = /address|place/.test(tax_problem);
            assert.deepEqual(['Issue invoice', 'Try again', 'Open customer', 'Change shipping'].map((name) => buttons(name).length), [0, 1, place || tax_problem === 'tax_number_invalid' ? 1 : 0, 0], tax_problem);
            release();
        }
        await show(draft);
        await click('Try again');
        await said('The tax service did not answer.');
        await show(draft, VIEWER);
        await says('Waits for its tax');
        assert.equal(buttons('Try again').length, 0, 'who may only look cannot');
    },
    'a draft with an address of its own is corrected there, and then its tax is final': async () => {
        await open('/invoices', OPERATOR);
        const draft = await bill('Camera for Austin');
        await show(draft);
        await says('This bill goes to 40 River Road, Austin, Texas 78701, United States.');
        assert.equal(buttons('Open customer').length, 1);
        await click('Change shipping');
        await opened('Shipping of this draft');
        assert(buttons('Take shipping off')[0].disabled, 'there is none');
        await click(input('Change where it goes'));
        await type('State or region', 'TX');
        await type('Country', 'us');
        await click('Set address');
        await said('Shipping changed');
        await closed(1);
        const { idempotency_key: key, expected_revision: seen, ...values } = sent('POST', /\/invoice\/\d+$/)[0].body.set_shipping;
        assert(key && seen);
        assert.deepEqual([values.option, values.ship_to.region, values.ship_to.country, values.ship_to.city], [null, 'TX', 'US', 'Austin']);
        await wait(() => totals()['Sales tax 8.25%'], 'its tax');
        assert(!dialog().textContent.includes('not final') && buttons('Issue invoice').length === 1, 'it can be issued');
    },
    'a draft that nobody worked out says so, and its new total is shown before it is issued': async () => {
        await open('/invoices', OPERATOR);
        const draft = await bill('Spare keys');
        await show(draft);
        await says('$76.00, not final');
        await says('The tax is not worked out yet');
        await click('Issue invoice');
        await opened('will owe $76.00');
        await click('Issue invoice');
        await opened('Its lines and amounts can never be changed after this.');
        await click('Issue invoice');
        await said('This changed since you opened it.');
        await opened('will owe $82.27');
        assert.equal((await one('invoice', draft.id)).state, 'draft', 'nothing was issued at a total that nobody saw');
        await click('Cancel');
        await says('$82.27, not issued yet');
        assert(!buttons('Try again').length, 'there is nothing left to do');
    },
    'a place without a registration: a warning on a draft, a preset for bills, and trying again': async () => {
        await open('/invoices', OPERATOR);
        const draft = await bill('Camera for Reno');
        await show(draft);
        await says('Part of this bill has no tax, because of where it goes');
        await says('No tax: no registration or rate there');
        assert.equal(buttons('Issue invoice').length, 1, 'it can be issued all the same');
        await click('Try again');
        await said('There is still no tax there');
        const { body } = sent('POST', `/api/billing/invoice/${draft.id}`)[0];
        assert.deepEqual(body, { calculate_tax: true });

        await open('/invoices', OPERATOR);
        await click('No tax there', main());
        const found = (await list('invoice', { state: 'issued' })).filter((row) => row.tax_warning);
        await wait(() => found.length && rows().length === found.length && rows().every((row) => found.some(({ number }) => row.textContent.includes(number))), 'the bills with a warning');
        await click(rows()[0]);
        await says('no registration or rate there');
        assert(!dialog().textContent.includes('Must you register there?') && !buttons('Try again').length, 'an issued bill cannot change');
    },
    'a preview without tax says so, and the draft can be made': async () => {
        await open('/invoices', OPERATOR);
        await click('New invoice');
        await choose('Customer', 'Acme Corp · USD');
        await type(input('Description'), 'Camera');
        await type(dialog().querySelector('[aria-label^="Price in"]'), '100');
        await type('Tax category', 'txcd_10103001');
        await wait(() => totals().Total === '$100.00' && !buttons('Create draft')[0].disabled, 'the price');
        assert.equal(sent('POST', '/api/billing/preview').at(-1).body.lines[0].tax_category, 'txcd_10103001');
        await click(input('Ship to another address than the customer\'s own'));
        for (const [label, text] of [['City', 'Austin'], ['State or region', 'Texas'], ['Country', '1']]) await type(label, text);
        await wait(() => totals()['Total before tax'] === '$100.00' && !buttons('Create draft')[0].disabled, 'the price before tax');
        await says('Plus tax. The address is not complete, or not known. Use codes, such as US and TX. You can still create the draft.');
        await click('Create draft');
        await opened('Draft invoice');
        await says('The tax needs a correction');
        const [made] = await list('invoice', { sort: '-created' });
        await write('invoice', made, 'void', { reason: 'A check' });
    },
    'a company without tax: the draft says that none was added': async () => {
        await open('/invoices', OPERATOR);
        const japan = (await list('account')).find((row) => row.name === 'Acme Corp Japan');
        const draft = await create('invoice', { account: japan.id, lines: [{ description: 'Handling', quantity: 1, unit_amount: 1234 }] });
        await open('/invoices?state=draft&size=100', OPERATOR);
        await openRow('¥1,234');
        await says('No tax was added.');
        assert(!dialog().textContent.includes('not final'));
        await write('invoice', draft, 'void', { reason: 'A check' });
    },
    'an open dispute shows on the bill and in the overdue list': async () => {
        await open('/invoices', OPERATOR);
        const disputed = await bill('Cable set');
        await show(disputed);
        assert([...dialog().querySelectorAll('.chip')].some((chip) => chip.textContent.includes('Disputed')));
        const release = answer('/api/billing/invoice', (found) => found.map((row, index) => ({ ...row, is_disputed: index === 0 })));
        await open('/follow-up', OPERATOR);
        await wait(() => rows().length > 1, 'the overdue bills');
        assert.deepEqual(rows().map((row) => row.textContent.includes('Disputed')).slice(0, 2), [true, false]);
        release();
    },
    'a tax number is typed, and confirmed on its own': async () => {
        await open('/accounts', OPERATOR);
        const before = await account('Acme Corp Engineering');
        const openIt = async (user = OPERATOR) => { await open(`/accounts?search=Engineering`, user); await openRow('Acme Corp Engineering'); await opened('Billed by'); forget(); };
        await openIt();
        assert(!(await menuItems()).includes('Confirm tax number'), 'there is none yet');
        await menu('Edit');
        await opened('Confirm it again after a change.');
        await type('Tax number', ' TX-998877 ');
        await click('Save');
        await said('Saved');
        await closed(1);
        assert.deepEqual(changes('account'), [{ tax_number: 'TX-998877' }]);
        await wait(() => facts()['Tax number'] === 'TX-998877 Not confirmed', 'the number');
        await openIt(VIEWER);
        assert.deepEqual([facts()['Tax number'], await menuItems()], ['TX-998877 Not confirmed', []], 'who may only look cannot confirm it');
        await open('/accounts', OPERATOR);
        await click('Tax number to confirm', main());
        await wait(() => rows().some((row) => row.textContent.includes('Engineering')) && rows().every((row) => !row.textContent.includes('Showcase')), 'those to confirm');
        await openRow('Acme Corp Engineering');
        await opened('Billed by');
        await menu('Confirm tax number');
        await opened('Look it up in the public register first: billing does not.');
        assert(buttons('Confirm')[0].disabled);
        await type('Reason', 'In the register today');
        forget();
        await click('Confirm');
        await said('Tax number confirmed');
        await closed(1);
        assert.equal(sent('POST', `/api/billing/account/${before.id}`)[0].body.confirm_tax_number.reason, 'In the register today');
        await wait(() => facts()['Tax number'] === 'TX-998877 Confirmed', 'it is confirmed');
        assert(!(await menuItems()).includes('Confirm tax number'));
        await openIt(VIEWER);
        assert.equal(facts()['Tax number'], 'TX-998877 Confirmed');
        await open('/accounts', OPERATOR);
        const now = await one('account', before.id);
        await api(`/api/billing/account/${before.id}`, { method: 'POST', body: { tax_number: '', expected_revision: now.revision } });
    },
    'an exemption is added once, changed and ended, also in one business': async () => {
        await open('/accounts', MEMBER, BUSINESS);
        await openRow('Acme Corp accounts@acme');
        await opened('Billed by');
        await click('Tax exemptions');
        await click('Add exemption');
        await opened('pays no tax there');
        assert(buttons('Add exemption')[0].disabled);
        await type('Where', 'texas');
        await type('Reason', 'A school');
        assert(buttons('Add exemption')[0].disabled, 'a place is a code');
        await type('Where', 'us-or');
        await type('Certificate number', 'OR-1');
        forget();
        await clickTwice('Add exemption');
        await said('Exemption added');
        await closed(1);
        const made = sent('POST', '/api/billing/tax_exemption');
        assert.equal(made.length, 1, 'two quick clicks add one');
        const id = (await account('Acme Corp')).id;
        assert.deepEqual(made[0].body, { starts_on: day(), expires_on: null, certificate_number: 'OR-1', reason: 'A school', group: BUSINESS, account: id, region: 'US-OR' });
        await click(await wait(() => rows(dialog()).find((row) => row.textContent.includes('US-OR')), 'it is in the list'));
        await opened('No tax in US-OR');
        assert.deepEqual([facts().Until, facts()['Certificate number']], ['No end', 'OR-1']);
        await menu('Edit');
        await opened('Edit the exemption in US-OR');
        assert(![...dialog().querySelectorAll('label')].some((label) => label.textContent.startsWith('Where')), 'the place stays');
        await type('Certificate number', 'OR-2');
        await click('Save');
        await said('Saved');
        await closed(2);
        await menu('End now');
        await opened('Bills issued from now on have tax there again.');
        await click('Switch off');
        await said('Switched off');
        assert.deepEqual(changes('tax_exemption'), [{ certificate_number: 'OR-2' }, { is_active: false }]);
        await open('/accounts', VIEWER);
        await openRow('Acme Corp accounts@acme');
        await opened('Billed by');
        await click('Tax exemptions');
        await wait(() => rows(dialog()).length > 1, 'the exemptions');
        assert.equal(buttons('Add exemption').length, 0);
        await click(rows(dialog())[0]);
        await opened('No tax in');
        assert.deepEqual(await menuItems(), []);
    },
    'follow-up has the drafts that wait for tax, and the exemptions that end': async () => {
        await open('/follow-up?billing_tab=tax', OPERATOR);
        const stuck = (await list('invoice', { state: 'draft', mode: 'live' })).filter((row) => ['waiting', 'held'].includes(row.tax_status));
        await wait(() => stuck.length && rows().length === stuck.length, 'the drafts');
        assert.deepEqual([sent('GET', '/api/billing/invoice').at(-1).params].map(({ state, tax_status__in: tax, mode }) => [state, tax, mode]), [['draft', 'waiting,held', 'live']]);
        assert(rows().every((row) => /Waits for its tax|Needs a correction/.test(row.textContent)));
        await click('Exemptions ending', main());
        await wait(() => rows().some((row) => row.textContent.includes('US-TX')), 'the exemptions');
        assert(rows().some((row) => /US-CA.*Over/.test(row.textContent)) && !rows().some((row) => /US-NM|US-UT/.test(row.textContent)), 'also one that just ended, and none that goes on or is off');
        const { params } = sent('GET', '/api/billing/tax_exemption').at(-1);
        assert.deepEqual([String(params.is_active), params.expires_on__gte, params.expires_on__lte, 'account__mode' in params], ['true', day(-30), day(30), false]);
        await openRow('US-TX');
        await opened('No tax in US-TX');
        await click('Acme Corp', dialog());
        await opened('Billed by');
    },
    'who may only record payments has no tab that the server refuses': async () => {
        await member({ manage_billing: 0, record_payments: 1 });
        try {
            await open('/follow-up', MEMBER, BUSINESS);
            await wait(() => sent('GET', '/api/billing/invoice').length, 'the bills');
            assert.deepEqual([...main().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent), ['Overdue', 'Charge failed', "Waiting for the customer's OK", 'Waits for its tax']);
        } finally { await member({ manage_billing: 1, record_payments: 0 }); }
    },
    'a sale that the tax service refused goes out again': async () => {
        await open('/accounting?billing_tab=tax', OPERATOR);
        await wait(() => rows().length, 'the records');
        assert(rows().some((row) => row.textContent.includes('Sale')) && rows().some((row) => row.textContent.includes('Correction')));
        await click('Failed', main());
        await wait(() => rows().length === 1 && rows()[0].textContent.includes('The calculation has expired'), 'the one that failed');
        const [record] = await list('tax_record', { status: 'failed' });
        await click('Try again', main());
        await said('It goes out again');
        assert.equal(dialog() === null, true, 'the button does not open the bill');
        assert.deepEqual(sent('POST', `/api/billing/tax_record/${record.id}`)[0].body, { retry: true });
        await wait(() => rows().length === 0, 'none failed any more');
        const release = answer('/api/billing/tax_record', (found) => found.map((row) => ({ ...row, status: 'failed', error: 'Refused' })));
        await open('/accounting?billing_tab=tax', VIEWER);
        await wait(() => rows().length && rows().every((row) => row.textContent.includes('Refused')), 'the failed ones');
        assert.equal(buttons('Try again', main()).length, 0);
        release();
    },
    'the tax of a company: its own rates, Stripe Tax, and its numbers': async () => {
        await open('/setup', OPERATOR);
        const before = await company();
        try {
            await openRow('Northwind');
            await opened('Worked out byStripe Tax');
            await menu('Tax');
            await opened('Tax comes on top of the prices');
            forget();
            assert(buttons('Save')[0].disabled, 'nothing was changed');
            await type('Usual tax category', '');
            assert(buttons('Save')[0].disabled, 'Stripe Tax needs one');
            assert.equal([...dialog().querySelectorAll('a')].find((link) => link.textContent === "Stripe's list").href, 'https://docs.stripe.com/tax/tax-codes');
            await choose('Who works it out', 'Our own rates');
            assert(dialog().textContent.includes('Where no row fits, no tax is added.') && !dialog().textContent.includes('Goods are sent from'));
            const rate = async (index, values) => { for (const [name, text] of Object.entries(values)) await type(input(name, line(index, 'Rate')), text); };
            await rate(0, { Where: 'us-tx', Name: 'Sales tax' });
            assert(buttons('Save')[0].disabled, 'a rate has a percent');
            await rate(0, { Percent: '8.25' });
            await click(input('Businesses with a confirmed tax number pay none', line(0, 'Rate')));
            await click('Add rate');
            await rate(1, { Where: 'US-TX', Name: 'Sales tax', Percent: '0', 'Only for category': 'books' });
            assert(buttons('Save')[0].disabled, 'a rate of 0 has a reason');
            await choose(dialog().querySelector('[aria-label="Why"]'), 'This is not taxed');
            await click('Add rate');
            await click('Add number');
            await type(input('Name of the number', line(1, 'Number')), 'VAT');
            assert(buttons('Save')[0].disabled, 'a number has a value');
            await type(input('Number', line(1, 'Number')), 'GB123');
            await click('Save');
            await said('Saved');
            await closed(1);
            assert.deepEqual(changes('issuer'), [{
                tax_provider: 'fixed', default_tax_category: '',
                tax_rates: [{ region: 'US-TX', name: 'Sales tax', percent: '8.25', reverse_charge: true }, { region: 'US-TX', name: 'Sales tax', percent: '0', category: 'books', zero_reason: 'product_exempt' }],
                tax_ids: [...before.tax_ids, { name: 'VAT', value: 'GB123' }],
            }], 'lists are sent whole, without the row nobody typed in');
            await wait(() => facts()['Our rates'] === 'US-TX: Sales tax 8.25%, none for businesses with a confirmed tax number\nUS-TX: Sales tax 0%, only for books, this is not taxed', 'the rates');
            await menu('Tax');
            await opened('Tax comes on top of the prices');
            assert(buttons('Save')[0].disabled, 'what was saved is not a change');
            forget();
            await click('Remove rate 2');
            await click('Save');
            await closed(1);
            assert.deepEqual(changes('issuer').map((body) => [Object.keys(body), body.tax_rates.length]), [[['tax_rates'], 1]]);
            await menu('Tax');
            await opened('Tax comes on top of the prices');
            await choose('Who works it out', 'Stripe Tax');
            assert(buttons('Save')[0].disabled, 'the category is missing');
            await type('Usual tax category', 'txcd_20030000');
            await type('City', 'Reno');
            forget();
            await click('Save');
            await closed(1);
            assert.deepEqual(changes('issuer'), [{ tax_provider: 'stripe', default_tax_category: 'txcd_20030000', ships_from: { city: 'Reno' } }], 'the rates stay for another day');
        } finally { await setCompany(Object.fromEntries(TAX.map((name) => [name, before[name]]))); }
    },
    'which bills can be paid online, and how': async () => {
        await open('/setup', OPERATOR);
        const before = await company();
        try {
            await openRow('Northwind');
            await opened('CardsFor every bill');
            await menu('Online payments');
            await opened('Which bills customers can pay in which way.');
            assert(buttons('Save')[0].disabled, 'nothing was changed');
            await type('Cards, up to (USD)', '2500');
            await type('Bank debits, up to (USD)', '0');
            await choose('Bank transfers', 'From an amount');
            assert(buttons('Save')[0].disabled, 'the amount is missing');
            await type('From (USD)', '1000');
            await type('Days to wait with shipping after a bank payment', '');
            assert(buttons('Save')[0].disabled);
            await type('Days to wait with shipping after a bank payment', '7');
            forget();
            await click('Save');
            await said('Saved');
            await closed(1);
            assert.deepEqual(changes('issuer'), [{ card_max_amount: 250_000, bank_debit_max_amount: 0, bank_transfer_min_amount: 100_000, bank_hold_days: 7 }]);
            await wait(() => facts().Cards === 'Up to $2,500.00' && facts()['Bank debits'] === 'Never' && facts()['Bank transfers'] === 'From $1,000.00' && facts()['Shipping waits'] === '7 days after a bank payment', 'the record shows it');
            for (const [choice, value, text] of [['Not offered', null, 'Not offered'], ['For every bill', 0, 'For every bill']]) {
                await menu('Online payments');
                await opened('Which bills customers can pay in which way.');
                await choose('Bank transfers', choice);
                forget();
                await click('Save');
                await closed(1);
                assert.deepEqual(changes('issuer'), [{ bank_transfer_min_amount: value }]);
                await wait(() => facts()['Bank transfers'] === text, text);
            }
        } finally { await setCompany(Object.fromEntries(['card_max_amount', 'bank_debit_max_amount', 'bank_transfer_min_amount', 'bank_hold_days'].map((name) => [name, before[name]]))); }
    },
    'Stripe has its own names for the keys, and a provider that went silent says so': async () => {
        await open('/setup?billing_tab=providers', OPERATOR);
        const stripe = (await list('provider')).find((row) => row.kind === 'stripe');
        const show = async () => { await open('/setup?billing_tab=providers', OPERATOR); await openRow('Stripe'); await opened('Last daily check'); };
        await show();
        assert(!dialog().textContent.includes('No answer since'));
        await menu('Change keys');
        await opened('Nobody can read the secret key or the signing secret here again.');
        assert.deepEqual([input('Secret key').type, input('Signing secret').type], ['password', 'password']);
        // The one that is no secret: it is shown, and an emptied field takes it away.
        const saved = async (text) => { await type('Publishable key', text); await click('Save keys'); await said('Keys saved'); await closed(1); return sent('POST', `/api/billing/provider/${stripe.id}`).at(-1).body.set_keys; };
        assert(dialog().textContent.includes('With it, customers pay inside your own page, and that page must allow Stripe first.'));
        assert.deepEqual([input('Publishable key').value, buttons('Save keys')[0].disabled], ['', true]);
        const { idempotency_key, expected_revision, ...first } = await saved(' pk_live_example ');
        assert.deepEqual(first, { public_key: 'pk_live_example' });
        await menu('Change keys');
        await opened('here again');
        await wait(() => input('Publishable key').value === 'pk_live_example', 'the key that is there');
        assert(buttons('Save keys')[0].disabled, 'nothing changed');
        await type('Signing secret', 'fourth-example');
        await click('Save keys');
        await said('Keys saved');
        await closed(1);
        assert(!('public_key' in sent('POST', `/api/billing/provider/${stripe.id}`).at(-1).body.set_keys), 'one that did not change is not sent');
        await menu('Change keys');
        await opened('here again');
        assert.equal((await saved('')).public_key, '');
        assert.equal((await list('provider')).find((row) => row.id === stripe.id).public_key, '');
        const past = Math.floor(Date.now() / 1000) - 3 * 86_400;
        for (const [values, silent] of [[{ checked_through: past }, true], [{ checked_through: past, is_active: false }, false], [{ checked_through: null }, false]]) {
            const release = answer(`/api/billing/provider/${stripe.id}`, (row) => ({ ...row, ...values }));
            await show();
            assert.equal(dialog().textContent.includes('No answer since'), silent);
            if (values.checked_through == null) assert.equal(facts()['Last daily check'], 'Not yet');
            release();
        }
        // Stripe can take real money, and that is a choice.
        await open('/setup?billing_tab=providers', OPERATOR);
        await click('New provider');
        await choose('Company', 'Sakura');
        await choose('Payments', 'Real');
        await click('Add provider');
        await said('Provider added');
        assert.deepEqual(sent('POST', '/api/billing/provider')[0].body, { issuer: 'sakura', kind: 'stripe', mode: 'live', is_active: true });
        const { id, revision } = (await list('provider')).find((row) => row.mode === 'live' && row.id !== stripe.id);
        await api(`/api/billing/provider/${id}`, { method: 'POST', body: { is_active: false, expected_revision: revision } });
    },
    'a plan and a shipping option have a tax category': async () => {
        for (const [page, name, path, help] of [['/plans', 'Basic', 'plan', "Empty uses the company's usual one."], ['/shipping', 'Ground', 'shipping_option', 'Leave empty for ordinary shipping.']]) {
            await open(page, SUPERUSER);
            await openRow(name);
            await wait(() => dialog()?.querySelector('[aria-haspopup="menu"]'), 'the record');
            for (const category of ['txcd_10103001', '']) {
                await menu('Edit');
                await opened(help);
                await type('Tax category', category);
                forget();
                await click('Save');
                await closed(1);
                assert.deepEqual(changes(path), [{ tax_category: category }]);
                await wait(() => (facts()['Tax category'] ?? '') === category, 'the record shows it');
            }
        }
    },
};
