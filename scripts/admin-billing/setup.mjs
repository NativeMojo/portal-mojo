import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, SUPERUSER, VIEWER, api, at, buttons, choose, click, clickTwice, closed, dialog, forget, go, input, list, main, menu, menuItems, open, openRow, opened, rows, said, sent, type, wait, write } from './harness.mjs';

const row = (text) => rows().find((found) => found.textContent.includes(text));
const one = (path, id) => api(`/api/billing/${path}/${id}`);
const posts = (path) => sent('POST', new RegExp(`/${path}(/\\d+)?$`)).map(({ body }) => body);
const company = async (slug) => one('issuer', (await list('issuer')).find((found) => found.slug === slug).id);

export default {
    'a company is added, and an edit sends only what changed': async () => {
        await open('/setup', OPERATOR);
        await wait(() => row('Northwind'), 'the companies');
        await click('New company');
        await opened('New company');
        await type('Name', 'Harbor Goods Inc.');
        assert.equal(input('Short name').value, 'harbor-goods-inc');
        await type('Due after, in days', 'soon');
        assert(buttons('Add company')[0].disabled, 'days are a number');
        await type('Due after, in days', '14');
        await type('After paying online, customers go back to', 'https://a.example.com\n\nhttps://b.example.com/pay ');
        await clickTwice('Add company');
        await said('Company added');
        await closed();
        const [body, ...more] = posts('issuer');
        assert.equal(more.length, 0, 'two quick clicks add one company');
        assert.deepEqual([body.legal_name, body.slug, body.currency, body.terms_days, body.return_origins], ['Harbor Goods Inc.', 'harbor-goods-inc', 'USD', 14, ['https://a.example.com', 'https://b.example.com/pay']]);
        assert.deepEqual([body.auto_issue_days, body.customer_can_cancel], [null, false], 'bills of subscriptions wait for a person');
        assert(!('second_approval_amount' in body), 'the limit has its own dialog');

        await wait(() => row('Harbor Goods'), 'it is in the list');
        await openRow('Harbor Goods');
        await opened('https://b.example.com/pay');
        forget();
        await menu('Edit');
        await opened('Edit Harbor Goods');
        assert(buttons('Save')[0].disabled);
        await type('Bill numbers start with', 'HG-');
        await type('City', 'Porto');
        await click('Save');
        await said('Saved');
        await closed(1);
        const [{ expected_revision: revision, ...changes }] = posts('issuer');
        assert(revision);
        assert.deepEqual(changes, { invoice_prefix: 'HG-', address: { city: 'Porto' } });
        await wait(() => dialog().textContent.includes('HG-00001'), 'the record shows it');
        assert(dialog().textContent.includes('Bills are issuedBy a person'));
        await menu('Edit');
        await type('Issue their bills after, in days', 'soon');
        assert(buttons('Save')[0].disabled, 'days are a number');
        await type('Issue their bills after, in days', '0');
        await click(input('Customers can end their own subscriptions'));
        await click('Save');
        await closed(1);
        await wait(() => dialog().textContent.includes('Bills are issuedBy itself, at onceCustomers can end themYes'), 'how its subscriptions work');
        await menu('Edit');
        await type('Issue their bills after, in days', '');
        await click('Save');
        await closed(1);
        assert.deepEqual(posts('issuer').slice(1).map(({ expected_revision: seen, ...more }) => { assert(seen); return more; }), [{ auto_issue_days: 0, customer_can_cancel: true }, { auto_issue_days: null }], 'empty is nobody but a person');
        await menu('Switch off');
        await opened('Switch off Harbor Goods Inc.?');
        assert(dialog().textContent.includes('Its subscriptions are not billed'), 'what stops with it');
        await click('Switch off');
        await said('Switched off');
        assert.equal((await company('harbor-goods-inc')).is_active, false);
    },
    'the look of a company: a logo, a color and a footer of several lines': async () => {
        await open('/setup', OPERATOR);
        await openRow('Sakura');
        await wait(() => dialog()?.querySelector('.detail-section'), 'the record');
        await menu('Edit');
        await opened('Edit Sakura');
        for (const [label, wrong, right] of [['Logo', 'www.example.com/logo.png', ' https://www.example.com/logo.png'], ['Color', 'red', '#C0392B']]) {
            await type(label, wrong);
            assert(buttons('Save')[0].disabled && input(label).getAttribute('aria-invalid'), `${label} is refused`);
            await type(label, right);
            assert(!buttons('Save')[0].disabled);
        }
        await type('Footer', 'Sakura Trading KK\nVAT 1234\n');
        await click('Save');
        await said('Saved');
        await closed(1);
        const [{ expected_revision: revision, ...changes }] = posts('issuer');
        assert(revision);
        assert.deepEqual(changes, { logo_url: 'https://www.example.com/logo.png', brand_color: '#C0392B', footer: 'Sakura Trading KK\nVAT 1234' });
        await wait(() => dialog().textContent.includes('#C0392B') && dialog().textContent.includes('VAT 1234'), 'the record shows it');
    },
    'the approval limit is changed on its own, and a higher one waits': async () => {
        const before = await company('northwind');
        await open('/setup', OPERATOR);
        await openRow('Northwind');
        await opened('$5,000.00');
        await menu('Approval limit');
        await opened('Now $5,000.00.');
        assert(buttons('Save limit')[0].disabled);
        await type('From (USD)', '9000');
        await click('Save limit');
        await said('Someone else must approve this first. Nothing has changed yet.');
        await closed(1);
        assert.deepEqual(posts('issuer'), [{ second_approval_amount: 900_000, expected_revision: before.revision }]);
        assert.equal((await company('northwind')).second_approval_amount, 500_000);
        forget();
        await menu('Approval limit');
        await opened('Now $5,000.00.');
        await type('From (USD)', '4000');
        await click('Save limit');
        await said('Limit changed');
        await closed(1);
        await wait(() => dialog().textContent.includes('$4,000.00'), 'a lower one is set at once');
        await menu('Approval limit');
        await opened('Now $4,000.00.');
        await type('From (USD)', '');
        await click('Save limit');
        await said('Someone else must approve this first.');
        assert.equal(posts('issuer').at(-1).second_approval_amount, null);
        assert.equal((await company('northwind')).second_approval_amount, 400_000);
        // Nothing is left waiting for the checks after this one.
        await open('/setup', SUPERUSER);
        for (const waiting of (await list('approval', { state: 'waiting' })).filter((found) => found.kind === 'limit_change')) await write('approval', waiting, 'reject', { reason: 'A check' });
    },
    'a provider is added with a few choices, and its keys never come back': async () => {
        await open('/setup?billing_tab=providers', OPERATOR);
        await wait(() => rows().length === 1, 'the provider that is there');
        await click('New provider');
        await opened('New provider');
        await choose('Company', 'Northwind');
        assert.equal(input('Payments').textContent.trim(), 'Test', 'real money is a choice');
        await choose('Provider', 'Trial provider');
        assert(![...dialog().querySelectorAll('label')].some((label) => label.textContent === 'Payments'), 'the trial one is for test accounts only');
        await click('Add provider');
        await said('Provider added');
        await opened('Webhook address');
        assert.deepEqual(posts('provider'), [{ issuer: 'northwind', kind: 'fake', mode: 'test', is_active: true }]);
        const made = (await list('provider')).find((found) => found.mode === 'test'), { webhook_path: path } = await one('provider', made.id);
        assert.equal(dialog().querySelector('[aria-label="Webhook address"]').textContent, `${window.location.origin}${path}`);
        assert.equal(buttons('Copy to clipboard').length, 1);
        assert(dialog().textContent.includes('Needs its keys'));

        await menu('Set keys');
        await opened('Nobody can read the API key or the webhook secret here again.');
        assert(input('Public key') && !dialog().textContent.includes('Stripe'));
        assert.deepEqual([input('API key').type, input('Webhook secret').type], ['password', 'password']);
        await type('Webhook secret', 'second-example');
        assert(buttons('Save keys')[0].disabled, 'the API key comes first');
        await type('API key', 'first-example');
        // Refused, because it changed: the fields are empty again.
        await write('provider', await one('provider', made.id), 'set_keys', { api_key: 'other-example' });
        await click('Save keys');
        await said('This changed since you opened it.');
        assert.deepEqual([input('API key').value, input('Webhook secret').value], ['', '']);
        await wait(() => dialog().textContent.includes('Change keys'), 'the record as it is now');
        await type('Webhook secret', 'second-example');
        await click('Save keys');
        await said('Keys saved');
        await closed(1);
        const { set_keys: { idempotency_key: key, expected_revision: revision, ...values } } = posts('provider').at(-1);
        assert(key && revision);
        assert.deepEqual(values, { webhook_secret: 'second-example' }, 'an empty field is not sent');
        assert.doesNotMatch(document.body.innerHTML + JSON.stringify(await one('provider', made.id)), /(first|second|other)-example/);
        assert.deepEqual(await menuItems(), ['Change keys', 'Switch off']);
    },
    'the webhooks that need a person say why, and cannot be changed': async () => {
        await open('', OPERATOR);
        await go('/setup?billing_tab=webhooks&status=held');
        await wait(() => rows().length === 1, 'only what is held');
        assert.match(rows()[0].textContent, /Needs a person.*not what billing asked for/);
        assert.equal(sent('GET', '/api/billing/provider_event').at(-1).params.status, 'held');
        assert.equal(main().querySelectorAll('.btn-primary').length, 0);
        await click('Providers');
        await wait(() => row('Trial provider'), 'the providers');
        assert(!at().includes('status='), 'another tab starts without this filter');
    },
    'who may not set up billing has no buttons': async () => {
        for (const [tab, name] of [['companies', 'New company'], ['providers', 'New provider']]) {
            await open(`/setup?billing_tab=${tab}`, VIEWER);
            await wait(() => rows().length, 'the list');
            assert.equal(buttons(name, main()).length, 0);
            await click(rows()[0]);
            await wait(() => dialog()?.querySelector('.detail-section'), 'the record');
            assert.deepEqual(await menuItems(), []);
        }
    },
    'follow-up has the overdue bills, the oldest first, and what automatic payment and email left behind': async () => {
        await open('/follow-up', OPERATOR);
        await wait(() => rows().length, 'the bills');
        const { params } = sent('GET', '/api/billing/invoice').at(-1), today = params.due_on__lt;
        assert.deepEqual([params.sort, params.state, Number(params.balance_amount__gt), params.mode], ['due_on', 'issued', 0, 'live']);
        const late = (await list('invoice', { state: 'issued', mode: 'live', sort: 'due_on' })).filter((bill) => bill.balance_amount > 0 && bill.due_on < today);
        assert(late.length > 1);
        assert.deepEqual(rows().map((found) => late.find((bill) => found.textContent.includes(bill.number))?.id), late.slice(0, rows().length).map((bill) => bill.id));
        const days = Math.round((Date.parse(today) - Date.parse(late[0].due_on)) / 86_400_000);
        assert.match(rows()[0].textContent, new RegExp(`${days} days?`));
        await click(rows()[0]);
        await opened(late[0].number);
        for (const [tab, state] of [['Charge failed', 'failed'], ["Waiting for the customer's OK", 'held']]) {
            await open('/follow-up', OPERATOR);
            forget();
            await click(tab, main());
            const found = (await list('invoice', { state: 'issued', mode: 'live', autopay_state: state })).filter((bill) => bill.balance_amount > 0);
            await wait(() => found.length && rows().length === found.length && rows().every((shown) => found.some((bill) => shown.textContent.includes(bill.number))), `the bills under "${tab}"`);
            const { params: asked } = sent('GET', '/api/billing/invoice').at(-1);
            assert.deepEqual([asked.autopay_state, asked.state, Number(asked.balance_amount__gt), asked.mode, 'due_on__lt' in asked], [state, 'issued', 0, 'live', false]);
        }
        await click('Emails to check', main());
        await wait(() => rows().length && rows().every((shown) => shown.textContent.includes('No known result')), 'the emails that nobody knows about');
        assert.equal(String(sent('GET', '/api/billing/notice').at(-1).params.sent_at__isnull), 'true');
        assert(!/failed to send|not sent/i.test(rows()[0].textContent), 'nobody knows that it failed');
        const number = (await list('notice', { sent_at__isnull: true })).find((notice) => notice.invoice_number).invoice_number;
        await click(rows().find((shown) => shown.textContent.includes(number)));
        await opened(number);
        await open('/follow-up', MEMBER, BUSINESS);
        await wait(() => sent('GET', '/api/billing/invoice').length, 'its own bills');
        assert.equal(Number(sent('GET', '/api/billing/invoice')[0].params.group), BUSINESS);
    },
};
