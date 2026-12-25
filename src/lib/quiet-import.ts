/** Background downloads running now: a failed one must never reload the page someone is working on (see router.tsx). */
let running = 0;
export const quietImportRunning = () => running > 0;

export async function quietly<T>(load: () => Promise<T>): Promise<T | undefined> {
  running += 1;
  try {
    return await load();
  } catch {
    return undefined;
  } finally {
    running -= 1;
  }
}
