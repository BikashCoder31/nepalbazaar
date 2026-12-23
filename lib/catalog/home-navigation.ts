import { listActiveOccasions, listPublicDiscoveryCategories } from '@/lib/db/repositories/products';

// Only the two public link lists belong here. Publication checks, prices and
// anything about a visitor must be read on their own request.
const freshForMs = 3_000;

function publicLinks<T>(read: (db: D1Database) => Promise<T>) {
  type Entry = { started: number; value: Promise<T> | T };
  const entries = new WeakMap<D1Database, Entry>();

  async function load(db: D1Database): Promise<T> {
    // A worker's D1 operations can belong to a single request context.
    if (!('dialect' in db && db.dialect === 'mariadb')) return read(db);
    const now = Date.now();
    const cached = entries.get(db);
    if (cached && now >= cached.started && now - cached.started < freshForMs) return cached.value;

    const entry: Entry = { started: now, value: read(db) };
    entries.set(db, entry);
    try {
      // Drop the in-flight promise and its context. An edit during this read
      // detaches this entry, so the old result cannot refill the cache.
      entry.value = await entry.value;
      return entry.value;
    } catch (error) {
      if (entries.get(db) === entry) entries.delete(db);
      throw error;
    }
  }

  return { load, invalidate: (db: D1Database) => entries.delete(db) };
}

const categories = publicLinks(listPublicDiscoveryCategories);
const occasions = publicLinks(listActiveOccasions);
export const listHomepageCategories = categories.load;
export const listHomepageOccasions = occasions.load;

export function invalidateHomepageNavigation(db: D1Database) {
  categories.invalidate(db);
  occasions.invalidate(db);
}
