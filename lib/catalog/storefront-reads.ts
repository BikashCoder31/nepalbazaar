type Read = () => Promise<unknown>;
type Results<T extends readonly Read[]> = { [K in keyof T]: Awaited<ReturnType<T[K]>> };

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
