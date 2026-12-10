// Runs the real Portal and Showcase routes in Chromium against controlled data.
// CHROME_BIN and MEDIA_SCREENSHOTS are optional local paths.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as createHTTP } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const chrome = await Promise.any([
    process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean).map(async path => { await access(path); return path; }));
const directory = await mkdtemp(join(tmpdir(), 'portal-media-projects-'));
const media = '/api/fileman/media';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=', 'base64');
const identities = { 7: { id: 7, username: 'operator', display_name: 'Operator', is_superuser: true },
    8: { id: 8, username: 'guest', display_name: 'Guest', permissions: { view_fileman: true } } };
const projects = new Map();
let counter = 50;
let forceConflict = false;
let uploads = 0;
let guideCalls = 0;
let binaryReads = 0;

const newProject = (name, kind, group_id = null) => {
    const id = ++counter;
    const item = { id, file_id: id, name, kind, group_id, head_revision_id: null, sources: [], renders: [], revisions: [] };
    projects.set(id, item);
    return item;
};
const summary = (project, uid) => ({
    ...project, can_draft_walkthrough: uid === 7 && project.kind === "video", can_write: uid === 7, head_revision: project.revisions.at(-1) ?? null,
});
function revise(project, manifest) {
    const revision = { id: ++counter, project_id: project.id, number: project.revisions.length + 1, manifest };
    project.head_revision_id = revision.id;
    project.revisions.push(revision);
    return revision;
}
function source(project) {
    const id = ++counter;
    const row = { id, file_id: id, name: 'Fixture clip.png', content_type: 'image/png', size: png.length, content_url: media + '/source-content/' + id };
    project.sources.push(row);
    return row;
}
const fixture = createHTTP(async (req, res) => {
    const send = (data, status = 200, error) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: !error, data, error, ...(Array.isArray(data) ? { count: data.length } : {}) }));
    };
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-mojo-uid');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const claim = req.headers.authorization?.split('.')[1];
    const uid = claim && JSON.parse(Buffer.from(claim, 'base64url')).uid;
    if (!identities[uid] || !req.headers['x-mojo-uid']) return send(null, 401, 'Sign in required');
    if (pathname === '/api/user/me') return send(identities[uid]);
    if (pathname === '/api/group') return send([{ id: 12, name: 'Fixture workspace' }]);
    if (pathname === '/api/fileman/file') {
        if (searchParams.get('group')) return send([{ id: 99, filename: 'Workspace source.png', content_type: 'image/png', upload_status: 'completed' }]);
        return send([...projects.values()].filter(row => !row.group_id).map(row => ({
            id: row.id, filename: row.name + '.mojo-media', content_type: 'application/vnd.mojo.media-project+json',
            category: 'media_project', upload_status: 'completed', is_active: true, is_public: false, created: 1730000000,
        })));
    }
    if (!pathname.startsWith(media + '/')) return send([], 200);
    const [resource, raw] = pathname.slice(media.length + 1).split('/');
    const id = Number(raw);
    if (['source-content', 'render-content'].includes(resource)) {
        binaryReads++;
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(png);
    }
    if (resource === 'revision') {
        if (!id) return send({ revisions: projects.get(Number(searchParams.get('project_id'))).revisions.slice().reverse() });
        return send([...projects.values()].flatMap(project => project.revisions).find(row => row.id === id));
    }
    if (resource === 'render') {
        const render = [...projects.values()].flatMap(project => project.renders).find(row => row.id === id);
        if (render?.guideFixture && guideCalls) Object.assign(render, {status:'completed',content_url:media+'/render-content/'+id});
        return send(render);
    }
    if (req.method === 'GET') {
        if (id) {
            const project = projects.get(id);
            if (!project || (uid === 8 && !project.group_id)) return send(null, 404, 'Project unavailable');
            return send(summary(project, uid));
        }
        const group = Number(searchParams.get('group_id')) || null;
        return send({ projects: [...projects.values()].filter(project => group === project.group_id && (uid === 7 || group)).map(row => summary(row, uid)), next_offset: null });
    }
    if (uid !== 7) return send(null, 403, 'Project is read-only');
    const body = Buffer.concat(await Array.fromAsync(req));
    const project = projects.get(id);
    if (req.headers['content-type']?.startsWith('multipart/form-data; boundary=')) {
        if (!body.includes('name="upload_source"') || !body.includes('name="file"') || !body.includes(png)) return send(null, 400, 'Multipart source invalid');
        uploads++;
        return send(source(project));
    }
    const data = JSON.parse(body);
    if (!id) return send(summary(newProject(data.name, data.kind, data.group_id), uid));
    if (resource === 'walkthrough') {
        assert.equal(data.consent, 'screenshot-walkthrough-v1');
        assert(project.sources.some(row => row.id === data.source_id));
        guideCalls++;
        return send({project_id: id, source_id: data.source_id, manifest: {version: 1, kind: 'video',
            width: 320, height: 240, segments: [{type: 'image', source_id: data.source_id, duration_ms: 3000,
            layers: [{type: 'text', x: 8, y: 8, text: 'Open the Files tab'}]}]}});
    }
    if (data.add_source) return send(source(project));
    if (data.save_revision) {
        if (forceConflict) { forceConflict = false; revise(project, structuredClone(project.revisions.at(-1).manifest)); }
        if (project.head_revision_id !== data.save_revision.base_revision_id) return send(null, 409, 'revision_conflict');
        return send(revise(project, data.save_revision.manifest));
    }
    if (data.request_render) {
        const render = { ...data.request_render, id: ++counter, project_id: id, status: 'completed', content_url: media + '/render-content/' + counter };
        project.renders.push(render);
        return send(render);
    }
    if (data.copy_revision) {
        const copy = newProject(data.copy_revision.name, project.kind, data.copy_revision.group_id);
        const replacements = new Map(project.sources.map(row => [row.id, source(copy).id]));
        const manifest = JSON.parse(JSON.stringify(project.revisions.find(row => row.id === data.copy_revision.revision_id).manifest),
            (key, value) => key === 'source_id' ? replacements.get(value) : value);
        revise(copy, manifest);
        return send(summary(copy, uid));
    }
    return send(null, 400, 'Fixture action unavailable');
});
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
const backend = `http://127.0.0.1:${fixture.address().port}`;
const portal = await createServer({
    root: resolve('apps/portal'), logLevel: 'silent', server: { host: '127.0.0.1', port: Number(process.env.PORTAL_MEDIA_TEST_PORT ?? 54719) },
    define: { 'import.meta.env.VITE_MOJO_API': JSON.stringify(backend), 'import.meta.env.VITE_MOJO_AUTH': JSON.stringify('inapp') },
});
const showcase = await createServer({ root: resolve('apps/showcase'), logLevel: 'silent', server: { host: '127.0.0.1', port: Number(process.env.SHOWCASE_MEDIA_TEST_PORT ?? 54720) } });
let proc, socket;
try {
    await Promise.all([portal.listen(), showcase.listen()]);
    const portalURL = `http://127.0.0.1:${portal.httpServer.address().port}`;
    const showcaseURL = `http://127.0.0.1:${showcase.httpServer.address().port}`;
    proc = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'profile')}`, 'about:blank']);
    const browserWs = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Chrome debugger did not start')), 15000);
        proc.once('error', reject);
        proc.stderr.on('data', chunk => {
            const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
            if (match) { clearTimeout(timer); resolve(match[1]); }
        });
    });
    const debuggerOrigin = browserWs.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
    const target = await (await fetch(debuggerOrigin + '/json/new?about:blank', { method: 'PUT' })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let next = 0;
    const pending = new Map(), exceptions = [];
    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        if (message.id) { const waiting = pending.get(message.id); pending.delete(message.id); message.error ? waiting.reject(message.error) : waiting.resolve(message.result); }
        else if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
        else if (message.method === 'Page.javascriptDialogOpening') void call('Page.handleJavaScriptDialog', { accept: true });
    });
    const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    const evaluate = async expression => {
        const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description ?? expression);
        return result.result.value;
    };
    const eventually = async (expression, reason) => {
        for (let attempt = 0; attempt < 160; attempt++) {
            if (await evaluate(expression)) return;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.fail(reason + ': ' + await evaluate('document.body.innerText.slice(0,1800)'));
    };
    const quoted = text => JSON.stringify(text);
    const button = name => `[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${quoted(name)}&&!e.matches(':disabled'))`;
    async function click(name) { await eventually(`Boolean(${button(name)})`, 'Button unavailable: ' + name); await evaluate(`${button(name)}.click()`); }
    async function seen(text) { await eventually(`document.body.innerText.includes(${quoted(text)})`, 'Text missing: ' + text); }
    async function field(label, value) {
        await evaluate(`(()=>{const e=[...document.querySelectorAll('label')].find(e=>e.innerText===${quoted(label)}).querySelector('input');e.value=${quoted(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    }
    const seed = (uid) => `fixture.${Buffer.from(JSON.stringify({ uid, exp: Math.floor(Date.now() / 1000) + 7200 })).toString('base64url')}.test`;
    await call('Runtime.enable'); await call('Page.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', { source: `if(location.origin===${quoted(portalURL)})localStorage.setItem('access_token',${quoted(seed(7))});` });
    const visit = async url => { await call('Page.navigate', { url }); };
    const sizeAndTheme = async (width, theme) => {
        await call('Emulation.setDeviceMetricsOverride', { width, height: 940, deviceScaleFactor: 1, mobile: false });
        await evaluate(`document.documentElement.dataset.theme=${quoted(theme)}`);
        await eventually("!document.querySelector('.app') || Boolean(document.querySelector('.app-admin-mobile')) === (innerWidth <= 640)", 'Admin grid must settle at the requested viewport');
        await new Promise(resolve => setTimeout(resolve, 180));
        assert(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'), `${theme}/${width} editor must not overflow the page`);
        assert(await evaluate("document.querySelector('main.content').scrollWidth <= document.querySelector('main.content').clientWidth + 1"), `${theme}/${width} app content must not overflow`);
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.mp-body')).display"), 'grid', 'canonical editor CSS must load');
    };
    const screenshot = async (file) => {
        if (!process.env.MEDIA_SCREENSHOTS) return;
        await mkdir(process.env.MEDIA_SCREENSHOTS, { recursive: true });
        const output = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(process.env.MEDIA_SCREENSHOTS, file + '.png'), Buffer.from(output.data, 'base64'));
    };
    await visit(portalURL + '/#/storage/projects'); await seen('No projects here yet.');
    await field('New project', 'Walkthrough');
    await click('Create project'); await seen('Private project');
    await evaluate(`(()=>{const e=document.querySelector('.mojo-media-editor input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob(${quoted(png.toString('base64'))}),c=>c.charCodeAt(0))],'source.png',{type:'image/png'}));e.files=transfer.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await seen('Use Fixture clip.png'); assert.equal(uploads, 1, 'the live adapter must upload exactly one multipart source');
    await click('Add caption'); await click('Save revision'); await seen('Revision saved.');
    await click('Export PNG'); await click('Open finished export'); await seen('Download export');
    assert.equal(binaryReads, 1, 'the finished export must fetch authenticated bytes');
    await click('All projects'); await click('Walkthrough'); await seen('Your headline');
    await visit(portalURL + '/#/storage/files'); await seen('Walkthrough.mojo-media');
    await evaluate("Array.from(document.querySelectorAll('tr')).find(row=>row.innerText.includes('Walkthrough.mojo-media')).click()");
    await seen('Your headline');
    assert(await evaluate("location.hash.includes('/storage/projects?project=')"), 'opening a Media Project file must route to the same project');
    forceConflict = true;
    await click('Highlight a feature'); await click('Save revision'); await seen('Someone saved a newer revision');
    await seen('Highlight');
    await evaluate("document.querySelector('.mojo-media-editor .mp-body > details').open=true");
    await click('Reload latest revision'); await seen('Latest revision loaded.');
    await evaluate("document.querySelector('.mojo-media-editor .mp-body > details').open=true");
    await click('Save a workspace copy'); await seen('Workspace copy saved.');
    const workspaceProject = [...projects.values()].find(project => project.group_id === 12);
    assert(workspaceProject?.sources.length === 1, 'workspace copy must carry the source');
    assert.notEqual(workspaceProject.revisions[0].manifest.layers[0].source_id, [...projects.values()][0].sources[0].id, 'workspace copy must use its own source id');
    for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
        await sizeAndTheme(width, theme); await screenshot(`portal-project-${theme}-${width}`);
    }
    await click('From workspace Files…'); await seen('Add from workspace Files');
    for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
        await sizeAndTheme(width, theme); await screenshot(`portal-source-picker-${theme}-${width}`);
    }
    await evaluate("document.querySelector('input[placeholder=\"Find an image, clip or audio file\"]').focus()");
    await eventually("Array.from(document.querySelectorAll('[role=option]')).some(row=>row.textContent.includes('Workspace source.png'))", 'Scoped file picker must show the workspace source');
    await evaluate("Array.from(document.querySelectorAll('[role=option]')).find(row=>row.textContent.includes('Workspace source.png')).click()");
    await click('Add source');
    await eventually("!document.querySelector('dialog[open]')", 'Picking a valid workspace file should close its dialog');
    await click('Export PNG'); await click('Open finished export'); await seen('Download export');
    assert.equal(workspaceProject.sources.length, 2, 'selecting workspace file must add a source in the copied project');
    const walkthrough = newProject('Screen tour', 'video', 12);
    const still = source(walkthrough);
    const previous = revise(walkthrough,{version:1,kind:'video',width:320,height:240,layers:[],segments:[{type:'image',source_id:still.id,duration_ms:2000}]});
    walkthrough.renders.push({id:++counter,revision_id:previous.id,project_id:walkthrough.id,status:'pending',guideFixture:true});
    await evaluate(`location.hash='/storage/projects?project=${walkthrough.id}'`);
    await seen('Screen tour');
    await evaluate("Array.from(document.querySelectorAll('summary')).find(e=>e.textContent==='Explain a screenshot with AI').click()");
    await click('Draft walkthrough'); await seen('Choose to send');
    assert.equal(guideCalls, 0, 'opening the project or omitting consent cannot trigger a paid request');
    await evaluate("Array.from(document.querySelectorAll('label')).find(e=>e.textContent.includes('configured AI service')).querySelector('input').click()");
    await click('Draft walkthrough'); await seen('Review suggested captions'); await seen('Open the Files tab');
    assert.equal(walkthrough.revisions.length, 1, 'drafting has no effect on saved revisions');
    await seen('Open finished export'); await seen('Review suggested captions');
    await click('Apply to my draft'); await seen('Walkthrough applied');
    await seen('Scene captions and layers');
    assert.equal(await evaluate("[...document.querySelectorAll('summary')].filter(e=>e.textContent==='Open the Files tab').length"), 1);
    assert.equal(walkthrough.revisions.length, 1, 'reviewing a proposal is separate from saving');
    await click('Save revision'); await seen('Revision saved.');
    assert.equal(walkthrough.revisions.at(-1).manifest.segments[0].source_id, walkthrough.sources[0].id);
    await evaluate(`window.__mojo.setTokens(${quoted(seed(8))});location.hash='/storage/projects?project=${workspaceProject.id}'`);
    await seen('You can view and download this project.');
    assert(!await evaluate(`Boolean(${button('Save revision')})`), 'guest cannot save a revision');
    await evaluate("document.querySelector('.mojo-media-editor .mp-body > details').open=true");
    await click('Show revision history'); await click('Open revision 2');
    await click('Open finished export'); await seen('Download export');
    assert(!await evaluate(`Boolean(${button('Export PNG')})`), 'guest cannot render a new export');
    await visit(showcaseURL + '/#/?demo=media-projects'); await seen('Showcase fixture');
    await field('New project', 'Showcase journey'); await click('Create project'); await seen('Private project');
    for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
        await sizeAndTheme(width, theme); await screenshot(`showcase-project-${theme}-${width}`);
    }
    assert.deepEqual(exceptions, [], 'Portal and Showcase must avoid uncaught browser exceptions');
    console.log('Chromium: Admin auth, multipart source, save/render/download/reopen, conflict, workspace copy, picker, guest history, Showcase, and light/dark 1280/390 verified.');
} finally {
    socket?.close();
    if (proc && proc.exitCode === null) {
        const stopped = new Promise(resolve => proc.once('exit', resolve));
        proc.kill();
        await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 2000))]);
        if (proc.exitCode === null && proc.signalCode === null) { proc.kill("SIGKILL"); await stopped; }
    }
    await Promise.all([portal.close(), showcase.close(), new Promise(resolve => fixture.close(resolve))]);
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
