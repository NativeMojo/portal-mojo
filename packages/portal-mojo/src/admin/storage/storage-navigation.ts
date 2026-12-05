/** The observed Storage route supplies the mount, including embedded prefixes. */
export function storageAdminMount(pathname: string): string {
    const marker = pathname.indexOf('/storage/');
    return marker < 0 ? '' : pathname.slice(0, marker);
}
/**
 * Files list scoped to one group and one tag (any-of, so a single id stays
 * `tags_any`). The group goes in the Group ID filter's own key, so editing or
 * removing that filter changes the one group in scope.
 */
export function storageFilesWithTagHref(pathname: string, group: number, tag: number): string {
    return `${storageAdminMount(pathname)}/storage/files?group__exact=${encodeURIComponent(group)}&tags_any=${encodeURIComponent(tag)}`;
}
