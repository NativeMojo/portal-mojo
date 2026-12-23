// verify:admin-aws-costs — the AWS costs page (#15069) with its monthly
// statements (#15126), its data and its mock, mounted in jsdom over the mock.
// Runs in three time zones: `month` and `through` are UTC calendar dates and
// must read the same in all of them.
// jsdom has no layout: how the page looks is not checked here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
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
const { MemoryRouter, useLocation, useRoutes } = await import('react-router-dom');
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

    // ── Statements ──
    eq(['2026-11', '2023-01', '2026-13', '2026-00', '2026-1', '2026-11-01', 'abc', '', '../me', ' 2026-11'].map(data.isAwsMonth), [true, true, ...Array(8).fill(false)], 'only a real month is worth a request');
    eq([data.addAwsCosts(['0.100000', '0.200000']), data.addAwsCosts(['1104.020000', '-50.000001', '7']), data.addAwsCosts(['0.000001'], ['0.000002']), data.addAwsCosts(['9007199254740993.000001', '0.000001'])],
        ['0.300000', '1061.019999', '-0.000001', '9007199254740993.000002'], 'amounts add up to the millionth');
    eq([data.addAwsCosts([]), data.addAwsCosts(['1', null]), data.addAwsCosts(['1'], ['abc'])], ['0.000000', null, null], 'nothing is zero, and an unknown amount makes the sum unknown');
    eq([data.awsPeriod({ month: '2026-11', through: '2026-11-30' }), data.awsPeriod({ month: '2028-02', through: null }), data.awsPeriod({ month: '2026-11', through: '2026-11-23' })],
        ['Nov 1 to Nov 30, 2026', 'Feb 1 to Feb 29, 2028', 'Nov 1 to Nov 23, 2026'], 'the period ends with the last day that is counted');
    const saved = (month, cost) => ({ month, cost, estimated: false });
    eq(data.awsStatementYears([saved('2026-02', '0.200000'), saved('2026-01', '0.100000'), saved('2025-12', '3.000000')]), [
        { year: '2026', months: [saved('2026-02', '0.200000'), saved('2026-01', '0.100000')], cost: '0.300000' }, { year: '2025', months: [saved('2025-12', '3.000000')], cost: '3.000000' },
    ], 'years in the order of the months, each with its exact total');
    const parts = [{ service: 'Amazon EC2', cost: '10.000001' }, { service: 'Tax', cost: '1.000000' }];
    eq(data.awsStatementTotals({ cost: '11.000001', credits: '-2.000000', services: parts }), { rows: [parts[0]], services: '10.000001', tax: '1.000000', total: '11.000001', credits: '-2.000000', afterCredits: '9.000001' }, 'tax moves to the totals');
    for (const none of ['0', '0.000000', '-0.000000', null]) eq(data.awsStatementTotals({ cost: '10.000001', credits: none, services: [parts[0]] }).credits, null, `credits of ${none} are not a line`);
    eq(data.awsStatementTotals({ cost: '10.000001', credits: null, services: [parts[0]] }).tax, '0.000000', 'no tax row, no tax');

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
        eq([status, Object.keys(costs).sort()], [true, ['account_id', 'attempted_at', 'available', 'currency', 'current', 'enabled', 'previous', 'projection', 'read_at', 'reason', 'requests_this_month', ...(scenario === 'older-server' ? [] : ['statements'])]], `${scenario}: the fields`);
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

    const statementPath = (month) => `${PATH}/statements/${month}`;
    scenarios.setMockAwsCostsScenario('normal');
    eq((await mock.mockFetch(statementPath('2026-11'), {})).error_code, 401, 'a statement: anonymous is refused');
    eq((await mock.mockFetch(statementPath('2026-11'), { headers: await token('support.viewer@nativemojo.com') })).error_code, 403, 'a statement: a person without manage_aws is refused');
    eq((await mock.mockFetch(statementPath('2026-11'), { headers, method: 'POST', body: {} })).error_code, 405, 'a statement: it only reads');
    const { data: { statements } } = await mock.mockFetch(PATH, { headers });
    eq([statements.length, statements[0].month, statements.at(-1).month], [45, '2026-11', '2023-03'], 'every finished month back to March 2023');
    eq(statements.map((row) => row.month), statements.map((row) => row.month).sort().reverse(), 'the newest first');
    for (const row of statements) {
        const { status, data: answer } = await mock.mockFetch(statementPath(row.month), { headers }), { statement } = answer;
        eq([status, Object.keys(answer).sort(), Object.keys(statement).sort()], [true, ['account_id', 'statement'], ['cost', 'credits', 'currency', 'estimated', 'month', 'services', 'through']], `${row.month}: the fields`);
        eq([statement.month, statement.cost, statement.estimated, statement.cost], [row.month, row.cost, row.estimated, data.addAwsCosts(statement.services.map((part) => part.cost))], `${row.month}: it agrees with the list and adds up`);
        ok([statement.cost, statement.credits, ...statement.services.map((part) => part.cost)].every((value) => /^-?\d+\.\d{6}$/.test(value)), `${row.month}: amounts have six places`);
        ok(!data.awsMonthIncomplete(statement), `${row.month}: it covers the whole month`);
    }
    for (const nothing of ['2023-02', '2026-12', '2026-13', 'abc']) eq(await mock.mockFetch(statementPath(nothing), { headers }), { status: true, data: { account_id: '123456789012', statement: null } }, `${nothing}: no statement`);
    scenarios.setMockAwsCostsScenario('never-read');
    eq(await mock.mockFetch(statementPath('2026-11'), { headers }), { status: true, data: { account_id: null, statement: null } }, 'nothing was ever read');

    // ── The page ──
    client.initAuth();
    let view = null, qc = null, who = null, address = null;
    const settle = () => React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    async function until(test, what) {
        for (let tries = 0; tries < 200; tries += 1) { if (test()) return; await settle(); }
        assert.fail(`${what}. On screen: ${document.body.textContent}`);
    }
    const close = async () => { if (view) await React.act(async () => view.unmount()); view = null; };
    /** The real route, with its guards, in the state that the mock is in. */
    async function open(user = 'showcase.operator@nativemojo.com', at = '/aws-costs') {
        await close();
        if (user !== who) await React.act(async () => { await client.login(user, 'mojo', { remember: false }); });
        who = user;
        client.clearMockRequestHistory();
        qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        view = createRoot(document.getElementById('root'));
        const Routes = () => { const { pathname, search } = useLocation(); address = pathname + search; return useRoutes(core.adminSectionRoutes([section])); };
        await React.act(async () => view.render(h(QueryClientProvider, { client: qc }, h(MemoryRouter, { initialEntries: [at] }, h(Routes)))));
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

    // ── The statements ──
    const root$ = document.getElementById('root'), find = (selector) => root$.querySelector(selector), all = (selector) => [...root$.querySelectorAll(selector)];
    const heading = () => find('h1')?.textContent, sheet = () => document.querySelector('body > .aws-statement-sheet');
    const named = (words) => all('a, button').find((element) => (element.getAttribute('aria-label') ?? element.textContent).trim().startsWith(words));
    const click = (words) => React.act(async () => { assert.ok(named(words), `${words} is on the screen: ${root$.textContent}`); named(words).click(); });
    const row = (element) => [element.querySelector('span').textContent, element.querySelector('b').textContent];
    const years = () => all('button.aws-statement-row').map((button) => [button.querySelector('strong').textContent, button.querySelector('small').textContent, button.querySelector('b').textContent, button.getAttribute('aria-expanded')]);
    const pairs = (selector) => all(`${selector} > div`).map((line) => [line.querySelector('dt').textContent, line.querySelector('dd').textContent]);
    const off = (words) => named(words).disabled === true;
    /** The page in a state of the mock, at an address, as after a reload. */
    async function visit(scenario, at, ready = () => !find('[aria-busy="true"]')) {
        scenarios.setMockAwsCostsScenario(scenario);
        await open(undefined, at);
        await until(() => heading() && ready(), `${scenario} at ${at} must show`);
    }
    const loaded = () => until(() => sheet(), 'the statement must load');

    await visit('normal', '/aws-costs?tab=x&costs_from=statements');
    const panels = () => all('.panel-subtitle').map((title) => title.textContent);
    eq(panels(), ['Monthly statements', 'By service'], 'the new panel is above the services');
    eq(all('a.aws-statement-row').map(row), [['November 2026', '$2,165.51'], ['October 2026', '$2,083.22'], ['September 2026', '$2,037.75']], 'the latest three months with their totals');
    ok(document.activeElement === document.body, 'the first screen does not take the focus');
    root$.scrollTop = 700;
    await click('All statements');
    eq([heading(), address], ['Monthly statements', '/aws-costs?tab=x&costs_view=statements'], 'the whole list, and the other keys stay');
    eq([root$.scrollTop, document.activeElement], [0, find('h1')], 'it starts at the top with the focus on its heading');
    ok(root$.textContent.includes('Every finished month since March 2023.'), 'how far back it goes');
    eq(years(), [['2026', '11 months', '$21,128.92', 'true'], ['2025', '12 months', '$18,145.93', 'false'], ['2024', '12 months', '$14,337.87', 'false'], ['2023', '10 months', '$8,948.99', 'false']], 'by year with the total of each, the newest open');
    eq([all('a.aws-statement-row').length, row(find('a.aws-statement-row'))], [11, ['November 2026', '$2,165.51']], 'only the months of the open year');
    await click('2026');
    await click('2024');
    eq([years().map((year) => year[3]), all('a.aws-statement-row').map(row).at(4)], [['false', 'false', 'true', 'false'], ['August 2024', '$1,207.27']], 'a year opens and closes, and says so');

    root$.scrollTop = 700;
    const before = requests().length;
    await click('August 2024');
    eq([heading(), address], ['August 2024', '/aws-costs?tab=x&costs_month=2024-08&costs_from=statements'], 'a statement');
    ok(find('[aria-busy="true"] .skel') && !root$.textContent.includes('$') && !sheet() && off('Print'), 'its heading and a skeleton first, no amount and nothing to print');
    eq([root$.scrollTop, document.activeElement], [0, find('h1')], 'it starts at the top too');
    await loaded();
    eq([requests().length, client.getMockRequestHistory().at(-1).path], [before, statementPath('2024-08')], 'one request, for this month only');
    eq(pairs('.bill-facts'), [['AWS account', '123456789012, with any accounts it pays for'], ['Period', 'Aug 1 to Aug 31, 2024'], ['Status', 'Final']], 'the account, the period and the status');
    const lines = () => all('tbody tr').map((line) => [...line.cells].map((cell) => cell.textContent));
    eq([lines().length, lines()[0], lines().at(-1)], [10, ['Amazon Relational Database Service', '$469.59'], ['Amazon Simple Notification Service', 'less than $0.01']], 'each service');
    ok(!lines().some(([service]) => service === 'Tax'), 'tax is not a service here');
    eq(pairs('.bill-totals'), [['Services', '$1,115.34'], ['Tax', '$91.93'], ['Total', '$1,207.27']], 'services, tax and the total, without a line for no credits');
    eq(all('select, input, .btn-primary').length, 0, 'no dropdown');
    ok(!find('.signin-note'), 'a final statement has no warning');

    // The sheet for the printer.
    eq([sheet().getAttribute('aria-hidden'), sheet().querySelector('h1').textContent, document.querySelectorAll('.aws-statement-sheet').length], ['true', 'August 2024', 1], 'one sheet, for the printer only');
    eq([...sheet().querySelectorAll('td, dd')].map((cell) => cell.textContent), all('td, dd').map((cell) => cell.textContent), 'with the same figures');
    ok(/Made [A-Z][a-z]{2} \d{1,2}, \d{4}/.test(sheet().textContent) && !sheet().querySelector('a, button'), 'when it was made, and no buttons');
    ok(['--ink', '--ink-strong', '--mute', '--line', '--line-soft', '--surface', '--ok', '--ok-soft', '--warn', '--warn-soft'].every((token) => /^(#|rgba\()/.test(sheet().style.getPropertyValue(token).trim())), 'the sheet has its own light colours');
    let prints = 0;
    dom.window.print = () => { prints += 1; };
    await click('Print or save as PDF');
    eq(prints, 1, 'the button opens the print window');

    await click('Next: September 2024');
    ok(heading() === 'September 2024' && find('.skel') && !root$.textContent.includes('$') && !sheet(), 'the next month never shows the figures of the last one');
    await loaded();
    eq([address, document.activeElement], ['/aws-costs?tab=x&costs_month=2024-09&costs_from=statements', find('h1')], 'Next keeps where Back goes');
    await click('Previous: August 2024');
    await loaded();
    await click('All statements');
    eq([address, years().map((year) => year[3])], ['/aws-costs?tab=x&costs_view=statements', ['false', 'false', 'true', 'false']], 'Back finds the same years open');
    ok(!sheet(), 'and the sheet is gone');
    await click('AWS costs');
    eq([heading(), address], ['AWS costs', '/aws-costs?tab=x'], 'and back to the costs');
    await click('November 2026');
    await loaded();
    eq(address, '/aws-costs?tab=x&costs_month=2026-11', 'opened from the costs page');
    eq(pairs('.bill-totals'), [['Services', '$2,000.61'], ['Tax', '$164.90'], ['Total', NOVEMBER], ['Credits and refunds', '-$120.00'], ['After credits and refunds', '$2,045.51']], 'credits, and what is left after them');
    ok(off('Next') && !off('Previous') && named('AWS costs'), 'nothing is newer, and Back goes to the costs page');

    // After a reload.
    for (const [from, back, to] of [['&costs_from=statements', 'All statements', '/aws-costs?costs_view=statements'], ['', 'AWS costs', '/aws-costs']]) {
        await visit('normal', `/aws-costs?costs_month=2023-03${from}`, sheet);
        ok(document.activeElement === document.body, 'a reload does not take the focus');
        ok(off('Previous') && named('Next: April 2023'), 'nothing is older than the first month');
        await click(back);
        eq(address, to, `Back to ${back}`);
    }

    // Every state.
    await visit('statement-not-final', '/aws-costs?costs_month=2026-11', sheet);
    eq(pairs('.bill-facts').at(-1), ['Status', 'Not final yet'], 'not final');
    ok(notice().includes('These amounts can still change. AWS has not closed November yet. The statement becomes final when it does.'), 'and what that means');
    ok(sheet().textContent.includes('Not final yet'), 'on paper too');
    await visit('last-month-incomplete', '/aws-costs?costs_month=2026-11', sheet);
    eq(pairs('.bill-facts')[1], ['Period', 'Nov 1 to Nov 23, 2026'], 'a month that is not complete says how far it goes');
    await visit('statement-missing', '/aws-costs?costs_month=2023-03');
    ok(root$.textContent.includes('No statement for March 2023') && root$.textContent.includes('No costs are saved for this account in that month.'), 'a month without a statement');
    await until(() => named('Next: April 2023'), 'its neighbours');
    ok(off('Previous') && off('Print') && !sheet() && !root$.textContent.includes('$'), 'nothing to print, and no amount');
    for (const wrong of ['2026-13', 'abc', '', '..%2F..%2Fme']) {
        await visit('normal', `/aws-costs?costs_month=${wrong}`);
        ok(root$.textContent.includes('No statement for this month') && off('Previous') && off('Next') && off('Print'), `"${wrong}" is not a month`);
        eq(client.getMockRequestHistory().filter((entry) => entry.path.includes('/statements/')), [], 'and is not asked for');
    }
    const NONE = 'No statements yet. The first one appears here once a full month has been read.';
    await visit('no-statements', '/aws-costs');
    ok(root$.textContent.includes(NONE) && !named('All statements'), 'nothing saved yet');
    eq(cards()[LAST], ['Not known', 'AWS has no number for November 2026'], 'and last month is not known');
    await visit('no-statements', '/aws-costs?costs_view=statements');
    ok(heading() === 'Monthly statements' && root$.textContent.includes(NONE) && !root$.textContent.includes('Every finished month'), 'the list says the same');
    await visit('older-server', '/aws-costs');
    eq([panels(), all('a, button').length], [['By service'], 0], 'an older server: the page as it was');
    await visit('statement-loading', '/aws-costs?costs_month=2026-11', () => find('.skel'));
    ok(heading() === 'November 2026' && find('[role="status"]').textContent.includes('Loading') && off('Print') && !sheet(), 'loading: the heading and a skeleton');
    await visit('loading', '/aws-costs?costs_view=statements', () => find('.skel'));
    ok(heading() === 'Monthly statements' && find('[role="status"]').textContent.includes('Loading'), 'loading: the list');
    await visit('statement-failed', '/aws-costs?costs_month=2026-11', () => find('[role="alert"]'));
    ok(find('[role="alert"]').textContent.includes('Could not load this statement') && find('[role="alert"]').textContent.includes('The server could not be reached.') && off('Print'), 'failed');
    scenarios.setMockAwsCostsScenario('normal');
    await click('Retry');
    await until(() => find('.skel') && !find('[role="alert"]'), 'Retry shows that it asks again');
    await loaded();
    eq(pairs('.bill-totals')[2], ['Total', NOVEMBER], 'and it loads');
    await visit('request-failed', '/aws-costs?costs_view=statements', () => find('[role="alert"]'));
    ok(find('[role="alert"]').textContent.includes('Could not load AWS costs'), 'failed: the list');
    scenarios.setMockAwsCostsScenario('normal');
    await click('Retry');
    await until(() => years().length === 4, 'and Retry loads it');

    // A table on another page keeps the keys and does not filter by them.
    const params = await load('client/params.ts');
    let table$ = null;
    const Probe = () => { table$ = params.useTableParams(); address = useLocation().search; return null; };
    const probe = createRoot(document.createElement('div'));
    await React.act(async () => probe.render(h(MemoryRouter, { initialEntries: ['/x?costs_month=2026-11&costs_view=statements&costs_from=statements&status=open'] }, h(Probe))));
    eq(table$.activeFilters.map((filter) => filter.id), ['status'], 'the keys of this page are not filters');
    await React.act(async () => table$.setSearch('a'));
    ok(['costs_month=2026-11', 'costs_view=statements', 'costs_from=statements'].every((key) => address.includes(key)), 'and a table leaves them alone');
    await React.act(async () => probe.unmount());

    await open('support.viewer@nativemojo.com', '/aws-costs?costs_month=2026-11');
    await until(() => !document.querySelector('.admin-route-loading'), 'the guard answers');
    for (let tries = 0; tries < 10; tries += 1) await settle();
    eq([Object.keys(cards()).length, client.getMockRequestHistory().filter((entry) => entry.path.startsWith(PATH)).length, sheet()], [0, 0, null], 'a person without the permission sees nothing and asks for nothing');
    await close();

    // ── Printing: this stylesheet is on every page, so a print rule may only apply while a sheet is there ──
    const folder = 'packages/portal-mojo/src/styles', sheets = (await readdir(new URL(`../${folder}`, import.meta.url), { recursive: true })).filter((name) => name.endsWith('.css'));
    let printRules = 0;
    for (const name of sheets) {
        const css = (await read(`${folder}/${name}`)).replace(/\/\*[\s\S]*?\*\//g, '');
        ok(!css.includes('@page'), `${name}: @page has no scope, so it would change every print`);
        for (const block of css.matchAll(/@media[^{]*\bprint\b[^{]*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
            for (const [, selectors] of block[1].matchAll(/([^{}]+)\{[^{}]*\}/g)) {
                printRules += 1;
                for (const selector of selectors.split(/,(?![^(]*\))/)) ok(/^\s*(body:has\(> \.aws-statement-sheet\)|html:has\(> body > \.aws-statement-sheet\))/.test(selector), `${name}: "${selector.trim()}" applies only while a sheet is there`);
            }
        }
        eq([...css.matchAll(/@media[^{]*\bprint\b/g)].length, name.endsWith('admin-aws-costs.css') ? 1 : 0, `${name}: every print rule was read`);
    }
    eq(printRules, 3, 'the print rules');
    const own = await read(`${folder}/components/admin-aws-costs.css`);
    ok(/:not\(\.aws-statement-sheet\) \{ display: none !important; \}/.test(own), 'the rest of the page is hidden, also when an app gives it a display of its own');
    ok(!/[;{\s]--[\w-]+\s*:/.test(own.replace(/\/\*[\s\S]*?\*\//g, '')), 'no token is declared here: the package check would then stop asking the app for it');
    ok((await read(`${folder}/index.css`)).includes('./components/admin-aws-costs.css'), 'the stylesheet is loaded');

    // ── Borrowed styles, Showcase and docs ──
    const [styles, components, demo, docs, index] = await Promise.all([
        Promise.all(['admin-dashboard', 'admin-signin', 'admin-billing', 'billing'].map((name) => read(`packages/portal-mojo/src/styles/components/${name}.css`))).then((files) => files.join('\n')),
        read('apps/showcase/src/pages/components/ComponentsPage.tsx'), read('apps/showcase/src/pages/components/demos-admin-aws-costs.tsx'),
        read('packages/portal-mojo/docs/admin-aws-costs.md'), read('packages/portal-mojo/docs/README.md'),
    ]);
    for (const name of ['admin-dashboard-kpis', 'signin-note', 'signin-note.is-warning', 'billing-admin-table.tbl .num', 'bill-stack', 'bill-facts', 'bill-totals', 'bill-foot', 'bill-actions']) ok(styles.includes(`.${name}`), `the page borrows .${name}`);
    ok(components.includes("key: 'admin-aws-costs'") && scenarios.mockAwsCostsScenarios.every((name) => demo.includes(`'${name}'`) || demo.includes(`${name}: `)), 'Showcase can show every state');
    ok(['costs_month', 'costs_view', 'costs_from'].every((key) => demo.includes(`'${key}'`) && docs.includes(key)), 'the demo clears the keys of the page, and they are documented');
    ok(docs.includes('sys.manage_aws') && docs.includes(PATH) && docs.includes(`${PATH}/statements/<month>`) && index.includes('admin-aws-costs.md'), 'documented');
    console.log(`admin AWS costs verified in ${process.env.TZ}: ${checks} checks`);
} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    await server.close();
}
dom.window.close();
process.exit(process.exitCode ?? 0);
