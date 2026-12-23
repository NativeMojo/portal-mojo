import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { verifyStyleContract } from './style-contract.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tempRoot = await mkdtemp(join(tmpdir(), 'portal-mojo-package-'));
const packDir = join(tempRoot, 'pack');
const consumerDir = join(tempRoot, 'consumer');

function run(command, args, cwd) {
    return execFileSync(command, args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

async function typeScriptFiles(directory) {
    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...await typeScriptFiles(path));
        else if (/\.tsx?$/.test(entry.name)) files.push(path);
    }
    return files;
}

try {
    await mkdir(packDir);
    const packed = JSON.parse(run('npm', [
        'pack', '--json', '--workspace', 'portal-mojo',
        '--pack-destination', packDir,
    ], root));
    assert.equal(packed.length, 1, 'npm pack must produce exactly one package');

    const artifact = packed[0];
    assert.equal(artifact.name, 'portal-mojo', 'packed package name must be portal-mojo');
    assert.match(artifact.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'package version must be SemVer');
    // Audited operations baseline 95905e8: 554 intended files, 5,831,061
    // unpacked bytes. The six workflows add 63 files (440,653 bytes) and
    // grow 34 existing files by 21,803 bytes: 617 files, 6,293,517 unpacked
    // (1,699,010 compressed). Only source, docs, styles and mock fixtures
    // account for this growth; no generated repository payload is included.
    // GeoLocation9240 adds retained task panels, guarded dialogs and SVG info
    // help: measured 621 intended files, 6,333,534 bytes. Standalone Fleet9244
    // adds seven source/style modules for isolated inspection, editing and
    // progress: 628 intended files, 6,399,725 unpacked bytes (1,724,038 packed).
    // No generated files or dependency payload added; bound source-only growth
    // at 6.410 MB. Maintenance9245 extends the existing source modules with
    // policy editing, exact observations, owner handoff and mock evidence:
    // measured 628 intended files, 6,429,996 unpacked bytes (1,731,687 packed).
    // No generated files or dependencies added; bound source growth at 6.440 MB.
    // Deployments9243, measured against 02313ef (6,433,280 bytes), adds two
    // source modules and grows 17 existing source/docs/style/mock files by
    // 45,774 bytes total: 630 intended files, 6,479,054 unpacked bytes.
    // No generated files or dependencies added. Bound audited source growth
    // at 6.480 MB, with the eager-runtime cap independently enforced.
    // Shared Dashboard/coordinator source remains unchanged.
    // Integrated main5930903 adds its separately reviewed dropdown sources;
    // measured combined package: 6,483,789 bytes. Deployments contributes
    // 46,683 bytes against that main baseline (6,437,106 bytes).
    // Bound the combined source payload at 6.485 MB; no generated files added.
    // Content/consumer/style/export checks and the separate 530,000-byte
    // eager-runtime cap remain unchanged.
    // Domains9247: 633 intended source/doc/style/mock files, 6,543,044 bytes.
    // Against main1176451: +59,255 bytes; no generated/dependency payload.
    // Preserve the audited 0.574% source headroom, rounded upward to 5 KB.
    // The 530,000-byte eager-runtime cap is independent and unchanged.
    // Assistant setup/pages and navigation: still 633 intended files; 48,502
    // additional source, style and documentation bytes since 5c694b3, totaling
    // 6,591,546 unpacked bytes. No new files or generated/dependency payload.
    // Preserve the existing 0.574% headroom rounded upward to 5 KB: 6.630 MB.
    // Package contents, consumer checks and eager-runtime limits stay enforced.
    // Admin dates #11145: still 633 intended files; 5,246 additional source and
    // documentation bytes against main 30e8280 (6,629,166 bytes), totaling
    // 6,634,412. No new files or generated/dependency payload. Preserve the
    // 0.574% headroom rounded upward to 5 KB: 6.675 MB.
    // Customer Assistant #12349: exact main0372e1b source inventory is 640
    // files / 6,661,725 bytes. Shared presentation, customer protocol/launcher,
    // faithful mock, docs and private Markdown add 13 source/doc/style files
    // and 59,881 bytes: 653 files / 6,721,606 bytes (npm pack --dry-run).
    // No generated/dependency payload. Preserve 0.574% headroom rounded upward
    // to 5 KB: 6.765 MB. Eager-runtime caps and all content checks stay fixed.
    // Storage file tags #12705: main f04beb5 packs 654 files / 6,724,243
    // bytes. The tag chips, editor, File tags page and navigation helper add
    // 4 source files; models, Files list, file view, mock, styles and docs
    // grow: 658 files / 6,777,946 bytes (npm pack --dry-run, after review
    // 242344's fixes). No generated or dependency payload. Lead-accepted cap
    // 6.815 MB (Rick, 2026-12-04): 37,054 bytes (0.547%) of headroom.
    // Media Projects adds the native editor, React adapter, and package documentation.
    // The separate eager-runtime cap remains unchanged.
    // Billing models #14841: main 2d87418 packs 672 files / 6,864,249 bytes. The
    // models, types, hooks and docs add 10 files, and the stateful billing mock
    // one of 101 KB: 683 files / 7,025,491 bytes (npm pack --dry-run). No
    // generated or dependency payload. The same 0.55% headroom: 7.065 MB.
    // Billing staff pages #14842, their mock and types: main 5ec6cc4 packs 683 files /
    // 7,032,312 bytes. Plans, automatic payment, emails and accounting add 36 KB to the
    // billing mock, the rest is types and docs: 7,077,240 bytes in the same files. No
    // generated or dependency payload. The same 0.55% headroom: 7.116 MB.
    // The frame of those pages, the overview, the invoices and their forms add 32 files:
    // 715 files / 7,180,841 bytes. The same 0.55% headroom: 7.22 MB.
    // The accounts, payments, approvals, prices, setup and follow-up of those pages
    // and their docs add 13 files: 728 files / 7,299,976 bytes (npm pack --dry-run).
    // No generated or dependency payload. The same 0.55% headroom: 7.34 MB.
    // Types and mock as the server has them, and the mock's payments: 729 files /
    // 7,311,680 bytes. The rest of the staff pages (#14842) and the customer's pages
    // (#14843), with tax, refunds, disputes and payouts: 760 files / 7,607,703 bytes. No
    // generated or dependency payload. The same 0.55% headroom: 7.649 MB.
    // Paying inside the page (#14843), its mock and docs add one file: 761 files /
    // 7,626,259 bytes. No generated or dependency payload. The same 0.55%: 7.668 MB.
    // AWS costs page #15069: main f7506d4 packs 767 files / 7,651,282 bytes. The monthly
    // statements #15126, their styles, mock and docs add 3 files: 770 files / 7,677,103
    // bytes (npm pack --dry-run). No generated or dependency payload. The same 0.55%: 7.72 MB.
    assert.ok(artifact.unpackedSize <= 7_720_000, `unpacked package exceeds 7.72 MB budget (${artifact.unpackedSize})`);

    const files = new Set(artifact.files.map((entry) => entry.path));
    // Every stylesheet the source entry imports must be in the tarball (#5921).
    const stylesIndex = await readFile(resolve(root, 'packages/portal-mojo/src/styles/index.css'), 'utf8');
    const styleFiles = [...stylesIndex.matchAll(/@import "\.\/([\w/-]+\.css)"/g)].map((match) => `src/styles/${match[1]}`);
    assert.ok(styleFiles.length > 1 && styleFiles.includes('src/styles/core.css'), 'styles entry must import core.css and the component files');
    for (const required of [
        'package.json', 'README.md', 'LICENSE',
        'src/client/index.ts', 'src/client/runtime.ts',
        'src/assistant/index.ts', 'src/assistant/launcher.ts', 'src/assistant/CustomerAssistantPanel.tsx', 'docs/customer-assistant.md',
        'src/media/index.ts', 'src/media/MediaProjects.tsx', 'src/media/project-editor.js', 'src/media/project-editor.d.ts', 'src/media/project-editor.css', 'docs/media-projects.md',
        'src/ui/index.ts', 'src/ui/shell.ts',
        'src/charts/index.ts', 'src/admin/index.ts',
        'src/maps/index.ts', 'src/maps/MapLibreMap.tsx', 'src/maps/maps.css', 'docs/maplibre.md',
        'src/admin/core/index.ts', 'src/admin/registry.ts',
        'src/billing/index.ts', 'src/billing/BillingPages.tsx', 'src/admin/public/billing.ts', 'src/admin/domains/billing.ts', 'src/admin/billing/InvoicesPage.tsx', 'docs/billing.md', 'docs/billing-pages.md', 'docs/admin-billing.md',
        'src/admin/public/identity.ts', 'src/admin/public/assistant-launcher.ts',
        'src/styles/index.css', 'src/styles/required-tokens.json', ...styleFiles,
    ]) {
        assert.ok(files.has(required), `packed package must include ${required}`);
    }
    for (const path of files) {
        assert.doesNotMatch(path, /(^|\/)(?:apps|planning|scripts|test|tests|\.github)(\/|$)/, `unexpected repository file in package: ${path}`);
        assert.doesNotMatch(path, /(?:^|\/)(?:\.env(?:\.|$)|.*\.(?:key|pem|p12))/, `sensitive-looking file in package: ${path}`);
    }

    const tarball = join(packDir, artifact.filename);
    await mkdir(join(consumerDir, 'src'), { recursive: true });
    await writeFile(join(consumerDir, 'package.json'), JSON.stringify({
        name: 'portal-mojo-packed-consumer',
        private: true,
        type: 'module',
        scripts: {
            typecheck: 'tsc --noEmit',
            build: 'vite build',
        },
        dependencies: {
            '@tanstack/react-query': '^5.62.0',
            'portal-mojo': `file:${tarball}`,
            react: '^19.2.0',
            'react-dom': '^19.2.0',
            'react-router-dom': '^7.6.1',
        },
        devDependencies: {
            '@types/react': '^19.2.7',
            '@types/react-dom': '^19.2.3',
            '@tailwindcss/vite': '^4.1.8',
            tailwindcss: '^4.1.8',
            typescript: '~5.9.3',
            vite: '^7.1.0',
        },
    }, null, 2));
    await writeFile(join(consumerDir, 'vite.config.js'), [
        "import { defineConfig } from 'vite';",
        "import tailwindcss from '@tailwindcss/vite';",
        'export default defineConfig({ plugins: [tailwindcss()] });',
        '',
    ].join('\n'));
    // The documented CSS entry: Tailwind, then the package, with no layer()
    // and no @source of the consumer's own.
    await writeFile(join(consumerDir, 'src/app.css'), '@import "tailwindcss";\n@import "portal-mojo/styles.css";\n');
    await writeFile(join(consumerDir, 'tsconfig.json'), JSON.stringify({
        compilerOptions: {
            target: 'ES2022',
            lib: ['ES2022', 'DOM', 'DOM.Iterable'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            skipLibCheck: true,
            types: ['vite/client'],
        },
        include: ['src'],
    }, null, 2));
    await writeFile(join(consumerDir, 'index.html'), '<div id="app"></div><script type="module" src="/src/main.ts"></script>\n');
    await writeFile(join(consumerDir, 'src/main.ts'), [
        "import './app.css';",
        "import 'portal-mojo/media.css';",
        "import { MediaProjects, createMediaEditorTransport, type MediaEditorOptions } from 'portal-mojo/media';",
        "import { mountProjectEditor } from 'portal-mojo/media/editor';",
        "const fixture: MediaEditorOptions = { request: async () => ({ projects: [], next_offset: null }), readContent: async () => new Blob() };",
        "import { initAuth } from 'portal-mojo/client';",
        "import { usingMockTransport } from 'portal-mojo/client/runtime';",
        "import { Badge } from 'portal-mojo/ui';",
        "import { openAccountModal } from 'portal-mojo/account';",
        "import { ThemeProvider } from 'portal-mojo/ui/shell';",
        "import { SeriesChart } from 'portal-mojo/charts';",
        "import { ADMIN_SECTIONS } from 'portal-mojo/admin';",
        "import { ADMIN_SECTIONS as REGISTRY_ADMIN_SECTIONS } from 'portal-mojo/admin/registry';",
        "import { adminSectionRoutes, type AdminRoute } from 'portal-mojo/admin/core';",
        "import { USERS_ADMIN_SECTION } from 'portal-mojo/admin/identity';",
        "import { SECURITY_OPERATIONS_ADMIN_SECTION } from 'portal-mojo/admin/security';",
        "import { MONITORING_ADMIN_SECTION } from 'portal-mojo/admin/observability';",
        "import { JOBS_ADMIN_SECTION } from 'portal-mojo/admin/operations';",
        "import { DNS_ADMIN_SECTION } from 'portal-mojo/admin/infrastructure';",
        "import { EMAIL_ADMIN_SECTION } from 'portal-mojo/admin/communications';",
        "import { ASSISTANT_ADMIN_SECTION } from 'portal-mojo/admin/assistant';",
        "import { AssistantLauncher } from 'portal-mojo/admin/assistant/launcher';",
        "import { CustomerAssistantLauncher, type CustomerAssistantLauncherProps } from 'portal-mojo/assistant';",
        "import { CustomerAssistantLauncher as CustomerLauncher } from 'portal-mojo/assistant/launcher';",
        "import { BillingPages, money, useMyInvoices, type BillingPagesProps, type MyInvoice } from 'portal-mojo/billing';",
        "import { BILLING_ADMIN_SECTION, InvoiceModel, billingPortalPages, type Invoice } from 'portal-mojo/admin/billing';",
        "const billingProps: BillingPagesProps = { basePath: '/billing', sections: ['invoices'], extraSections: [{ key: 'sites', label: 'Sites', icon: 'bi-building', render: ({ account }) => account.name }] };",
        "const owed = (invoice: Invoice | MyInvoice) => money(invoice.balance_amount, invoice.currency);",
        "const customerProps: CustomerAssistantLauncherProps = { ownerId: 7, profile: 'kiosk_customer', groupId: 1, scopeStatus: 'ready', context: { type: 'kiosk', kiosk: 123 } };",
        "const routes: AdminRoute[] = USERS_ADMIN_SECTION.routes;",
        "document.querySelector('#app')!.textContent = String([initAuth, usingMockTransport, Badge, ThemeProvider, SeriesChart, ADMIN_SECTIONS, REGISTRY_ADMIN_SECTIONS, adminSectionRoutes, routes, SECURITY_OPERATIONS_ADMIN_SECTION, MONITORING_ADMIN_SECTION, JOBS_ADMIN_SECTION, DNS_ADMIN_SECTION, EMAIL_ADMIN_SECTION, ASSISTANT_ADMIN_SECTION, AssistantLauncher, CustomerAssistantLauncher, CustomerLauncher, customerProps, openAccountModal, BillingPages, billingProps, useMyInvoices, InvoiceModel, owed, BILLING_ADMIN_SECTION, billingPortalPages({ basePath: '/billing' })].length + [MediaProjects, createMediaEditorTransport, mountProjectEditor, fixture].length);",
        '',
    ].join('\n'));

    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], consumerDir);
    run('npm', ['run', 'typecheck'], consumerDir);
    run('npm', ['run', 'build'], consumerDir);

    const installed = JSON.parse(await readFile(join(consumerDir, 'node_modules/portal-mojo/package.json'), 'utf8'));
    assert.equal(installed.private, undefined, 'installed package must not be private');
    assert.equal(installed.license, 'Apache-2.0', 'installed package must declare Apache-2.0');
    assert.deepEqual(Object.keys(installed.exports).sort(), ['./account', './admin', './admin/assistant', './admin/assistant/launcher', './admin/billing', './admin/communications', './admin/core', './admin/identity', './admin/infrastructure', './admin/observability', './admin/operations', './admin/registry', './admin/security', './assistant', './assistant/launcher', './billing', './charts', './client', './client/runtime', './maps', './maps.css', './media', './media.css', './media/editor', './personas', './styles.css', './ui', './ui/shell']);
    // The installed stylesheets meet the same contract as the source: every
    // file imported in layer(portal-mojo), no orphan, and the token list exact.
    assert.equal(installed.exports['./styles.css'], './src/styles/index.css', 'installed portal-mojo/styles.css must resolve to src/styles/index.css');
    const installedStyles = join(consumerDir, 'node_modules/portal-mojo/src/styles');
    const { imported: installedImports } = await verifyStyleContract(installedStyles);
    const packedStyles = [...files].filter((path) => path.startsWith('src/styles/') && path.endsWith('.css')).sort();
    assert.deepEqual(packedStyles, ['src/styles/index.css', ...installedImports.map((file) => `src/styles/${file}`)].sort(), 'the tarball must hold exactly the stylesheets index.css imports');

    // The CSS subpath, the layer and the package's own @source all work from
    // node_modules. The consumer's source holds no class name, so a Tailwind
    // utility in its CSS can only come from the package scanning itself:
    // The overview KPI grid's arbitrary `grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))]`
    // is used by the Users/Groups overviews and by no package style.
    const assets = join(consumerDir, 'dist/assets');
    const cssAssets = (await readdir(assets)).filter((name) => name.endsWith('.css'));
    assert.equal(cssAssets.length, 1, 'consumer build must emit exactly one CSS asset');
    const css = await readFile(join(assets, cssAssets[0]), 'utf8');
    // Layers take their order from first appearance; the minifier may fold
    // the order statement into the blocks, so read the order, not the text.
    const layerOrder = [];
    for (const match of css.matchAll(/@layer\s+([\w-]+(?:\s*,\s*[\w-]+)*)\s*[;{]/g)) {
        for (const name of match[1].split(',').map((part) => part.trim())) if (!layerOrder.includes(name)) layerOrder.push(name);
    }
    assert.equal(layerOrder.at(-1), 'portal-mojo', `consumer CSS must order the portal-mojo layer last, after utilities (got ${layerOrder.join(', ')})`);
    assert.ok(layerOrder.includes('utilities'), 'consumer CSS must hold the Tailwind utilities layer');
    assert.ok(/@layer portal-mojo\s*\{/.test(css), 'consumer CSS must hold the portal-mojo layer');
    for (const selector of ['.guardrail-effect', '.signin-card', '.side-nav', '.mojo-media-editor']) assert.ok(css.includes(selector), `consumer CSS must hold the package rule ${selector}`);
    assert.ok(css.includes('minmax(7.5rem,1fr)'), 'consumer CSS must hold a utility used only in package markup: the package @source must scan from node_modules');
    const installedRoot = join(consumerDir, 'node_modules/portal-mojo');
    const program = ts.createProgram(await typeScriptFiles(join(installedRoot, 'src')), {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX,
        skipLibCheck: true,
    });
    const checker = program.getTypeChecker();
    const adminSource = program.getSourceFile(join(installedRoot, 'src/admin/index.ts'));
    const adminSymbol = adminSource && checker.getSymbolAtLocation(adminSource);
    assert(adminSymbol, 'packed admin source must expose a TypeScript module symbol');
    const packedExports = checker.getExportsOfModule(adminSymbol).map((symbol) => symbol.name).sort();
    const exportContract = JSON.parse(await readFile(resolve(root, 'scripts/admin-export-contract.json'), 'utf8'));
    assert.deepEqual(packedExports, exportContract, 'packed admin TypeScript export map must match source exactly');
    assert.equal(installed.peerDependenciesMeta['maplibre-gl'].optional, true);
    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', 'maplibre-gl@^6.19.0'], consumerDir);
    await writeFile(join(consumerDir, 'src/maps.tsx'), [
        "import { MapLibreMap, type MapMarker } from 'portal-mojo/maps';",
        "import 'portal-mojo/maps.css';",
        "import { setWorkerUrl } from 'maplibre-gl';",
        "import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';",
        "setWorkerUrl(workerUrl);",
        "const markers: MapMarker[] = [{ id: 'zero', label: 'Zero', longitude: 0, latitude: 0 }];",
        "export const map = <MapLibreMap mapStyle={{ version: 8, sources: {}, layers: [] }} markers={markers} />;",
    ].join('\n'));
    await writeFile(join(consumerDir, 'src/main.ts'), "import { map } from './maps';\nconsole.log(map);\n");
    run('npm', ['run', 'typecheck'], consumerDir);
    run('npm', ['run', 'build'], consumerDir);
    console.log('Optional maps entry and CSS verified from packed package');
    console.log(`portal-mojo@${artifact.version} tarball verified in a clean consumer (${artifact.files.length} files)`);
} finally {
    await rm(tempRoot, { recursive: true, force: true });
}
