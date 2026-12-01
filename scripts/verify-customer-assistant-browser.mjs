// Real Chromium network regression. Run separately from portable release checks:
// CHROME_BIN=/path/to/chrome npm run verify:customer-assistant-browser
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
let chromePath;
for (const candidate of candidates) { try { await access(candidate); chromePath = candidate; break; } catch {} }
assert(chromePath, 'Set CHROME_BIN to run the real-browser customer privacy regression');
const directory = await mkdtemp(join(tmpdir(), 'portal-customer-browser-'));
const source = `private-customer-browser-canary **nested ![tracker alt](https://tracker.example.test/nested)**

> ![quoted alt](https://tracker.example.test/quote)

- *![list alt](https://tracker.example.test/list)*

| Evidence |
| --- |
| ![table alt](https://tracker.example.test/table) |

[Read the guide](https://docs.example.test/kiosks)`;
const harness = `import React from 'react';import{createRoot}from'react-dom/client';import{AssistantFeedView}from'/packages/portal-mojo/src/assistant/presentation.tsx';import{renderMarkdown}from'/packages/portal-mojo/src/client/markdown.ts';
const source=${JSON.stringify(source)};window.__docitCalls=0;await renderMarkdown(source);let hash=0x811c9dc5;for(let i=0;i<source.length;i++){hash^=source.charCodeAt(i);hash=Math.imul(hash,0x01000193);}const key=(hash>>>0).toString(36)+':'+source.length;const get=Map.prototype.get,set=Map.prototype.set;let reads=0,writes=0;Map.prototype.get=function(k){if(k===key)reads++;return get.call(this,k)};Map.prototype.set=function(k,v){if(k===key||v?.source===source)writes++;return set.call(this,k,v)};const root=createRoot(document.getElementById('root'));
window.__privacy={async run(theme,admin=false){document.documentElement.dataset.theme=theme;const before=window.__docitCalls;reads=0;writes=0;root.render(<AssistantFeedView messages={[{id:1,role:'assistant',content:source,created:1,blocks:[]}]} user={{id:7,display_name:'You'}} onSend={()=>{}} showInput={false} {...(admin?{}:{imagePolicy:'alt',avatarPolicy:'initials'})}/>);await new Promise(r=>setTimeout(r,150));return{reads,writes,docit:window.__docitCalls-before,images:document.querySelectorAll('img').length,media:document.querySelectorAll('video,audio,iframe,source,object,embed').length,link:!!document.querySelector('a[href="https://docs.example.test/kiosks"]'),blocks:{quote:!!document.querySelector('.md blockquote'),list:!!document.querySelector('.md ul'),table:!!document.querySelector('.md table')},text:document.body.textContent.includes('private-customer-browser-canary')&&!document.body.textContent.includes('cached-private-html')}}};`;
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { host: '127.0.0.1', port: 0 }, plugins: [{
    name: 'customer-browser-fixture', enforce: 'pre',
    resolveId: (id) => ['/__customerPrivacy.tsx', '/__privacyClient.ts'].includes(id) ? id : null,
    load: (id) => id === '/__customerPrivacy.tsx' ? harness : id === '/__privacyClient.ts' ? `export const mojoCall=async()=>{window.__docitCalls++;return{status:true,data:{html:'<p>cached-private-html<img src="https://tracker.example.test/cache" alt="cache" /></p>'}}};` : null,
    transform(code, id) { if (id.endsWith('/client/markdown.ts')) return code.replace("from './client'", "from '/__privacyClient.ts'"); },
    configureServer(vite) { vite.middlewares.use((req, res, next) => { if (req.url !== '/privacy.html') return next(); res.setHeader('Content-Type', 'text/html'); res.end('<div id="root"></div><script type="module" src="/__customerPrivacy.tsx"></script>'); }); },
}] });
let processHandle, socket;
try {
    await server.listen(); const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    processHandle = spawn(chromePath, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const browserWs = await new Promise((resolve, reject) => { let output = ''; const timer = setTimeout(() => reject(new Error('Chrome debugger did not start')), 15000); processHandle.once('error', reject); processHandle.stderr.on('data', (chunk) => { output += String(chunk); const match = output.match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timer); resolve(match[1]); } }); });
    const debugOrigin = browserWs.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
    const target = await (await fetch(`${debugOrigin}/json/new?about:blank`, { method: 'PUT' })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let serial = 0; const pending = new Map(); const requests = [], logs = [];
    socket.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.id) { const call = pending.get(message.id); if (call) { pending.delete(message.id); message.error ? call.reject(new Error(message.error.message)) : call.resolve(message.result); } } else if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request.url); else if (message.method === 'Runtime.consoleAPICalled') logs.push(JSON.stringify(message.params.args)); });
    const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); assert(!result.exceptionDetails, 'Browser privacy fixture raised an exception'); return result.result.value; };
    await call('Network.enable'); await call('Runtime.enable'); await call('Page.enable'); await call('Network.setBlockedURLs', { urls: ['*tracker.example.test*', '*docs.example.test*'] }); await call('Page.navigate', { url: `${origin}/privacy.html` });
    for (let attempts = 0; !await evaluate('Boolean(window.__privacy)'); attempts++) { assert(attempts < 200, 'Browser privacy fixture did not mount'); await new Promise((resolve) => setTimeout(resolve, 50)); }
    assert(!requests.some((url) => url.includes('tracker.example.test')), 'Priming sanitized cache must remain inert');
    for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
        await call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        const before = requests.length; const result = await evaluate(`window.__privacy.run(${JSON.stringify(theme)},false)`);
        assert.deepEqual(result, { reads: 0, writes: 0, docit: 0, images: 0, media: 0, link: true, blocks: { quote: true, list: true, table: true }, text: true });
        assert(!requests.slice(before).some((url) => /tracker\.example\.test|\/docit\/|private-customer-browser-canary/.test(url)), `${theme}/${width} private feed made a forbidden request`);
    }
    const beforeDefault = requests.length; const normal = await evaluate("window.__privacy.run('light',true)"); assert(normal.images >= 4, 'Default admin feed must retain image rendering');
    assert(requests.slice(beforeDefault).some((url) => url.includes('tracker.example.test')), 'Default image rendering reaches the real browser network boundary');
    assert(!logs.some((line) => line.includes('private-customer-browser-canary')), 'Private source never reaches the browser console');
    console.log('Real Chromium customer feed: light/dark at 1280/390, cached-source bypass, nested image network suppression, citations and default-admin images verified');
} finally {
    socket?.close();
    if (processHandle && processHandle.exitCode === null) { const stopped = new Promise((resolve) => processHandle.once('exit', resolve)); processHandle.kill(); await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 2000))]); }
    await server.close(); await rm(directory, { recursive: true, force: true });
}
