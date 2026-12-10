// Targeted contract verifier for global Storage Admin (#1298).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { QueryClient } from '@tanstack/react-query';

globalThis.window = {
    addEventListener() {}, removeEventListener() {}, confirm: () => true,
    location: { hash: '', pathname: '/', search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
};

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } });
const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

try {
    const admin = await server.ssrLoadModule('/packages/portal-mojo/src/admin/index.ts');
    const models = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/models.ts');
    const renditions = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/file-renditions.ts');
    const errors = await server.ssrLoadModule('/packages/portal-mojo/src/client/errors.ts');
    const me = await server.ssrLoadModule('/packages/portal-mojo/src/client/me.ts');
    const mock = await server.ssrLoadModule('/packages/portal-mojo/src/client/mock.ts');

    // Registration, route order, dual mount, and exact global audience split.
    assert.deepEqual(models.STORAGE_VIEW_PERMS, ['sys.view_fileman', 'sys.manage_files', 'sys.files']);
    assert.deepEqual(models.STORAGE_MANAGE_PERMS, ['sys.manage_files', 'sys.files']);
    assert.deepEqual(models.BUCKET_MANAGE_PERMS, ['sys.manage_aws', 'sys.files']);
    const section = admin.STORAGE_ADMIN_SECTION;
    assert.equal(section.id, 'storage');
    assert.equal(section.navigationGroup, 'storage');
    assert.deepEqual(section.routes.map((route) => route.path), ['buckets', 'backends', 'files', 'projects', 'tags', 'rendering']);
    // #7729: Media rendering edits Setting rows, so it carries the Settings page's gate and widens the section audience.
    assert.deepEqual(section.routes.map((route) => route.permissions), [models.BUCKET_MANAGE_PERMS, models.STORAGE_VIEW_PERMS, models.STORAGE_VIEW_PERMS, models.STORAGE_VIEW_PERMS, models.STORAGE_VIEW_PERMS, ['sys.manage_settings', 'sys.groups']]);
    assert.deepEqual(section.permissions, ['sys.view_fileman', 'sys.manage_files', 'sys.manage_aws', 'sys.files', 'sys.manage_settings', 'sys.groups']);
    assert(admin.ADMIN_SECTIONS.includes(section));
    assert(!section.routes.some((route) => route.path.includes(':id')));
    assert(admin.adminSectionRoutes([section]).some((route) => route.path === 'storage/files'));
    assert(admin.adminSectionRoutes([section], { mount: '/system' }).some((route) => route.path === 'system/storage/files'));
    const visible = (permissions) => section.routes.filter((route) => me.hasPermission({ id: 1, permissions }, section.permissions, null)
        && me.hasPermission({ id: 1, permissions }, route.permissions, null)).map((route) => route.path);
    assert.deepEqual(visible({ manage_aws: true }), ['buckets']);
    assert.deepEqual(visible({ manage_files: true }), ['backends', 'files', 'projects', 'tags']);
    assert.deepEqual(visible({ files: true }), ['buckets', 'backends', 'files', 'projects', 'tags']);
    assert.deepEqual(visible({ view_fileman: true }), ['backends', 'files', 'projects', 'tags']);
    assert.deepEqual(visible({ manage_settings: true }), ['rendering']);
    assert.deepEqual(visible({ groups: true }), ['rendering']);
    assert.equal(me.hasPermission({ id: 1, permissions: {} }, section.permissions, { permissions: { files: true, manage_aws: true } }), false);

    // Shared error boundary preserves numeric status + semantic code + safe evidence.
    const safeEvidence = { complete: false, mutation_state: 'partial', counts: { deleted_objects: 2 }, failed: { versions: 1 }, remaining: null, failure: { operation: 'create', provider_code: 'AccessDenied', retryable: false }, requested_public: false, configured_public: null, created_new: true };
    const mojoError = new errors.MojoError('incomplete', 409, 's3_operation_incomplete', safeEvidence);
    assert.equal(mojoError.status, 409);
    assert.equal(mojoError.errorCode, 's3_operation_incomplete');
    assert.deepEqual(mojoError.data, safeEvidence);
    const parsedEvidence = models.parseS3Failure(mojoError);
    assert.deepEqual(parsedEvidence.counts, { deleted_objects: 2 });
    assert.deepEqual(parsedEvidence.failed, { versions: 1 });
    assert.equal(parsedEvidence.remaining, null);
    assert.deepEqual(parsedEvidence.failure, safeEvidence.failure);
    assert.equal(parsedEvidence.requested_public, false);
    assert.equal(parsedEvidence.configured_public, null);
    assert.equal(parsedEvidence.created_new, true);

    // Strict bucket parsers distinguish true empty, success, and malformed data.
    assert.deepEqual(models.parseBucketList({ status: true, data: [] }), []);
    assert.throws(() => models.parseBucketList({ status: true, data: null }), /invalid list/);
    assert.deepEqual(models.parseBucketCreate({ id: 'a', name: 'a', created_new: null }), { id: 'a', name: 'a', created_new: null });
    assert.equal(models.parseBucketAccess({ name: 'a', is_public: true, configured_public: true, complete: true, mutation_state: 'complete' }).is_public, true);
    assert.deepEqual(models.parseBucketEmpty({ name: 'a', complete: true, mutation_state: 'complete', deleted_objects: 1, deleted_versions: 2, deleted_markers: 3, aborted_uploads: 4 }).deleted_versions, 2);
    assert.throws(() => models.parseBucketEmpty({ name: 'a', complete: true, mutation_state: 'complete', deleted_objects: null, deleted_versions: 2, deleted_markers: 3, aborted_uploads: 4 }), /deleted_objects/);

    // Manager graph and sanitizer: forced graph + recursive secret canary absence.
    assert.deepEqual(models.FileManagerModel.normalizeListParams({ graph: 'raw', evil: 1, is_public: true }), { graph: 'list', is_public: true, sort: '-created' });
    const canary = 'raw-storage-secret-canary';
    const sanitized = models.sanitizeFileManagerRow({ id: 1, created: 1, name: 'Safe', use: 'x', backend_type: 's3', backend_url: 's3://safe', is_active: true, is_default: false, is_public: false, aws_key: canary, aws_secret: canary, secrets: { nested: canary }, group: { id: 1, name: 'G', secret: canary } });
    assert(!JSON.stringify(sanitized).includes(canary));
    assert.deepEqual(models.scrubFileManagerChanges({ aws_key: '', aws_secret: ' ', aws_key_masked: 'x', name: 'A' }), { name: 'A' });
    // CDN delivery (django-mojo #8250): the cdn object projects positively; a report's findings are typed.
    assert.deepEqual(sanitized.cdn, { enabled: false }, 'no cdn field reads as not enabled');
    const cdnRow = models.sanitizeFileManagerRow({ id: 2, created: 1, name: 'C', use: 'x', backend_type: 's3', backend_url: 's3://b', is_active: true, is_default: false, is_public: true,
        cdn: { enabled: true, url: 'https://d1.cloudfront.net', bucket: 'b', distribution_id: 'E1', source: 'provisioned', status: 'deployed', signed: false, signing_key_id: 'K1', private_key_pem: canary, mojo_secrets: canary } });
    assert.deepEqual(cdnRow.cdn, { enabled: true, url: 'https://d1.cloudfront.net', bucket: 'b', distribution_id: 'E1', source: 'provisioned', status: 'deployed', signed: false, signing_key_id: 'K1' });
    assert(!JSON.stringify(cdnRow).includes(canary), 'nothing outside the named cdn keys reaches the row');
    assert.deepEqual(models.projectCdn({ enabled: 'yes' }), { enabled: false }, 'enabled must be boolean true');
    assert.deepEqual(models.cdnFindings({ items: [{ step: 'kms', status: 'MANUAL', code: 'kms.aws_managed', message: 'm', remedy: 'r' }, 7] }),
        [{ step: 'kms', status: 'MANUAL', code: 'kms.aws_managed', message: 'm', remedy: 'r' }]);
    assert.deepEqual(models.cdnFindings({}), []);
    const queryClient = new QueryClient();
    queryClient.setQueryData(models.FileManagerModel.keys.one(1), sanitized);
    assert(!JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state.data)).includes(canary));
    assert(!JSON.stringify(queryClient.getMutationCache().getAll()).includes(canary));
    assert.deepEqual(models.SUPPORTED_FILE_MANAGER_BACKENDS.map((option) => option.value), ['file', 's3']);
    assert.deepEqual(models.FileManagerUploadPolicyModel.normalizeListParams({ graph: 'raw', group__isnull: true, user__isnull: true, size: 999, evil: canary }), {
        graph: 'upload_policy', group__isnull: true, user__isnull: true, size: 50,
        sort: 'name', start: 0, is_active: true,
    });
    const uploadPolicy = models.sanitizeFileManagerUploadPolicyRow({ id: 9, name: 'Safe upload', use: 'files', is_active: true, max_file_size: 0, allowed_extensions: ['pdf'], allowed_mime_types: ['application/pdf'], supports_direct_upload: false, backend_url: canary, group: { secret: canary } });
    assert.deepEqual(Object.keys(uploadPolicy).sort(), ['allowed_extensions', 'allowed_mime_types', 'id', 'is_active', 'max_file_size', 'name', 'supports_direct_upload', 'use']);
    assert(!JSON.stringify(uploadPolicy).includes(canary));

    // Capability URL refusal and export projections.
    for (const value of ['/safe/path', 'https://example.test/a', 'http://example.test/a']) assert.equal(models.isSafeCapabilityUrl(value), true, value);
    for (const value of ['//example.test/a', 'https://user:pass@example.test/a', 'javascript:alert(1)', 'data:text/plain,x', 'relative-no-slash', ' https://example.test']) assert.equal(models.isSafeCapabilityUrl(value), false, value);
    assert.equal(models.FileModel.normalizeListParams({ graph: 'upload', upload_token: canary, category: 'image' }).graph, 'list');

    // Full rendition signatures and finite decision/controller matrix.
    const baseRendition = { id: 1, role: 'thumbnail', upload_status: 'rendering', modified: 1, width: 100, height: 100, file_size: 10 };
    assert.notEqual(renditions.renditionSignature(baseRendition), renditions.renditionSignature({ ...baseRendition, modified: 2 }));
    assert.deepEqual(renditions.normalizeRenditionRoles([' a ', 'a', '', 'b']), ['a', 'b']);
    assert.equal(renditions.normalizeRenditionRoles(Array.from({ length: 25 }, (_, index) => `r${index}`)).length, 20);
    const beforeFile = { upload_status: 'completed', renditions: { thumbnail: baseRendition } };
    const before = renditions.renditionTargetSignature(beforeFile, ['thumbnail']);
    assert.deepEqual(renditions.decideRenditionPoll({ expectedFileId: 1, currentFileId: 2, open: true, attempt: 1, beforeSignature: before, targetRoles: ['thumbnail'], file: beforeFile }), { done: true, reason: 'file-changed' });
    assert.equal(renditions.decideRenditionPoll({ expectedFileId: 1, currentFileId: 1, open: true, attempt: 12, beforeSignature: before, targetRoles: ['thumbnail'], file: beforeFile }).reason, 'timeout');
    assert.equal(renditions.decideRenditionPoll({ expectedFileId: 1, currentFileId: 1, open: true, attempt: 1, beforeSignature: before, targetRoles: ['thumbnail'], file: { upload_status: 'failed', renditions: {} } }).reason, 'failed');
    const unrelatedChange = { upload_status: 'completed', renditions: { thumbnail: baseRendition, preview: { ...baseRendition, id: 2, role: 'preview', modified: 99 } } };
    assert.equal(renditions.decideRenditionPoll({ expectedFileId: 1, currentFileId: 1, open: true, attempt: 1, beforeSignature: before, targetRoles: ['thumbnail'], file: unrelatedChange }).done, false);
    assert.equal(renditions.decideRenditionPoll({ expectedFileId: 1, currentFileId: 1, open: true, attempt: 1, beforeSignature: before, targetRoles: ['thumbnail'], file: { upload_status: 'completed', renditions: { thumbnail: { ...baseRendition, modified: 2 } } } }).reason, 'changed');
    let fetches = 0;
    const converged = await renditions.pollRenditionConvergence({ fileId: 1, beforeSignature: before, targetRoles: ['thumbnail'], isCurrent: () => true, wait: async () => {}, fetch: async () => ({ id: 1, upload_status: 'completed', renditions: { thumbnail: { ...baseRendition, modified: ++fetches + 1 } } }) });
    assert.equal(converged, 'changed');
    assert(fetches <= 12);

    const login = async (email) => {
        const response = await mock.mockFetch('/api/login', { method: 'POST', body: { username: email, password: 'mojo' } });
        return { Authorization: `Bearer ${response.data.access_token}` };
    };
    const viewer = await login('storage.viewer@nativemojo.com');
    const manager = await login('storage.manager@nativemojo.com');
    const bucketManager = await login('bucket.manager@nativemojo.com');
    const member = await login('storage.member@nativemojo.com');
    const superuser = await login('dns.platform@nativemojo.com');
    assert.equal((await mock.mockFetch('/api/fileman/file', { headers: viewer })).status, true);
    assert.equal((await mock.mockFetch('/api/fileman/file/5101', { method: 'POST', headers: viewer, body: { is_public: true } })).error_code, 403);
    assert.equal((await mock.mockFetch('/api/aws/s3/bucket', { headers: manager })).error_code, 403);
    assert.equal((await mock.mockFetch('/api/fileman/manager', { headers: bucketManager })).error_code, 403);
    assert.equal((await mock.mockFetch('/api/fileman/file', { headers: member })).error_code, 403);
    const systemPolicies = await mock.mockFetch('/api/fileman/manager', { headers: manager, params: { graph: 'upload_policy', is_active: true, group__isnull: true, user__isnull: true, start: 0, size: 50, sort: 'name' } });
    assert.equal(systemPolicies.graph, 'upload_policy');
    assert(systemPolicies.data.some((row) => row.id === 4104 && row.supports_direct_upload === false), 'local API targets remain eligible');
    assert(!systemPolicies.data.some((row) => row.id === 4102 || row.id === 4105), 'user-owned managers are excluded from system choices');
    assert.deepEqual(Object.keys(systemPolicies.data[0]).sort(), ['allowed_extensions', 'allowed_mime_types', 'id', 'is_active', 'max_file_size', 'name', 'supports_direct_upload', 'use']);
    const groupPolicies = await mock.mockFetch('/api/fileman/manager', { headers: manager, params: { graph: 'upload_policy', is_active: true, group: 1, user__isnull: true, start: 0, size: 50, sort: 'name' } });
    assert.deepEqual(groupPolicies.data.map((row) => row.id), [4101]);
    mock.clearMockUploadObservations();
    const resolvedFingerprintBody = { filename: 'resolved.txt', content_type: 'text/plain', file_size: 1, file_manager: 4104, idempotency_key: 'admin-resolved-fingerprint' };
    const resolvedFirst = await mock.mockFetch('/api/fileman/upload/initiate', { method: 'POST', headers: manager, body: resolvedFingerprintBody });
    const resolvedReplay = await mock.mockFetch('/api/fileman/upload/initiate', { method: 'POST', headers: manager, body: { ...resolvedFingerprintBody, use: 'uploads' } });
    assert.equal(resolvedReplay.data.id, resolvedFirst.data.id, 'fingerprint uses resolved manager use/group, not omitted selectors');
    mock.clearMockUploadObservations();
    const resolvedAfterReset = await mock.mockFetch('/api/fileman/upload/initiate', { method: 'POST', headers: manager, body: resolvedFingerprintBody });
    assert.notEqual(resolvedAfterReset.data.id, resolvedFirst.data.id, 'mock reset clears idempotency attempts');
    const adminUserOwned = await mock.mockFetch('/api/fileman/upload/initiate', { method: 'POST', headers: manager, body: { filename: 'admin.png', content_type: 'image/png', file_size: 1, file_manager: 4102, use: 'media', idempotency_key: 'admin-user-owned-manager' } });
    assert.equal(adminUserOwned.status, true, 'global storage admins may explicitly use active user-owned managers');

    const inventory = await mock.mockFetch('/api/aws/s3/bucket', { headers: bucketManager });
    assert.equal(inventory.status, true);
    assert.equal(inventory.count, inventory.data.length);
    assert.deepEqual(Object.keys(inventory.data[0]).sort(), ['created', 'id', 'name']);
    const unavailable = await mock.mockFetch('/api/aws/s3/bucket', { headers: bucketManager, params: { __mock_error: 'work_limit' } });
    assert.equal(unavailable.code, 503);
    assert.equal(unavailable.error_code, 'work_limit');
    const created = await mock.mockFetch('/api/aws/s3/bucket/verifier-private', { method: 'POST', headers: bucketManager, body: {} });
    assert.equal(created.data.created_new, true);
    assert.equal((await mock.mockFetch('/api/aws/s3/bucket/verifier-private', { method: 'POST', headers: bucketManager, body: {} })).data.created_new, false);
    const access = await mock.mockFetch('/api/aws/s3/bucket/verifier-private', { method: 'POST', headers: bucketManager, body: { set_public: true } });
    assert.deepEqual({ is_public: access.data.is_public, complete: access.data.complete, state: access.data.mutation_state }, { is_public: true, complete: true, state: 'complete' });
    const wrongEmpty = await mock.mockFetch('/api/aws/s3/bucket/verifier-private', { method: 'POST', headers: bucketManager, body: { empty: { confirm_name: 'wrong' } } });
    assert.equal(wrongEmpty.code, 400);
    const emptied = await mock.mockFetch('/api/aws/s3/bucket/verifier-private', { method: 'POST', headers: bucketManager, body: { empty: { confirm_name: 'verifier-private' } } });
    assert.equal(emptied.data.complete, true);
    assert.deepEqual(['deleted_objects', 'deleted_versions', 'deleted_markers', 'aborted_uploads'].map((key) => typeof emptied.data[key]), ['number', 'number', 'number', 'number']);
    assert.equal((await mock.mockFetch('/api/aws/s3/bucket/verifier-private', { method: 'DELETE', headers: bucketManager })).code, 405);
    const partial = await mock.mockFetch('/api/aws/s3/bucket/mojo-partial-demo', { method: 'POST', headers: bucketManager, body: { empty: { confirm_name: 'mojo-partial-demo' } } });
    assert.equal(partial.error_code, 's3_operation_incomplete');
    assert.equal(partial.data.mutation_state, 'partial');
    const incompleteCreate = await mock.mockFetch('/api/aws/s3/bucket/mojo-create-incomplete-demo', { method: 'POST', headers: bucketManager, body: {} });
    assert.equal(incompleteCreate.error_code, 's3_operation_incomplete');
    assert.equal(incompleteCreate.data.created_new, true);
    assert.equal(incompleteCreate.data.requested_public, false);
    assert.equal(incompleteCreate.data.configured_public, null);

    const managerCountBeforeDeniedCreate = (await mock.mockFetch('/api/fileman/manager', { headers: manager })).count;
    const deniedSystemCreate = await mock.mockFetch('/api/fileman/manager', { method: 'POST', headers: manager, body: { name: 'Unauthorized system backend', backend_type: 'file', backend_url: '/tmp/nope' } });
    assert.equal(deniedSystemCreate.error_code, 403);
    assert.equal((await mock.mockFetch('/api/fileman/manager', { headers: manager })).count, managerCountBeforeDeniedCreate);
    const scopedCreate = await mock.mockFetch('/api/fileman/manager', { method: 'POST', headers: manager, body: { name: 'Scoped backend', backend_type: 'file', backend_url: '/srv/scoped', group: 1 } });
    assert.equal(scopedCreate.data.group.id, 1);
    const systemCreate = await mock.mockFetch('/api/fileman/manager', { method: 'POST', headers: superuser, body: { name: 'System backend', backend_type: 'file', backend_url: '/srv/system' } });
    assert.equal(systemCreate.data.group, null);
    assert.equal(systemCreate.data.user, null);
    const credentialWrite = await mock.mockFetch('/api/fileman/manager/4101', { method: 'POST', headers: manager, body: { aws_key: canary, aws_secret: canary } });
    assert.equal(credentialWrite.status, true);
    assert(!JSON.stringify(credentialWrite).includes(canary));
    assert.deepEqual(Object.keys(credentialWrite.data).filter((key) => /secret|key/.test(key)).sort(), ['aws_key_masked', 'aws_secret_masked']);
    const moved = await mock.mockFetch('/api/fileman/file/5101', { method: 'POST', headers: manager, body: { group: 2 } });
    assert.equal(moved.data.group.id, 2);
    const shared = await mock.mockFetch('/api/fileman/file/5101', { method: 'POST', headers: manager, body: { share: { expire_days: 7, track_clicks: true, note: 'verify' } } });
    assert.equal(shared.status, true);
    const visibleShares = await mock.mockFetch('/api/shortlink/link', { headers: manager, params: { graph: 'default', source: 'fileman-share', file: 5101 } });
    assert.equal(visibleShares.count, 1);
    assert.equal((await mock.mockFetch(`/api/shortlink/link/${visibleShares.data[0].id}`, { method: 'POST', headers: manager, body: { is_active: false } })).data.is_active, false);
    const initialPending = await mock.mockFetch('/api/fileman/file/5106', { headers: manager });
    assert.deepEqual(initialPending.data.renditions, {});
    const initialArrived = await mock.mockFetch('/api/fileman/file/5106', { headers: manager });
    assert.deepEqual(Object.keys(initialArrived.data.renditions).sort(), ['preview', 'thumbnail']);
    const previewModified = initialArrived.data.renditions.preview.modified;
    const regenerated = await mock.mockFetch('/api/fileman/file/5106', { method: 'POST', headers: manager, body: { regenerate_renditions: ['preview', 'preview'] } });
    assert.deepEqual(regenerated.data.roles, ['preview']);
    assert.equal((await mock.mockFetch('/api/fileman/file/5106', { headers: manager })).data.renditions.preview.modified, previewModified);
    assert((await mock.mockFetch('/api/fileman/file/5106', { headers: manager })).data.renditions.preview.modified > previewModified);
    await mock.mockFetch('/api/fileman/file/5107', { method: 'POST', headers: manager, body: { regenerate_renditions: ['preview'] } });
    assert.equal((await mock.mockFetch('/api/fileman/file/5107', { headers: manager })).data.upload_status, 'completed');
    assert.equal((await mock.mockFetch('/api/fileman/file/5107', { headers: manager })).data.upload_status, 'failed');
    await mock.mockFetch('/api/fileman/file/5108', { method: 'POST', headers: manager, body: { regenerate_renditions: ['preview'] } });
    await mock.mockFetch('/api/fileman/file/5108', { headers: manager });
    assert.equal((await mock.mockFetch('/api/fileman/file/5108', { headers: manager })).data.upload_status, 'expired');

    // ── File tags (django-mojo #12676) ─────────────────────────────────
    // Sanitizer: absent tags = no server support; bad entries dropped; unknown state warns once.
    const fileBase = { id: 1, created: 1, modified: 1, filename: 'a', content_type: 'text/plain', upload_status: 'completed' };
    assert.equal(models.sanitizeFileRow(fileBase).tags, null, 'no tags key means the server has no tags');
    assert.deepEqual(models.sanitizeFileRow({ ...fileBase, tags: [] }).tags, []);
    const warnings = []; const realWarn = console.warn; console.warn = (...args) => warnings.push(args.join(' '));
    try {
        const tagged = models.sanitizeFileRow({ ...fileBase, tags: [
            { id: 12, name: 'Invoice', state: 'kept', secret: canary }, { id: 0, name: 'bad id', state: 'kept' }, { id: '7', name: 'string id', state: 'kept' },
            { id: 13, name: 'x'.repeat(80), state: 'suggested' }, { id: 14, name: 'Odd', state: 'archived' }, { id: 15, name: 'Odd2', state: 'removed' }, null, 'nope',
        ] }).tags;
        assert.deepEqual(tagged.map((tag) => [tag.id, tag.state]), [[12, 'kept'], [13, 'suggested'], [14, 'suggested'], [15, 'suggested']], 'bad entries are dropped, unknown states become suggested');
        assert.equal(tagged[1].name.length, 64, 'names are cut to 64');
        assert(!JSON.stringify(tagged).includes(canary), 'only id, name and state reach the row');
        assert.equal(warnings.filter((line) => line.includes('unknown tag state')).length, 1, 'an unknown state warns once');
    } finally { console.warn = realWarn; }
    assert.deepEqual(models.sanitizeFileTagRow({ id: 3, name: 'Q1', created: 1, modified: 2, file_count: 4, group: 9 }), { id: 3, name: 'Q1', created: models.sanitizeFileTagRow({ created: 1 }).created, modified: models.sanitizeFileTagRow({ modified: 2 }).modified, file_count: 4 });

    // List params: portal keys to the server's; raw tags dropped; ten ids at most; group__exact to group.
    const listOf = (params) => models.FileModel.normalizeListParams(params);
    assert.equal(listOf({ tags_all: '12' }).tags, '12');
    assert.equal(listOf({ tags_all__in: '12,31' }).tags, '12,31');
    assert.equal(listOf({ tags_any: '12' }).tags__in, '12');
    assert.equal(listOf({ tags_any__in: '12,31' }).tags__in, '12,31');
    assert.equal(listOf({ tags_any__in: '12,31' }).tags, undefined);
    assert.deepEqual(Object.keys(listOf({ tags: '5', tags__in: '6' })).filter((key) => key.startsWith('tags')), [], 'raw server tag keys in a URL are dropped');
    assert(!Object.keys(listOf({ tags_all: '1' })).some((key) => key.startsWith('tags_')), 'portal-only keys never reach the wire');
    const both = listOf({ tags_all: '1', tags_any__in: '2,3' });
    assert.deepEqual([both.tags, both.tags__in], ['1', '2,3'], 'both filters are both sent: the server refuses, nothing merges silently');
    const capWarnings = []; console.warn = (...args) => capWarnings.push(args.join(' '));
    try { assert.equal(listOf({ tags_any__in: '1,2,3,4,5,6,7,8,9,10,11,12' }).tags__in, '1,2,3,4,5,6,7,8,9,10'); }
    finally { console.warn = realWarn; }
    assert.equal(capWarnings.length, 1, 'cutting ids to ten warns');
    assert.deepEqual([listOf({ group__exact: '4' }).group, listOf({ group__exact: '4' }).group__exact], ['4', undefined]);
    assert.equal(listOf({ group: '1', group__exact: '2' }).group, '2', 'the Group ID filter wins over a bare group= in the URL');
    const navigation = await server.ssrLoadModule('/packages/portal-mojo/src/admin/storage/storage-navigation.ts');
    assert.equal(navigation.storageFilesWithTagHref('/system/storage/tags', 1, 7101), '/system/storage/files?group__exact=1&tags_any=7101', 'a tag link writes the Group ID filter\'s own key');
    assert.deepEqual(models.FileTagModel.normalizeListParams({ group: 4, size: 1000, sort: 'file_count', evil: 1 }), { graph: 'list', group: 4, size: 1000 }, 'no unsupported sort; server default is by name');
    assert.equal(models.FileTagModel.normalizeListParams({ sort: '-created' }).sort, '-created');

    // Mock contract: payload, edit_tags, refusals with tags.md's texts, filters, search, tag routes.
    const tagFile = async (id, headers = manager) => (await mock.mockFetch(`/api/fileman/file/${id}`, { headers })).data;
    const editTags = (id, edit, headers = manager) => mock.mockFetch(`/api/fileman/file/${id}`, { method: 'POST', headers, body: { edit_tags: edit } });
    assert.deepEqual((await tagFile(5102)).tags, [{ id: 7102, name: 'Launch', state: 'kept' }]);
    assert.deepEqual((await tagFile(5104)).tags, [], 'a file without links carries an empty list');
    const added = await editTags(5102, { add: ['  invoice ', 'Brand   new'] });
    assert.deepEqual(added.data.tags.map((tag) => [tag.name, tag.state]), [['Brand new', 'kept'], ['Invoice', 'kept'], ['Launch', 'kept']], 'existing name reused case-blind; new name cleaned and made; ordered by name');
    const brandNew = added.data.tags.find((tag) => tag.name === 'Brand new').id;
    assert.deepEqual((await editTags(5102, { remove: [brandNew] })).data.tags.map((tag) => tag.name), ['Invoice', 'Launch']);
    assert.deepEqual((await editTags(5102, { add: ['BRAND NEW'] })).data.tags.map((tag) => tag.name), ['Brand new', 'Invoice', 'Launch'], 're-adding a removed tag restores it');
    const sugg = await tagFile(5103);
    assert.deepEqual(sugg.tags, [{ id: 7201, name: 'Field notes', state: 'suggested' }]);
    assert.equal((await editTags(5103, { keep: [7201] })).data.tags[0].state, 'kept');
    assert.equal((await editTags(5103, { keep: [999999], remove: [888888] })).status, true, 'keep/remove of a tag not carried is ignored');
    const refusals = [
        [{ tags: ['x'] }, 400, 'edit_tags does not take: tags'],
        [{ remove: ['9'] }, 400, 'edit_tags.remove must be a list of tag ids'],
        [{ add: [5] }, 400, 'edit_tags.add must be a list of tag names'],
        [['x'], 400, 'edit_tags must be an object, for example {"add": ["Invoice"], "remove": [9]}'],
        [{ keep: [7102], remove: [7102] }, 400, 'Tag 7102 is named in more than one list'],
        [{ add: ['Launch'], remove: [7102] }, 400, 'Tag "Launch" (id 7102) is named in more than one list'],
        [{ add_ids: [7201] }, 400, 'Unknown tag'],
        [{ add: ['a,b'] }, 400, 'A tag name cannot contain a comma'],
        [{ add: ['x'.repeat(65)] }, 400, 'A tag name can be at most 64 characters'],
        [{ add: ['   '] }, 400, 'A tag name cannot be empty'],
        [{ add: ['line\nbreak'] }, 400, 'A tag name cannot contain a line break or a control character'],
        [{ add: Array.from({ length: 31 }, (_, index) => `cap-${index}`) }, 400, 'A file can have at most 32 tags'],
    ];
    for (const [edit, code, error] of refusals) {
        const before = JSON.stringify((await tagFile(5102)).tags);
        const refused = await editTags(5102, edit);
        assert.deepEqual([refused.status, refused.code, refused.error], [false, code, error], JSON.stringify(edit));
        assert.equal(JSON.stringify((await tagFile(5102)).tags), before, `nothing changes on refusal: ${JSON.stringify(edit)}`);
    }
    assert.equal((await editTags(5104, { add: ['x'] })).error, 'This file has no group, so it cannot be tagged');
    const viewerEdit = await editTags(5102, { remove: [7102] }, viewer);
    assert.equal(viewerEdit.error_code, 403, 'a view-only operator cannot change tags');
    mock.armMockTagFault('tags-group-drift');
    const drift = await editTags(5102, { remove: [7102] });
    assert.deepEqual([drift.code, drift.error], [409, 'This file moved to another group while you were editing its tags. Reload it and try again.']);
    assert((await tagFile(5102)).tags.some((tag) => tag.id === 7102), 'the 409 changes nothing');
    assert.equal((await editTags(5102, { remove: [7102] })).status, true, 'the fault is one-shot');
    await editTags(5102, { add: ['Launch'] });

    const listFiles = async (params) => mock.mockFetch('/api/fileman/file', { headers: manager, params: { size: 100, ...params } });
    const ids = (result) => result.data.map((row) => row.id).sort();
    assert.deepEqual(ids(await listFiles({ tags: '7102,7101' })), [5102], 'tags= needs every tag');
    assert.deepEqual(ids(await listFiles({ tags__in: '7102,7201' })), [5102, 5103], 'tags__in= needs any');
    assert.equal((await listFiles({ tags: '7102', tags__in: '7101' })).error, 'Use tags (files with every tag) or tags__in (files with any), not both');
    assert.equal((await listFiles({ tags__in: '1,2,3,4,5,6,7,8,9,10,11' })).error, 'tags__in takes at most 10 tag ids');
    assert.equal((await listFiles({ tags: 'abc' })).error, 'tags takes tag ids, for example tags=3,5');
    assert(ids(await listFiles({ search: 'field notes' })).includes(5103), 'search matches a tag name');

    const tagList = await mock.mockFetch('/api/fileman/tag', { headers: viewer, params: { group: 1, graph: 'list', size: 1000 } });
    assert.deepEqual(tagList.data.map((tag) => tag.name), ['Brand new', 'Invoice', 'Launch', 'Q1'], 'no sort lists by name');
    assert.deepEqual(Object.keys(tagList.data[0]).sort(), ['created', 'file_count', 'id', 'modified', 'name']);
    assert.equal(tagList.data.find((tag) => tag.name === 'Launch').file_count, 1, 'counts live links on the group\'s files only (5101 moved to group 2 above)');
    assert.equal((await mock.mockFetch('/api/fileman/tag', { method: 'POST', headers: viewer, body: { group: 1, name: 'Nope' } })).error_code, 403);
    assert.equal((await mock.mockFetch('/api/fileman/tag/7103', { method: 'DELETE', headers: viewer })).error_code, 403);
    assert.equal((await mock.mockFetch('/api/fileman/tag/7103', { method: 'POST', headers: manager, body: { name: 'launch' } })).error, 'This group already has the tag "Launch" (id 7102)');
    assert.equal((await mock.mockFetch('/api/fileman/tag/7103', { method: 'POST', headers: manager, body: { name: 'q1' } })).data.name, 'q1', 'a case-only rename is allowed');
    assert.equal((await mock.mockFetch('/api/fileman/tag', { method: 'POST', headers: manager, body: { group: 1, name: 'INVOICE' } })).error, 'This group already has the tag "Invoice" (id 7101)');
    const strasse = await mock.mockFetch('/api/fileman/tag', { method: 'POST', headers: manager, body: { group: 1, name: 'Straße' } });
    assert.equal((await mock.mockFetch('/api/fileman/tag', { method: 'POST', headers: manager, body: { group: 1, name: 'STRASSE' } })).error, `This group already has the tag "Straße" (id ${strasse.data.id})`, 'names are keyed by casefold, as on the server: ß and SS are one tag');
    assert.deepEqual((await editTags(5102, { add: ['STRASSE'] })).data.tags.filter((tag) => tag.id === strasse.data.id).map((tag) => tag.name), ['Straße'], 'adding STRASSE by name reuses the Straße tag');
    assert.equal((await mock.mockFetch(`/api/fileman/tag/${strasse.data.id}`, { method: 'DELETE', headers: manager })).status, true);
    assert.deepEqual((await editTags(5105, { add_ids: [7103] })).data.tags.map((tag) => tag.id), [7103], 'add_ids attaches an existing group tag');
    assert.equal((await mock.mockFetch('/api/fileman/tag/7103', { method: 'DELETE', headers: manager })).status, true);
    assert.deepEqual((await tagFile(5105)).tags, [], 'deleting a tag takes it off every file');
    await mock.mockFetch('/api/fileman/file/5103', { method: 'POST', headers: manager, body: { group: 1 } });
    assert.deepEqual((await tagFile(5103)).tags, [], 'moving a file to another group drops its tags');

    // editFileTags through the real client and mock transport: refetch on success and on refusal;
    // a failed refetch keeps the primary error with the refresh failure attached.
    {
        const client = await server.ssrLoadModule('/packages/portal-mojo/src/client/client.ts');
        let requests = 0; let failAfter = Infinity;
        client.installAuthHooks({ async preRequest() { requests += 1; }, authHeader: () => requests > failAfter ? 'Bearer expired' : manager.Authorization });
        try {
            const qc = new QueryClient();
            const row = await models.editFileTags(qc, 5105, { add: ['Q1'], keep: [], remove: [] });
            assert.deepEqual(row.tags.map((tag) => [tag.name, tag.state]), [['Q1', 'kept']], 'the edit answers with the refetched file');
            assert.deepEqual(qc.getQueryData(models.FileModel.keys.one(5105)).tags, row.tags, 'the refetched file replaces the cache entry');
            mock.armMockTagFault('tags-group-drift');
            qc.setQueryData(models.FileModel.keys.one(5105), { ...row, tags: [] });
            await assert.rejects(models.editFileTags(qc, 5105, { remove: [7102] }), (error) => error.status === 409 && /moved to another group/.test(error.message));
            assert.deepEqual(qc.getQueryData(models.FileModel.keys.one(5105)).tags, row.tags, 'a refusal still refetches the file');
            requests = 0; failAfter = 1;
            await assert.rejects(models.editFileTags(qc, 5105, { keep: [7102], remove: [7102] }), (error) => error.message === 'Tag 7102 is named in more than one list' && models.storageRefreshFailure(error) !== undefined, 'the primary refusal wins; the refresh failure rides along');
            failAfter = Infinity;
            await assert.rejects(models.editFileTags(qc, 5105, { add: [], keep: [] }), /Nothing to change/);
        } finally { client.installAuthHooks(null); }
        const source = stripComments(await read('packages/portal-mojo/src/admin/storage/models.ts'));
        assert.match(source, /body: \{ edit_tags: body \}/, 'edit_tags travels alone in its body');
    }

    // Mock refusal texts equal django-mojo's tags.md (#12676), so the two cannot drift silently.
    const tagsDoc = await read('packages/portal-mojo/docs/admin-storage.md');
    for (const text of ['This file has no group, so it cannot be tagged', 'This file moved to another group while you were editing its tags. Reload it and try again.', 'A file can have at most 32 tags', "You can add this group's existing tags, but not make new ones", "You do not have permission to change this file's tags", 'Unknown tag']) {
        assert(tagsDoc.includes(text), `docs/admin-storage.md quotes the server's text: ${text}`);
    }
    const tagSources = stripComments(await Promise.all(['FileTagEditor.tsx', 'FileTagsPage.tsx', 'FilesPage.tsx', 'FileView.tsx'].map((name) => read(`packages/portal-mojo/src/admin/storage/${name}`))).then((parts) => parts.join('\n')));
    assert.match(tagSources, /file\.tags != null/, 'no tag section or menu without server tag support');
    assert.match(tagSources, /This server does not support file tags/);
    assert.match(tagSources, /danger: true, title: `Delete tag/);

    // Source-level upload gates and the imperative secret/capability boundary.
    const storageSources = stripComments(await Promise.all([
        'BucketsPage.tsx', 'BucketDetail.tsx', 'BackendsPage.tsx', 'FileManagerDetail.tsx',
        'FilesPage.tsx', 'FileUploadSurface.tsx', 'FileView.tsx', 'FilePreview.tsx', 'storage-dialogs.tsx', 'models.ts',
    ].map((name) => read(`packages/portal-mojo/src/admin/storage/${name}`))).then((parts) => parts.join('\n')));
    assert.match(storageSources, /addLabel="Add File"/);
    assert.match(storageSources, /useFileDrop/);
    assert.match(storageSources, /FileManagerUploadPolicyModel/);
    assert.match(storageSources, /group__isnull/);
    assert.match(storageSources, /user__isnull/);
    assert.match(storageSources, /closeModal\.current\?\.\(\)/);
    assert.match(storageSources, /cancelDestinationQueries\(\)/);
    assert.match(storageSources, /cancelQueries/);
    assert.match(storageSources, /queue\.cancelAll\(\)/);
    assert.match(storageSources, /files\.slice\(remaining\)\.forEach/);
    assert.match(storageSources, /was not added because the upload queue can hold/);
    assert.match(storageSources, /Current filters may hide newly uploaded files/);
    const uploadSurfaceSource = stripComments(await read('packages/portal-mojo/src/admin/storage/FileUploadSurface.tsx'));
    assert(!uploadSurfaceSource.includes('setTimeout('), 'Admin upload progress and reconciliation use no timers');
    assert(!uploadSurfaceSource.includes('setQueryData'), 'upload targets and completion payloads never enter Query cache');
    assert(!/mojoDelete\([^\n]*FileManager/.test(storageSources));
    assert(!/mojoDelete\([^\n]*bucket/i.test(storageSources));
    assert.match(storageSources, /withFreshAuth\(request\)/);
    assert.match(storageSources, /createFileShare/);
    assert.match(storageSources, /StableMediaPreview/);
    assert.match(storageSources, /storageRefreshFailure/);
    assert.match(storageSources, /finally\s*\{/);
    assert.match(storageSources, /refetchQueries/);
    assert.match(storageSources, /removeQueries/);
    assert.match(storageSources, /evidence\.failed/);
    assert.match(storageSources, /evidence\.remaining/);
    assert.match(storageSources, /evidence\.failure/);
    assert.match(storageSources, /evidence\.requested_public/);
    assert.match(storageSources, /evidence\.configured_public/);
    const managerDetailSource = await read('packages/portal-mojo/src/admin/storage/FileManagerDetail.tsx');
    assert.equal((managerDetailSource.match(/useCan\(/g) ?? []).length, 3);
    assert(!managerDetailSource.includes('|| useCan('));
    const fileViewSource = await read('packages/portal-mojo/src/admin/storage/FileView.tsx');
    assert.match(fileViewSource, /pollGeneration/);
    assert.match(fileViewSource, /regenerationBusyRef/);
    assert.match(fileViewSource, /disabled=\{pollingDisabled\}/);
    assert.match(fileViewSource, /useEffect\(\(\) => \{\s*alive\.current = true;/);
    assert.match(fileViewSource, /alive\.current = false;\s*initialPollStarted\.current = false;\s*pollGeneration\.current \+= 1;/);
    const clientSource = await read('packages/portal-mojo/src/client/client.ts');
    assert.match(clientSource, /errorCode = body\.error_code/);
    assert.match(clientSource, /body\.code \?\? legacyStatus/);
    assert.match(await read('apps/showcase/src/pages/components/ComponentsPage.tsx'), /admin-storage/);
    assert.match(await read('packages/portal-mojo/src/styles/index.css'), /@import "\.\/components\/admin-storage\.css" layer\(portal-mojo\);/);
    assert.match(await read('packages/portal-mojo/docs/admin-storage.md'), /idempotency|whole-page drop/i);

    console.log('verify-admin-storage: all assertions passed');
} finally {
    await server.close();
}
