// The billing pages of a customer, mounted in jsdom over the mock as a portal
// mounts them. How a page looks is not checked here: jsdom has no layout.
import assert from 'node:assert/strict';
import {
    OPERATOR, answer, api, billing, buttons, choose, click, clickTwice, client, close, closed, create, day, dialog, escape, faults, forget, hold, input as field, list, main,
    money, opened, said, scrolledTo, sent, server, type, wait, write,
} from './admin-billing/harness.mjs';

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { HashRouter, Route, Routes } = await import('react-router-dom');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { ModalHost, ToastHost } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/shell.ts');
const { armMockPayment, armMockReauth, armMockResponseOnce } = await server.ssrLoadModule('/packages/portal-mojo/src/client/mock.ts');
const { date } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/format.ts');
const h = React.createElement;

const warned = [];
console.warn = (text) => { warned.push(String(text)); };

let root = null;
/** Show one page to one person, in a portal that draws its dialogs outside the router. */
async function open(path = '', { user = OPERATOR, strict = false, ...props } = {}) {
    await close();
    if (root) await React.act(async () => root.unmount());
    document.body.innerHTML = '<div id="root"></div>';
    client.clearTokens({ silent: true });
    await client.login(user, 'mojo', { remember: false });
    client.setFreshAuthHandler(async () => { await client.login(user, 'mojo', { remember: false }); return true; });
    window.history.replaceState(null, '', `/?group=1#/billing${path}`);
    forget();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const pages = h(Routes, null, h(Route, { path: 'billing/*', element: h(billing.BillingPages, { basePath: '/billing', ...props }) }));
    root = createRoot(document.getElementById('root'));
    await React.act(async () => root.render(h(strict ? React.StrictMode : React.Fragment, null, h(QueryClientProvider, { client: qc }, h('main', null, h(HashRouter, null, pages)), h(ModalHost), h(ToastHost)))));
}
const at = () => window.location.hash.replace('#/billing', '');
const arrive = (path) => wait(() => at() === path, `the address must be ${path}, not ${at()}`);
const shows = (text) => wait(() => main().textContent.includes(text), `"${text}" must be on the page`);
const text = () => main().textContent;
/** The input of the dialog whose label has this text. */
const input = (part) => [...dialog().querySelectorAll('label')].find((label) => label.textContent.includes(part))?.control ?? field(part);
/** In the dialog itself, not in a toast that is still there. */
const refused = (words) => wait(() => dialog()?.querySelector('[role="alert"]')?.textContent.includes(words), `the dialog must say "${words}"`);
const mine = (path, params = {}) => api(`/api/billing/my/${path}`, { params: { size: 100, ...params }, unscoped: true });
const tabs = () => [...main().querySelectorAll('nav a')].map((tab) => tab.textContent.trim());

const heading = () => main().querySelector('[aria-label="Account"]')?.textContent ?? main().querySelector('header h2').textContent;
/** The row of a list with this text. */
const row = (part) => wait(() => [...main().querySelectorAll('tbody tr')].find((found) => found.textContent.includes(part)), `a row with "${part}"`);
/** What one figure of the overview says. */
const figure = (label) => [...main().querySelectorAll('.metric')].find((card) => card.textContent.startsWith(label)).textContent.slice(label.length);
const dayBefore = (day) => new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
const byNumber = async (number) => (await list('invoice', { number }))[0];
/** An issued bill of this account, made by staff. */
async function bill(account, values = {}) {
    const draft = await create('invoice', { account: account.id, lines: [{ description: 'Site visit', quantity: 1, unit_amount: 2000 }], ...values });
    const full = await api(`/api/billing/invoice/${draft.id}`);
    return write('invoice', full, 'issue');
}

/** Sign in as a member of this group who may do only this with its accounts. */
async function member(group, ...permissions) {
    await client.login('groups.manager@nativemojo.com', 'mojo', { remember: false });
    const staff = (await api('/api/user', { params: { size: 100 } })).filter((user) => user.is_superuser || /billing|payments/.test(Object.keys(user.permissions ?? {}))).map((user) => user.id);
    const found = (await api('/api/group/member', { params: { group, size: 100 } })).find((row) => row.is_active && !row.permissions.admin
        && !staff.includes(row.user.id) && !/billing/.test(Object.keys(row.permissions)));
    await api(`/api/group/member/${found.id}`, { method: 'POST', body: { permissions: Object.fromEntries(permissions.map((name) => [name, true])) } });
    await client.login(found.user.email, 'mojo', { remember: false });
    return found.user.email;
}
let engineering = null;
/** The second Acme account and someone who pays its bills: most of what comes after a payment is there. */
async function team() {
    if (!engineering) {
        await client.login('groups.manager@nativemojo.com', 'mojo', { remember: false });
        const { id } = (await api('/api/group', { params: { size: 100 } })).find((group) => group.name === 'Engineering');
        engineering = { user: await member(id, 'view_account_billing', 'pay_account_billing') };
    } else await client.login(engineering.user, 'mojo', { remember: false });
    engineering.account ??= (await mine('accounts')).find((found) => found.name === 'Acme Corp Engineering');
    return engineering;
}
/** The bill of this account that has a line with this text, as the server gives it. */
async function billFor(account, words) {
    for (const { uuid } of await mine('invoices', { account: account.uuid })) {
        const full = await mine(`invoice/${uuid}`);
        if (full.lines.some((line) => line.description === words)) return full;
    }
    return assert.fail(`no bill for "${words}"`);
}
/** Open it. */
async function openFor(account, words, user = OPERATOR) {
    const full = await billFor(account, words);
    await open(`/${account.uuid}/invoices/${full.uuid}`, { user });
    await shows(full.number);
    return full;
}
const section = (name) => main().querySelector(`section[aria-label="${name}"]`);
/** The small text under each line of a bill. */
const underLines = () => [...main().querySelectorAll('.bill-table tbody tr')].map((line) => [...line.querySelectorAll('td:first-child small')].map((small) => small.textContent));

// The accounts of the operator. Theirs is a person's own, and the others belong to a group.
let person, yen, test, acme;

async function mounting() {
    await open();
    await arrive(`/${person.uuid}/overview`);
    assert.deepEqual(tabs(), ['Overview', 'Invoices', 'Payment methods', 'Plans']);
    await open('/nobody/invoices');
    await arrive(`/${person.uuid}/overview`);
    await open(`/${acme.uuid}/nothing`);
    await arrive(`/${acme.uuid}/overview`);

    const extraSections = [
        { key: 'sites', label: 'Sites', icon: 'bi-building', render: ({ account }) => h('p', null, `Sites of ${account.name}, ${account.currency}`) },
        { key: 'invoices', label: 'Twice', icon: 'bi-x', render: () => null },
    ];
    await open(`/${yen.uuid}`, { sections: ['invoices', 'nope', 'overview', 'invoices'], extraSections });
    await arrive(`/${yen.uuid}/invoices`);
    assert.deepEqual(tabs(), ['Invoices', 'Overview', 'Sites'], 'the order of `sections`, then those of the project');
    assert.equal(warned.length, 2, 'an unknown key, and a repeated one');
    await click('Sites');
    await shows(`Sites of ${yen.name}, JPY`);
    warned.length = 0;

    await open('', { groupId: acme.group });
    await arrive(`/${yen.uuid}/overview`);
    await click(main().querySelector('[aria-label="Account"]'));
    assert.deepEqual([...document.querySelectorAll('[role="option"]')].map((option) => option.textContent.replace(/Test, |USD$|JPY$/g, '')), [yen, test, acme].map((account) => account.name));
    await open('', { groupId: 999 });
    await shows('There are no bills here yet.');
    await open('', { user: 'groups.manager@nativemojo.com' });
    await shows('There are no bills here yet.');

    // The first live account, also when a test one is newer.
    armMockResponseOnce('GET', '/api/billing/my/accounts', { mapData: (rows) => rows.toSorted((a) => a.mode === 'test' ? -1 : 1) });
    await open();
    await arrive(`/${person.uuid}/overview`);

    // A bill opens by itself, without the tab of the bills, and under its own account.
    const [first] = await mine('invoices', { account: test.uuid });
    await open(`/invoice/${first.uuid}`, { sections: ['overview'] });
    await arrive(`/${test.uuid}/invoices/${first.uuid}`);
    await shows(first.number);
    assert.equal(tabs().length, 0, 'one tab needs no bar');
    assert(main().querySelector('header .chip-warning').textContent === 'Test', 'a test account is marked');
    assert(main().querySelector('article .chip-warning').textContent === 'Test', 'and so is its bill');
    await open(`/${acme.uuid}/invoices/${first.uuid}`);
    await arrive(`/${test.uuid}/invoices/${first.uuid}`);

    // Another account: the same tab, and nothing of the account before it.
    await choose(main().querySelector('[aria-label="Account"]'), `${acme.name}USD`);
    await arrive(`/${acme.uuid}/invoices`);
    await row('INV-00001');
    assert.equal(heading(), acme.name);
    assert(!text().includes(first.number), 'the open bill is gone');
    assert(!text().includes('TEST-'));
}

async function reading() {
    // More than a page of bills, and one of a draft with a note of the staff.
    const account = (await list('account')).find((found) => found.uuid === test.uuid);
    const full = await api(`/api/billing/account/${account.id}`);
    await api(`/api/billing/account/${account.id}`, { method: 'POST', body: { internal_notes: 'Slow payer', expected_revision: full.revision } });
    for (let n = 0; n < 20; n += 1) await bill(account, n ? {} : { internal_notes: 'Ask Kim first', customer_note: 'Thank you.\nSee you soon.' });

    await open(`/${acme.uuid}/overview`);
    const open_ = await mine('invoices', { account: acme.uuid, open: 1 }), overview = await mine('overview', { account: acme.uuid });
    await row(open_[0].number);
    assert.equal(figure('Balance'), money(overview.balance_amount, 'USD'));
    assert.equal(figure('Overdue'), money(overview.overdue_amount, 'USD'));
    assert.equal(figure('Credit'), money(overview.credit_amount, 'USD'));
    assert.equal(figure('Next invoice'), `${date(overview.next_invoice.date)}about ${money(overview.next_invoice.estimated_amount, 'USD')} plus tax`);
    const nextCharge = open_.flatMap((found) => found.charge_on ?? []).sort()[0];
    assert(text().includes(`Next automatic charge: ${date(nextCharge)}`), 'the next charge is not the next invoice');
    const numbers = [...main().querySelectorAll('tbody tr')].map((found) => found.querySelector('a').textContent);
    assert.deepEqual(numbers, open_.toSorted((a, b) => a.due_on.localeCompare(b.due_on)).map((found) => found.number), 'what is due first comes first');
    for (const found of open_) {
        const said = (await row(found.number)).textContent;
        assert.equal(said.includes('Needs your OK'), found.needs_approval);
        assert.equal(said.includes(`Will be charged on ${date(found.charge_on)}`), found.charge_on != null);
    }

    // What goes on new bills.
    const [texas, everywhere] = acme.tax_exemptions;
    assert.equal(everywhere.expires_on, null);
    const details = () => section('Your billing details').textContent;
    assert.equal(details(), `Your billing detailsName${acme.name}Billing address200 Market Street\nSan Antonio, TX 78205\nUS`
        + `No tax inUS-TX, until ${date(texas.expires_on)}\nUS-NMNew bills use these. To change something, ask the business. Its email is on each bill.`);
    assert.equal(section('Your billing details').querySelectorAll('button').length, 0);
    armMockResponseOnce('GET', '/api/billing/my/overview', { mapData: (found) => ({ ...found, next_invoice: { ...found.next_invoice, plus_tax: false } }) });
    await open(`/${acme.uuid}/overview`);
    await shows('about');
    assert(!figure('Next invoice').includes('plus tax'), 'a business without tax');
    await click('Invoices');
    const words = { open: 'To pay', part_paid: 'Partly paid', processing: 'Processing', overdue: 'Overdue', paid: 'Paid', closed: 'Closed', void: 'Cancelled' };
    const all = await mine('invoices', { account: acme.uuid });
    await row('INV-00001');
    for (const found of all) assert.equal((await row(found.number)).querySelector('.chip').textContent, words[found.status]);
    assert.deepEqual(new Set(all.map((found) => found.status)), new Set(Object.keys(words)), 'every status but `credited` is there');

    for (const [account, words] of [[person, 'DE123456789Checked'], [yen, 'JP1234567890123Not checked yet. It does not change your tax until then.']]) {
        await open(`/${account.uuid}/overview`);
        await shows('Your billing details');
        assert(details().includes(`Tax number${words}`));
        assert(!details().includes('No tax in') && !details().includes('Shipping address'), 'what is empty is left out');
    }

    // The pages of a long list are in the address.
    await open(`/${test.uuid}/invoices`);
    await shows('1–20 of 22');
    assert(buttons('Previous page')[0].disabled);
    await click('Next page');
    await shows('21–22 of 22');
    assert(at().endsWith('/invoices?start=20'));
    assert(buttons('Next page')[0].disabled);
    for (const found of main().querySelectorAll('tbody tr')) assert.equal(found.querySelector('.chip-warning')?.textContent, 'Test', 'a test bill is marked in the list');
    await click(await row('TEST-INV-00001'));
    const [paid] = (await mine('invoices', { account: test.uuid })).filter((found) => found.number === 'TEST-INV-00001');
    await arrive(`/${test.uuid}/invoices/${paid.uuid}`);

    // What staff write for themselves is on no page.
    const [noted] = (await mine('invoices', { account: test.uuid })).slice(-3);
    for (const [page, words] of [['overview', noted.number], ['invoices', noted.number], [`invoices/${noted.uuid}`, 'Thank you.\nSee you soon.'], ['methods', 'Automatic payment'], ['plans', 'There are no plans here.']]) {
        await open(`/${test.uuid}/${page}`);
        await shows(words);
        for (const secret of ['Slow payer', 'Ask Kim first']) assert(!document.body.textContent.includes(secret), `"${secret}" is on ${page}`);
    }
    await open(`/${acme.uuid}/invoices/${'0'.repeat(32)}`);
    await shows('This bill was not found.');
}

/** A bill as it is read: what adds up, and what each part is called. */
async function oneBill() {
    const seen = new Set();
    const [{ id }] = (await list('account')).filter((found) => found.uuid === acme.uuid), { revision } = await api(`/api/billing/account/${id}`);
    await create('payment', { account: id, expected_revision: revision, amount: 700, method_kind: 'goodwill', received_on: day(), reason: 'Late delivery', invoices: [{ invoice: (await byNumber('INV-00005')).id }] });
    await readBills(acme, OPERATOR, seen);
    assert.deepEqual(seen.size, 5, `the bills of the mock show only ${[...seen]}`);
    const { account: branch, user } = await team();
    await readBills(branch, user, seen);

    // Tax, line by line and in the totals.
    const under = async (account, words, ...expected) => { const full = await openFor(account, words); assert.deepEqual(underLines(), expected, words); return full; };
    await client.login(OPERATOR, 'mojo', { remember: false });
    await under(acme, 'Door controller', ['Tax 8.25%: $41.25']);
    assert.equal(main().querySelector('.bill-totals').textContent, 'Subtotal$500.00Sales tax 8.25%on $500.00$41.25Total$541.25Balance$541.25');
    assert(text().includes('billing@northwind.example\nEIN: 12-3456789'), 'the tax number of the business');
    await bill(await staffAccount(acme), { lines: [{ description: 'Spare lock', quantity: 1, unit_amount: 2000 }] });
    await under(acme, 'Spare lock', ['No tax: you are exempt']);
    const { tax_notes } = await under(person, 'Second seat', ['No tax: you account for it yourself']);
    assert.equal(section('Tax').textContent, `Tax${tax_notes.join('')}`);
    assert(text().includes('Tax number: DE123456789'));
    const old = await under(acme, 'On-site training', []);
    assert.equal(old.issuer.tax_ids, undefined);
    assert(!text().includes('EIN') && !text().includes('Tax'), 'a bill from before there was tax says nothing about it');
    // A rate of nothing, a tax too small to charge, and one without a name.
    const asItIs = answer(`/api/billing/my/invoice/${(await billFor(acme, 'Door controller')).uuid}`, (found) => ({
        ...found, taxes: [{ ...found.taxes[0], name: '' }],
        lines: ['zero_rated', 'too_small', 'nontaxable', ''].map((zero_tax_reason) => ({ ...found.lines[0], tax_amount: 0, tax_percent: '0', zero_tax_reason })),
    }));
    await under(acme, 'Door controller', ['Tax 0%: $0.00'], ['Tax 0%: $0.00'], ['No tax'], ['No tax']);
    assert(main().querySelector('.bill-totals').textContent.includes('Tax 8.25%on $500.00$41.25'));
    asItIs();

    await team();
    await openFor(branch, 'Sensor kit', user);
    assert.deepEqual(underLines().map((line) => line.at(-1)), ['Tax 8.25%: $47.03', 'No tax']);
    assert(section('Credit notes').textContent.includes('Includes tax of $16.50'));

    // Money sent back, and what the bank asks about.
    const sentBack = async (words, ...expected) => {
        await openFor(branch, words, user);
        assert.deepEqual([...section('Money sent back').querySelectorAll('.bill-words')].map((found) => found.textContent), expected);
    };
    await sentBack('Spare camera', 'This did not arrive. The money went back to your credit with Northwind Services LLC.', 'On its way to you');
    await sentBack('Access cards', 'Sent. Your bank can take some days to show it.',
        'The payment company needs to know which bank account the money must go to. It asked by email, at the address where this account gets its bills. Not sure about that email? Ask Northwind Services LLC first.');
    const disputed = 'Your bank has an open dispute about a payment on this bill.', call = 'If you did not ask your bank for this, call them.';
    await openFor(branch, 'Door sensors', user);
    await shows(`${disputed} What it took back is owed again. ${call}`);
    await openFor(branch, 'Cable set', user);
    await shows(`${disputed} You do not have to pay now. ${call}`);

    // Nobody says how to pay it.
    await client.login(OPERATOR, 'mojo', { remember: false });
    await openFor(yen, 'Import handling');
    assert.equal(section('How to pay').textContent, 'How to payThis bill cannot be paid online now. Ask Sakura Trading KK how to pay it, and whether a payment is already on its way. billing@sakura.example');
    assert.equal(section('How to pay').querySelector('a').href, 'mailto:billing@sakura.example');
}

/** Every bill of an account: what is on the page is what the server says. */
async function readBills(account, user, seen) {
    for (const found of await mine('invoices', { account: account.uuid })) {
        const full = await mine(`invoice/${found.uuid}`);
        await open(`/${account.uuid}/invoices/${found.uuid}`, { user });
        await shows(full.number);
        const totals = Object.fromEntries([...main().querySelectorAll('.bill-totals > div')].map((line) => [line.querySelector('dt').textContent, line.querySelector('dd').textContent]));
        const goodwill = full.payments.filter((payment) => payment.method_kind === 'goodwill').reduce((sum, payment) => sum + payment.amount, 0);
        assert.equal(totals.Balance, money(full.balance_amount, 'USD'));
        assert.equal(totals.Paid, full.paid_amount > goodwill ? `−${money(full.paid_amount - goodwill, 'USD')}` : undefined, `${full.number}: paid`);
        assert.equal(totals[`Credit from ${full.issuer.name}`], goodwill ? `−${money(goodwill, 'USD')}` : undefined, `${full.number}: credit of the business`);
        if (goodwill) seen.add('goodwill');
        assert.equal(full.subtotal_amount - full.discount_amount + full.shipping_amount + full.taxes.reduce((sum, tax) => sum + tax.amount, 0), full.total_amount, `${full.number}: it adds up`);
        for (const tax of full.taxes) assert.equal(totals[`${tax.name} ${tax.percent}%on ${money(tax.taxable_amount, 'USD')}`], money(tax.amount, 'USD'), `${full.number}: its tax`);
        for (const line of full.lines) if (line.period_end) seen.add('period');
        for (const line of full.lines) if (Object.keys(line.detail).length) seen.add('detail');
        const rest = full.total_amount - full.credited_amount - full.paid_amount - full.balance_amount;
        assert.equal(totals['No longer due'], rest && full.status !== 'void' ? `−${money(rest, 'USD')}` : undefined);
        for (const line of full.lines) if (line.period_end) assert(text().includes(`${date(line.period_start)} to ${date(dayBefore(line.period_end))}`), 'the last day of a period is the day before its end');
        for (const line of full.lines) for (const value of Object.values(line.detail)) if (typeof value === 'string' && !line.description.includes(value)) assert(!text().includes(value), 'the project\'s own data of a line is not shown');
        assert.equal(text().includes('How to pay'), full.balance_amount > 0 && full.status !== 'processing' && !full.charge_on && !full.transfer, `${full.number}: how to pay`);
        if (full.charge_on) seen.add('charged by itself');
        assert.equal(main().querySelector('footer').textContent, full.issuer.footer);
        if (rest) seen.add('closed');
    }
}

const staffAccount = async (account) => (await list('account')).find((found) => found.uuid === account.uuid);
/** A new bill of this account, on its page. */
async function openBill(account, values, how) {
    const { uuid, number, revision } = await bill(await staffAccount(account), values);
    await open(`/${account.uuid}/invoices/${uuid}`, how);
    await shows(number);
    return { uuid, number, revision, path: `/${account.uuid}/invoices/${uuid}` };
}
/** What staff change in a business. */
async function editCompany(slug, changes) {
    const { id, revision } = (await list('issuer')).find((found) => found.slug === slug);
    await api(`/api/billing/issuer/${id}`, { method: 'POST', body: { ...changes, expected_revision: revision } });
}
const status = () => main().querySelector('article header .chip').textContent;
const isStatus = (word) => wait(() => status() === word, `the bill must be "${word}"`);
const noBanner = () => assert(!main().querySelector('[role="status"]'), 'no result of a payment is shown');
const pays = () => sent('POST', /\/my\/pay\//).map(({ body }) => body);
/** What the dialog offers, in its order. */
const ways = () => [...dialog().querySelectorAll('.bill-ways label')].map((way) => way.textContent);
const FORM = 'Card or bank account', TRANSFER = 'Bank transfer';
/** Pay this bill in one way, up to the last click. */
async function chooseWay(way, amount = '$20.00') {
    await click(buttons('Pay another way')[0] ?? 'Pay');
    await opened('Pay with');
    await click(input(way));
    return () => click(way === TRANSFER ? 'Show bank details' : `Pay ${amount}`);
}
/** Pay it with the provider, which ends like this. There is no form until the business has a public key. */
async function payWithProvider(result) {
    const pay = await chooseWay(FORM);
    armMockPayment(result);
    await pay();
}

/** Every payment of this bill is started, and the person never hears of it, until the function that this returns is called. */
const loseAnswer = (uuid) => answer(`/api/billing/my/pay/${uuid}`, (found) => { if (found.payment) throw new Error('No answer'); return found; });

/** Nothing is left to do in the dialog, and it says why. */
const over = (words) => wait(() => {
    const found = dialog();
    return found?.textContent.includes(words) && !found.querySelector('[role="alert"], [type="submit"]') && buttons('Close').length === 1 && !buttons('Cancel').length;
}, `the dialog must say only "${words}"`);

/** Choose a bank transfer for a new bill. */
async function sendTransfer() {
    const found = await openBill(acme);
    const pay = await chooseWay(TRANSFER);
    await pay();
    await closed();
    return found;
}

async function paying() {
    // On the page of the provider. The mock sends the person straight back.
    for (const [result, words, after] of [
        ['cleared', 'Paid. Thank you.', 'Paid'], ['pending', 'Your payment is on its way. A bank payment can take days.', 'Processing'],
        ['failed', 'The payment did not go through.', 'To pay'], ['canceled', 'You did not pay.', 'To pay'], ['returned', 'The bank took this payment back. This bill is owed again.', 'To pay'],
        ['awaiting_transfer', 'You chose a bank transfer. This bill is paid when the money arrives.', 'To pay'],
    ]) {
        const { uuid, number, path } = await openBill(acme);
        await payWithProvider(result);
        await arrive(`${path}/return`);
        await shows('Checking your payment');
        assert(!text().includes('Paid'), 'nothing is paid before the server says so');
        assert.equal(buttons('Pay').length, 0, 'no second payment while the first is checked');
        assert(!text().includes('How to pay'), 'and none by hand');
        // The business has no public key, so there is no form.
        const [asked, body] = pays();
        assert.deepEqual(asked, { ...body, embedded: true }, 'the same payment again, on the page of the provider');
        assert.equal(body.return_url, `http://localhost/?group=1#/billing${path}/return`, 'the way back keeps the group');
        for (const name of ['method', 'amount', 'embedded', 'transfer']) assert(!(name in body), name);
        await shows(words);
        await isStatus(after);
        for (const way of [result === 'awaiting_transfer' ? 'Pay another way' : 'Pay', 'Use $20.00 of credit']) {
            await wait(() => buttons(way).length === (after === 'To pay' ? 1 : 0), `${result}: "${way}" again`);
        }
        assert.equal(pays().length, 2);
        assert.equal(sessionStorage.getItem(`mojo-billing-payment:${uuid}`)?.length, 32);
        await open(path);
        await shows(number);
        noBanner();
    }
    // The address alone proves nothing.
    const { uuid, path } = await openBill(acme);
    for (const stored of [null, 'f'.repeat(32)]) {
        if (stored) sessionStorage.setItem(`mojo-billing-payment:${uuid}`, stored);
        await open(`${path}/return`);
        await wait(() => buttons('Pay').length, 'the bill can be paid');
        await wait(() => sent('GET', `/api/billing/my/payment/${stored}`).length === (stored ? 1 : 0), 'the payment is asked for');
        await wait(() => !text().includes('Checking'), 'no result');
        noBanner();
    }
    // A payment that nobody finishes.
    const later = globalThis.setTimeout;
    globalThis.setTimeout = (run, ms, ...more) => later(run, ms === 30_000 ? 500 : ms, ...more);
    await payWithProvider('waiting');
    await shows('Checking your payment');
    const noResult = 'There is no result yet. If you have paid, look again in a few minutes.';
    await shows(`${noResult} If you have not, you can pay now.`);
    assert.deepEqual([buttons('Pay').length, buttons('Use $20.00 of credit').length], [1, 1], 'and it can be paid again');
    // A person has to look at it first, so it cannot.
    const looked = answer(`/api/billing/my/invoice/${uuid}`, (found) => ({ ...found, can_pay_online: false, pay_with: [] }));
    await open(`${path}/return`);
    await shows(noResult);
    assert(!text().includes('you can pay now'));
    looked();
    globalThis.setTimeout = later;

    // A saved method, without leaving. The default one is chosen.
    const [card, bank] = (await mine('methods', { account: acme.uuid })).toSorted((a, b) => b.is_default - a.is_default);
    for (const [method, label, words, after] of [[card, 'Visa ending 4242', 'Paid. Thank you.', 'Paid'], [bank, 'ending 6789', 'Your payment is on its way.', 'Processing']]) {
        const paid = await openBill(acme);
        await click('Pay');
        await opened('Pay with');
        assert(input('Visa ending 4242').checked);
        await click(input(label));
        const release = hold();
        await clickTwice('Pay $20.00');
        await escape();
        assert(dialog(), 'Escape waits for the answer');
        release();
        await arrive(`${paid.path}/return`);
        await shows(words);
        await isStatus(after);
        assert.equal(pays().length, 1, 'a double click is one payment');
        assert.equal(pays()[0].method, method.uuid);
        assert(!('embedded' in pays()[0]), 'it needs no form');
        assert.equal(pays()[0].expected_revision, paid.revision, 'nobody pays an amount they did not see');
        assert.equal(buttons('Pay').length, 0);
    }
    // One that needs attention is not offered.
    await openBill(acme);
    armMockResponseOnce('GET', '/api/billing/my/methods', { mapData: (rows) => rows.map((found) => ({ ...found, needs_action: found.uuid === card.uuid })) });
    await click('Pay');
    await opened('ending 6789');
    assert(!dialog().textContent.includes('Visa ending 4242'), 'a card that cannot be charged is not offered');

    // No answer came, and the person picks another way: that is a new payment.
    const lost = await openBill(acme), heard = loseAnswer(lost.uuid);
    await payWithProvider('waiting');
    await refused('No answer');
    await click('Pay $20.00');
    await wait(() => pays().length === 3, 'it is sent again');
    await refused('No answer');
    heard();
    assert.deepEqual(pays()[2], pays()[1], 'the same request, also about the form');
    await click(input('Visa ending 4242'));
    await click('Pay $20.00');
    await wait(() => pays().length === 4, 'another way');
    assert.notEqual(pays()[3].idempotency_key, pays()[2].idempotency_key);
    await shows('Paid. Thank you.');
    await isStatus('Paid');

    // A bank transfer: the bill waits for it, and says so where it could be paid twice.
    const waits = await sendTransfer();
    assert(section('Bank transfer'), 'the bill says so as soon as the dialog closes');
    noBanner();
    assert.equal(at(), waits.path, 'and nobody leaves it');
    const { idempotency_key, ...asked } = pays()[0];
    assert.deepEqual([asked, pays().length, idempotency_key.length], [{ transfer: true, expected_revision: waits.revision }, 1, 36], 'it needs no way back');
    assert.equal(sessionStorage.getItem(`mojo-billing-payment:${waits.uuid}`), null, 'the bill knows it by itself');
    const { transfer } = await mine(`invoice/${waits.uuid}`);
    await shows('Waiting for your bank transfer');
    assert.equal(section('Bank transfer').textContent, `Waiting for your bank transferStill missing: $20.00.We wait for it until ${date(transfer.waits_until)}.See where to send it`);
    const [where] = buttons('See where to send it');
    assert.deepEqual([where.href, where.target, where.rel], [transfer.url, '_blank', 'noopener noreferrer']);
    assert.equal(buttons('Pay').length, 0);
    assert(!section('How to pay'), 'and not by hand either');
    await click('Pay another way');
    await opened('A bank transfer is expected for this bill. If you have sent it, do not pay again. Paying now ends the transfer.');
    assert(!dialog().textContent.includes('is not taken off'), 'nothing has arrived');
    assert.deepEqual(ways(), ['Visa ending 4242Default', 'First Bank ending 6789', `${FORM}On a secure payment form`], 'and no second transfer');
    await click(input('Visa ending 4242'));
    await click('Pay $20.00');
    await shows('Paid. Thank you.');
    await isStatus('Paid');
    assert(!section('Bank transfer'), 'the transfer has ended');

    // The answer to a transfer was lost. It has started, so no other way takes its place.
    const unheard = await openBill(acme), told = loseAnswer(unheard.uuid);
    await (await chooseWay(TRANSFER))();
    await over('This bill is waiting for your bank transfer.');
    told();
    await click('Close');
    await shows('Waiting for your bank transfer');
    assert.equal(pays().length, 1);

    // Money that was there already pays it at once.
    const there = await openBill(acme), pay = await chooseWay(TRANSFER);
    armMockPayment('cleared');
    await pay();
    await arrive(`${there.path}/return`);
    await shows('Paid. Thank you.');
    await isStatus('Paid');

    // Too much for the card of a business with a limit. Its other ways are still there.
    const days = 'We show you where to send the money. It can take some days.';
    await openBill(acme);
    await click('Pay');
    await opened('Pay with');
    assert.deepEqual(ways(), ['Visa ending 4242Default', 'First Bank ending 6789', `${FORM}On a secure payment form`, `${TRANSFER}${days}`]);
    await editCompany('northwind', { card_max_amount: 1000 });
    await openBill(acme);
    await click('Pay');
    await opened('Pay with');
    assert.deepEqual(ways(), ['Visa ending 4242Not for a bill of this size', 'First Bank ending 6789', 'Bank accountOn a secure payment form', `${TRANSFER}${days}`]);
    assert(input('Visa ending 4242').disabled && input('ending 6789').checked, 'the next way is chosen');
    await click('Pay $20.00');
    await shows('Your payment is on its way.');
    await editCompany('northwind', { card_max_amount: null, bank_debit_max_amount: 1000 });
    await openBill(acme);
    await click('Pay');
    await opened('CardOn a secure payment form');
    // Too much for both. Then a transfer that waits is the only way, and there is no other.
    await editCompany('northwind', { card_max_amount: 1000 });
    await sendTransfer();
    assert.deepEqual([buttons('Pay another way').length, buttons('See where to send it').length], [0, 1]);
    await editCompany('northwind', { card_max_amount: null, bank_debit_max_amount: null });

    // A part of a transfer arrived. And a bill that the bank asks about is paid a second time.
    const { account: branch, user } = await team();
    await openFor(branch, 'Rack and cabling', user);
    assert(section('Bank transfer').textContent.includes('transfer$900.00 has arrived. Still missing: $334.05. Send the rest in the same way.'));
    await click('Pay another way');
    await opened('Paying now ends the transfer. The $900.00 that arrived is not taken off. Ask Northwind Services LLC about it first.');
    await click('Pay $1,234.05');
    await shows('Paid. Thank you.');
    await isStatus('Paid');
    await openFor(branch, 'Door sensors', user);
    await click('Pay');
    await opened('Your bank has not decided yet. If your earlier payment goes back to Northwind Services LLC, what you paid twice becomes credit on your account.');
    await client.login(OPERATOR, 'mojo', { remember: false });

    // The card is refused, and then it is not.
    await openBill(acme);
    await click('Pay');
    await opened('Pay with');
    armMockPayment('failed');
    await click('Pay $20.00');
    await refused('The payment was declined');
    await click('Pay $20.00');
    await shows('Paid. Thank you.');
    assert.notEqual(pays()[0].idempotency_key, pays()[1].idempotency_key, 'a payment that was refused has ended');

    // A part was paid while the dialog was open.
    const changed = await openBill(acme);
    await click('Pay');
    await opened('Pay with');
    const account = await api(`/api/billing/account/${(await staffAccount(acme)).id}`);
    await create('payment', { account: account.id, expected_revision: account.revision, amount: 500, method_kind: 'bank', received_on: day(), invoices: [{ invoice: (await byNumber(changed.number)).id }] });
    await click('Pay $20.00');
    await refused('This changed since you opened it.');
    await wait(() => buttons('Pay $15.00').length, 'the new amount');
    assert.equal(pays().length, 1, 'and it waits for a new click');
    await click('Pay $15.00');
    await shows('Paid. Thank you.');
    await isStatus('Paid');

    // It was all paid while the dialog was open, or a payment is on its way. Then nothing is left to do.
    const paid = await openBill(acme);
    await click('Pay');
    await opened('Pay with');
    const payer = await api(`/api/billing/account/${account.id}`);
    await create('payment', { account: payer.id, expected_revision: payer.revision, amount: 2000, method_kind: 'bank', received_on: day(), invoices: [{ invoice: (await byNumber(paid.number)).id }] });
    await click('Pay $20.00');
    await over('This bill is paid.');
    const taken = await openBill(acme);
    const still = answer(`/api/billing/my/invoice/${taken.uuid}`, (found) => ({ ...found, status: 'processing', can_pay_online: false, pay_with: [] }));
    await click('Pay');
    await over('Your payment is on its way. You do not need to pay again.');
    still();

    // A test bill says so where it is paid. This one takes no payment online any more once the dialog reads it.
    const [trial] = await mine('invoices', { account: test.uuid, open: 1 });
    armMockResponseOnce('GET', `/api/billing/my/invoice/${trial.uuid}`, { mapData: (found) => ({ ...found, can_pay_online: true, pay_with: ['card'] }) });
    await open(`/${test.uuid}/invoices/${trial.uuid}`);
    await click('Pay');
    await over('This bill cannot be paid online now.');
    assert.equal(dialog().querySelector('.chip').textContent, 'Test');
}

/** As much of Stripe's script as the page uses. It shows one form at a time. */
function standIn() {
    const forms = [];
    window.Stripe = (key) => ({
        async createEmbeddedCheckoutPage({ fetchClientSecret, onComplete }) {
            assert(forms.every((form) => form.gone), 'Stripe refuses a second form');
            const form = { key, secret: await fetchClientSecret(), complete: onComplete, mounted: 0, gone: 0, frame: document.createElement('div') };
            forms.push(form);
            await forms.held;
            return {
                mount(place) { form.mounted += 1; form.frame.id = 'stand-in'; place.append(form.frame); },
                destroy() { form.gone += 1; form.frame.remove(); },
            };
        },
    });
    return forms;
}
const scripts = () => [...document.querySelectorAll('script[src^="https://js.stripe.com/"]')];
const panel = () => section('Payment form');

/** The payment form of the provider, on the page of the bill. */
async function form() {
    const fire = (target, name) => React.act(async () => { target.dispatchEvent(new Event(name)); });
    const setKey = async (public_key) => write('provider', (await list('provider', { mode: 'live' })).find((found) => found.kind === 'stripe'), 'set_keys', { public_key });
    const stored = (uuid) => sessionStorage.getItem(`mojo-billing-payment:${uuid}`);
    assert.equal(scripts().length, 0, 'nothing of the provider is loaded before there is a form');
    await setKey('pk_live_1');
    await openBill(acme);
    await (await chooseWay('Visa ending 4242'))();
    await shows('Paid. Thank you.');
    assert.equal(scripts().length, 0, 'a saved card needs none');

    // It cannot be shown here: another provider, a script that is blocked, and one that is too slow.
    const onPage = async (path) => {
        await arrive(`${path}/return`);
        await shows('Paid. Thank you.');
        const [asked, sentOn] = pays();
        assert.deepEqual([asked.embedded, sentOn.embedded, pays().length], [true, undefined, 2]);
        assert.notEqual(asked.idempotency_key, sentOn.idempotency_key, 'a form was given, so this is another payment');
        assert(!panel());
    };
    const other = await openBill(acme), asItIs = answer(`/api/billing/my/pay/${other.uuid}`, (found) => ({ ...found, form: found.form && { ...found.form, provider: 'fake' } }));
    await (await chooseWay(FORM))();
    await onPage(other.path);
    asItIs();
    assert.equal(scripts().length, 0, 'the script of a provider that nobody knows is not asked for');
    const blocked = await openBill(acme);
    await (await chooseWay(FORM))();
    await wait(() => scripts().length, 'the script is asked for');
    await escape();
    assert(dialog(), 'the dialog waits for it');
    await fire(scripts()[0], 'error');
    await onPage(blocked.path);
    const later = globalThis.setTimeout;
    globalThis.setTimeout = (run, ms, ...more) => later(run, ms === 15_000 ? 50 : ms, ...more);
    const slow = await openBill(acme);
    await (await chooseWay(FORM))();
    await onPage(slow.path);
    globalThis.setTimeout = later;
    const forms = standIn();
    await fire(scripts()[0], 'load');
    await wait(() => forms[0]?.gone, 'a form that comes too late is taken away');
    assert.equal(forms[0].mounted, 0);

    // The form. Closing it costs nothing, and it opens again.
    const { uuid, number, path } = await openBill(acme, undefined, { strict: true });
    armMockPayment('waiting');
    await (await chooseWay(FORM))();
    await wait(panel, 'the form is on the page');
    assert.equal(panel().querySelector('header').textContent, `Invoice ${number}Pay $20.00Close`, 'what is paid, and how much');
    assert.deepEqual([...main().querySelectorAll('button')].map((button) => button.textContent.trim()), [acme.name, 'Close'], 'one thing at a time');
    assert(!section('How to pay'));
    assert(scrolledTo().contains(panel()), 'it is brought into view');
    const [, first] = forms;
    assert.deepEqual([first.key, first.mounted, first.gone, panel().contains(first.frame)], ['pk_live_1', 1, 0, true], 'once, also in StrictMode');
    assert(document.activeElement === panel(), 'the Pay button is gone, so the form has the focus');
    const kept = JSON.stringify([{ ...sessionStorage }, { ...localStorage }, window.location.href, document.body.innerHTML]);
    assert(first.secret && !kept.includes(first.secret), 'its secret is kept nowhere');
    assert.equal(stored(uuid)?.length, 32, 'for a bank that sends them away and back');
    const reads = () => sent('GET', `/api/billing/my/invoice/${uuid}`).length, before = reads();
    await click('Close');
    await wait(() => buttons('Pay').length, 'it can be paid again');
    assert.deepEqual([first.gone, panel(), stored(uuid), at()], [1, null, null, path]);
    assert(document.activeElement === main().querySelector('article'), 'and now the bill has it');
    await wait(() => reads() > before, 'the bill is read again');
    noBanner();

    // The customer is finished with it. The server says how it went.
    armMockPayment('pending');
    await (await chooseWay(FORM))();
    await wait(panel, 'a new form');
    const second = forms.at(-1);
    assert.notEqual(second.secret, first.secret);
    assert.deepEqual([pays().length, pays().every((body) => body.embedded), new Set(pays().map((body) => body.idempotency_key)).size], [2, true, 2], 'another payment, and no page of the provider');
    assert.equal(scripts().length, 1, 'one script for both');
    const release = hold();
    await React.act(async () => second.complete());
    await arrive(`${path}/return`);
    await shows('Checking your payment');
    assert.deepEqual([second.gone, panel(), buttons('Pay').length], [1, null, 0]);
    release();
    await shows('Your payment is on its way.');
    await isStatus('Processing');

    // After a try that went wrong the form is on the page of the bill, so loading it again asks for no result.
    const again = await openBill(acme);
    armMockPayment('failed');
    await (await chooseWay(FORM))();
    await wait(panel, 'the form');
    await React.act(async () => forms.at(-1).complete());
    await shows('The payment did not go through.');
    window.history.back();
    await arrive(again.path);
    assert(!panel() && buttons('Pay').length === 1, 'the form does not come back');
    window.history.forward();
    await shows('The payment did not go through.');
    await (await chooseWay(FORM))();
    await wait(panel, 'the form');
    assert.equal(at(), again.path);
    assert(!text().includes('The payment did not go through.'), 'that was about the one before');

    // The answer was lost. The same request gives the same form.
    const lost = await openBill(acme), heard = loseAnswer(lost.uuid);
    await (await chooseWay(FORM))();
    await refused('No answer');
    heard();
    await click('Pay $20.00');
    await wait(panel, 'the form');
    assert.deepEqual([pays().length, pays()[1]], [2, pays()[0]]);

    // They go to another page, and come back.
    const left = forms.at(-1);
    await click(main().querySelector('nav a'));
    await arrive(`/${acme.uuid}/overview`);
    assert.equal(left.gone, 1, 'nothing of the form is left');
    await React.act(async () => { window.location.hash = `#/billing${lost.path}`; });
    await wait(() => buttons('Pay').length, 'the bill as it was');
    assert(!panel());

    // They leave while it is being made. The next one is in the page all the same.
    const early = await openBill(acme), made = forms.length;
    let ready;
    const holdForm = () => { forms.held = new Promise((resolve) => { ready = resolve; }); };
    holdForm();
    await (await chooseWay(FORM))();
    await wait(() => forms.length > made, 'it is being made');
    await React.act(async () => { window.location.hash = `#/billing/${acme.uuid}/overview`; });
    await wait(() => main().querySelector('.metric'), 'another page');
    ready();
    await closed();
    await React.act(async () => { window.location.hash = `#/billing${early.path}`; });
    await wait(() => buttons('Pay').length, 'the bill');
    assert(!panel());
    await (await chooseWay(FORM))();
    await wait(panel, 'the form');
    assert.deepEqual([forms.at(-2).gone, forms.length - made, pays().map((body) => body.embedded)], [1, 2, [true, true]], 'the first one is gone');

    // It goes through after they closed it. One that does not is no news.
    for (const [result, words] of [['cleared', 'Paid. Thank you.'], ['failed', '']]) {
        const shut = await openBill(acme);
        armMockPayment(result);
        await (await chooseWay(FORM))();
        await wait(panel, 'the form');
        await click('Close');
        await wait(() => buttons('Pay').length, 'it can be paid again');
        await wait(() => sent('GET', /\/my\/payment\//).length === 2, 'the payment is asked for');
        await arrive(shut.path + (words && '/return'));
        await (words ? shows(words) : noBanner());
    }

    // The form is the only way, and there is nothing to read first. So it opens by itself.
    await editCompany('northwind', { bank_transfer_min_amount: null });
    await openBill(person, undefined, { strict: true });
    holdForm();
    await click('Pay');
    await opened('Opening the payment form');
    assert.deepEqual([...dialog().querySelectorAll('button, input')].map((button) => button.textContent), ['Cancel'], 'there is nothing to press');
    ready();
    await wait(panel, 'the form');
    await click('Close');
    await click('Pay');
    await wait(panel, 'the form');
    assert.equal(pays().length, 2, 'once each time, also in StrictMode');
    const unheard = await openBill(person), told = loseAnswer(unheard.uuid);
    await click('Pay');
    await refused('No answer');
    assert.deepEqual([ways(), pays().length], [[`${FORM}On a secure payment form`], 1], 'then it waits for a click');
    told();
    await click('Pay $20.00');
    await wait(panel, 'the form');
    assert.deepEqual(pays()[1], pays()[0]);
    const asks = await openBill(person), decided = answer(`/api/billing/my/invoice/${asks.uuid}`, (found) => ({ ...found, is_disputed: true }));
    await click('Pay');
    await opened('Your bank has not decided yet.');
    assert.deepEqual([buttons('Pay $20.00').length, pays().length], [1, 0], 'they read this first');
    decided();
    await editCompany('northwind', { bank_transfer_min_amount: 0 });
    // More than what arrived for them before.
    await openBill(person, { lines: [{ description: 'Site visit', quantity: 1, unit_amount: 20_000 }] });
    await (await chooseWay(TRANSFER))();
    await closed();
    await click('Pay another way');
    await opened('If you have sent it, do not pay again.');
    assert.deepEqual([ways().length, buttons('Pay $200.00').length, pays().length], [1, 1, 1], 'and this');

    // They paid it in another tab.
    const twice = await openBill(acme);
    await (await chooseWay(FORM))();
    await wait(panel, 'the form');
    const payer = await api(`/api/billing/account/${(await staffAccount(acme)).id}`);
    await create('payment', { account: payer.id, expected_revision: payer.revision, amount: 2000, method_kind: 'bank', received_on: day(), invoices: [{ invoice: (await byNumber(twice.number)).id }] });
    await fire(window, 'visibilitychange');
    await isStatus('Paid');
    await wait(() => !panel() && !text().includes('Checking your payment'), 'the form is gone');
    assert(!text().includes('You did not pay.'));
    assert(forms.every((found) => found.gone === 1), 'each form is taken away once');
    delete window.Stripe;
    await setKey('');
}

async function held() {
    const waits = (await mine('invoices', { account: acme.uuid })).find((found) => found.needs_approval);
    const path = `/${acme.uuid}/invoices/${waits.uuid}`;
    await open(path);
    await shows('This bill is above your limit or much larger than usual, so we did not charge it.');
    // As if nothing charges it, first because of a dispute.
    let is_disputed = true;
    const asItIs = answer(`/api/billing/my/invoice/${waits.uuid}`, (found) => ({ ...found, charge_on: null, is_disputed }));
    await click('Allow this charge');
    const [{ body }] = sent('POST', `/api/billing/my/approve_charge/${waits.uuid}`);
    assert.equal(body.expected_revision, waits.revision);
    await wait(() => !text().includes('above your limit'), 'it no longer waits');
    await shows('Your bank has an open dispute');
    assert(!text().includes('It is not charged by itself'), 'the dispute says why');
    is_disputed = false;
    // Any answer reads the bill again.
    const real = window.open;
    window.open = () => ({ location: {}, close() {} });
    await click('Print');
    await shows('It is not charged by itself. Pay it here, or look at your payment methods.');
    window.open = real;
    assert.equal(buttons('payment methods')[0].hash, `#/billing/${acme.uuid}/methods`);
    asItIs();
    const { charge_on } = await mine(`invoice/${waits.uuid}`);
    await open(path);
    await shows(`Will be charged on ${date(charge_on)}`);
    assert(!text().includes('It is not charged by itself'));
    assert.equal(buttons('Pay').length, 1, 'it can still be paid before that day');
}

async function credit() {
    const { uuid, revision } = await openBill(acme);
    await click('Use $20.00 of credit');
    await opened(`You have ${money(acme.credit_amount, 'USD')} of credit. The bill is then paid.`);
    await click('Use $20.00');
    await closed();
    await isStatus('Paid');
    const [{ body }] = sent('POST', `/api/billing/my/use_credit/${uuid}`);
    assert.deepEqual([body.amount, body.expected_revision], [2000, revision], 'the amount and the bill that they saw');
    await openBill(acme, { lines: [{ description: 'Repair', quantity: 1, unit_amount: 60_000 }] });
    await click('Use $530.00 of credit');
    await opened('$70.00 of this bill is then still to pay.');
    await click('Use $530.00');
    await isStatus('Partly paid');
    await wait(() => !text().includes('of credit'), 'nothing is left to use');

    // Someone else paid it while the dialog was open.
    const staff = async () => { const { id, revision: account } = await api(`/api/billing/account/${(await staffAccount(acme)).id}`); return { account: id, expected_revision: account, method_kind: 'check', received_on: day() }; };
    await create('payment', { ...await staff(), amount: 2000 });
    const paid = await openBill(acme);
    await click('Use $20.00 of credit');
    await opened('The bill is then paid.');
    await create('payment', { ...await staff(), amount: 2000, invoices: [{ invoice: (await byNumber(paid.number)).id }] });
    await click('Use $20.00');
    await wait(() => dialog().textContent.includes('This bill is paid.') && !dialog().querySelector('[role="alert"], [type="submit"]'), 'nothing is left to do');
    await click('Close');

    // Credit ends a transfer that is still to come, and what was said about the transfer goes with it.
    const { path } = await openBill(acme);
    await payWithProvider('awaiting_transfer');
    await shows('You chose a bank transfer.');
    await wait(() => section('Bank transfer'), 'the bill is read again');
    await click('Use $20.00 of credit');
    await opened('A bank transfer is expected for this bill. If you have sent it, do not pay again. Using credit now ends the transfer.');
    await click('Use $20.00');
    await isStatus('Paid');
    await arrive(path);
    noBanner();
}

async function printing() {
    const real = window.open;
    let tab;
    window.open = () => (tab = { opener: window, location: { href: '' }, asked: sent('POST', /\/my\/print\//).length, shut: false, close() { this.shut = true; } });
    const [paid, cancelled] = await Promise.all(['INV-00002', 'INV-00004'].map(async (number) => (await mine('invoices', { account: acme.uuid })).find((found) => found.number === number)));
    await open(`/${acme.uuid}/invoices/${paid.uuid}`);
    await click('Print invoice or receipt');
    await wait(() => tab.location.href, 'the tab goes to the page');
    assert(/^https:\/\//.test(tab.location.href));
    assert.deepEqual([tab.opener, tab.asked, tab.shut], [null, 0, false], 'opened in the click, and without a way back to this page');
    window.open = () => null;
    await wait(() => !buttons('Print invoice or receipt')[0].disabled, 'it can be printed again');
    await click('Print invoice or receipt');
    await opened('Open the page to print');
    assert.equal(dialog().querySelector('a').rel, 'noopener noreferrer');
    await open(`/${acme.uuid}/invoices/${cancelled.uuid}`);
    await shows('Cancelled');
    assert.equal([...buttons('Print'), ...buttons('Print invoice or receipt'), ...buttons('Pay')].length, 0, 'a cancelled bill has no page');

    // It was cancelled a moment ago.
    window.open = () => (tab = { location: { href: '' }, close() { this.shut = true; } });
    const { number } = await openBill(acme), found = await api(`/api/billing/invoice/${(await byNumber(number)).id}`);
    await write('invoice', found, 'void', { reason: 'Twice' });
    await click('Print');
    await said('This record is void');
    assert(tab.shut, 'no empty tab is left');
    window.open = real;
}

const method = (name) => main().querySelector(`[role="group"][aria-label="${name}"]`);
const methodIs = (name, ...words) => wait(() => words.every((word) => method(name)?.textContent.includes(word)), `"${name}" must say ${words}`);
const declineLogin = () => client.setFreshAuthHandler(async () => false);
const neverLogin = () => client.setFreshAuthHandler(() => assert.fail('no login is asked for'));
const autopays = () => sent('POST', '/api/billing/my/autopay').map(({ body: { idempotency_key, ...values } }) => values);

async function methods() {
    await open(`/${yen.uuid}/methods`);
    await shows('There is no saved payment method.');
    assert.equal(buttons('Add').length, 0, 'nobody can keep a method here yet');
    assert(buttons('Turn on')[0].disabled);
    await shows('Add a payment method first');

    // Now the business takes payments online.
    const provider = await api('/api/billing/provider', { method: 'POST', body: { issuer: 'sakura', kind: 'fake', mode: 'live' } });
    await write('provider', await api(`/api/billing/provider/${provider.id}`), 'set_keys', { api_key: 'example' });
    await editCompany('sakura', { return_origins: ['http://localhost'] });
    await open(`/${yen.uuid}/methods`);
    let logins = 0;
    client.setFreshAuthHandler(async () => { logins += 1; return true; });
    armMockReauth('POST', '/api/billing/my/save_method');
    await click('Add');
    await methodIs('Mastercard ending 4444', 'Expires 12/2031');
    await arrive(`/${yen.uuid}/methods`);
    assert.equal(logins, 1);
    assert.equal(sent('POST', '/api/billing/my/save_method').at(-1).body.return_url, `http://localhost/?group=1#/billing/${yen.uuid}/methods/added`);
    assert.equal(sent('GET', '/api/billing/my/methods').filter((call) => call.params.refresh).length, 1, 'the provider is read once');

    // One that has to be added again can only be removed.
    armMockResponseOnce('GET', '/api/billing/my/methods', { mapData: (rows) => rows.map((found) => ({ ...found, needs_action: true, is_default: false })) });
    await open(`/${yen.uuid}/methods`);
    await methodIs('Mastercard ending 4444', 'Needs attention');
    assert.deepEqual([...method('Mastercard ending 4444').querySelectorAll('button')].map((button) => button.textContent), ['Remove']);

    await open(`/${acme.uuid}/methods`);
    await methodIs('Visa ending 4242', 'Expires 08/2029', 'Default');
    await click('Make default', method('First Bank ending 6789'));
    await methodIs('First Bank ending 6789', 'Default');
    await click('Make default', method('Visa ending 4242'));
    await methodIs('Visa ending 4242', 'Default');

    const remove = async (name, words) => { await click('Remove', method(name)); await opened(words); await click('Remove'); };
    declineLogin();
    armMockReauth('POST', `/api/billing/my/remove_method/${(await mine('methods', { account: acme.uuid })).find((found) => found.kind === 'bank').uuid}`);
    await remove('First Bank ending 6789', 'It can no longer be used to pay.');
    await said('For your security, sign in again to make this change.');
    assert(method('First Bank ending 6789'), 'it is still there');
}

async function autopay() {
    const mineIs = () => mine('autopay', { account: acme.uuid });
    await open(`/${acme.uuid}/methods`);
    await shows('Automatic paymentOn');
    await shows('Limit$200.00');
    const before = await mineIs();
    await shows(`For plan bills due from ${date(before.starts_on)}. Your credit is used first`);

    // Another limit is another yes, to the words of today.
    await click('Change limit');
    await opened('Change the limit');
    await wait(() => dialog().querySelector('.bill-consent'), 'the words');
    assert.equal(dialog().querySelector('.bill-consent').textContent, before.text, 'word for word');
    assert(input('Set a limit').checked);
    assert.equal(input('Limit for one bill, in USD').value, '200.00');
    assert(dialog().textContent.includes('The whole bill counts, with tax.'));
    assert(buttons('Save')[0].disabled, 'not before it is ticked');
    await type(input('Limit for one bill'), '');
    await click(input('I agree'));
    await click('Save');
    await refused('Type a limit');
    assert.equal(autopays().length, 0);
    await type(input('Limit for one bill'), '350.5');
    // The business changes its name, and so the words.
    await editCompany('northwind', { legal_name: 'Northwind Works LLC' });
    await click('Save');
    await refused('The wording changed. Please read it again.');
    await wait(() => dialog().querySelector('.bill-consent').textContent.includes('Northwind Works LLC'), 'the new words');
    assert(!input('I agree').checked, 'new words need a new tick');
    assert(buttons('Save')[0].disabled);
    assert.equal(input('Limit for one bill').value, '350.5', 'what was typed stays');
    await click(input('I agree'));
    await click('Save');
    await closed();
    await shows('Limit$350.50');
    const { version } = await mineIs();
    assert.notEqual(version, before.version);
    assert.deepEqual(autopays(), [before.version, version].map((sentVersion) => ({ account: acme.uuid, enabled: true, version: sentVersion, max_amount: 35_050 })));

    // Off, without a login.
    neverLogin();
    await click('Turn off');
    await opened('You pay each bill yourself.');
    await click('Turn off');
    await shows('Automatic paymentOff');
    assert.deepEqual(autopays().at(-1), { account: acme.uuid, enabled: false });
    assert.equal(new Set(sent('POST', '/api/billing/my/autopay').map((call) => call.body.idempotency_key)).size, 2, 'on and off never share a request ID');

    // On again, without a limit, after a login that was declined and then given.
    declineLogin();
    armMockReauth('POST', '/api/billing/my/autopay');
    await click('Turn on');
    await opened('Turn on automatic payment');
    await wait(() => dialog().querySelector('.bill-consent'), 'the words');
    assert(!input('Set a limit').checked);
    await click(input('I agree'));
    await click('Turn on');
    await refused('For your security, sign in again to make this change.');
    await click('Turn on');
    await closed();
    await shows('LimitNo limit');
    assert.deepEqual(autopays().at(-1), { account: acme.uuid, enabled: true, version });

    // The method that is charged goes away.
    client.setFreshAuthHandler(async () => true);
    await click('Remove', method('Visa ending 4242'));
    await opened('Automatic payment charges this one. Without it there is nothing to charge.');
    await click('Remove');
    await shows('There is nothing to charge. Choose a default payment method.');
    assert(buttons('Change limit')[0].disabled);
    await click('Remove', method('First Bank ending 6789'));
    await opened('Remove First Bank');
    await click('Remove');
    await shows('There is nothing to charge. Add a payment method.');

    // Yen has no decimals.
    await open(`/${yen.uuid}/methods`);
    await wait(() => method('Mastercard ending 4444'), 'the card');
    if (buttons('Make default').length) await click('Make default');
    await wait(() => buttons('Turn on').length && !buttons('Turn on')[0].disabled, 'it can be turned on');
    await click('Turn on');
    await opened('Turn on automatic payment');
    await click(input('Set a limit'));
    await type(input('Limit for one bill, in JPY'), '5000');
    await click(input('I agree'));
    await click('Turn on');
    await shows('Limit¥5,000');
    assert.equal(autopays().at(-1).max_amount, 5000);
}

const plan = (part) => [...main().querySelectorAll('section')].find((section) => section.textContent.includes(part));
const plansOf = (account) => mine('subscriptions', { account: account.uuid });

async function plans() {
    const made = await api('/api/billing/issuer', { method: 'POST', body: { slug: 'fresh', legal_name: 'Fresh LLC' } });
    assert.equal(made.customer_can_cancel, false, 'a new business has the switch off');
    const id = (await staffAccount(acme)).id, [monthly] = (await list('plan')).filter((found) => found.name === 'Basic' && found.is_active);
    for (const reference of ['Truck 7', 'Truck 8']) await create('subscription', { account: id, plan: monthly.slug, starts_on: day(14), reference });
    await editCompany('northwind', { customer_can_cancel: false });
    await open(`/${acme.uuid}/plans`);
    await wait(() => plan('Truck 7'), 'the plans');
    assert.equal(buttons('Cancel plan').length, 0, 'the business did not allow it');

    const rows = await plansOf(acme), signUp = rows.find((row) => row.pay_invoice), late = rows.find((row) => row.status === 'past_due'), running = rows.find((row) => row.status === 'active');
    const says = (part, ...words) => { for (const word of words) assert(plan(part).textContent.includes(word), `"${word}" in ${plan(part).textContent}`); };
    says(signUp.reference, 'Waiting for payment', '$99.00 per month plus tax');
    says('Truck 7', 'Not started', `Starts on${date(day(14))}`);
    says(late.reference || 'Payment overdue', 'Payment overdue');
    says('Pro', 'Active', `2 × ${money(running.unit_amount, 'USD')} per month`, `Period${date(running.period_start)} to ${date(dayBefore(running.period_end))}`, `Next invoice${date(running.bills_on)}`);
    await click('See and pay the bill');
    await arrive(`/${acme.uuid}/invoices/${signUp.pay_invoice}`);

    armMockResponseOnce('GET', '/api/billing/my/accounts', { mapData: (found) => found.map((account) => ({ ...account, can: { pay: false, cancel: false } })) });
    await open(`/${acme.uuid}/plans`);
    await wait(() => buttons('See the bill').length, 'who may not pay is not asked to');

    await editCompany('northwind', { customer_can_cancel: true });
    const cancel = async (part, words) => {
        await click('Cancel plan', await wait(() => plan(part), `the plan "${part}"`));
        await opened(words);
        assert(dialog().textContent.includes('Only the business can undo this.'));
    };
    await open(`/${acme.uuid}/plans`);
    const until = dayBefore(running.period_end);
    await cancel('Pro', `It works until ${date(until)}, then it ends. Days already billed are not given back.`);
    await click('Keep plan');
    await closed();
    assert.equal(sent('POST', /\/my\/cancel\//).length, 0);
    await cancel('Pro', 'It works until');
    await click('Cancel plan');
    await wait(() => plan('Pro').textContent.includes(`Last day${date(until)}`), 'its last day is the day before `ends_on`');
    assert.equal((await plansOf(acme)).find((row) => row.uuid === running.uuid).ends_on, running.period_end);
    assert.equal(buttons('Cancel plan', plan('Pro')).length, 0, 'once');
    assert.equal(sent('POST', `/api/billing/my/cancel/${running.uuid}`)[0].body.expected_revision, running.revision);

    await cancel(signUp.reference, 'The sign-up stops and its bill is cancelled.');
    await click('Cancel plan');
    await wait(() => plan(signUp.reference).textContent.includes('Ended'), 'it ended');
    assert.equal((await mine(`invoice/${signUp.pay_invoice}`)).status, 'void');

    await cancel('Truck 7', 'It will not start.');
    assert.equal(dialog().querySelector('h2').textContent, 'Cancel Basic: Truck 7?', 'which of the two');
    await click('Cancel plan');
    await said('Basic: Truck 7 was cancelled.');
    await wait(() => plan('Truck 7').textContent.includes('Ended'), 'it ended');
    assert.deepEqual([...main().querySelectorAll('section')].map((section) => section.textContent.includes('Ended')).sort(), [...main().querySelectorAll('section')].map((section) => section.textContent.includes('Ended')), 'what is over comes last');
    assert(!plan('Truck 7').textContent.includes('Last day'), 'it never ran');
    says('Truck 8', '$99.00 per month plus tax');
    assert(!plan('Truck 7').textContent.includes('plus tax'), 'nothing more is billed for it');

    // The first bill of a plan that runs is still to come.
    armMockResponseOnce('GET', '/api/billing/my/subscriptions', { mapData: (found) => found.map((row) => row.reference === 'Truck 8' ? { ...row, status: 'active', starts_on: day(-3) } : row) });
    await open(`/${acme.uuid}/plans`);
    await cancel('Truck 8', 'It ends today. The days used so far are still billed.');

    // The first bill of a sign-up was cancelled.
    const { account: branch, user } = await team(), never = (await plansOf(branch)).find((row) => row.reference === 'Front desk');
    assert(never.status === 'pending' && never.period_start && !never.pay_invoice);
    await open(`/${branch.uuid}/plans`, { user });
    await wait(() => plan('Front desk'), 'the plans');
    says('Front desk', 'Not started', 'Its first bill was cancelled, so it does not start. Ask the business.');
    for (const label of ['Starts on', 'Period', 'See and pay']) assert(!plan('Front desk').textContent.includes(label), `"${label}" of a plan that never starts`);
    armMockResponseOnce('GET', '/api/billing/my/overview', { mapData: (found) => ({ ...found, next_invoice: null }) });
    await open(`/${branch.uuid}/plans`, { user });
    await wait(() => plan('Front desk'), 'the plans');
    assert(!text().includes('plus tax'));
}

/** A member who may only look, and only at the accounts of that group. */
async function access() {
    const { id, revision } = await api(`/api/billing/account/${(await staffAccount(acme)).id}`);
    await create('payment', { account: id, expected_revision: revision, amount: 2000, method_kind: 'check', received_on: day() });
    const waits = await sendTransfer();
    assert.equal(buttons('Use $20.00 of credit').length, 1, 'there is credit to use');
    const [own] = await mine('invoices', { account: person.uuid }), shown = await mine('invoices', { account: acme.uuid, open: 1 });
    const user = await member(acme.group, 'view_account_billing');

    await open('', { user });
    await wait(() => at() === `/${yen.uuid}/overview`, 'only the accounts of the group');
    for (const [page, words] of [['overview', shown[0].number], ...shown.map((found) => [`invoices/${found.uuid}`, found.number]), ['methods', 'Automatic payment'], ['plans', 'Pro']]) {
        await open(`/${acme.uuid}/${page}`, { user });
        await shows(words);
        const offered = [...main().querySelectorAll('button')].map((button) => button.textContent.trim()).filter((name) => name && name !== acme.name);
        assert.deepEqual(offered, page.startsWith('invoices') ? [offered[0]] : [], page);
        if (page.startsWith('invoices')) assert.match(offered[0], /^Print/);
    }
    await open(waits.path, { user });
    await shows('Waiting for your bank transfer');
    assert.equal(buttons('See where to send it').length, 1, 'who may look also sees where the money goes');
    const release = answer(`/api/billing/my/invoice/${waits.uuid}`, (found) => ({ ...found, needs_approval: true }));
    await open(waits.path, { user });
    await shows('so we did not charge it.');
    assert.equal(buttons('Allow this charge').length, 0, 'and allows nothing');
    release();
    await open(`/invoice/${own.uuid}`, { user });
    await shows('This bill was not found.');
    await open(`/${person.uuid}/invoices`, { user });
    await arrive(`/${yen.uuid}/overview`);
}

/** The server keeps each opening of a bill for the staff, and a page that reads it again says so. */
async function opening() {
    const account = await staffAccount(acme), other = await bill(account), found = await bill(account), at_ = (one) => `/${acme.uuid}/invoices/${one.uuid}`;
    const reads = (one = found) => sent('GET', `/api/billing/my/invoice/${one.uuid}`).map((call) => call.params.refresh ?? 0);
    const views = async (one = found) => (await list('invoice_view', { invoice: one.id })).filter((row) => row.way === 'customer').length;
    const comeBack = () => React.act(async () => { window.dispatchEvent(new Event('visibilitychange')); });
    await open(at_(found));
    await shows(found.number);
    assert.deepEqual(reads(), [0], 'someone opens it: nothing is said');
    // They come back to the tab, three times.
    let answers = 0;
    const release = answer(`/api/billing/my/invoice/${found.uuid}`, (row) => { answers += 1; return row; });
    for (let times = 1; times <= 3; times += 1) {
        await comeBack();
        await wait(() => answers === times, 'the page reads it again');
    }
    release();
    assert.deepEqual(reads(), [0, 1, 1, 1]);
    assert.equal(await views(), 1, 'one opening is one view');
    // A dialog on top of the page, and an action.
    await click('Pay');
    await opened(found.number);
    await escape();
    await closed();
    await click('Use $20.00 of credit');
    await opened('Use your credit');
    await click('Use $20.00', dialog());
    await isStatus('Paid');
    assert.deepEqual([reads()[0], new Set(reads().slice(1))], [0, new Set([1])], `only the first read is a view: ${reads()}`);
    assert.equal(await views(), 1);
    // Another bill, and back to the first one: each is opened.
    forget();
    const show = async (one) => { await React.act(async () => { window.location.hash = `#/billing${at_(one)}`; }); await shows(one.number); await wait(() => reads(one).length, 'it is read'); };
    await show(other);
    await show(found);
    assert.deepEqual([reads(other), reads()], [[0], [0]]);
    assert.deepEqual([await views(other), await views()], [1, 2]);
    // A link that knows only the bill is one opening, although it finds the account first.
    await open(`/invoice/${other.uuid}`);
    await arrive(at_(other));
    await shows(other.number);
    await wait(() => reads(other).length === 2, 'the page of the account reads it too');
    assert.deepEqual(reads(other), [0, 1]);
    assert.equal(await views(other), 2);
    // An opening that failed was none.
    armMockResponseOnce('GET', `/api/billing/my/invoice/${other.uuid}`, { mapData: () => { throw new Error('No answer'); } });
    await open(at_(other));
    await click('Try again');
    await shows(other.number);
    assert.deepEqual(reads(other), [0, 0]);
}

try {
    await client.login(OPERATOR, 'mojo', { remember: false });
    const accounts = await mine('accounts');
    person = accounts.find((found) => found.group == null);
    [yen, test, acme] = ['JPY', 'test', 55000].map((mark) => accounts.find((found) => Object.values(found).includes(mark)));
    const parts = { mounting, reading, oneBill, paying, form, held, credit, printing, methods, autopay, plans, access, opening };
    const only = process.argv.slice(2);
    for (const [name, part] of Object.entries(parts)) {
        if (only.length && !only.includes(name)) continue;
        await client.login(OPERATOR, 'mojo', { remember: false });
        await part();
        assert.deepEqual([warned, faults], [[], []], `${name}: nothing goes wrong on the way`);
        console.log(`ok ${name}`);
    }
} finally {
    await close();
    await server.close();
}
process.exit(0);
