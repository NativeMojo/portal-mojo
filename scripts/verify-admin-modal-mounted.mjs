// Mounted regressions for modal effects and retained lifecycle exceptions.
// JSDOM deliberately does not claim native dialog/focus/layout coverage.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost' });
for (const name of ['window','document','HTMLElement','HTMLInputElement','HTMLSelectElement','Event','MouseEvent','CustomEvent','Node']) globalThis[name] = dom.window[name];
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const nativeMatches=HTMLElement.prototype.matches; HTMLElement.prototype.matches=function(selector){return selector===':popover-open'?this.hasAttribute('data-test-open'):nativeMatches.call(this,selector);};
HTMLElement.prototype.showPopover=function(){this.setAttribute('data-test-open','');}; HTMLElement.prototype.hidePopover=function(){this.removeAttribute('data-test-open');};
globalThis.ResizeObserver=class { observe(){} disconnect(){} };
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const React = await import('react'); const { createRoot } = await import('react-dom/client'); const { act } = React;
const requests = [], errors = [], deleted = []; let confirmation;
const fixture = globalThis.__modal4156 = { can: true, user: { id: 7 }, requests, errors, deleted,
    purge: params => new Promise((resolve, reject) => requests.push({ params, resolve, reject })),
    confirm: () => new Promise(resolve => { confirmation = resolve; }),
    remove: async target => { deleted.push(target); },
};
const runtime = `export * from '/packages/portal-mojo/src/client/runtime.ts'; export const useCan=()=>({can:globalThis.__modal4156.can,me:globalThis.__modal4156.user}); export const useMe=()=>({data:globalThis.__modal4156.user});`;
const model = `export * from '/packages/portal-mojo/src/admin/identity/users/models.ts'; const model={useList:()=>({data:{rows:[{id:3,provider:'GitHub',friendly_name:'Laptop',rp_id:'example.test',is_enabled:true,created:1,sign_count:0,transports:['usb']}]}}),useDelete:()=>({isPending:false,mutateAsync:target=>globalThis.__modal4156.remove(target)}),useSave:()=>({isPending:false,mutateAsync:async()=>{}})}; export const OAuthConnectionModel=model; export const PasskeyModel=model;`;
const ruleModels = `export * from '/packages/portal-mojo/src/admin/rules/models.ts'; export const RuleSetModel={useOne:()=>globalThis.__modal4156.parentQuery,useSave:()=>({})}; export const RuleModel={useList:()=>globalThis.__modal4156.rulesQuery,useDelete:()=>({mutateAsync:target=>globalThis.__modal4156.removeRule(target)})};`;
const ruleUI = `export * from '/packages/portal-mojo/src/ui/index.ts'; import React from 'react'; export const DetailView=props=>React.createElement(React.Fragment,null,props.sections.filter(s=>s.key==='conditions').map(s=>React.createElement(React.Fragment,{key:s.key},s.render()))); export const ModelTable=props=>{globalThis.__modal4156.ruleActions=props.batchActions;globalThis.__modal4156.ruleScope=props.fixedParams;return null;};`;
const storageModels = `export * from '/packages/portal-mojo/src/admin/storage/models.ts'; export const FileTagModel={useList:()=>({data:{rows:[]}}),useOne:()=>({isLoading:false,data:{id:7101,name:'Invoice',created:1,modified:1,file_count:3},refetch:async()=>{}}),useSave:()=>({isPending:false,mutateAsync:changes=>globalThis.__modal4156.saveTag?globalThis.__modal4156.saveTag(changes):Promise.resolve()}),useDelete:()=>({isPending:false,mutateAsync:async target=>{globalThis.__modal4156.deleted.push(target);}}),invalidate:async()=>{}}; export const FileModel={invalidate:async()=>{}}; export const editFileTags=(...args)=>globalThis.__modal4156.editTags(...args);`;
const virtual = { '/__12705_storage_models.ts': storageModels, '/__4156_rules.ts': ruleModels, '/__4156_rule_ui.ts': ruleUI, '/__4156_runtime.ts': runtime, '/__4156_models.ts': model, '/__4156_control.ts': `export * from '/packages/portal-mojo/src/admin/jobs/control.ts'; export const purgeJobs = params => globalThis.__modal4156.purge(params);` };
const targets = ['jobs/sections/JobOperationsSection.tsx','identity/users/sections/OAuthSection.tsx','identity/users/sections/actions.tsx','rules/RuleSetDetailPage.tsx','storage/FileTagEditor.tsx','storage/FileTagsPage.tsx'];
const server = await createServer({ root: process.cwd(), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, plugins: [{ name: 'modal-boundary-fixtures', enforce: 'pre', resolveId: id => id in virtual ? id : null, load: id => virtual[id], transform(source,id) {
    if (id.endsWith('/ui/DetailView.tsx')) return source.replace("from '../client/me'", "from '/__4156_runtime.ts'");
    if (id.endsWith('/ui/Popover.tsx') && process.env.POPOVER_REGRESSION_REF) return execFileSync('git', ['show', `${process.env.POPOVER_REGRESSION_REF}:packages/portal-mojo/src/ui/Popover.tsx`], { encoding: 'utf8' });
    if (id.endsWith('/account/PasskeyList.tsx')) {
        // The shared passkey list (portal-mojo/account) backs the admin modal.
        if (process.env.MODAL_REGRESSION_REF) source = execFileSync('git', ['show', `${process.env.MODAL_REGRESSION_REF}:${id.replace(process.cwd() + '/', '')}`], { encoding: 'utf8' });
        return source.replace("from '../client/runtime'", "from '/__4156_runtime.ts'").replace("from './models'", "from '/__4156_models.ts'").replace("from './credential-models'", "from '/__4156_models.ts'");
    }
    // #12705: reach FilesPage's private group-scope reader without widening its exports.
    if (id.endsWith('/admin/storage/FilesPage.tsx?12705-scope')) return source + '\nexport { fileListGroupScope as __fileListGroupScope, groupScopeOf as __groupScopeOf, canonicalGroupParams as __canonicalGroupParams, useCanonicalGroupUrl as __useCanonicalGroupUrl };\n';
    if (!targets.some(path => id.endsWith('/admin/' + path))) return;
    if (process.env.MODAL_REGRESSION_REF) source = execFileSync('git', ['show', `${process.env.MODAL_REGRESSION_REF}:${id.replace(process.cwd() + '/', '')}`], { encoding: 'utf8' });
    source = source.replace(/from ['"](?:\.\.\/)+client\/runtime['"]/g, `from '/__4156_runtime.ts'`);
    if (id.includes('/jobs/')) source = source.replace("from '../control'", "from '/__4156_control.ts'");
    if (id.includes('/identity/')) source = source.replace(/from '\.\.\/models'/g, `from '/__4156_models.ts'`);
    if (id.includes('/storage/FileTag')) source = source.replace("from './models'", "from '/__12705_storage_models.ts'");
    if (id.endsWith('/rules/RuleSetDetailPage.tsx')) source = source.replace("from './models'", "from '/__4156_rules.ts'").replace("from '../../ui'", "from '/__4156_rule_ui.ts'");
    return source;
} }] });
const { QueryClient, QueryClientProvider, useQuery } = await import('@tanstack/react-query');
let root; const queryClient = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
const renderElement=(Component,props)=>React.createElement(QueryClientProvider,{client:queryClient},React.createElement(React.StrictMode,null,React.createElement(Component,props)));
const button = text => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text || node.getAttribute('aria-label') === text);
const click = async text => { const element = button(text); assert(element, `Missing button ${text}`); assert(!element.disabled, `${text} disabled`); await act(async () => { element.click(); }); };
const mount = async (Component, props) => { root = createRoot(document.getElementById('root')); await act(async () => root.render(renderElement(Component,props))); };
const unmount = async () => { await act(async () => root.unmount()); };
const reply = async (index, value, reject = false) => { await act(async () => { requests[index][reject ? 'reject' : 'resolve'](value); }); };
try {
    const ui = await server.ssrLoadModule('/packages/portal-mojo/src/ui/index.ts');
    ui.modal.confirm = fixture.confirm; ui.toast.error = value => errors.push(value); ui.toast.success = () => {};
    const { PurgeDialog } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/jobs/sections/JobOperationsSection.tsx');
    let executing = false, closes = 0;
    await mount(PurgeDialog, { onClose: () => closes++, onExecuting: next => { executing = next; } });
    await click('Preview'); assert.equal(requests.length, 1);
    await reply(0, { dry_run: true, count: 4, cutoff: '2020-01-01' });
    assert(!button('Purge').disabled, 'StrictMode effect replay must still accept the real mounted preview');
    await click('Purge'); assert(button('Click again to delete 4 job(s)'), 'Preview arms the shown count');
    const input = document.querySelector('input');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'7'); input.dispatchEvent(new Event('input',{bubbles:true})); });
    assert(button('Purge').disabled, 'Editing the filter clears previously armed eligibility');
    await click('Preview');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'8'); input.dispatchEvent(new Event('input',{bubbles:true})); });
    await click('Preview'); assert.equal(requests.length, 3);
    await reply(1, { dry_run: true, count: 99, cutoff: '2020-01-01' }); assert(button('Purge').disabled, 'Stale editable-filter response is ignored');
    await reply(2, { dry_run: true, count: 2, cutoff: '2020-02-01' });
    await click('Purge'); await click('Click again to delete 2 job(s)');
    assert(executing); assert(input.disabled); assert(document.querySelector('select').disabled); assert(button('Cancel').disabled);
    assert.deepEqual(requests[3].params, { daysOld: 8, status: null });
    await reply(3, new Error('server refused purge'), true); assert(!executing); assert(button('Purge').disabled, 'Rejected purge requires a new preview'); assert(errors.includes('server refused purge'));
    await click('Preview'); await unmount(); await reply(4, { dry_run: true, count: 9, cutoff: '2020-01-01' }); assert.equal(closes, 0);
    console.log('Mounted StrictMode purge: preview accepted, edited-filter stale response ignored, rearmed tuple frozen, execution disables filters/cancel, refusal requires re-preview, unmount ignores response.');
    fixture.can = false;
    const { OAuthConnectionList } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/identity/users/sections/OAuthSection.tsx');
    await mount(OAuthConnectionList, { userId: 7 }); await click('Unlink'); await act(async () => confirmation(true)); assert.equal(deleted.length, 1, 'Owner without admin retains unlink');
    await click('Unlink'); fixture.user = { id: 8 }; await act(async () => root.render(renderElement(OAuthConnectionList,{userId:7}))); await act(async () => confirmation(true)); assert.equal(deleted.length,1,'Permission loss refuses pending owner unlink'); await unmount();
    fixture.user = { id: 7 }; await mount(OAuthConnectionList,{userId:7}); await click('Unlink'); await unmount(); await act(async () => confirmation(true)); assert.equal(deleted.length,1,'Unmount invalidates pending confirmation');
    const { PasskeyList } = await server.ssrLoadModule('/packages/portal-mojo/src/account/PasskeyList.tsx');
    await mount(PasskeyList,{userId:7}); await click('Remove'); await act(async () => confirmation(true)); assert.equal(deleted.length,2,'Owner without admin retains passkey removal');
    await click('Remove'); await unmount(); await act(async () => confirmation(true)); assert.equal(deleted.length,2);
    fixture.user = { id: 8 }; await mount(PasskeyList,{userId:7}); assert(button('Remove').closest('[inert]'),'Without live ownership or admin the row actions are inert'); await unmount(); fixture.user = { id: 7 };
    console.log('Mounted credential exceptions: owner without admin, live owner loss, and unmount through nested OAuth/passkey confirmations.');

    fixture.can = true;
    fixture.parentQuery = {data:{id:1,name:'Routing rules',match_by:0,is_active:true,metadata:{}},refetch:async()=>{fixture.parentRefreshes++;return fixture.parentQuery;}};
    fixture.rulesQuery = {data:{count:2,rows:[{id:1,name:'Country',index:0},{id:2,name:'Risk',index:1}]},refetch:async()=>{fixture.ruleRefreshes++;return fixture.rulesQuery;}};
    fixture.parentRefreshes=0; fixture.ruleRefreshes=0;
    fixture.removeRule=async({id})=>{if(id===2)throw new Error('server refused');};
    const { RuleSetDetail } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/rules/RuleSetDetailPage.tsx');
    await mount(RuleSetDetail,{id:1,onClose(){}});
    assert.deepEqual(fixture.ruleScope,{parent:1},'Condition table parent must be fixed, not a clearable filter');
    let action=fixture.ruleActions[0]; let preparation;
    await act(async()=>{preparation=action.prepare(fixture.rulesQuery.data.rows);}); await act(async()=>confirmation(true)); assert.deepEqual(await preparation,[1,2]);
    await assert.rejects(action.runBatch(fixture.rulesQuery.data.rows),/1 removed; 1 refused/); assert.equal(fixture.parentRefreshes,2); assert.equal(fixture.ruleRefreshes,2);
    fixture.parentQuery.error=new Error('refresh refused'); assert.equal(await action.prepare(fixture.rulesQuery.data.rows),null); delete fixture.parentQuery.error;
    await act(async()=>{preparation=action.prepare(fixture.rulesQuery.data.rows);}); fixture.can=false; await act(async()=>root.render(renderElement(RuleSetDetail,{id:1,onClose(){}}))); await act(async()=>confirmation(true)); assert.equal(await preparation,null); await unmount();
    console.log('Mounted Rule condition exception: authoritative prepare, surfaced refresh refusal, partial failure refreshes parent/children, and permission loss through confirmation.');

    // Assistant Memory's current dialogs and live authority use the real client/auth
    // fixtures in verify-admin-assistant-pages.mjs, including the former scope,
    // removal-refusal and confirmation-lifetime exceptions covered here.
    function MenuHost(){const anchor=React.useRef(null);const [open,setOpen]=React.useState(false);return React.createElement('dialog',{open:true},React.createElement('button',{ref:anchor,onClick:()=>setOpen(true)},'Anchor'),React.createElement(ui.Popover,{anchorRef:anchor,open,onClose:()=>setOpen(false)},React.createElement('button',{role:'menuitem'},'Nested operation')));}
    await mount(MenuHost,{}); await click('Anchor'); assert.equal(document.querySelector('[role="menuitem"]').closest('[popover]').parentElement.tagName,'DIALOG','Native popovers must remain within the modal subtree to escape document inertness'); await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5));document.querySelector('[role="menuitem"]').focus();document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));}); assert.equal(document.activeElement.textContent,'Anchor','Escape restores the anchor focus'); await unmount();
    console.log('Mounted native-popover host regression: menu stays in the dialog subtree. Native pointer/focus proof remains browser-owned.');
    const detailSections = [{key:'one',label:'One',render:()=>React.createElement('p',null,'First')},{key:'two',label:'Two',render:()=>React.createElement('p',null,'Second')}];
    await mount(ui.DetailView,{title:'Keyboard fixture',sections:detailSections});
    await act(async()=>document.querySelector('.detail-section-toggle').click());
    const secondSection=[...document.querySelectorAll('.detail-rail button')].find(node=>node.textContent.trim()==='Two');
    await act(async()=>{secondSection.focus();secondSection.click();});
    assert(document.activeElement===document.querySelector('.detail-section-toggle'),'Compact selection must restore focus before hiding the focused rail');
    await unmount(); console.log('Mounted compact navigation: section selection returns focus to the visible toggle.');
    // #12705 file tags: a view-only operator sees chips and Show files, never Add, Keep, Dismiss, Remove, Rename or Delete.
    {
        const { MemoryRouter } = await import('react-router-dom');
        const routed = (Component) => (props) => React.createElement(MemoryRouter, { initialEntries: ['/storage/files'] }, React.createElement(Component, props));
        const { FileTagsSection } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/FileTagEditor.tsx');
        const { FileTagView } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/FileTagsPage.tsx');
        const file = { id: 5101, created: 1, modified: 1, filename: 'a.jpg', file_size: 1, content_type: 'image/jpeg', category: 'image', upload_status: 'completed', is_active: true, is_public: false, group: { id: 1, name: 'Acme' }, tags: [{ id: 7101, name: 'Invoice', state: 'kept' }, { id: 7103, name: 'Q1', state: 'suggested' }] };
        const labels = () => [...document.querySelectorAll('button')].map((node) => node.getAttribute('aria-label') || node.textContent.trim());
        const menu = async () => { await click('More actions'); return [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent.trim()); };
        fixture.can = false;
        await mount(routed(FileTagsSection), { file, onRefresh() {}, onNavigate() {} });
        assert(labels().includes('Show files with Invoice'), 'view-only operators can still jump to files with a tag');
        assert(!labels().some((label) => /^(Keep|Dismiss|Remove) /.test(label)), `view-only operators get no tag controls: ${labels()}`);
        assert(document.body.textContent.includes('Invoice') && document.body.textContent.includes('Q1'), 'the chips render');
        await unmount();
        fixture.can = true;
        await mount(routed(FileTagsSection), { file, onRefresh() {}, onNavigate() {} });
        assert.deepEqual(labels().filter((label) => /^(Keep|Dismiss|Remove) /.test(label)), ['Remove Invoice', 'Keep Q1', 'Dismiss Q1'], 'managers get Remove on kept, Keep and Dismiss on suggested');
        await unmount();
        await mount(routed(FileTagsSection), { file: { ...file, group: null }, onRefresh() {}, onNavigate() {} });
        assert(document.body.textContent.includes('Files with no group cannot be tagged') && !labels().some((label) => /^(Keep|Dismiss|Remove) /.test(label)), 'a file with no group gets no controls');
        await unmount();
        const scope = { group: 1, groupName: 'Acme' };
        fixture.can = false;
        await mount(routed(FileTagView), { id: 7101, scope, onClose() {} });
        assert.deepEqual(await menu(), ['Show files with this tag'], 'view-only tag detail offers only Show files');
        await unmount();
        fixture.can = true; deleted.length = 0;
        await mount(routed(FileTagView), { id: 7101, scope, onClose() {} });
        assert.deepEqual(await menu(), ['Show files with this tag', 'Rename…', 'Delete…']);
        let asked;
        fixture.confirm = (opts) => { asked = opts; return Promise.resolve(false); };
        ui.modal.confirm = fixture.confirm;
        await act(async () => { [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === 'Delete…').click(); });
        await act(async () => { await Promise.resolve(); });
        assert(asked?.danger && asked.message.includes('all 3 files in Acme') && asked.message.includes('cannot be undone'), `delete warns about the whole group and names the count: ${JSON.stringify(asked)}`);
        assert.equal(deleted.length, 0, 'cancelling the confirmation deletes nothing');
        await unmount();
        console.log('Mounted file tags (#12705): view-only operators see chips and Show files only; managers get Keep/Dismiss/Remove and Rename/Delete; delete confirms with group and file count; cancel deletes nothing.');

        // Add tags and Rename: Escape/backdrop (canDismiss) wait for a pending write, then release.
        const { openAddFileTags } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/FileTagEditor.tsx');
        const realOpen = ui.modal.open; let opened;
        ui.modal.open = (render, options = {}) => new Promise((resolve) => { opened = { render, options, resolve }; });
        const Opened = () => opened.render((value) => opened.resolve(value));
        const typeInto = (input, value) => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new window.Event('input', { bubbles: true })); };
        const write = []; fixture.editTags = () => new Promise((resolve, reject) => write.push({ resolve, reject }));
        try {
            void openAddFileTags(file);
            assert.equal(typeof opened.options.canDismiss, 'function', 'Add tags guards native dismissal');
            await mount(routed(Opened), {});
            await act(async () => { typeInto(document.querySelector('input'), 'Brand new'); });
            await act(async () => { document.querySelector('input').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
            assert.equal(opened.options.canDismiss(), true, 'Add tags dismisses freely before a write');
            await click('Add tags');
            assert.equal(write.length, 1, 'Add tags sent one write');
            assert.equal(opened.options.canDismiss(), false, 'Escape/backdrop cannot close Add tags while its write is pending');
            await act(async () => { write[0].reject(new Error('This group already has 1000 tags; it can have at most 1000')); });
            assert(document.body.textContent.includes('at most 1000'), 'the refusal shows in the still-open dialog');
            assert.equal(opened.options.canDismiss(), true, 'a settled write releases dismissal');
            await unmount();
            let renamed; fixture.saveTag = () => new Promise((resolve, reject) => { renamed = { resolve, reject }; });
            await mount(routed(FileTagView), { id: 7101, scope, onClose() {} });
            await menu();
            await act(async () => { [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === 'Rename…').click(); });
            assert.equal(typeof opened.options.canDismiss, 'function', 'Rename guards native dismissal');
            await unmount();
            await mount(routed(Opened), {});
            await act(async () => { typeInto(document.querySelector('input'), 'Bill'); });
            assert.equal(opened.options.canDismiss(), true, 'Rename dismisses freely before a write');
            await act(async () => { document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
            assert(renamed, 'Rename sent its write');
            assert.equal(opened.options.canDismiss(), false, 'Escape/backdrop cannot close Rename while its write is pending');
            await act(async () => { renamed.reject(new Error('This group already has the tag "Bill" (id 9)')); });
            assert(document.body.textContent.includes('already has the tag "Bill"'), 'the refusal shows in the still-open dialog');
            assert.equal(opened.options.canDismiss(), true, 'a settled rename releases dismissal');
            await unmount();
        } finally { ui.modal.open = realOpen; delete fixture.saveTag; }
        console.log('Mounted file tags (#12705): Add tags and Rename block Escape/backdrop dismissal while a write is pending and show its refusal in place.');

        // A tag link, then the Group ID filter: the real params store and FileModel normalizer follow the edited group.
        const { useTableParams } = await server.ssrLoadModule('/packages/portal-mojo/src/client/params.ts');
        const { paramKeyFor } = await server.ssrLoadModule('/packages/portal-mojo/src/ui/FilterBar.tsx');
        const { storageFilesWithTagHref } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/storage-navigation.ts');
        const { FileModel: RealFileModel } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/models.ts');
        const { __fileListGroupScope: fileListGroupScope, __groupScopeOf: groupScopeOf, __canonicalGroupParams: canonicalGroupParams, __useCanonicalGroupUrl: useCanonicalGroupUrl } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/FilesPage.tsx?12705-scope');
        assert.equal(String(canonicalGroupParams(new URLSearchParams('group=1&tags_any=7101'))), 'tags_any=7101&group__exact=1', 'an old group= bookmark becomes the Group ID filter');
        assert.equal(String(canonicalGroupParams(new URLSearchParams('group=1&group__exact=2'))), 'group__exact=2', 'a bare group= beside the filter is dropped, never kept as a second key');
        assert.equal(canonicalGroupParams(new URLSearchParams('group__exact=2&tags_any=7101')), null, 'a URL already on the filter key is left alone');
        assert.equal(String(canonicalGroupParams(new URLSearchParams('tags_any=7101&tags_all__in=1,2&sort=-created'))), 'sort=-created', 'tag filters go when no group is in scope');
        const scopeOf = (query) => groupScopeOf(new URLSearchParams(query));
        assert.equal(String(canonicalGroupParams(new URLSearchParams('group__exact=2&tags_any=7101'), scopeOf('group__exact=1&tags_any=7101'))), 'group__exact=2', 'tag filters go when the Group ID filter alone changed');
        assert.equal(String(canonicalGroupParams(new URLSearchParams('tags_any=7101'), scopeOf('group__exact=1&tags_any=7101'))), '', 'and when it was removed');
        assert.equal(canonicalGroupParams(new URLSearchParams('group__exact=2&tags_any=7101'), scopeOf('group__exact=2&tags_any=7101')), null, 'they stay while the group did not change');
        assert.equal(canonicalGroupParams(new URLSearchParams('group__exact=2&tags_any=7103'), scopeOf('')), null, 'a group and its tags set together from no group are kept');
        assert.equal(canonicalGroupParams(new URLSearchParams('group__exact=2&tags_any=7103'), scopeOf('group__exact=1&tags_any=7101')), null, 'a group and its tags set together from another group are kept');
        const groupKey = paramKeyFor({ key: 'group', label: 'Group ID', type: 'number', lookup: 'exact' });
        let table, search;
        const Probe = () => { table = useTableParams({ sort: '-created' }); search = new URLSearchParams(router.useLocation().search); return null; };
        const router = await import('react-router-dom');
        const href = storageFilesWithTagHref('/storage/tags', 1, 7101);
        const linked = (Component) => () => React.createElement(router.MemoryRouter, { initialEntries: [href] }, React.createElement(Component));
        await mount(linked(Probe), {});
        assert.equal(RealFileModel.normalizeListParams(table.wire).group, '1', 'the tag link scopes the list to its group');
        assert(table.activeFilters.some((filter) => filter.id === groupKey), 'the link\'s group is the Group ID filter, so it shows and can be edited');
        await act(async () => { table.setFilter(groupKey, '2'); });
        assert.equal(RealFileModel.normalizeListParams(table.wire).group, '2', `editing Group ID after a tag link queries the new group: ${search}`);
        assert.equal(fileListGroupScope(search), 2, 'the tag options follow the edited group');
        await act(async () => { table.setFilter(groupKey, null); });
        assert.equal(RealFileModel.normalizeListParams(table.wire).group, undefined, `removing Group ID leaves no group: ${search}`);
        assert.equal(fileListGroupScope(search), null, 'and no tag options');
        await unmount();
        console.log('Mounted file tags (#12705): after a tag link, editing or removing Group ID changes the one group the list and its tag options use.');

        // Old bookmarks: FilesPage's URL hook and the real params store together. A legacy group= or a
        // mixed group=&group__exact= URL must never bring the bare group back after an edit or a removal.
        const PageProbe = () => { useCanonicalGroupUrl(); table = useTableParams({ sort: '-created' }); search = new URLSearchParams(router.useLocation().search); return null; };
        const at = (path) => () => React.createElement(router.MemoryRouter, { initialEntries: [path] }, React.createElement(PageProbe));
        for (const [label, path, first] of [['legacy group=1', '/storage/files?group=1&tags_any=7101', '1'], ['mixed group=1&group__exact=3', '/storage/files?group=1&group__exact=3&tags_any=7101', '3']]) {
            await mount(at(path), {});
            assert.equal(search.get('group'), null, `${label}: the bare group key is gone from the URL: ${search}`);
            assert.equal(search.get('group__exact'), first, `${label}: the group lives under the Group ID filter's key: ${search}`);
            assert.equal(RealFileModel.normalizeListParams(table.wire).group, first, `${label}: the wire uses that group`);
            await act(async () => { table.setFilter(groupKey, '2'); });
            assert.equal(RealFileModel.normalizeListParams(table.wire).group, '2', `${label}: editing Group ID moves the wire: ${search}`);
            assert.equal(fileListGroupScope(search), 2, `${label}: and the tag options`);
            assert.equal(search.get('tags_any'), null, `${label}: the other group's tag filter is cleared: ${search}`);
            await act(async () => { table.setFilter(groupKey, null); });
            assert.equal(RealFileModel.normalizeListParams(table.wire).group, undefined, `${label}: removing Group ID never restores the bookmark's group: ${search}`);
            assert.equal(fileListGroupScope(search), null, `${label}: no tag options either`);
            await unmount();
        }
        console.log('Mounted file tags (#12705): legacy group= and mixed-key URLs become the Group ID filter; edit and remove never fall back to the old group.');

        // The URL hook's own write (Rick 242499): it only renames group= and deletes tag keys. Every
        // other key keeps its value and order, and nothing (sort, page, size) is added.
        const HookOnly = () => { useCanonicalGroupUrl(); search = new URLSearchParams(router.useLocation().search); return null; };
        for (const [label, path, expected] of [
            ['legacy group=', '/storage/files?search=inv&group=1&page=3&tags_any=7101&size=25&upload_status=completed', 'search=inv&page=3&tags_any=7101&size=25&upload_status=completed&group__exact=1'],
            ['no group', '/storage/files?search=inv&tags_all=7101&page=3&tags_any__in=7101%2C7102&is_public=true', 'search=inv&page=3&is_public=true'],
        ]) {
            await mount(() => React.createElement(router.MemoryRouter, { initialEntries: [path] }, React.createElement(HookOnly)), {});
            assert.equal(String(search), expected, `${label}: the hook only renames group= and deletes tag keys: ${search}`);
            await unmount();
        }
        console.log('Mounted file tags (#12705): the URL hook only renames group= and deletes tag keys; no other key is added, changed or moved.');

        // Group and tag set together keep both (Rick 242432): the real file-view tag button while the
        // Files page's URL hook is mounted, from no group (a) and from another group's tag (b), and a
        // restored saved view (c). Only an edit or removal of Group ID clears tags (the loop above).
        const taggedFile = { id: 5102, created: 1, modified: 1, filename: 'b.pdf', file_size: 1, content_type: 'application/pdf', category: 'document', upload_status: 'completed', is_active: true, is_public: false, group: { id: 2, name: 'Beta' }, tags: [{ id: 7103, name: 'Launch', state: 'kept' }] };
        const pageWithTagLink = (path) => () => React.createElement(router.MemoryRouter, { initialEntries: [path] }, React.createElement(PageProbe), React.createElement(FileTagsSection, { file: taggedFile, onRefresh() {}, onNavigate() {} }));
        for (const [label, path] of [['(a) from the ungrouped list', '/storage/files'], ['(b) from group 1 and tag 7101', '/storage/files?group__exact=1&tags_any=7101']]) {
            await mount(pageWithTagLink(path), {});
            await click('Show files with Launch');
            assert.equal(search.get('group__exact'), '2', `${label}: the link's group is in scope: ${search}`);
            assert.equal(search.get('tags_any'), '7103', `${label}: the link's tag is kept: ${search}`);
            const wire = RealFileModel.normalizeListParams(table.wire);
            assert.equal(wire.group, '2', `${label}: the request is scoped to group 2`);
            assert.equal(wire.tags__in, '7103', `${label}: the request sends tags__in=7103: ${JSON.stringify(wire)}`);
            await unmount();
        }
        await mount(at('/storage/files'), {});
        await act(async () => { table.applySaved({ filters: { group__exact: '1', tags_any: '7101' } }); });
        {
            const wire = RealFileModel.normalizeListParams(table.wire);
            assert.equal(wire.group, '1', `(c) a restored view keeps its group: ${search}`);
            assert.equal(wire.tags__in, '7101', `(c) and its tag: ${JSON.stringify(wire)}`);
        }
        await unmount();
        console.log('Mounted file tags (#12705): a tag link from no group or another group, and a restored view, keep the group and its tag.');
    }
    const { CertificateLifecyclePoller } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/dns/CertificateLifecyclePoller.tsx');
    const { CertificateModel } = await server.ssrLoadModule('/packages/portal-mojo/src/admin/dns/models.ts');
    const certKey=CertificateModel.keys.one(999);
    queryClient.setQueryData(certKey,{id:999,domain:1,status:'active',renew_after:Date.now()/1000+86400,not_after:Date.now()/1000+172800,attempts:1});
    function CertificateObserver(){useQuery({queryKey:certKey,queryFn:async()=>null,enabled:false});return null;}
    function CertificateHost({inspect=false}){return React.createElement(React.Fragment,null,React.createElement(CertificateLifecyclePoller,{}),inspect&&React.createElement(CertificateObserver,{}));}
    const renderErrors=[]; const oldConsoleError=console.error; console.error=(...args)=>{renderErrors.push(args.join(' '));};
    try {
        await mount(CertificateHost,{});
        await act(async()=>root.render(renderElement(CertificateHost,{inspect:true})));
        await unmount();
    } finally { console.error=oldConsoleError; }
    assert(!renderErrors.some(message=>message.includes('while rendering a different component')),'Opening a certificate observer must not update its lifecycle poller during render');
    console.log('Mounted certificate lifecycle: opening a cached certificate observer does not schedule a cross-component render update.');
} finally { queryClient.clear(); await server.close(); dom.window.close(); delete globalThis.__modal4156; }
