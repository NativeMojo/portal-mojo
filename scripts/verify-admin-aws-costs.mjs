// verify:admin-aws-costs — the AWS costs page (#15069), its data and its mock,
// mounted in jsdom over the mock. Runs in three time zones: `month` and
// `through` are UTC calendar dates and must read the same in all of them.
// jsdom has no layout: how the page looks is not checked here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const READ_AT = { 'America/Los_Angeles': 'Dec 23, 2026, 6:40 AM', UTC: 'Dec 23, 2026, 2:40 PM', 'Asia/Tokyo': 'Dec 23, 2026, 11:40 PM' };
const self = fileURLToPath(import.meta.url);
if (!process.env.VERIFY_AWS_COSTS_CHILD) {
    for (const TZ of Object.keys(READ_AT)) {
        const run = spawnSync(process.execPath, [self], { env: { ...process.env, TZ, VERIFY_AWS_COSTS_CHILD: '1' }, stdio: 'inherit' });
        if (run.status !== 0) process.exit(run.status ?? 1);
    }
    console.log(`verify:admin-aws-costs — ${Object.keys(READ_AT).length} time zones passed`);
    process.exit(0);
}

const { JSDOM } = await import('jsdom');
const { createServer } = await import('vite');
delete process.env.VITE_MOJO_API;
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
for (const name of ['window', 'document', 'HTMLElement', 'Event', 'Node', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const server = await createServer({ root, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, watch: null } });
const load = (path) => server.ssrLoadModule(`/packages/portal-mojo/src/${path}`);
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, useRoutes } = await import('react-router-dom');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const h = React.createElement;

const PATH = '/api/aws/costs';
/** Every code of the API contract: `reason`, and what `projection.reason` adds. */
const REASONS = ['disabled', 'not_read_yet', 'credentials_unavailable', 'denied', 'cost_explorer_off', 'data_not_ready', 'network_unavailable', 'service_error', 'insufficient_history'];
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks += 1; };
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };

try {
    const [admin, core, data, mock, scenarios, client] = await Promise.all([
        load('admin/index.ts'), load('admin/core/index.ts'), load('admin/aws-costs/data.ts'), load('client/mock.ts'), load('client/aws-costs-mock.ts'), load('client/index.ts'),
    ]);

    // ── Section ──
    const section = admin.AWS_COSTS_ADMIN_SECTION, ids = admin.ADMIN_SECTIONS.map(({ id }) => id);
    eq(data.AWS_COSTS_PERMISSIONS, ['sys.manage_aws'], 'the permission is pinned to the system');
    eq([section.permissions, section.routes.map((route) => route.permissions)], [['sys.manage_aws'], [['sys.manage_aws']]], 'the menu entry and the page need it');
    eq(section.navigationGroup, 'observability', 'the page is under Observability');
    eq(ids[ids.indexOf('cloudwatch') + 1], 'aws-costs', 'it follows CloudWatch');
    ok(core.adminSectionRoutes([section]).some(({ path }) => path === 'aws-costs'), 'standalone route');
    ok(core.adminSectionRoutes([section], { mount: '/system' }).some(({ path }) => path === 'system/aws-costs'), 'embedded route');

    // ── Messages ──
    eq(Object.keys(data.AWS_COSTS_MESSAGES).sort(), [...REASONS].sort(), 'every reason of the contract has a message');
    eq(new Set(REASONS.map((reason) => data.awsCostsMessage(reason).title)).size, REASONS.length, 'each has its own');
    ok(REASONS.every((reason) => data.awsCostsMessage(reason).detail), 'each says what to do or expect');
    for (const unknown of ['brand_new', 'toString', '', null]) eq(data.awsCostsMessage(unknown), data.AWS_COSTS_MESSAGES.service_error, `an unknown reason (${unknown}) reads as service_error`);
    ok(/AWS_COSTS_ENABLED/.test(data.AWS_COSTS_MESSAGES.disabled.detail) && /60¢ a month/.test(data.AWS_COSTS_MESSAGES.disabled.detail), 'off names the setting and the price');
    ok(['ce:GetCostAndUsage', 'ce:GetCostForecast', 'Cost Explorer'].every((word) => data.AWS_COSTS_MESSAGES.denied.detail.includes(word)), 'denied names both causes');

    // ── Amounts ──
    for (const unknown of [null, undefined, '', '  ', 'abc', 'NaN']) eq(data.formatAwsCost(unknown, 'USD'), null, `${JSON.stringify(unknown)} is not an amount`);
    for (const [amount, code, text] of [
        ['0', 'USD', '$0.00'], ['0.000000', 'USD', '$0.00'], ['-0.000000', 'USD', '$0.00'],
        ['1234.500000', 'USD', '$1,234.50'], ['100', 'USD', '$100.00'], ['0.01', 'USD', '$0.01'], ['-45.500000', 'USD', '-$45.50'], ['12.3', 'EUR', '€12.30'], ['12.3', null, '$12.30'],
        ['0.004100', 'USD', 'less than $0.01'], ['0.009', 'USD', 'less than $0.01'], ['-0.004', 'USD', 'less than $0.01'],
    ]) eq(data.formatAwsCost(amount, code), text, `${amount} ${code}`);

    // ── Calendar dates, in this time zone ──
    eq([data.awsMonthName('2026-12'), data.awsMonthName('2027-01')], ['December 2026', 'January 2027'], 'month names');
    eq([data.awsDayName('2026-12-01'), data.awsDayName('2026-12-31')], ['Dec 1', 'Dec 31'], 'day names');
    const incomplete = (month, through) => data.awsMonthIncomplete({ month, through });
    eq([incomplete('2026-11', '2026-11-29'), incomplete('2026-11', '2026-11-30'), incomplete('2026-12', '2026-12-31'), incomplete('2028-02', '2028-02-28'), incomplete('2028-02', '2028-02-29'), incomplete('2026-11', null)],
        [true, false, false, true, false, false], 'a month is incomplete before its last day');

    // ── Services ──
    const month = (services) => ({ services: Object.entries(services).map(([service, cost]) => ({ service, cost })) });
    eq(data.awsCostsByService({ current: month({ B: '9', A: '100', Z: '0' }), previous: month({ A: '1', C: '20', D: '30' }) }), [
        { service: 'A', current: '100', previous: '1' }, { service: 'B', current: '9', previous: null }, { service: 'Z', current: '0', previous: null },
        { service: 'D', current: null, previous: '30' }, { service: 'C', current: null, previous: '20' },
    ], 'both months by service, sorted as numbers by this month and then by last month');
    eq(data.awsCostsByService({ current: null, previous: null }), [], 'no months, no rows');

    // ── The mock speaks the contract ──
    const token = async (username) => ({ Authorization: `Bearer ${(await mock.mockFetch('/api/login', { method: 'POST', body: { username, password: 'mojo' } })).data.access_token}` });
    const headers = await token('showcase.operator@nativemojo.com');
    eq((await mock.mockFetch(PATH, {})).error_code, 401, 'anonymous is refused');
    eq((await mock.mockFetch(PATH, { headers: await token('support.viewer@nativemojo.com') })).error_code, 403, 'a person without manage_aws is refused');
    eq((await mock.mockFetch(PATH, { headers, method: 'POST', body: {} })).error_code, 405, 'it only reads');
    const amount = (value) => value === null || /^-?\d+(\.\d+)?$/.test(value);
    for (const scenario of scenarios.mockAwsCostsScenarios.filter((name) => !['loading', 'request-failed'].includes(name))) {
        scenarios.setMockAwsCostsScenario(scenario);
        const { status, data: costs } = await mock.mockFetch(PATH, { headers });
        eq([status, Object.keys(costs).sort()], [true, ['account_id', 'attempted_at', 'available', 'currency', 'current', 'enabled', 'previous', 'projection', 'read_at', 'reason', 'requests_this_month']], `${scenario}: the fields`);
        eq(costs.projection.cost === null, costs.projection.reason !== null, `${scenario}: no projection exactly when there is a reason`);
        eq([costs.available, costs.reason === 'disabled'], [costs.read_at !== null, !costs.enabled], `${scenario}: available and disabled`);
        ok([costs.projection.cost, ...[costs.current, costs.previous].filter(Boolean).flatMap((entry) => [entry.cost, entry.credits, ...entry.services.map((row) => row.cost)])].every(amount), `${scenario}: amounts are decimal strings or null`);
        for (const entry of [costs.current, costs.previous].filter(Boolean)) {
            eq(Object.keys(entry).sort(), ['cost', 'credits', 'estimated', 'month', 'services', 'through'], `${scenario}: the fields of a month`);
            const parts = entry.services.map((row) => Number(row.cost));
            eq(parts, [...parts].sort((a, b) => b - a), `${scenario}: the most expensive service first`);
            ok(!parts.includes(0), `${scenario}: the server leaves out a service that charged nothing`);
            if (entry.cost !== null) ok(Math.abs(parts.reduce((sum, part) => sum + part, 0) - Number(entry.cost)) < 1e-6, `${scenario}: the services add up`);
        }
    }
    assert.throws(() => scenarios.setMockAwsCostsScenario('nope'), /Unknown/);

    // ── The page ──
    client.initAuth();
    let view = null, qc = null, who = null;
    const settle = () => React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    async function until(test, what) {
        for (let tries = 0; tries < 200; tries += 1) { if (test()) return; await settle(); }
        assert.fail(`${what}. On screen: ${document.body.textContent}`);
    }
    const close = async () => { if (view) await React.act(async () => view.unmount()); view = null; };
    /** The real route, with its guards, in the state that the mock is in. */
    async function open(user = 'showcase.operator@nativemojo.com') {
        await close();
        if (user !== who) await React.act(async () => { await client.login(user, 'mojo', { remember: false }); });
        who = user;
        client.clearMockRequestHistory();
        qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        view = createRoot(document.getElementById('root'));
        const Routes = () => useRoutes(core.adminSectionRoutes([section]));
        await React.act(async () => view.render(h(QueryClientProvider, { client: qc }, h(MemoryRouter, { initialEntries: ['/aws-costs'] }, h(Routes)))));
    }
    const text = () => document.body.textContent;
    const requests = () => client.getMockRequestHistory().filter((entry) => entry.path === PATH);
    const cards = () => Object.fromEntries([...document.querySelectorAll('.metric')].map((card) => [card.querySelector('.metric-label').textContent, [card.querySelector('.metric-value').textContent, card.querySelector('.metric-hint')?.textContent ?? '']]));
    const table = () => [...document.querySelectorAll('tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent));
    const notice = () => document.querySelector('.signin-note')?.textContent ?? null;
    async function show(scenario, reason) {
        scenarios.setMockAwsCostsScenario(scenario, reason);
        await open();
        await until(() => document.querySelector('.metric, .empty-state') && !document.querySelector('[aria-busy="true"]'), `${scenario} must show`);
        return cards();
    }
    const THIS = 'This month so far', END = 'Expected month end', LAST = 'Last month', NOT_READ = ['Not read yet', ''];
    const NOVEMBER = '$2,165.51', DECEMBER = '$1,584.82';

    eq(await show('normal'), { [THIS]: [DECEMBER, 'Through Dec 22'], [END]: ['$2,232.18', 'Based on AWS’s forecast'], [LAST]: [NOVEMBER, 'November 2026'] }, 'a normal month');
    eq(requests(), [{ method: 'GET', path: PATH, params: {} }], 'one request, without parameters');
    ok(text().includes('AWS account 123456789012, with any accounts it pays for.'), 'which account, and that it pays for others');
    ok(text().includes(`Read ${READ_AT[process.env.TZ]}.`), 'when the numbers were read');
    ok(text().includes('Credits and refunds are left out: -$45.50 this month and -$120.00 last month.'), 'credits and refunds stand apart');
    ok(text().includes('AWS can run a day or two behind'), 'the numbers may be low');
    eq(notice(), null, 'nothing is wrong');
    eq([...document.querySelectorAll('thead th')].map((cell) => [cell.textContent, cell.scope]), [['Service', 'col'], ['This month', 'col'], ['Last month', 'col']], 'a real table with header cells');
    ok(document.getElementById(document.querySelector('table').getAttribute('aria-labelledby')), 'the table has a name');
    eq(table()[0], ['Amazon Relational Database Service', '$617.69', '$842.31'], 'the most expensive service first');
    const services = Object.fromEntries(table().map(([service, ...costs]) => [service, costs]));
    eq(services['Amazon Simple Notification Service'], ['less than $0.01', 'less than $0.01'], 'a real amount under a cent is not');
    eq([services['AWS WAF'], services['Amazon Registrar']], [['$5.00', '—None listed'], ['—None listed', '$14.00']], 'a service of one month only');
    eq(document.querySelectorAll('button, svg').length, 0, 'no refresh button and no chart');
    // Measured in a browser at 390px: without these the page scrolls sideways and last month is off the screen.
    ok(document.querySelector('table').parentElement.matches('.tbl-scroll.relative'), 'the table keeps its hidden text inside its own scroll area');
    ok([...document.querySelectorAll('.num')].every((cell) => cell.classList.contains('whitespace-normal!')), 'amounts and their headers can wrap');

    const zero = { service: 'AWS Lambda', cost: '0.000000' };
    await React.act(async () => { qc.setQueriesData({ queryKey: ['admin-aws-costs'] }, (costs) => ({ ...costs, current: { ...costs.current, cost: '0', services: [zero] }, previous: { ...costs.previous, services: [zero] } })); });
    await until(() => table().length === 1, 'the page follows its data');
    eq([cards()[THIS][0], table()[0]], ['$0.00', ['AWS Lambda', '$0.00', '$0.00']], 'a real zero is a zero');
    await show('normal');

    // Saved numbers stay when the page itself cannot ask again.
    scenarios.setMockAwsCostsScenario('request-failed');
    await React.act(async () => { await qc.refetchQueries({ queryKey: ['admin-aws-costs'] }); });
    await until(() => document.querySelector('[role="alert"]'), 'a failed request is said');
    eq(cards()[THIS][0], DECEMBER, 'and the numbers stay');

    eq(await show('first-of-month'), { [THIS]: ['No complete day yet', 'December 2026'], [END]: ['$2,190.45', 'Based on AWS’s forecast'], [LAST]: [NOVEMBER, 'November 2026 · AWS may still adjust this'] }, 'the first of the month');
    eq(await show('new-month'), { [THIS]: NOT_READ, [END]: NOT_READ, [LAST]: [NOVEMBER, 'November 2026 · Through Nov 29 · AWS may still adjust this'] }, 'a new month that is not read yet');
    ok(table().every(([, current]) => current === '—None listed'), 'last month is not shown as this month');
    eq((await show('last-month-estimated'))[LAST], [NOVEMBER, 'November 2026 · AWS may still adjust this'], 'last month is an estimate');
    ok(text().includes('Credits and refunds are left out.'), 'no credits, no amounts');
    eq((await show('last-month-incomplete'))[LAST], [NOVEMBER, 'November 2026 · Through Nov 23 · AWS may still adjust this'], 'last month stops early');
    ok(notice().includes('could not sign in to AWS'), 'and why');
    eq((await show('no-current-cost'))[THIS], ['Not known', 'AWS has no number for December 2026 yet'], 'no number is not a first day and not a zero');
    ok(!text().includes('$0.00 this month'), 'no credits of an unknown month');
    for (const reason of REASONS.filter((name) => !['disabled', 'not_read_yet'].includes(name))) {
        const { title, detail } = data.awsCostsMessage(reason);
        eq((await show('no-projection', reason))[END], ['No projection yet', `${title}. ${detail}`], `no projection: ${reason}`);
        eq(cards()[THIS][0], DECEMBER, 'the costs show without it');
        if (reason === 'insufficient_history') continue;
        eq((await show('failed-saved', reason))[THIS], [DECEMBER, 'Through Dec 22'], `failed read, numbers saved: ${reason}`);
        ok(notice().includes(`${title}. ${detail}`) && text().includes(`Read ${READ_AT[process.env.TZ]}.`), 'the reason and the date beside them');
        eq(await show('failed-empty', reason), {}, `failed read, nothing saved: ${reason}`);
        ok(text().includes(title) && text().includes(detail), 'the message only');
    }
    eq((await show('off-saved'))[THIS], [DECEMBER, 'Through Dec 22'], 'off, numbers saved');
    ok(notice().includes('Daily cost reading is off') && notice().includes('AWS_COSTS_ENABLED'), 'off is said above them');
    eq(await show('off-empty'), {}, 'off, nothing saved');
    ok(text().includes('Daily cost reading is off') && text().includes('about 60¢ a month') && text().includes('AWS_COSTS_ENABLED'), 'what it costs and how to turn it on');
    eq(await show('never-read'), {}, 'on, never read');
    ok(text().includes('The first read happens within a day.'), 'when the numbers come');
    ok(!text().includes('$'), 'no amount without a read');

    scenarios.setMockAwsCostsScenario('loading');
    await open();
    await until(() => document.querySelectorAll('.metric .skel').length === 3, 'skeleton cards while loading');
    ok(document.querySelector('[role="status"]').textContent.includes('Loading'), 'and a screen reader is told');

    await show('request-failed');
    ok(document.querySelector('[role="alert"]').textContent.includes('Could not load AWS costs'), 'a request that fails says so');
    scenarios.setMockAwsCostsScenario('normal');
    await React.act(async () => document.querySelector('[role="alert"] button').click());
    await until(() => cards()[THIS]?.[0] === DECEMBER, 'Retry reads again');

    await open('support.viewer@nativemojo.com');
    await until(() => !document.querySelector('.admin-route-loading'), 'the guard answers');
    for (let tries = 0; tries < 10; tries += 1) await settle();
    eq([Object.keys(cards()).length, requests().length], [0, 0], 'a person without the permission sees nothing and asks for nothing');
    await close();

    // ── Borrowed styles, Showcase and docs ──
    const [styles, components, demo, docs, index] = await Promise.all([
        Promise.all(['admin-dashboard', 'admin-signin', 'admin-billing'].map((name) => read(`packages/portal-mojo/src/styles/components/${name}.css`))).then((files) => files.join('\n')),
        read('apps/showcase/src/pages/components/ComponentsPage.tsx'), read('apps/showcase/src/pages/components/demos-admin-aws-costs.tsx'),
        read('packages/portal-mojo/docs/admin-aws-costs.md'), read('packages/portal-mojo/docs/README.md'),
    ]);
    for (const name of ['admin-dashboard-kpis', 'signin-note', 'signin-note.is-warning', 'billing-admin-table.tbl .num']) ok(styles.includes(`.${name}`), `the page borrows .${name}`);
    ok(components.includes("key: 'admin-aws-costs'") && scenarios.mockAwsCostsScenarios.every((name) => demo.includes(`'${name}'`) || demo.includes(`${name}: `)), 'Showcase can show every state');
    ok(docs.includes('sys.manage_aws') && docs.includes(PATH) && index.includes('admin-aws-costs.md'), 'documented');
    console.log(`admin AWS costs verified in ${process.env.TZ}: ${checks} checks`);
} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    await server.close();
}
dom.window.close();
process.exit(process.exitCode ?? 0);
