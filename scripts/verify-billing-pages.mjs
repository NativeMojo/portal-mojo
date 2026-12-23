// The billing pages of a customer, mounted in jsdom over the mock as a portal
// mounts them. How a page looks is not checked here: jsdom has no layout.
import assert from 'node:assert/strict';
import {
    MEMBER, OPERATOR, SUPERUSER, api, billing, buttons, choose, click, client, close, closed, create, day, dialog, faults, forget, input, list, main,
    money, opened, said, sent, server, type, wait, write,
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
async function open(path = '', { user = OPERATOR, ...props } = {}) {
    await close();
    if (root) await React.act(async () => root.unmount());
    document.body.innerHTML = '<div id="root"></div>';
    client.clearTokens({ silent: true });
    await client.login(user, 'mojo', { remember: false });
    client.setFreshAuthHandler(async () => { await client.login(user, 'mojo', { remember: false }); return true; });
    window.history.replaceState(null, '', `#/billing${path}`);
    forget();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const pages = h(Routes, null, h(Route, { path: 'billing/*', element: h(billing.BillingPages, { basePath: '/billing', ...props }) }));
    root = createRoot(document.getElementById('root'));
    await React.act(async () => root.render(h(QueryClientProvider, { client: qc }, h('main', null, h(HashRouter, null, pages)), h(ModalHost), h(ToastHost))));
}
const at = () => window.location.hash.replace('#/billing', '');
const arrive = (path) => wait(() => at() === path, `the address must be ${path}, not ${at()}`);
const shows = (text) => wait(() => main().textContent.includes(text), `"${text}" must be on the page`);
const text = () => main().textContent;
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

// The accounts of the operator. Theirs is a person's own, and the others belong to a group.
let person, yen, test, acme;

async function mounting() {
    await open();
    await arrive(`/${person.uuid}/overview`);
    assert.deepEqual(tabs(), ['Overview', 'Invoices']);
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
    assert.equal(figure('Next invoice'), `${date(overview.next_invoice.date)}about ${money(overview.next_invoice.estimated_amount, 'USD')}`);
    const nextCharge = open_.flatMap((found) => found.charge_on ?? []).sort()[0];
    assert(text().includes(`Next automatic charge: ${date(nextCharge)}`), 'the next charge is not the next invoice');
    const numbers = [...main().querySelectorAll('tbody tr')].map((found) => found.querySelector('a').textContent);
    assert.deepEqual(numbers, open_.toSorted((a, b) => a.due_on.localeCompare(b.due_on)).map((found) => found.number), 'what is due first comes first');
    for (const found of open_) {
        const said = (await row(found.number)).textContent;
        assert.equal(said.includes('Needs your OK'), found.needs_approval);
        assert.equal(said.includes(`Will be charged on ${date(found.charge_on)}`), found.charge_on != null);
    }

    await click('Invoices');
    const words = { open: 'To pay', part_paid: 'Partly paid', processing: 'Processing', overdue: 'Overdue', paid: 'Paid', closed: 'Closed', void: 'Cancelled' };
    const all = await mine('invoices', { account: acme.uuid });
    await row('INV-00001');
    for (const found of all) assert.equal((await row(found.number)).querySelector('.chip').textContent, words[found.status]);
    assert.deepEqual(new Set(all.map((found) => found.status)), new Set(Object.keys(words)), 'every status but `credited` is there');

    // The pages of a long list are in the address.
    await open(`/${test.uuid}/invoices`);
    await shows('1–20 of 22');
    assert(buttons('Previous page')[0].disabled);
    await click('Next page');
    await shows('21–22 of 22');
    assert(at().endsWith('/invoices?start=20'));
    assert(buttons('Next page')[0].disabled);
    await click(await row('TEST-INV-00001'));
    const [paid] = (await mine('invoices', { account: test.uuid })).filter((found) => found.number === 'TEST-INV-00001');
    await arrive(`/${test.uuid}/invoices/${paid.uuid}`);

    // What staff write for themselves is on no page.
    const [noted] = (await mine('invoices', { account: test.uuid })).slice(-3);
    for (const page of ['overview', 'invoices', `invoices/${noted.uuid}`]) {
        await open(`/${test.uuid}/${page}`);
        await shows(page.includes('/') ? 'Thank you.\nSee you soon.' : noted.number);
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
    for (const found of await mine('invoices', { account: acme.uuid })) {
        const full = await mine(`invoice/${found.uuid}`);
        await open(`/${acme.uuid}/invoices/${found.uuid}`);
        await shows(full.number);
        const totals = Object.fromEntries([...main().querySelectorAll('.bill-totals > div')].map((line) => [line.querySelector('dt').textContent, line.querySelector('dd').textContent]));
        const goodwill = full.payments.filter((payment) => payment.method_kind === 'goodwill').reduce((sum, payment) => sum + payment.amount, 0);
        assert.equal(totals.Balance, money(full.balance_amount, 'USD'));
        assert.equal(totals.Paid, full.paid_amount > goodwill ? `−${money(full.paid_amount - goodwill, 'USD')}` : undefined, `${full.number}: paid`);
        assert.equal(totals[`Credit from ${full.issuer.name}`], goodwill ? `−${money(goodwill, 'USD')}` : undefined, `${full.number}: credit of the business`);
        if (goodwill) seen.add('goodwill');
        for (const line of full.lines) if (line.period_end) seen.add('period');
        for (const line of full.lines) if (Object.keys(line.detail).length) seen.add('detail');
        const rest = full.total_amount - full.credited_amount - full.paid_amount - full.balance_amount;
        assert.equal(totals['No longer due'], rest && full.status !== 'void' ? `−${money(rest, 'USD')}` : undefined);
        for (const line of full.lines) if (line.period_end) assert(text().includes(`${date(line.period_start)} to ${date(dayBefore(line.period_end))}`), 'the last day of a period is the day before its end');
        for (const line of full.lines) for (const value of Object.values(line.detail)) if (typeof value === 'string' && !line.description.includes(value)) assert(!text().includes(value), 'the project\'s own data of a line is not shown');
        assert.equal(text().includes('How to pay'), full.balance_amount > 0 && full.status !== 'processing', `${full.number}: how to pay`);
        assert.equal(main().querySelector('footer').textContent, full.issuer.footer);
        if (rest) seen.add('closed');
    }
    assert.deepEqual(seen.size, 4, `the bills of the mock show only ${[...seen]}`);
}

try {
    await client.login(OPERATOR, 'mojo', { remember: false });
    const accounts = await mine('accounts');
    person = accounts.find((found) => found.group == null);
    [yen, test, acme] = ['JPY', 'test', 55000].map((mark) => accounts.find((found) => Object.values(found).includes(mark)));
    const parts = { mounting, reading, oneBill };
    const only = process.argv.slice(2);
    for (const [name, part] of Object.entries(parts)) {
        if (only.length && !only.includes(name)) continue;
        await part();
        assert.deepEqual([warned, faults], [[], []], `${name}: nothing goes wrong on the way`);
        console.log(`ok ${name}`);
    }
} finally {
    await close();
    await server.close();
}
process.exit(0);
