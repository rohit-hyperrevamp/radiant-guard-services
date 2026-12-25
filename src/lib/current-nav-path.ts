/**
 * The one menu entry to highlight: the longest path that matches the open page, so a module's front page
 * ("/admin/inventory") does not light up together with one of its own pages ("/admin/inventory/items").
 */
export function currentNavPath(
  paths: readonly string[],
  matches: (path: string) => boolean,
): string | undefined {
  return paths.reduce<string | undefined>(
    (best, path) =>
      matches(path) && (best === undefined || path.length > best.length) ? path : best,
    undefined,
  );
}
