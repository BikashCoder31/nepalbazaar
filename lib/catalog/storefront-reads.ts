type Read = () => Promise<unknown>;
type Results<T extends readonly Read[]> = { [K in keyof T]: Awaited<ReturnType<T[K]>> };

type OptionalSection =
  | 'hero' | 'categories' | 'makers' | 'promoted-products' | 'occasions' | 'top-products'
  | 'occasion-slides' | 'promotions' | 'loyalty' | 'account-reminders' | 'saved-items' | 'banners';
const knownCodes = new Set([
  'DB_POOL_BUSY', 'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS',
  'ER_MAX_PREPARED_STMT_COUNT_REACHED', 'ER_OUT_OF_RESOURCES', 'ER_LOCK_WAIT_TIMEOUT',
  'PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE',
]);

/** Opt in one nonessential read at a time. Never log SQL, error messages or customer input. */
export function optionalHomepageReads() {
  const requestId = crypto.randomUUID();
  return function optional<T, F>(section: OptionalSection, read: () => Promise<T>, fallback: F) {
    return async (): Promise<T | F> => {
      const start = performance.now();
      try {
        return await read();
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
        console.warn('homepage.section_failed', {
          section, requestId, elapsedMs: Math.round(performance.now() - start),
          code: typeof code === 'string' && knownCodes.has(code) ? code : 'READ_FAILED',
        });
        return fallback;
      }
    };
  };
}

/** Start up to two sections per render. A section may itself need several queries.
 * Keep results in display order, without sharing a queue or data across visitors. */
export async function readStorefrontSections<const T extends readonly Read[]>(reads: T): Promise<Results<T>> {
  const results: unknown[] = [];
  let next = 0;
  async function worker() {
    while (next < reads.length) {
      const index = next++;
      try {
        results[index] = await reads[index]();
      } catch (error) {
        next = reads.length;
        throw error;
      }
    }
  }
  await Promise.all([worker(), worker()]);
  return results as Results<T>;
}
