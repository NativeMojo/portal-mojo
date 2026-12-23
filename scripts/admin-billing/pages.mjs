import assert from 'node:assert/strict';
import { BUSINESS, MEMBER, OPERATOR, admin, at, buttons, choose, click, dialog, forget, go, input, main, open, opened, rows, sent, type, wait } from './harness.mjs';

const PORTAL = ['', 'invoices', 'accounts', 'payments', 'approvals', 'subscriptions', 'plans', 'follow-up'];
const pages = () => admin.billingPortalPages({ basePath: '/billing' });
const heading = (label) => wait(() => [...main().querySelectorAll('h1, h2')].some((found) => found.textContent === label), `the page "${label}"`);
/** Every list and figure of one business says which one. */
const allScoped = () => {
    const lists = sent('GET', /./).filter((call) => !/\/\d+$/.test(call.path));
    for (const { path, params } of lists) assert.equal(Number(params.group), BUSINESS, `${path} must be asked for one business`);
    return lists.length;
};

export default {
    'global Admin has every page for people who hold the permission everywhere': async () => {
        const { routes, permissions } = admin.BILLING_ADMIN_SECTION;
        assert.deepEqual(routes.map((route) => route.path), ['', 'invoices', 'accounts', 'payments', 'approvals', 'subscriptions', 'plans', 'shipping', 'follow-up', 'accounting', 'setup']);
        for (const name of [...permissions, ...routes.flatMap((route) => route.permissions)]) assert(name.startsWith('sys.'), `${name} must not count for a member`);
        await open('', OPERATOR);
        for (const { path, label } of routes) { await go(`/${path}`); await heading(label); }
        for (const { path, params } of sent('GET', /./)) assert(!('group' in params), `${path} is about every business`);
        await open('/invoices', MEMBER);
        await wait(() => main().textContent.includes('Access denied'), 'a member of one business does not get in');
        assert.equal(sent('GET', /./).length, 0);
        await open('', OPERATOR, null, { mount: '/system' });
        const figure = await wait(() => main().querySelector('.billing-admin-cards a'), 'the figures');
        assert(figure.getAttribute('href').startsWith('/system/billing/'), 'a figure stays where Admin is');
    },
    'one business has its pages, and each of their lists names it': async () => {
        assert.deepEqual(pages().map((page) => page.path), PORTAL, 'without the pages for the whole company');
        for (const name of pages().flatMap((page) => page.permissions)) assert(!name.startsWith('sys.'), `${name} must count for a member`);
        await open('', MEMBER, BUSINESS);
        for (const { path, label } of [...pages(), ...pages().slice(0, 3)]) { await go(`/${path}`); await heading(label); }
        await go('');
        await wait(() => main().querySelector('.billing-admin-cards a'), 'the figures');
        assert(allScoped() > 5);
        await click(main().querySelector('.billing-admin-cards a'));
        assert(at().startsWith('/billing/invoices?'), 'a figure stays in the portal');
        await wait(() => rows().length, 'the bills');
        allScoped();
    },
    'nothing is asked before the business is known': async () => {
        await open('', OPERATOR, null, { context: { group: null, member: null, loading: true, accessDenied: false } });
        for (const { path, label } of [...pages(), pages()[0]]) { await go(`/${path}`); await heading(label); }
        assert.deepEqual(sent('GET', /./).map((call) => call.path), []);
        assert.equal(buttons('New invoice').length, 0);
    },
    'one business has nothing of the whole company, also for someone who sees that elsewhere': async () => {
        await open('', OPERATOR, BUSINESS);
        await wait(() => main().querySelectorAll('.billing-admin-cards a').length > 4, 'the figures');
        assert(main().textContent.includes('Received in 30 days'), 'what this business received');
        assert.equal(String(sent('GET', '/api/billing/payment')[0].params.account__mode), 'live', 'without test money');
        assert(!main().textContent.includes('Webhooks that need a person'));
        await go('/invoices');
        await click('New invoice');
        await choose('Customer', 'Acme Corp · USD');
    },
    'every list names the customer, and is searched by customer': async () => {
        for (const page of ['/invoices?', '/payments?', '/subscriptions?', '/plans?billing_tab=discounts&', '/plans?billing_tab=charges&']) {
            await open(`${page}search=Acme%20Corp%20Engineering`, OPERATOR);
            await wait(() => rows().length && rows().every((row) => row.textContent.includes('Acme Corp Engineering')), `only this customer on ${page}`);
        }
        for (const page of ['/approvals?', '/payments?billing_tab=online&', '/follow-up?billing_tab=emails&']) {
            await open(page, OPERATOR);
            await wait(() => rows().length && rows().every((row) => /Acme Corp|Globex/.test(row.textContent)), `the customers on ${page}`);
            assert(![...main().querySelectorAll('td')].some((cell) => /^(Account|Person|Invoice) \d+$/.test(cell.textContent.trim())), `${page} has names, not numbers of the database`);
        }
    },
    'a dialog keeps the business of its page, and a new bill is made in it': async () => {
        await open('/invoices', MEMBER, BUSINESS);
        await click('New invoice');
        await choose('Customer', 'Acme Corp · USD');
        await type(await wait(() => dialog().querySelector('[aria-label="Description"]'), 'the form'), 'Visit');
        await type(dialog().querySelector('[aria-label^="Price in"]'), '20');
        await choose('Shipping', 'Ground');
        assert.deepEqual(sent('GET', '/api/billing/options').map(({ params }) => Object.keys(params)), [['account']], 'what fits the customer is asked by customer');
        await wait(() => !buttons('Create draft')[0].disabled, 'the price');
        await click('Create draft');
        await opened('Draft invoice');
        assert.equal(sent('POST', '/api/billing/invoice')[0].body.group, BUSINESS);
        assert(!('group' in sent('POST', '/api/billing/preview')[0].body));
        await click('Issue invoice');
        await opened('will owe $35.00');
        await click('Issue invoice');
        await opened('Its lines and amounts');
        await click('Issue invoice');
        await wait(() => buttons('Payments').length, 'the issued bill');
        assert(!('group' in sent('POST', /\/invoice\/\d+$/)[0].body));
        forget();
        await click('Payments');
        await wait(() => sent('GET', '/api/billing/attempt').length, 'the online tries');
        await click('History');
        await wait(() => sent('GET', '/api/billing/event').length && dialog().textContent.includes('Issued'), 'the history');
        allScoped();
    },
};
