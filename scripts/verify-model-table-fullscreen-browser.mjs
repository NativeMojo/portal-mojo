// Real Chromium ModelTable full-screen layout (#12862). Run separately from
// portable release checks:
// CHROME_BIN=/path/to/chrome npm run verify:model-table-fullscreen-browser
// Screenshots (light/dark at 1280/390) go to SCREENSHOT_DIR, or a temp dir
// whose path is printed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
let chromePath;
for (const candidate of candidates) { try { await access(candidate); chromePath = candidate; break; } catch {} }
assert(chromePath, 'Set CHROME_BIN to run the real-browser full-screen check');
const directory = await mkdtemp(join(tmpdir(), 'portal-fullscreen-browser-'));
const shots = process.env.SCREENSHOT_DIR ?? await mkdtemp(join(tmpdir(), 'portal-fullscreen-shots-'));
await mkdir(shots, { recursive: true });
const ui = fileURLToPath(new URL('../packages/portal-mojo/src/ui/', import.meta.url));
// The real portal theme (tokens + package styles + icons) around one table
// with a row action that opens modal.confirm, and the real modal/toast hosts.
const harness = `import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';
import 'bootstrap-icons/font/bootstrap-icons.css';import '/src/theme.css';
import{ModelTable}from'/@fs${ui}ModelTable.tsx';import{modal,ModalHost}from'/@fs${ui}modal.tsx';import{toast,ToastHost}from'/@fs${ui}toast.tsx';
const rows=Array.from({length:40},(_,i)=>({id:i+1,name:'Record '+(i+1),status:i%3?'active':'paused'}));
const query={data:{rows,count:400},status:'success',isFetching:false,refetch(){}};
function Adapter({children}){return children(query);}
const columns=[{key:'name',label:'Name'},{key:'status',label:'Status'},{key:'action',label:'Action',sortable:false,render:(row)=><button className="btn btn-compact" data-row-action onClick={()=>{void modal.confirm({title:'Archive',message:'Archive '+row.name+'?',confirmText:'Archive'});}}>Archive</button>}];
window.__changes=[];
createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><div style={{padding:24}}><p style={{height:300}}>Page content above the table</p><ModelTable endpoint="/api/fullscreen-probe" title="Records" columns={columns} queryAdapter={Adapter} paramsMode="local" columnChooser fullscreen onFullscreenChange={(a)=>window.__changes.push(a)}/><p style={{height:1600}}>Page content below the table</p></div><ModalHost/><ToastHost/></MemoryRouter></QueryClientProvider>);
window.__toast=(m)=>toast.success(m);window.__ready=true;`;
const portal = fileURLToPath(new URL('../apps/portal/', import.meta.url));
const server = await createServer({ root: portal, configFile: join(portal, 'vite.config.ts'), appType: 'custom', logLevel: 'silent', server: { host: '127.0.0.1', port: 0, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } }, plugins: [{
    name: 'fullscreen-browser-fixture', enforce: 'pre',
    resolveId: (id) => id === '/__fullscreen.tsx' ? id : null,
    load: (id) => id === '/__fullscreen.tsx' ? harness : null,
    // transformIndexHtml injects @vitejs/plugin-react's refresh preamble.
    configureServer(vite) { vite.middlewares.use(async (req, res, next) => { if (req.url !== '/fullscreen.html') return next(); res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html><body><div id="root"></div><script type="module" src="/__fullscreen.tsx"></script></body></html>')); }); },
}] });
let processHandle, socket;
try {
    await server.listen(); const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    processHandle = spawn(chromePath, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const browserWs = await new Promise((resolve, reject) => { let output = ''; const timer = setTimeout(() => reject(new Error('Chrome debugger did not start')), 15000); processHandle.once('error', reject); processHandle.stderr.on('data', (chunk) => { output += String(chunk); const match = output.match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timer); resolve(match[1]); } }); });
    const debugOrigin = browserWs.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
    const target = await (await fetch(`${debugOrigin}/json/new?about:blank`, { method: 'PUT' })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let serial = 0; const pending = new Map(); const errors = [];
    socket.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.id) { const call = pending.get(message.id); if (call) { pending.delete(message.id); message.error ? call.reject(new Error(message.error.message)) : call.resolve(message.result); } } else if (message.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(message.params.exceptionDetails)); });
    const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); assert(!result.exceptionDetails, `Browser fixture raised: ${JSON.stringify(result.exceptionDetails)}`); return result.result.value; };
    const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
    const escape = async () => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await pause(); };
    const clickAt = async (selector) => { const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`); for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 }); await pause(); };
    const shot = async (name) => { const { data } = await call('Page.captureScreenshot', { format: 'png' }); const file = join(shots, `${name}.png`); await writeFile(file, Buffer.from(data, 'base64')); return file; };
    // Is the element at a box's centre inside `owner`? Proves paint order, not DOM order.
    const onTop = (box, owner) => `(()=>{const b=document.querySelector(${JSON.stringify(box)});if(!b)return 'missing';const r=b.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!hit&&!!hit.closest(${JSON.stringify(owner)})})()`;
    await call('Runtime.enable'); await call('Page.enable');
    const files = [];
    for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
        const height = 900;
        await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await call('Page.navigate', { url: `${origin}/fullscreen.html` });
        for (let attempts = 0; !await evaluate('Boolean(window.__ready && document.querySelector(".tbl tbody tr"))'); attempts++) { assert(attempts < 200, `Full-screen fixture did not mount: ${errors.join(' | ').slice(0, 2000)}`); await pause(50); }
        await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.fonts.ready.then(()=>true)`);
        const label = `${theme}/${width}`;
        await evaluate('window.scrollTo(0, 120), true');
        await clickAt('[title="Enter full screen"]');
        const layout = await evaluate(`(()=>{const p=document.querySelector('.panel-fullscreen');if(!p)return null;const r=p.getBoundingClientRect(),t=p.querySelector('.toolbar').getBoundingClientRect(),g=p.querySelector('.pager').getBoundingClientRect(),s=p.querySelector('.tbl-scroll');return{panel:[r.x,r.y,r.width,r.height],toolbarTop:t.top,pagerBottom:Math.round(g.bottom),pagerTop:g.top,scrolls:s.scrollHeight>s.clientHeight,bodyOverflow:getComputedStyle(document.body).overflow,bg:getComputedStyle(p).backgroundColor,changes:window.__changes.slice()}})()`);
        assert(layout, `${label}: toggle entered full screen`);
        assert.deepEqual(layout.panel, [0, 0, width, height], `${label}: panel fills the viewport`);
        assert.equal(layout.toolbarTop, 0, `${label}: toolbar pinned at the top`);
        assert.equal(layout.pagerBottom, height, `${label}: pager pinned at the bottom`);
        assert(layout.pagerTop < height, `${label}: pager reachable on screen`);
        assert(layout.scrolls, `${label}: rows scroll inside the panel`);
        assert.equal(layout.bodyOverflow, 'hidden', `${label}: page behind is scroll-locked`);
        assert.notEqual(layout.bg, 'rgba(0, 0, 0, 0)', `${label}: panel is opaque`);
        assert.deepEqual(layout.changes, [true], `${label}: onFullscreenChange(true) once`);
        const scrollBefore = await evaluate('window.scrollY');
        await evaluate('document.querySelector(".panel-fullscreen .tbl-scroll").scrollTop = 400, true');
        assert.equal(await evaluate('window.scrollY'), scrollBefore, `${label}: scrolling rows leaves the page still`);
        await evaluate('window.__toast("Saved"), true'); await pause(250);
        assert.equal(await evaluate(onTop('.toast-host > *', '.toast-host')), true, `${label}: toast paints above the full-screen table`);
        files.push(await shot(`fullscreen-${theme}-${width}`));
        await evaluate('document.querySelector(".panel-fullscreen .tbl-scroll").scrollTop = 0, true');
        await clickAt('.panel-fullscreen [data-row-action]');
        assert.equal(await evaluate(onTop('dialog[open]', 'dialog[open]')), true, `${label}: row-action confirm paints above the table`);
        files.push(await shot(`fullscreen-confirm-${theme}-${width}`));
        await escape();
        assert.equal(await evaluate('document.querySelector("dialog[open]") === null'), true, `${label}: first Escape closes the dialog`);
        assert.equal(await evaluate('Boolean(document.querySelector(".panel-fullscreen"))'), true, `${label}: and full screen stays on`);
        await clickAt('.panel-fullscreen [title="Choose columns"]');
        assert.equal(await evaluate(onTop('.panel-fullscreen [role="menu"]', '[role="menu"]')), true, `${label}: toolbar menu paints in full screen`);
        await escape();
        assert.equal(await evaluate('Boolean(document.querySelector(".panel-fullscreen")) && !document.querySelector("[role=menu]")'), true, `${label}: Escape closes only the menu`);
        await escape();
        const after = await evaluate(`({on:Boolean(document.querySelector('.panel-fullscreen')),focus:document.activeElement?.getAttribute('title'),overflow:document.body.style.overflow,scrollY:window.scrollY,changes:window.__changes.slice()})`);
        assert.deepEqual(after, { on: false, focus: 'Enter full screen', overflow: '', scrollY: scrollBefore, changes: [true, false] }, `${label}: Escape exits, focuses the toggle, restores the page`);
    }
    assert.deepEqual(errors, [], 'no uncaught page errors');
    console.log(`Real Chromium ModelTable full screen: light/dark at 1280/390, fills viewport, pinned toolbar + pager, rows scroll, page locked, toast + confirm + menu above, Escape precedence and restore verified. Screenshots:\n${files.join('\n')}`);
} finally {
    socket?.close();
    if (processHandle && processHandle.exitCode === null) { const stopped = new Promise((resolve) => processHandle.once('exit', resolve)); processHandle.kill(); await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 2000))]); }
    await server.close(); await rm(directory, { recursive: true, force: true });
}
