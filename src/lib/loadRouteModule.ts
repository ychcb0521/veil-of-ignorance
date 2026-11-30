/** A failed module fetch may be remembered for the lifetime of the document.
 * Retry the same built route at a fresh URL without restarting its providers. */
export async function loadRouteModule<T>(
  load: () => Promise<T>,
  routeName: string,
  importUrl: (url: string) => Promise<T> = url => import(/* @vite-ignore */ url),
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const match = /^Failed to fetch dynamically imported module: (https?:\/\/\S+)$/i.exec(error.message);
    if (!match) throw error;
    let url: URL;
    try { url = new URL(match[1]); } catch { throw error; }
    const file = url.pathname.slice('/assets/'.length);
    if (url.origin !== location.origin || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith('/assets/') || !file.startsWith(routeName + '-') ||
        !/^[\w-]+\.js$/.test(file) || !/^[\w-]{8}$/.test(file.slice(routeName.length + 1, -3))) throw error;
    let failure: unknown = error;
    for (const delay of [500, 1500]) {
      await new Promise(resolve => setTimeout(resolve, delay));
      url.searchParams.set('routeRetry', String(Date.now()));
      try { return await importUrl(url.href); } catch (next) {
        if (!(next instanceof Error) || !next.message.startsWith('Failed to fetch dynamically imported module:')) throw next;
        failure = next;
      }
    }
    throw failure;
  }
}
