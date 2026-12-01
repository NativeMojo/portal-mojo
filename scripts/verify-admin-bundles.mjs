import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(join(tmpdir(), 'portal-mojo-bundles-'));
/** Per-chunk cap for every eager/default-route JS chunk (history below).
 *  2026-10-10 (#7729): 525000 -> 530000. main's portal entry sat at 524834 (166 bytes of
 *  headroom); one more lazy route entry in the storage section (+374 bytes) tipped it. */
const EAGER_CHUNK_CAP = 530_000;
const budgets = {
    portal: {
        entry: 1_334_285,
        closure: 1_620_202,
        defaultModule: 'packages/portal-mojo/src/admin/dashboard/AdminDashboardPage.tsx',
        representatives: [
            'packages/portal-mojo/src/admin/identity/users/UsersPage.tsx',
            'packages/portal-mojo/src/admin/incidents/IncidentsPage.tsx',
            'packages/portal-mojo/src/admin/jobs/JobDashboardPage.tsx',
            'packages/portal-mojo/src/admin/dns/DomainsPage.tsx',
            'packages/portal-mojo/src/admin/messaging/EmailDomainsPage.tsx',
            'packages/portal-mojo/src/admin/assistant/pages.tsx',
        ],
    },
    showcase: {
        entry: 1_455_379,
        closure: 1_767_246,
        defaultModule: 'apps/showcase/src/pages/components/demos-data.tsx',
        representatives: [
            'apps/showcase/src/pages/components/demos-admin-identity-users.tsx',
            'apps/showcase/src/pages/components/demos-admin-incidents.tsx',
            'apps/showcase/src/pages/components/demos-admin-dns.tsx',
            'apps/showcase/src/pages/components/demos-admin-messaging.tsx',
            'apps/showcase/src/pages/components/demos-admin-assistant.tsx',
            'apps/showcase/src/pages/components/demos-customer-assistant.tsx',
        ],
    },
};

function build(app, outDir) {
    const result = spawnSync(resolve(root, 'node_modules/.bin/vite'), ['build', '--manifest', '--outDir', outDir], { cwd: resolve(root, `apps/${app}`), encoding: 'utf8' });
    assert.equal(result.status, 0, `${app} production build failed:\n${result.stderr || result.stdout}`);
    return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}
function closure(manifest, starts) {
    const seen = new Set();
    const visit = (key) => { if (!key || seen.has(key)) return; seen.add(key); for (const child of manifest[key]?.imports ?? []) visit(child); };
    starts.forEach(visit); return seen;
}
async function bytes(outDir, manifest, keys) {
    let total = 0;
    for (const key of keys) { const file = manifest[key]?.file; if (file?.endsWith('.js')) total += (await stat(resolve(outDir, file))).size; }
    return total;
}
function moduleKey(manifest, app, sourcePath) {
    const appRoot = resolve(root, 'apps', app);
    const expectedPath = resolve(root, sourcePath);
    const matches = Object.keys(manifest).filter((key) => resolve(appRoot, key) === expectedPath);
    assert.equal(matches.length, 1, `expected manifest module ${sourcePath}, got ${matches.join(', ') || 'none'}`);
    return matches[0];
}

try {
    for (const [app, budget] of Object.entries(budgets)) {
        const outDir = resolve(temp, app);
        const output = build(app, outDir);
        assert(!/PhoneHub[^\n]*(?:dynamic import|also statically imported)|dynamic import[^\n]*PhoneHub/i.test(output), 'PhoneHub must not produce static/dynamic overlap warnings');
        const manifest = JSON.parse(await readFile(resolve(outDir, '.vite/manifest.json'), 'utf8'));
        const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
        assert.equal(entries.length, 1, `${app} must have exactly one production entry`);
        const entryClosure = closure(manifest, entries);
        const defaultKey = moduleKey(manifest, app, budget.defaultModule);
        const defaultClosure = closure(manifest, [...entryClosure, defaultKey]);
        const entryBytes = await bytes(outDir, manifest, entryClosure);
        const closureBytes = await bytes(outDir, manifest, defaultClosure);
        assert(entryBytes <= budget.entry, `${app} entry closure ${entryBytes} exceeds ${budget.entry}`);
        assert(closureBytes <= budget.closure, `${app} entry + default route closure ${closureBytes} exceeds ${budget.closure}`);
        let largestEager = 0;
        for (const key of defaultClosure) {
            const file = manifest[key]?.file;
            // 520_000: bumped from 500_000 on 2026-08-13 (#1604) — the route-level
            // RouteError card is deliberately EAGER (a lazy error card cannot
            // display chunk-load failures) and put the portal entry chunk at
            // 502,515 (was 499,007, already 99.8% of the old cap).
            // 525_000: bumped from 520_000 on 2026-10-07 (portal-mojo #7184) —
            // the self-service account wire (passkey registration, rotations,
            // step-up) lives in the eager client/auth and the admin User models
            // re-export the credential models eagerly. After splitting
            // account/credential-models out (account/api left the eager graph)
            // the portal chunk measured 523,016 bytes.
            if (!file?.endsWith('.js')) continue;
            const size = (await stat(resolve(outDir, file))).size;
            largestEager = Math.max(largestEager, size);
            assert(size <= EAGER_CHUNK_CAP, `${app} eager/default chunk ${file} is ${size} bytes, exceeds ${EAGER_CHUNK_CAP}`);
        }
        for (const sourcePath of budget.representatives) {
            const key = moduleKey(manifest, app, sourcePath);
            assert(!entryClosure.has(key), `${app} representative ${sourcePath} must remain async`);
        }
        if (app === 'showcase') {
            const demoKey = moduleKey(manifest, app, 'apps/showcase/src/pages/components/demos-customer-assistant.tsx');
            const panelKey = moduleKey(manifest, app, 'packages/portal-mojo/src/assistant/CustomerAssistantPanel.tsx');
            assert.equal(manifest[demoKey].isDynamicEntry, true, 'customer demo must retain its source-addressable async boundary');
            assert.equal(manifest[panelKey].isDynamicEntry, true, 'customer panel must retain its separate lazy entry');
            const demoClosure = closure(manifest, [demoKey]);
            assert(!demoClosure.has(panelKey), 'loading the customer demo must not eagerly load its closed panel');
            const lazyTargets = [...demoClosure].flatMap((key) => manifest[key]?.dynamicImports ?? []);
            assert(lazyTargets.includes(panelKey), 'the customer launcher must load its panel through a real dynamic edge');
        }
        console.log(`${app}: entry ${entryBytes} bytes; entry + default ${closureBytes} bytes; largest eager chunk ${largestEager} bytes (cap ${EAGER_CHUNK_CAP})`);
    }
} finally { await rm(temp, { recursive: true, force: true }); }
