// verify:admin-billing — the staff billing pages (#14842), mounted over the mock.
//
//   npm run verify:admin-billing                 every file in scripts/admin-billing
//   npm run verify:admin-billing -- invoices     only these files
//
// Each file has its own checks: `export default { 'what is so': async () => {} }`.
import { readdir } from 'node:fs/promises';
import { close, faults, server } from './admin-billing/harness.mjs';

// Where the company is, so that today is the same day for the pages and for the examples.
process.env.TZ = 'America/New_York';
const only = process.argv.slice(2);
const files = (await readdir(new URL('./admin-billing/', import.meta.url))).filter((file) => file !== 'harness.mjs' && (!only.length || only.includes(file.replace('.mjs', '')))).sort();
let count = 0;
try {
    if (!files.length) throw new Error(`no checks named ${only.join(', ')}`);
    for (const file of files) {
        for (const [what, check] of Object.entries((await import(`./admin-billing/${file}`)).default)) {
            try { await check(); } catch (error) { error.message = `${file}, ${what}: ${[error.message, ...faults].join('\n')}`; throw error; }
            if (faults.length) throw new Error(`${file}, ${what}: ${faults.join('\n')}`);
            count += 1;
            console.log(`PASS ${file.replace('.mjs', '')}: ${what}`);
        }
    }
    console.log(`verify:admin-billing: ${count} checks`);
} catch (error) {
    console.log(error);
    process.exitCode = 1;
} finally {
    await close().catch(() => {});
    await server.close();
}
process.exit(process.exitCode ?? 0);
